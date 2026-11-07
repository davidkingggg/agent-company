// ============================================================================
// dsh-plugin-magpie — Role-Based Model Tier Routing, SSE & Quota Failover
// ============================================================================

import { Context, ObjectPlugin, Service } from '../../core/index.js';
import type {
  ChatCompletionMessage,
  ChatCompletionRequest,
  ChatCompletionResponse,
  ChatCompletionToolCall,
  EmployeeProfile,
  MagpieQuotaState,
  MagpieRouteInfo,
  MagpieSimulateInput,
  ModelTier,
} from '../../types.js';

export interface MagpiePluginConfig {
  magpieBaseUrl?: string;
  maxRetries?: number;
  requestTimeoutMs?: number;
}

export interface RoleTierRouteConfig {
  tier: ModelTier;
  model: string;
  reasoningEffort: 'low' | 'medium' | 'high';
  primaryPool: string;
  fallbackPool: string;
  fallbackModel: string;
}

export const ROLE_TIER_ROUTES: Record<ModelTier, RoleTierRouteConfig> = {
  reasoning: {
    tier: 'reasoning',
    model: 'reasoning',
    reasoningEffort: 'high',
    primaryPool: 'pool-main-deepseek',
    fallbackPool: 'pool-main-claude',
    fallbackModel: 'claude-3-7-sonnet',
  },
  fast: {
    tier: 'fast',
    model: 'fast',
    reasoningEffort: 'low',
    primaryPool: 'pool-free-codebuddy',
    fallbackPool: 'pool-main-deepseek',
    fallbackModel: 'deepseek-chat',
  },
  creative: {
    tier: 'creative',
    model: 'creative',
    reasoningEffort: 'medium',
    primaryPool: 'pool-free-codebuddy',
    fallbackPool: 'pool-main-claude',
    fallbackModel: 'claude-3-7-sonnet',
  },
};

export class MagpieEmbeddingError extends Error {
  public readonly statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'MagpieEmbeddingError';
    this.statusCode = statusCode;
  }
}

export class MagpieService extends Service<MagpiePluginConfig> {
  public static readonly serviceName = 'magpie';
  public readonly rootUrl: string;
  public readonly v1Url: string;
  public readonly maxRetries: number;
  public readonly requestTimeoutMs: number;
  private lastQuotaState: MagpieQuotaState | null = null;

  constructor(ctx: Context, config?: MagpiePluginConfig) {
    super(ctx, 'magpie', config);
    const rawBase =
      config?.magpieBaseUrl ??
      process.env.MAGPIE_BASE_URL ??
      'http://127.0.0.1:18888';

    const trimmed = rawBase.replace(/\/+$/, '');
    this.rootUrl = trimmed.endsWith('/v1') ? trimmed.slice(0, -3) : trimmed;
    this.v1Url = `${this.rootUrl}/v1`;
    this.maxRetries = config?.maxRetries ?? 2;
    this.requestTimeoutMs = config?.requestTimeoutMs ?? 30_000;
  }

  /**
   * Resolves the Magpie routing group, Bearer attribution key, and reasoning effort
   * for a given employee profile.
   */
  public resolveEmployeeModel(employee: Pick<EmployeeProfile, 'id' | 'modelTier'>): {
    model: ModelTier;
    bearerToken: string;
    reasoningEffort: 'low' | 'medium' | 'high';
    primaryPool: string;
    fallbackPool: string;
    fallbackModel: string;
  } {
    const route = ROLE_TIER_ROUTES[employee.modelTier] ?? ROLE_TIER_ROUTES.fast;
    return {
      model: route.tier,
      bearerToken: `magpie-${employee.id}`,
      reasoningEffort: route.reasoningEffort,
      primaryPool: route.primaryPool,
      fallbackPool: route.fallbackPool,
      fallbackModel: route.fallbackModel,
    };
  }

  public async checkHealth(): Promise<{
    name: string;
    version: string;
    status: string;
    port?: number;
  }> {
    const res = await fetch(`${this.rootUrl}/api/hello`, {
      method: 'GET',
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Magpie health check failed with HTTP ${res.status}`);
    }
    return (await res.json()) as {
      name: string;
      version: string;
      status: string;
      port?: number;
    };
  }

  public async listModels(): Promise<Array<Record<string, unknown>>> {
    const res = await fetch(`${this.v1Url}/models`, {
      method: 'GET',
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Magpie listModels failed with HTTP ${res.status}`);
    }
    const body = (await res.json()) as { data?: Array<Record<string, unknown>> };
    return body.data ?? [];
  }

