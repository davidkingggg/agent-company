// ============================================================================
// Pure-API ReAct tool-calling loop for workers.
// Tools: list_dir / read_file / write_file / run_command / finish.
// All file access is locked to the ticket worktree (guard-gate path lock);
// all commands go through guard-gate (green/red classification + timeout).
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import type {
  ChatCompletionMessage,
  ChatCompletionRequest,
  ChatCompletionResponse,
  ChatCompletionTool,
  EmployeeProfile,
} from '../../types.js';
import type { GuardGateService } from '../guard-gate/index.js';

export type TestStatus = 'pass' | 'fail' | 'none';

export interface ReactLoopParams {
  worker: EmployeeProfile;
  goal: string;
  ticketId: string;
  batchId: string;
  worktreePath: string;
  maxLoops: number;
  guardGate: Pick<GuardGateService, 'enforcePathLock' | 'executeGuardedCommand'>;
  chat: (req: ChatCompletionRequest) => Promise<ChatCompletionResponse>;
  isHalted?: () => boolean;
}

export interface ReactLoopResult {
  summary: string;
  finished: boolean;
  loops: number;
  filesWritten: string[];
  testStatus: TestStatus;
  intercepted: boolean;
  error?: string;
}

const MAX_TOOL_OUTPUT = 4000;

const TOOLS: ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'list_dir',
      description: '列出工作区内某目录的文件（相对路径，默认 .）',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: '读取工作区内的文本文件',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: '在工作区内写入（覆盖）文本文件，自动创建父目录',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' }, content: { type: 'string' } },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: '在工作区运行 shell 命令（受红绿灯审批与超时熔断约束），例如 npm test、git status',
      parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish',
      description: '任务完成时调用，给出简短的产出总结',
      parameters: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] },
    },
  },
];

function clip(s: string): string {
  return s.length > MAX_TOOL_OUTPUT ? s.slice(0, MAX_TOOL_OUTPUT) + `\n...[truncated ${s.length - MAX_TOOL_OUTPUT} chars]` : s;
}

const TEST_CMD = /\b(npm|pnpm|yarn)\s+(run\s+)?test\b|\bvitest\b|\bpytest\b|\bgo\s+test\b|\bcargo\s+test\b/;

export async function runWorkerReactLoop(p: ReactLoopParams): Promise<ReactLoopResult> {
  const filesWritten = new Set<string>();
  let testStatus: TestStatus = 'none';
  let intercepted = false;
  let finishSummary: string | null = null;
  let loops = 0;

  const guardCtx = {
    batchId: p.batchId,
    ticketId: p.ticketId,
    workerId: p.worker.id,
    workerName: p.worker.name,
  };

  const system =
    `你是 ${p.worker.name}（${p.worker.role}）。${p.worker.personaPrompt || ''}\n` +
    `你在独立 git 工作区内完成工单。只能通过提供的工具读写文件、运行命令；路径一律用相对路径。` +
    `完成后必须调用 finish 工具并给出总结。不要编造你没做过的事。`;

  const messages: ChatCompletionMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content: `工单目标：${p.goal}` },
  ];

  async function execTool(name: string, args: any): Promise<string> {
    try {
      if (name === 'list_dir') {
        const abs = p.guardGate.enforcePathLock(p.worktreePath, String(args.path || '.'), { ...guardCtx });
        return fs
          .readdirSync(abs, { withFileTypes: true })
          .filter((e) => e.name !== '.git')
          .map((e) => (e.isDirectory() ? e.name + '/' : e.name))
          .join('\n') || '(empty)';
      }
      if (name === 'read_file') {
        const abs = p.guardGate.enforcePathLock(p.worktreePath, String(args.path), { ...guardCtx });
        return clip(fs.readFileSync(abs, 'utf8'));
      }
      if (name === 'write_file') {
        const abs = p.guardGate.enforcePathLock(p.worktreePath, String(args.path), { ...guardCtx });
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, String(args.content ?? ''), 'utf8');
        filesWritten.add(path.relative(p.worktreePath, abs).replace(/\\/g, '/'));
        return `ok: wrote ${String(args.content ?? '').length} chars to ${args.path}`;
      }
      if (name === 'run_command') {
        const cmd = String(args.command || '');
        const r = await p.guardGate.executeGuardedCommand(cmd, p.worktreePath, { ...guardCtx });
        if (!r.executed) {
          intercepted = true;
          return `命令未执行（${r.rejected ? '被董事长拒绝' : '等待审批/被拦截'}）：${cmd}`;
        }
        if (TEST_CMD.test(cmd)) testStatus = r.exitCode === 0 && !r.timedOut ? 'pass' : 'fail';
        return clip(`exit=${r.exitCode}${r.timedOut ? ' (timeout)' : ''}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      }
      return `unknown tool: ${name}`;
    } catch (err: any) {
      if (err?.name === 'SandboxEscapeError' || /sandbox/i.test(err?.message || '')) intercepted = true;
      return `error: ${err?.message || String(err)}`;
    }
  }

  try {
    while (loops < p.maxLoops && finishSummary === null) {
      if (p.isHalted?.()) return { summary: '预算耗尽，已停止', finished: false, loops, filesWritten: [...filesWritten], testStatus, intercepted, error: 'halted' };
      loops++;
      const resp = await p.chat({
        model: p.worker.modelTier,
        employeeId: p.worker.id,
        sessionId: `worker-${p.ticketId}`,
        messages,
        tools: TOOLS,
      });
      const msg = resp.choices?.[0]?.message;
      if (!msg) throw new Error('empty model response');
      messages.push({ role: 'assistant', content: msg.content ?? null, tool_calls: msg.tool_calls });

      if (!msg.tool_calls || msg.tool_calls.length === 0) {
        // Model answered in prose without tools: treat as final summary only if it did something or said so.
        finishSummary = (msg.content || '').trim() || '(模型未返回内容)';
        break;
      }
      for (const tc of msg.tool_calls) {
        let args: any = {};
        try {
          args = JSON.parse(tc.function.arguments || '{}');
        } catch {
          messages.push({ role: 'tool', tool_call_id: tc.id, content: 'error: invalid JSON arguments' });
          continue;
        }
        if (tc.function.name === 'finish') {
          finishSummary = String(args.summary || '').trim() || '(无总结)';
          messages.push({ role: 'tool', tool_call_id: tc.id, content: 'ok' });
          continue;
        }
        const out = await execTool(tc.function.name, args);
        messages.push({ role: 'tool', tool_call_id: tc.id, content: out });
      }
      if (intercepted) break;
    }
  } catch (err: any) {
    return {
      summary: `执行失败：${err?.message || err}`,
      finished: false,
      loops,
      filesWritten: [...filesWritten],
      testStatus,
      intercepted,
      error: err?.message || String(err),
    };
  }

  return {
    summary: finishSummary ?? `达到最大循环次数 (${p.maxLoops}) 仍未调用 finish`,
    finished: finishSummary !== null,
    loops,
    filesWritten: [...filesWritten],
    testStatus,
    intercepted,
  };
}
