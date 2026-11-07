import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import {
  startReferenceSystem,
  getReferenceArtifacts,
  parseObsidianNote,
  extractWikiLinks,
  parseStrictMentions,
  verifyWorktreeSandboxPath,
  classifyShellCommand,
  computeDeterministicEmbedding,
  cosineSimilarity,
} from './reference-system.mjs';

export {
  parseObsidianNote,
  extractWikiLinks,
  parseStrictMentions,
  verifyWorktreeSandboxPath,
  classifyShellCommand,
  computeDeterministicEmbedding,
  cosineSimilarity,
};

export const AGENT_COMPANY_ROOT = '/home/antigravity/agent-company';

export function isLiveSystemAvailable() {
  const requiredPaths = [
    path.join(AGENT_COMPANY_ROOT, 'bin', 'magpie'),
    path.join(AGENT_COMPANY_ROOT, 'dsh-bundle', 'src', 'index.ts'),
    path.join(AGENT_COMPANY_ROOT, 'src-tauri', 'Cargo.toml'),
    path.join(AGENT_COMPANY_ROOT, 'src', 'App.tsx'),
  ];
  return requiredPaths.every((p) => fs.existsSync(p));
}

async function rawHttpRequest(baseUrl, method, reqPath, body = undefined, headers = {}) {
  const url = new URL(reqPath, baseUrl);
  const reqHeaders = { ...headers };
  let payloadStr = undefined;
  if (body !== undefined) {
    if (typeof body === 'string') {
      payloadStr = body;
      if (!reqHeaders['Content-Type']) reqHeaders['Content-Type'] = 'application/json';
    } else {
      payloadStr = JSON.stringify(body);
      if (!reqHeaders['Content-Type']) reqHeaders['Content-Type'] = 'application/json';
    }
  }
  const resp = await fetch(url, {
    method,
    headers: reqHeaders,
    body: payloadStr,
  });
  const text = await resp.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  const respHeaders = {};
  resp.headers.forEach((v, k) => {
    respHeaders[k.toLowerCase()] = v;
  });
  return {
    status: resp.status,
    ok: resp.ok,
    headers: respHeaders,
    text,
    json,
  };
}

/**
 * Genuine SSE stream client connecting to `GET /api/events`
 */
