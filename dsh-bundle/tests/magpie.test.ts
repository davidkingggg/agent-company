import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Context } from '../src/core/index.js';
import { MagpieEmbeddingError, MagpiePlugin, MagpieService } from '../src/plugins/magpie/index.js';

describe('dsh-plugin-magpie (src/plugins/magpie/index.ts)', () => {
  let server: http.Server;
  let baseUrl: string;
  let ctx: Context;
  let magpie: MagpieService;

  // Mock state for verifying headers, failover, and offline embedding simulation
  let lastAuthHeader = '';
  let lastSessionHeader = '';
  let simulateRateLimitOnPrimary = false;
  let forceOfflineEmbeddings = false;
  let fallbackCount = 0;

  beforeAll(async () => {
    server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      lastAuthHeader = String(req.headers['authorization'] || '');
      lastSessionHeader = String(req.headers['x-magpie-session'] || '');

      const readBody = (): Promise<any> =>
        new Promise((resolve) => {
          let raw = '';
          req.on('data', (chunk) => (raw += chunk));
          req.on('end', () => {
            try {
              resolve(JSON.parse(raw || '{}'));
            } catch {
              resolve({});
            }
          });
        });

      if (req.method === 'GET' && url.pathname === '/api/hello') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ name: 'magpie', version: '0.2.0', status: 'ok', port: 18888 }));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            object: 'list',
            data: [
              { id: 'reasoning', display_name: 'Reasoning Tier', reasoning: true },
              { id: 'fast', display_name: 'Fast Tier', reasoning: false },
              { id: 'creative', display_name: 'Creative Tier', reasoning: false },
              { id: 'bge-small-zh-v1.5', kind: 'embedding' },
            ],
          })
        );
        return;
      }

      if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
        const body = await readBody();
        const isFallback = req.headers['x-magpie-fallback'] === 'true';

        if (simulateRateLimitOnPrimary && !isFallback) {
          fallbackCount++;
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Pool_Free CodeBuddy rate limit reached' } }));
          return;
        }

        const selectedPool = isFallback ? 'pool-main-deepseek' : 'pool-free-codebuddy';
        const selectedModel = isFallback ? 'deepseek-chat' : body.model;

        if (body.stream) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'X-Magpie-Selected-Pool': selectedPool,
            'X-Magpie-Selected-Model': selectedModel,
          });

          const chunks = [
            {
              id: 'chatcmpl-stream-1',
              model: selectedModel,
              choices: [{ index: 0, delta: { content: '你好，' }, finish_reason: null }],
            },
            {
              id: 'chatcmpl-stream-1',
              model: selectedModel,
              choices: [
                {
                  index: 0,
                  delta: {
                    content: '正在调用工具。',
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call_ask_1',
                        type: 'function',
                        function: {
                          name: 'ask_colleague',
                          arguments: '{"targetColleague":"王UI",',
                        },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            },
            {
              id: 'chatcmpl-stream-1',
              model: selectedModel,
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        function: {
                          arguments: '"question":"确认接口格式"}',
                        },
                      },
                    ],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
            },
          ];

          for (const c of chunks) {
            res.write(`data: ${JSON.stringify(c)}\n\n`);
          }
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }

        res.writeHead(200, {
          'Content-Type': 'application/json',
          'X-Magpie-Selected-Pool': selectedPool,
          'X-Magpie-Selected-Model': selectedModel,
        });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-json-1',
            object: 'chat.completion',
            created: 1762530000,
            model: selectedModel,
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: `模型路由成功 (${selectedPool}/${selectedModel})`,
                },
                finish_reason: 'stop',
              },
            ],
          })
        );
        return;
      }

      if (req.method === 'POST' && url.pathname === '/v1/embeddings') {
        if (forceOfflineEmbeddings) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Offline embedding simulation active' }));
          return;
        }
        const body = await readBody();
        const inputs = Array.isArray(body.input) ? body.input : [body.input];
        const vec = new Array(384).fill(0);
        vec[0] = 0.6;
        vec[1] = 0.8;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            object: 'list',
            data: inputs.map((_: unknown, idx: number) => ({
              object: 'embedding',
              index: idx,
              embedding: vec,
            })),
            model: body.model || 'text-embedding-3-small',
          })
        );
        return;
      }

      if (req.method === 'GET' && url.pathname === '/v1/magpie/quotas') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            pools: [
              {
                id: 'pool-free-codebuddy',
                name: 'CodeBuddy',
                tier: 'free',
                remainingPercent: simulateRateLimitOnPrimary ? 0 : 82,
                status: simulateRateLimitOnPrimary ? 'exhausted' : 'active',
                models: ['codebuddy-deepseek-v3'],
              },
              {
                id: 'pool-main-deepseek',
                name: 'DeepSeek V3 / R1',
                tier: 'main',
                remainingPercent: 100,
                status: simulateRateLimitOnPrimary ? 'active' : 'standby',
                models: ['deepseek-reasoner', 'deepseek-chat'],
              },
            ],
            activePool: simulateRateLimitOnPrimary ? 'pool-main-deepseek' : 'pool-free-codebuddy',
            fallbackCount,
            totalCalls: 5,
          })
        );
        return;
      }

      if (req.method === 'POST' && url.pathname === '/v1/magpie/quotas/simulate') {
        const body = await readBody();
        if (body.remainingPercent === 0 || body.forceRateLimit) {
          simulateRateLimitOnPrimary = true;
        } else if (body.remainingPercent !== undefined && body.remainingPercent > 0) {
          simulateRateLimitOnPrimary = false;
        }
        if (body.forceOfflineEmbeddings !== undefined) {
          forceOfflineEmbeddings = Boolean(body.forceOfflineEmbeddings);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            pools: [],
            activePool: simulateRateLimitOnPrimary ? 'pool-main-deepseek' : 'pool-free-codebuddy',
            fallbackCount,
            totalCalls: 6,
            forceOfflineEmbeddings,
          })
        );
        return;
      }

      if (req.method === 'GET' && url.pathname === '/v1/magpie/route') {
        const session = url.searchParams.get('session') || 'default';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            session,
            selectedPool: simulateRateLimitOnPrimary ? 'pool-main-deepseek' : 'pool-free-codebuddy',
            selectedModel: 'deepseek-chat',
            fallbacksTried: simulateRateLimitOnPrimary ? ['pool-free-codebuddy'] : [],
          })
        );
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}/v1`;

    ctx = new Context();
    ctx.plugin(MagpiePlugin, { magpieBaseUrl: baseUrl });
    await ctx.start();
    magpie = ctx.magpie as MagpieService;
  });

  afterAll(async () => {
    await ctx.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('maps employee roles to reasoning/fast/creative tiers and sends attribution headers', async () => {
    const health = await magpie.checkHealth();
    expect(health.name).toBe('magpie');
    expect(health.status).toBe('ok');

    const models = await magpie.listModels();
    expect(models.length).toBeGreaterThanOrEqual(4);

    const leaderRoute = magpie.resolveEmployeeModel({ id: 'emp-leader', modelTier: 'reasoning' });
    expect(leaderRoute.bearerToken).toBe('magpie-emp-leader');
    expect(leaderRoute.reasoningEffort).toBe('high');

    const resp = await magpie.chatCompletion({
      model: 'fast',
      employeeId: 'emp-backend',
      sessionId: 'sess-tk-102',
      messages: [{ role: 'user', content: '请实现鉴权接口' }],
    });

    expect(lastAuthHeader).toBe('Bearer magpie-emp-backend');
    expect(lastSessionHeader).toBe('sess-tk-102');
    expect(resp.selectedPool).toBe('pool-free-codebuddy');
    expect(resp.failoverUsed).toBe(false);
    expect(resp.choices[0].message.content).toContain('pool-free-codebuddy');
  });

  it('streams SSE chat completions and reassembles fragmented tool_calls deltas', async () => {
    const tokens: string[] = [];
    const resp = await magpie.chatCompletion({
      model: 'fast',
      employeeId: 'emp-backend',
      sessionId: 'sess-sse-1',
      stream: true,
      messages: [{ role: 'user', content: '向王UI确认接口' }],
      onToken: (delta) => tokens.push(delta),
    });

    expect(tokens.join('')).toBe('你好，正在调用工具。');
    expect(resp.choices[0].finish_reason).toBe('tool_calls');
    const toolCalls = resp.choices[0].message.tool_calls;
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls![0].function.name).toBe('ask_colleague');
    expect(JSON.parse(toolCalls![0].function.arguments)).toEqual({
      targetColleague: '王UI',
      question: '确认接口格式',
    });
  });

  it('automatically retries and fails over to Pool_Main when Pool_Free returns HTTP 429', async () => {
    await magpie.simulateQuota({ poolId: 'pool-free-codebuddy', remainingPercent: 0, forceRateLimit: true });

    const resp = await magpie.chatCompletion({
      model: 'fast',
      employeeId: 'emp-backend',
      sessionId: 'sess-failover-1',
      messages: [{ role: 'user', content: '测试 429 自动切流' }],
    });

    expect(resp.failoverUsed).toBe(true);
    expect(resp.selectedPool).toBe('pool-main-deepseek');
    expect(resp.selectedModel).toBe('deepseek-chat');

    const quotas = await magpie.getQuotas();
    expect(quotas.activePool).toBe('pool-main-deepseek');
    expect(quotas.fallbackCount).toBeGreaterThanOrEqual(1);

    const routeInfo = await magpie.getRoute('sess-failover-1');
    expect(routeInfo.selectedPool).toBe('pool-main-deepseek');
    expect(routeInfo.fallbacksTried).toContain('pool-free-codebuddy');
  });

  it('fetches 384-dim embeddings and throws MagpieEmbeddingError on HTTP 503 offline simulation', async () => {
    const vectors = await magpie.createEmbedding('采供平台 Token 鉴权');
    expect(vectors).toHaveLength(1);
    expect(vectors[0]).toHaveLength(384);

    await magpie.simulateQuota({ forceOfflineEmbeddings: true });
    await expect(magpie.createEmbedding('离线向量测试')).rejects.toThrow(MagpieEmbeddingError);
  });
});
