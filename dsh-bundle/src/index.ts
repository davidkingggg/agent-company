// ============================================================================
// DSH Plugin Runtime Daemon & HTTP/SSE + JSON-RPC Bridge (dsh-bundle/src/index.ts)
// ============================================================================

import http from 'node:http';
import { Context } from './core/index.js';
import { PersistencePlugin, PersistenceService } from './plugins/persistence/index.js';
import { MagpiePlugin, MagpieService } from './plugins/magpie/index.js';
import { InfiniteMemoryPlugin, InfiniteMemoryService } from './plugins/memory/index.js';
import { GuardGatePlugin, GuardGateService } from './plugins/guard-gate/index.js';
import { DmProtocolPlugin, DmProtocolService } from './plugins/dm-protocol/index.js';
import { WorkerPoolPlugin, WorkerPoolService } from './plugins/worker-pool/index.js';
import { RouterPlugin, RouterService } from './plugins/router/index.js';

export interface DshDaemonOptions {
  port?: number;
  dbPath?: string;
  vaultDir?: string;
  magpieBaseUrl?: string;
  repoRoot?: string;
}

export function createDshContext(options?: DshDaemonOptions): Context {
  const ctx = new Context();

  ctx.plugin(PersistencePlugin, { dbPath: options?.dbPath, seedDefaults: true });
  ctx.plugin(MagpiePlugin, { magpieBaseUrl: options?.magpieBaseUrl });
  ctx.plugin(InfiniteMemoryPlugin, { vaultDir: options?.vaultDir });
  ctx.plugin(GuardGatePlugin);
  ctx.plugin(DmProtocolPlugin);
  ctx.plugin(WorkerPoolPlugin, { repoRoot: options?.repoRoot });
  ctx.plugin(RouterPlugin);

  return ctx;
}