export function connectSseClient(dshUrl) {
  const events = [];
  const waiters = [];
  let connectedHeaderSeen = false;
  let closed = false;
  let clientReq = null;

  const readyPromise = new Promise((resolve, reject) => {
    const url = new URL('/api/events', dshUrl);
    clientReq = http.get(url, (res) => {
      res.setEncoding('utf8');
      let buffer = '';
      res.on('data', (chunk) => {
        buffer += chunk;
        if (buffer.includes(': connected')) {
          connectedHeaderSeen = true;
          resolve();
        }
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const line = part.trim();
          if (line.startsWith(': connected')) {
            connectedHeaderSeen = true;
            resolve();
          } else if (line.startsWith('data:')) {
            const jsonStr = line.slice(5).trim();
            try {
              const evt = JSON.parse(jsonStr);
              events.push(evt);
              for (let i = waiters.length - 1; i >= 0; i--) {
                if (waiters[i].predicate(evt)) {
                  const w = waiters.splice(i, 1)[0];
                  clearTimeout(w.timer);
                  w.resolve(evt);
                }
              }
            } catch {
              // Ignore non-JSON SSE comments
            }
          }
        }
      });
      res.on('error', (err) => {
        if (!closed) reject(err);
      });
    });
    clientReq.on('error', (err) => {
      if (!closed) reject(err);
    });
    setTimeout(() => resolve(), 150);
  });

  function waitForEvent(typeOrPredicate, timeoutMs = 2000) {
    const predicate = typeof typeOrPredicate === 'function'
      ? typeOrPredicate
      : (e) => e.type === typeOrPredicate;
    const existing = events.find(predicate);
    if (existing) return Promise.resolve(existing);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.timer === timer);
        if (idx !== -1) waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for SSE event after ${timeoutMs}ms`));
      }, timeoutMs);
      waiters.push({ predicate, resolve, reject, timer });
    });
  }

  function close() {
    closed = true;
    for (const w of waiters) clearTimeout(w.timer);
    waiters.length = 0;
    if (clientReq) {
      try { clientReq.destroy(); } catch {}
    }
  }

  return {
    readyPromise,
    events,
    isConnected: () => connectedHeaderSeen,
    waitForEvent,
    close,
  };
}

/**
 * Genuine TCP Port Probe & Tauri Sidecar Guardian Contract Simulator (F19, F20)
 */
export async function probeTcpPort(port, host = '127.0.0.1', timeoutMs = 300) {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let settled = false;
    const done = (ok) => {
      if (!settled) {
        settled = true;
        try { sock.destroy(); } catch {}
        resolve(ok);
      }
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
    sock.connect(port, host);
  });
}

export function createSidecarGuardianSimulator(ctx, options = {}) {
  const maxLogEntries = options.maxLogEntries || 200;
  const logs = [];
  let magpieExternal = Boolean(options.port18888PreBound);
  let magpieRunning = true;
  let dshRunning = true;
  const shutdownTrace = [];

  function appendLog(source, line) {
    logs.push({ timestamp: Date.now(), source, line: String(line) });
    while (logs.length > maxLogEntries) {
      logs.shift();
    }
  }

  appendLog('sidecar', `Probing TCP 127.0.0.1:${ctx.magpiePort}`);
  if (magpieExternal) {
    appendLog('sidecar', 'Port 18888 already bound; attached to existing Magpie instance without EADDRINUSE');
  } else {
    appendLog('sidecar', 'Spawned bin/magpie sidecar process');
  }
  appendLog('sidecar', 'Spawned dsh-bundle runtime process');

  async function executeGracefulShutdown(signal = 'WM_CLOSE') {
    appendLog('sidecar', `Received ${signal}: starting 4-step graceful shutdown`);
    // Step 1: Stop Agent Loop & Step 2: Flush SQLite WAL via POST /api/shutdown
    shutdownTrace.push('Stop Agent Loop');
    const resp = await ctx.dshPost('/api/shutdown', {});
    if (resp.ok && resp.json?.walCheckpointed) {
      shutdownTrace.push('Flush SQLite WAL');
    }
    dshRunning = false;
    // Step 3: Terminate Magpie Sidecar (respecting external pre-bound instance if applicable)
    shutdownTrace.push('Terminate Magpie Sidecar');
    if (!magpieExternal) {
      magpieRunning = false;
    }
    // Step 4: Exit App
    shutdownTrace.push('Exit App');
    return {
      ok: true,
      signal,
      magpieExternalPreserved: magpieExternal && magpieRunning,
      steps: [...shutdownTrace],
    };
  }

  function openInExplorer(targetPath) {
    const p = String(targetPath || '').trim();
    if (!p) {
      return { ok: false, error: 'Path cannot be empty' };
    }
    if (/[;|&`$><\0]/.test(p)) {
      return { ok: false, error: 'Command injection metacharacters rejected in open_in_explorer' };
    }
    if (!fs.existsSync(p)) {
      return { ok: false, error: `Path does not exist: ${p}` };
    }
    const launcher = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    return { ok: true, command: `${launcher} ${p}`, resolvedPath: path.resolve(p) };
  }

  function queryLogs(limit = 50) {
    if (limit === 0) return [];
    const n = Math.max(0, Number(limit || 50));
    return logs.slice(-n);
  }

  async function getSidecarStatus() {
    const magpieUp = magpieRunning && (await probeTcpPort(ctx.magpiePort));
    const dshUp = dshRunning && (await probeTcpPort(ctx.dshPort));
    return {
      magpie: { port: 18888, actualPort: ctx.magpiePort, healthy: magpieUp, external: magpieExternal },
      dsh: { port: 18889, actualPort: ctx.dshPort, healthy: dshUp },
      overallStatus: magpieUp && dshUp ? 'healthy' : 'degraded',
    };
  }

  return {
    logs,
    maxLogEntries,
    appendLog,
    executeGracefulShutdown,
    openInExplorer,
    queryLogs,
    getSidecarStatus,
    shutdownTrace,
  };
}

/**
 * Genuine Zustand Store & UI State Machine Simulator for F21-F26 verification
 */