  /**
   * Executes a chat completion (JSON or SSE stream) through Magpie with automatic
   * retry & pool failover on HTTP 429 or 5xx responses.
   */
  public async chatCompletion(req: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    if (req.stream) {
      return this.chatCompletionStream(req);
    }

    const tierConfig =
      ROLE_TIER_ROUTES[req.model as ModelTier] ?? ROLE_TIER_ROUTES.fast;
    const employeeId = req.employeeId || 'agent-company';
    const sessionId = req.sessionId || `sess-${employeeId}`;
    const reasoningEffort = req.reasoning_effort ?? tierConfig.reasoningEffort;

    let attempt = 0;
    let failoverUsed = false;
    let lastError: Error | null = null;

    while (attempt <= this.maxRetries) {
      const isFallbackAttempt = attempt > 0;
      if (isFallbackAttempt) {
        failoverUsed = true;
      }

      const targetModel = isFallbackAttempt ? tierConfig.fallbackModel : req.model;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer magpie-${employeeId}`,
        'X-Magpie-Session': sessionId,
      };

      if (isFallbackAttempt) {
        headers['X-Magpie-Fallback'] = 'true';
        headers['X-Magpie-Target-Pool'] = tierConfig.fallbackPool;
      }

      try {
        const res = await fetch(`${this.v1Url}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: targetModel,
            messages: req.messages,
            tools: req.tools,
            stream: false,
            reasoning_effort: reasoningEffort,
            temperature: req.temperature,
            max_tokens: req.max_tokens,
          }),
          signal: AbortSignal.timeout(this.requestTimeoutMs),
        });

        if (res.status === 429 || res.status >= 500) {
          const errText = await res.text().catch(() => '');
          lastError = new Error(`Magpie HTTP ${res.status}: ${errText}`);
          attempt++;
          continue;
        }

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          throw new Error(`Magpie chatCompletion failed (${res.status}): ${errText}`);
        }

        const data = (await res.json()) as ChatCompletionResponse;
        const selectedPool =
          res.headers.get('x-magpie-selected-pool') ??
          data.selectedPool ??
          (isFallbackAttempt ? tierConfig.fallbackPool : tierConfig.primaryPool);
        const selectedModel =
          res.headers.get('x-magpie-selected-model') ??
          data.selectedModel ??
          data.model ??
          targetModel;
        const headerFailover = res.headers.get('x-magpie-failover') === 'true';

        return {
          ...data,
          selectedPool,
          selectedModel,
          failoverUsed: failoverUsed || headerFailover || Boolean(data.failoverUsed),
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        attempt++;
        if (attempt > this.maxRetries) {
          break;
        }
      }
    }

    throw lastError ?? new Error('Magpie chatCompletion failed after retries');
  }

  /**
   * Executes a streaming SSE (`text/event-stream`) chat completion, accumulating
   * both assistant text content deltas and tool_call deltas.
   */
  public async chatCompletionStream(req: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    const tierConfig =
      ROLE_TIER_ROUTES[req.model as ModelTier] ?? ROLE_TIER_ROUTES.fast;
    const employeeId = req.employeeId || 'agent-company';
    const sessionId = req.sessionId || `sess-${employeeId}`;
    const reasoningEffort = req.reasoning_effort ?? tierConfig.reasoningEffort;

    let attempt = 0;
    let failoverUsed = false;
    let lastError: Error | null = null;

    while (attempt <= this.maxRetries) {
      const isFallbackAttempt = attempt > 0;
      if (isFallbackAttempt) {
        failoverUsed = true;
      }

      const targetModel = isFallbackAttempt ? tierConfig.fallbackModel : req.model;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: `Bearer magpie-${employeeId}`,
        'X-Magpie-Session': sessionId,
      };

      if (isFallbackAttempt) {
        headers['X-Magpie-Fallback'] = 'true';
        headers['X-Magpie-Target-Pool'] = tierConfig.fallbackPool;
      }

      try {
        const res = await fetch(`${this.v1Url}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: targetModel,
            messages: req.messages,
            tools: req.tools,
            stream: true,
            reasoning_effort: reasoningEffort,
            temperature: req.temperature,
            max_tokens: req.max_tokens,
          }),
          signal: AbortSignal.timeout(this.requestTimeoutMs),
        });

        if (res.status === 429 || res.status >= 500) {
          const errText = await res.text().catch(() => '');
          lastError = new Error(`Magpie SSE HTTP ${res.status}: ${errText}`);
          attempt++;
          continue;
        }

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          throw new Error(`Magpie chatCompletionStream failed (${res.status}): ${errText}`);
        }

        const selectedPool =
          res.headers.get('x-magpie-selected-pool') ??
          (isFallbackAttempt ? tierConfig.fallbackPool : tierConfig.primaryPool);
        const selectedModel =
          res.headers.get('x-magpie-selected-model') ?? targetModel;
        const headerFailover = res.headers.get('x-magpie-failover') === 'true';

        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const jsonBody = (await res.json()) as ChatCompletionResponse;
          const firstContent = jsonBody.choices?.[0]?.message?.content;
          if (firstContent && req.onToken) {
            req.onToken(firstContent);
          }
          return {
            ...jsonBody,
            selectedPool: jsonBody.selectedPool ?? selectedPool,
            selectedModel: jsonBody.selectedModel ?? selectedModel,
            failoverUsed: failoverUsed || headerFailover || Boolean(jsonBody.failoverUsed),
          };
        }

        const rawText = await res.text();
        return this.parseSseTranscript(
          rawText,
          selectedPool,
          selectedModel,
          failoverUsed || headerFailover,
          req.onToken
        );
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        attempt++;
        if (attempt > this.maxRetries) {
          break;
        }
      }
    }

    throw lastError ?? new Error('Magpie chatCompletionStream failed after retries');
  }

  private parseSseTranscript(
    rawSse: string,
    selectedPool: string,
    selectedModel: string,
    failoverUsed: boolean,
    onToken?: (delta: string) => void
  ): ChatCompletionResponse {
    let responseId = `chatcmpl-${Date.now()}`;
    let created = Math.floor(Date.now() / 1000);
    let model = selectedModel;
    let finishReason: string | null = 'stop';
    let contentAccumulator = '';
    const toolCallMap = new Map<number, ChatCompletionToolCall>();

    const lines = rawSse.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const dataStr = trimmed.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') continue;

      try {
        const chunk = JSON.parse(dataStr);
        if (chunk.id) responseId = chunk.id;
        if (chunk.created) created = chunk.created;
        if (chunk.model) model = chunk.model;

        const choice = chunk.choices?.[0];
        if (!choice) continue;

        if (choice.finish_reason) {
          finishReason = choice.finish_reason;
        }

        const delta = choice.delta ?? choice.message ?? {};
        if (typeof delta.content === 'string' && delta.content.length > 0) {
          contentAccumulator += delta.content;
          onToken?.(delta.content);
        }

        if (Array.isArray(delta.tool_calls)) {
          for (let i = 0; i < delta.tool_calls.length; i++) {
            const tcDelta = delta.tool_calls[i];
            const idx = typeof tcDelta.index === 'number' ? tcDelta.index : i;
            let existing = toolCallMap.get(idx);
            if (!existing) {
              existing = {
                id: tcDelta.id || `call_${idx}_${Date.now()}`,
                type: 'function',
                function: {
                  name: tcDelta.function?.name || '',
                  arguments: tcDelta.function?.arguments || '',
                },
              };
              toolCallMap.set(idx, existing);
            } else {
              if (tcDelta.id) existing.id = tcDelta.id;
              if (tcDelta.function?.name) {
                existing.function.name += tcDelta.function.name;
              }
              if (tcDelta.function?.arguments) {
                existing.function.arguments += tcDelta.function.arguments;
              }
            }
          }
        }
      } catch {
        // Ignore malformed SSE comment or non-JSON frame
      }
    }

    const toolCalls = Array.from(toolCallMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map((entry) => entry[1]);

    const message: ChatCompletionMessage = {
      role: 'assistant',
      content: contentAccumulator.length > 0 ? contentAccumulator : toolCalls.length > 0 ? null : '',
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    };

    if (toolCalls.length > 0 && finishReason === 'stop') {
      finishReason = 'tool_calls';
    }

    return {
      id: responseId,
      object: 'chat.completion',
      created,
      model,
      choices: [
        {
          index: 0,
          message,
          finish_reason: finishReason,
        },
      ],
      selectedPool,
      selectedModel: model,
      failoverUsed,
    };
  }

  /**
   * Requests 384-dimensional embeddings from Magpie (`POST /v1/embeddings`).
   * Throws `MagpieEmbeddingError` on HTTP 503 or network error so `dsh-plugin-infinite-memory`
   * immediately falls back to the local ONNX `bge-small-zh-v1.5` engine.
   */
  public async createEmbedding(
    input: string | string[],
    model = 'text-embedding-3-small'
  ): Promise<number[][]> {
    let res: Response;
    try {
      res = await fetch(`${this.v1Url}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer magpie-agent-company',
        },
        body: JSON.stringify({ model, input }),
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (err) {
      throw new MagpieEmbeddingError(
        `Magpie embedding request network failure: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new MagpieEmbeddingError(
        `Magpie embedding endpoint returned HTTP ${res.status}: ${errText}`,
        res.status
      );
    }

    const body = (await res.json()) as {
      data?: Array<{ index: number; embedding: number[] }>;
    };

    if (!body.data || !Array.isArray(body.data) || body.data.length === 0) {
      throw new MagpieEmbeddingError('Magpie embedding response contained empty data array');
    }

    return body.data
      .sort((a, b) => a.index - b.index)
      .map((item) => item.embedding);
  }

  public async getQuotas(): Promise<MagpieQuotaState> {
    const res = await fetch(`${this.v1Url}/magpie/quotas`, {
      method: 'GET',
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Magpie getQuotas failed with HTTP ${res.status}`);
    }
    const state = (await res.json()) as MagpieQuotaState;
    this.lastQuotaState = state;
    this.ctx.emit('quota:updated', state);
    return state;
  }

  public getCachedQuotas(): MagpieQuotaState {
    if (this.lastQuotaState) {
      return this.lastQuotaState;
    }
    return {
      pools: [
        {
          id: 'pool-free-codebuddy',
          name: 'CodeBuddy',
          tier: 'free',
          remainingPercent: 82,
          status: 'active',
          models: ['codebuddy-deepseek-v3', 'codebuddy-claude'],
        },
        {
          id: 'pool-main-deepseek',
          name: 'DeepSeek V3 / R1',
          tier: 'main',
          remainingPercent: 100,
          status: 'standby',
          models: ['deepseek-reasoner', 'deepseek-chat'],
        },
        {
          id: 'pool-main-claude',
          name: 'Claude 3.7 / Kimi',
          tier: 'main',
          remainingPercent: 96,
          status: 'standby',
          models: ['claude-3-7-sonnet', 'kimi-k2'],
        },
      ],
      activePool: 'pool-free-codebuddy',
      fallbackCount: 0,
      totalCalls: 0,
    };
  }

  public async simulateQuota(input: MagpieSimulateInput): Promise<MagpieQuotaState> {
    const res = await fetch(`${this.v1Url}/magpie/quotas/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Magpie simulateQuota failed with HTTP ${res.status}`);
    }
    const state = (await res.json()) as MagpieQuotaState;
    this.lastQuotaState = state;
    this.ctx.emit('quota:updated', state);
    return state;
  }

  public async getRoute(sessionId: string): Promise<MagpieRouteInfo> {
    const res = await fetch(
      `${this.v1Url}/magpie/route?session=${encodeURIComponent(sessionId)}`,
      {
        method: 'GET',
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      }
    );
    if (!res.ok) {
      throw new Error(`Magpie getRoute failed with HTTP ${res.status}`);
    }
    return (await res.json()) as MagpieRouteInfo;
  }
}

export const MagpiePlugin: ObjectPlugin<MagpiePluginConfig> = {
  name: 'dsh-plugin-magpie',
  apply(ctx: Context, config: MagpiePluginConfig) {
    new MagpieService(ctx, config);
  },
};

export default MagpiePlugin;