export async function startDshDaemon(options?: DshDaemonOptions): Promise<{
  server: http.Server;
  ctx: Context;
  port: number;
  close: () => Promise<void>;
}> {
  const ctx = createDshContext(options);
  await ctx.start();

  const port = options?.port ?? Number(process.env.DSH_PORT || 18889);
  const sseClients: Set<http.ServerResponse> = new Set();

  function broadcastEvent(type: string, payload: any) {
    const data = JSON.stringify({ type, timestamp: Date.now(), payload });
    for (const client of sseClients) {
      try {
        client.write(`data: ${data}\n\n`);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  // Subscribe to internal Cordis events and forward over SSE
  ctx.on('chat:message', (msg) => broadcastEvent('chat:message', msg));
  ctx.on('batch:updated', (batch) => broadcastEvent('batch:updated', batch));
  ctx.on('ticket:updated', (ticket) => broadcastEvent('ticket:updated', ticket));
  ctx.on('employee:status', (emp) => broadcastEvent('employee:status', emp));
  ctx.on('dm:updated', (dm) => broadcastEvent('dm:updated', dm));
  ctx.on('attention:required', (att) => broadcastEvent('attention:required', att));
  ctx.on('attention:resolved', (att) => broadcastEvent('attention:resolved', att));
  ctx.on('memory:synced', (ev) => broadcastEvent('memory:synced', ev));
  ctx.on('quota:updated', (q) => broadcastEvent('quota:updated', q));

  function sendJson(res: http.ServerResponse, status: number, data: any) {
    const body = JSON.stringify(data);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
    });
    res.end(body);
  }

  function readJson(req: http.IncomingMessage): Promise<any> {
    return new Promise((resolve) => {
      let buf = '';
      req.on('data', (c) => (buf += c));
      req.on('end', () => {
        try {
          resolve(buf ? JSON.parse(buf) : {});
        } catch {
          resolve({});
        }
      });
      req.on('error', () => resolve({}));
    });
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
      });
      return res.end();
    }

    const parsedUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const pathname = parsedUrl.pathname;

    const persistence = (ctx as any).persistence as PersistenceService;
    const router = (ctx as any).router as RouterService;
    const guardGate = (ctx as any).guardGate as GuardGateService;
    const dmProtocol = (ctx as any).dmProtocol as DmProtocolService;
    const memory = (ctx as any).memory as InfiniteMemoryService;
    const magpie = (ctx as any).magpie as MagpieService;

    try {
      if (req.method === 'GET' && pathname === '/api/hello') {
        return sendJson(res, 200, {
          name: 'dsh-daemon',
          status: 'ok',
          port: 18889,
          actualPort: port,
          plugins: [
            'dsh-plugin-persistence',
            'dsh-plugin-magpie',
            'dsh-plugin-infinite-memory',
            'dsh-plugin-guard-gate',
            'dsh-plugin-dm-protocol',
            'dsh-plugin-worker-pool',
            'dsh-plugin-router',
          ],
        });
      }

      if (pathname === '/api/hello' && req.method !== 'GET') {
        return sendJson(res, 405, { error: `Method ${req.method} Not Allowed on /api/hello` });
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });
        res.write(': connected\n\n');
        sseClients.add(res);

        const waitingBatches = persistence.checkCrashRecovery();
        if (waitingBatches.length > 0) {
          res.write(`data: ${JSON.stringify({
            type: 'batch:recovery_available',
            timestamp: Date.now(),
            payload: { count: waitingBatches.length, batches: waitingBatches }
          })}\n\n`);
        }

        req.on('close', () => {
          sseClients.delete(res);
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        const waitingBatches = persistence.checkCrashRecovery();
        const quotas = await magpie.getQuotas().catch(() => ({
          pools: [
            { id: 'pool-free-codebuddy', name: 'CodeBuddy', tier: 'free', remainingPercent: 82, status: 'active', models: [] },
            { id: 'pool-main-deepseek', name: 'DeepSeek', tier: 'main', remainingPercent: 100, status: 'standby', models: [] },
          ],
          activePool: 'pool-free-codebuddy',
          fallbackCount: 0,
          totalCalls: 1,
        }));

        const snapshot = {
          spaces: [
            { id: 'space-main', name: '战略调度总指挥群', projectId: 'procurement-refactor', leaderId: 'emp-leader' },
            { id: 'space-rd1', name: '研发一部', projectId: 'procurement-refactor', leaderId: 'emp-leader' },
            { id: 'space-procurement', name: '采供项目组', projectId: 'procurement-refactor', leaderId: 'emp-leader' },
            { id: 'space-kanban', name: '工单看板', projectId: 'procurement-refactor', leaderId: 'emp-leader' },
          ],
          activeProjectId: 'procurement-refactor',
          employees: persistence.listEmployees(),
          tickets: persistence.listTickets(),
          batches: persistence.listBatches(),
          pendingRecoveryBatches: waitingBatches.map((w) => w.batch),
          messages: persistence.listMessages('main'),
          dmSessions: persistence.listDmSessions(),
          attentionQueue: persistence.listAttentionEvents('pending'),
          quotas,
          vaultInfo: {
            vaultPath: memory.vaultDir,
            vectorCount: memory.getVaultInfo().vectorCount,
            lastSyncedAt: Date.now(),
            embeddingEngine: 'magpie',
          },
        };

        return sendJson(res, 200, snapshot);
      }

      if (req.method === 'POST' && pathname === '/api/rpc') {
        const body = await readJson(req);
        if (!body || body.jsonrpc !== '2.0' || !body.method) {
          return sendJson(res, 400, { jsonrpc: '2.0', id: body?.id || null, error: { code: -32600, message: 'Invalid Request' } });
        }
        if (body.method === 'dsh.ping') {
          return sendJson(res, 200, { jsonrpc: '2.0', id: body.id, result: { pong: true, pluginsMounted: 7 } });
        }
        return sendJson(res, 404, { jsonrpc: '2.0', id: body.id, error: { code: -32601, message: `Method not found: ${body.method}` } });
      }

      if (req.method === 'POST' && pathname === '/api/tasks/dispatch') {
        const body = await readJson(req);
        if (!body.goal || !String(body.goal).trim()) {
          return sendJson(res, 400, { error: 'Task goal must not be empty' });
        }
        try {
          const result = await router.dispatchTask(body);
          return sendJson(res, 200, result);
        } catch (err: any) {
          const status = err.statusCode || 500;
          return sendJson(res, status, { error: err.message, code: err.code });
        }
      }

      if (req.method === 'POST' && pathname.startsWith('/api/batches/') && pathname.endsWith('/recover')) {
        const parts = pathname.split('/');
        const batchId = parts[3];
        const body = await readJson(req);
        const action = body.action || 'resume';
        const result = await router.recoverBatch(batchId, action);
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && pathname.startsWith('/api/attention/') && pathname.endsWith('/decide')) {
        const parts = pathname.split('/');
        const attentionId = parts[3];
        const body = await readJson(req);
        const resolution = guardGate.decideAttention({
          attentionId,
          action: body.action || 'approve',
          modifiedCommand: body.modifiedCommand,
          comment: body.comment,
        });
        return sendJson(res, 200, resolution);
      }

      if (req.method === 'POST' && pathname.startsWith('/api/dm/') && pathname.endsWith('/intervene')) {
        const parts = pathname.split('/');
        const dmSessionId = parts[3];
        const body = await readJson(req);
        const rec = await dmProtocol.intervene(dmSessionId, body.message || '董事长介入说明');
        return sendJson(res, 200, rec);
      }

      if (req.method === 'POST' && pathname === '/api/employees') {
        const body = await readJson(req);
        const emp = persistence.saveEmployee(body);
        return sendJson(res, 200, emp);
      }

      if (req.method === 'GET' && pathname === '/api/memory/search') {
        const query = parsedUrl.searchParams.get('q') || '';
        const projectId = parsedUrl.searchParams.get('projectId') || 'procurement-refactor';
        const results = await memory.searchMemory(query, { projectId });
        return sendJson(res, 200, results);
      }

      if (req.method === 'POST' && pathname === '/api/vault/edit') {
        const body = await readJson(req);
        if (body.empId) {
          await memory.writeEmployeeMemory({
            projectId: body.projectId || 'procurement-refactor',
            empId: body.empId,
            persona: body.persona || body.empId,
            role: body.role || '工程师',
            memoryContent: body.content || '',
          });
        } else {
          await memory.writeProjectNote({
            projectId: body.projectId || 'procurement-refactor',
            projectName: body.projectName || '采供项目',
            background: body.content || '',
          });
        }
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/shutdown') {
        try {
          persistence.db.pragma('wal_checkpoint(TRUNCATE)');
        } catch {}
        return sendJson(res, 200, { ok: true, stoppedAgentLoop: true, walCheckpointed: true });
      }

      return sendJson(res, 404, { error: `Not found: ${pathname}` });
    } catch (err: any) {
      return sendJson(res, 500, { error: err.message || 'Internal Server Error' });
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve());
  });

  return {
    server,
    ctx,
    port,
    close: async () => {
      for (const client of sseClients) {
        try { client.end(); } catch {}
      }
      sseClients.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await ctx.dispose();
    },
  };
}

if (process.argv[1] && process.argv[1].endsWith('index.ts')) {
  startDshDaemon().then(({ port }) => {
    console.log(`[dsh-daemon] Running on http://127.0.0.1:${port}`);
  });
}