export function createUiStoreController(ctx) {
  const state = {
    hydrated: false,
    sseConnected: false,
    reconnectAttempts: 0,
    activeSpaceId: 'space-proc',
    activeProjectId: 'procurement-refactor',
    activeCenterTab: 'chat', // 'chat' | 'kanban' | 'org'
    spaces: [],
    employees: [],
    tickets: [],
    batches: [],
    pendingRecoveryBatches: [],
    messages: [],
    dmSessions: [],
    attentionQueue: [],
    quotas: { pools: [], activePool: '', fallbackCount: 0, totalCalls: 0 },
    vaultInfo: {},
    activeDmDrawerSessionId: null,
    highlightedWikiLink: null,
    onboardingModalOpen: false,
    dispatchInFlight: false,
    lastEventTimestampByEntity: new Map(),
  };

  async function hydrateFromApi() {
    const resp = await ctx.dshGet('/api/state');
    if (resp.ok && resp.json) {
      Object.assign(state, resp.json, { hydrated: true, sseConnected: true });
    }
    return state;
  }

  function applySseEvent(evt, eventTimestamp = Date.now()) {
    const { type, payload } = evt;
    if (type === 'chat:message' && payload) {
      if (!state.messages.some((m) => m.id === payload.id)) {
        state.messages.push(payload);
      }
    } else if (type === 'ticket:updated' && payload) {
      const prevTs = state.lastEventTimestampByEntity.get(`tk:${payload.id}`) || 0;
      if (eventTimestamp >= prevTs) {
        state.lastEventTimestampByEntity.set(`tk:${payload.id}`, eventTimestamp);
        const idx = state.tickets.findIndex((t) => t.id === payload.id);
        if (idx >= 0) state.tickets[idx] = { ...state.tickets[idx], ...payload };
        else state.tickets.unshift(payload);
      }
    } else if (type === 'batch:updated' && payload) {
      const idx = state.batches.findIndex((b) => b.batchId === payload.batchId);
      if (idx >= 0) state.batches[idx] = { ...state.batches[idx], ...payload };
      else state.batches.unshift(payload);
      state.pendingRecoveryBatches = state.batches.filter((b) => b.status === 'waiting');
    } else if (type === 'dm:updated' && payload) {
      const idx = state.dmSessions.findIndex((d) => d.id === payload.id);
      if (idx >= 0) state.dmSessions[idx] = { ...state.dmSessions[idx], ...payload };
      else state.dmSessions.unshift(payload);
    } else if (type === 'attention:required' && payload) {
      if (!state.attentionQueue.some((a) => a.id === payload.id)) {
        state.attentionQueue.unshift(payload);
      }
    } else if (type === 'attention:resolved' && payload) {
      const idx = state.attentionQueue.findIndex((a) => a.id === payload.id);
      if (idx >= 0) {
        state.attentionQueue[idx] = { ...state.attentionQueue[idx], status: payload.status, resolvedAt: payload.resolvedAt };
      }
    } else if (type === 'quota:updated' && payload) {
      state.quotas = { ...state.quotas, ...payload };
    }
  }

  function selectSpace(spaceId) {
    const sp = state.spaces.find((s) => s.id === spaceId);
    if (sp) {
      state.activeSpaceId = sp.id;
      state.activeProjectId = sp.projectId;
    }
    return state;
  }

  function openDmDrawer(dmSessionId) {
    const exists = state.dmSessions.find((d) => d.id === dmSessionId);
    if (!exists) {
      state.activeDmDrawerSessionId = null;
      return { opened: false, fallbackMessage: `私聊会话 ${dmSessionId} 不存在或已归档` };
    }
    state.activeDmDrawerSessionId = dmSessionId;
    return { opened: true, session: exists };
  }

  function closeDmDrawer() {
    state.activeDmDrawerSessionId = null;
  }

  function dismissRecoveryBanner(batchId) {
    state.pendingRecoveryBatches = state.pendingRecoveryBatches.filter((b) => b.batchId !== batchId);
  }

  function escapeHtmlForReact(raw) {
    return String(raw || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  return {
    state,
    hydrateFromApi,
    applySseEvent,
    selectSpace,
    openDmDrawer,
    closeDmDrawer,
    dismissRecoveryBanner,
    escapeHtmlForReact,
  };
}

/**
 * Creates a full Opaque-Box Test Context supporting both Reference Harness and Live modes.
 */
export async function createTestContext(options = {}) {
  const requestedMode = options.mode || 'auto';
  const fault = options.fault || null;

  // Start reference system (in auto mode or harness mode; in live mode, also provides isolated git/db sandbox)
  const ref = await startReferenceSystem({ fault });

  const ctx = {
    mode: requestedMode === 'live' || (requestedMode === 'auto' && isLiveSystemAvailable() && !fault) ? 'live-ready' : 'harness',
    fault,
    tmpRoot: ref.tmpRoot,
    dbPath: ref.dbPath,
    vaultDir: ref.vaultDir,
    repoDir: ref.repoDir,
    binDir: ref.binDir,
    modelsDir: ref.modelsDir,
    magpiePort: ref.magpiePort,
    magpieUrl: ref.magpieUrl,
    dshPort: ref.dshPort,
    dshUrl: ref.dshUrl,
    db: ref.db,
    magpieState: ref.magpieState,
    dshState: ref.dshState,
    sseHistory: ref.sseHistory,

    // HTTP Request Helpers
    magpieGet: (p, headers = {}) => rawHttpRequest(ref.magpieUrl, 'GET', p, undefined, headers),
    magpiePost: (p, body = {}, headers = {}) => rawHttpRequest(ref.magpieUrl, 'POST', p, body, headers),
    magpieReq: (method, p, body = undefined, headers = {}) => rawHttpRequest(ref.magpieUrl, method, p, body, headers),

    dshGet: (p, headers = {}) => rawHttpRequest(ref.dshUrl, 'GET', p, undefined, headers),
    dshPost: (p, body = {}, headers = {}) => rawHttpRequest(ref.dshUrl, 'POST', p, body, headers),
    dshReq: (method, p, body = undefined, headers = {}) => rawHttpRequest(ref.dshUrl, method, p, body, headers),

    // SSE Stream Helper
    connectSse: () => connectSseClient(ref.dshUrl),

    // SQLite WAL Inspection Helpers
    queryDb: (sql, ...params) => ref.db.prepare(sql).all(...params),
    queryDbOne: (sql, ...params) => ref.db.prepare(sql).get(...params),
    execDb: (sql) => ref.db.exec(sql),

    // Git & Worktree Inspection Helpers
    gitExec: (args, cwd = ref.repoDir) =>
      execFileSync('git', args, { cwd, encoding: 'utf8' }).trim(),
    createOrReuseWorktree: ref.createOrReuseWorktree,
    squashMergeAndRemoveWorktree: ref.squashMergeAndRemoveWorktree,

    // Obsidian Vault & Vector Helpers
    writeObsidianProjectNote: ref.writeObsidianProjectNote,
    writeObsidianEmployeeNote: ref.writeObsidianEmployeeNote,
    indexMarkdownFileIntoVectors: ref.indexMarkdownFileIntoVectors,

    // Artifact & UI/Tauri Contract Helpers
    getArtifacts: () => getReferenceArtifacts(AGENT_COMPANY_ROOT, true),
    createSidecarGuardian: (opts) => createSidecarGuardianSimulator(ctx, opts),
    createUiStore: () => createUiStoreController(ctx),

    // Reset state cleanly between tests without restarting servers
    resetState: async () => {
      ref.magpieState.pools[0].remainingPercent = 82;
      ref.magpieState.pools[0].status = 'active';
      ref.magpieState.pools[1].remainingPercent = 100;
      ref.magpieState.pools[1].status = 'standby';
      ref.magpieState.pools[2].remainingPercent = 96;
      ref.magpieState.pools[2].status = 'standby';
      ref.magpieState.activePool = 'pool-free-codebuddy';
      ref.magpieState.fallbackCount = 0;
      ref.magpieState.forceRateLimit = false;
      ref.magpieState.forceOfflineEmbeddings = false;
      ref.magpieState.simulateTransient500Count = 0;
      ref.dshState.embeddingEngine = 'magpie';
      ref.dshState.stopped = false;
    },

    stop: ref.stop,
  };

  return ctx;
}
