import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runWorkerReactLoop } from '../src/plugins/worker-pool/react-loop.js';
import { parseAssignments } from '../src/plugins/router/index.js';
import type { ChatCompletionResponse } from '../src/types.js';

function tc(name: string, args: any, id = 'c' + Math.random()) {
  return { id, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } };
}
function reply(tool_calls?: any[], content: string | null = null): ChatCompletionResponse {
  return { id: 'x', object: 'chat.completion', created: 0, model: 'fake', choices: [{ index: 0, message: { role: 'assistant', content, tool_calls }, finish_reason: tool_calls ? 'tool_calls' : 'stop' }] };
}
const worker: any = { id: 'emp-backend', name: '后端', role: '后端工程师', modelTier: 'fast', personaPrompt: '' };

function makeGuard(root: string, run?: (cmd: string) => any) {
  return {
    enforcePathLock(_root: string, target: string) {
      const abs = path.resolve(root, target);
      if (abs !== root && !abs.startsWith(root + path.sep)) {
        const e: any = new Error('sandbox escape: ' + target);
        e.name = 'SandboxEscapeError';
        throw e;
      }
      return abs;
    },
    async executeGuardedCommand(cmd: string) {
      return run ? run(cmd) : { executed: true, rejected: false, timedOut: false, command: cmd, exitCode: 0, stdout: 'ok', stderr: '' };
    },
  } as any;
}
function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'react-')); }

describe('worker ReAct loop', () => {
  it('writes files from model tool calls, runs tests, and finishes', async () => {
    const root = tmp();
    const script = [
      reply([tc('write_file', { path: 'src/add.js', content: 'export const add=(a,b)=>a+b' })]),
      reply([tc('run_command', { command: 'npm test' })]),
      reply([tc('finish', { summary: '实现了 add' })]),
    ];
    let i = 0;
    const r = await runWorkerReactLoop({ worker, goal: 'g', ticketId: 't', batchId: 'b', worktreePath: root, maxLoops: 10, guardGate: makeGuard(root), chat: async () => script[i++] });
    expect(r.finished).toBe(true);
    expect(r.summary).toBe('实现了 add');
    expect(r.filesWritten).toEqual(['src/add.js']);
    expect(r.testStatus).toBe('pass');
    expect(fs.readFileSync(path.join(root, 'src/add.js'), 'utf8')).toContain('a+b');
  });

  it('reports failing tests and blocks sandbox escapes', async () => {
    const root = tmp();
    const script = [
      reply([tc('write_file', { path: '../../evil.txt', content: 'x' })]),
    ];
    let i = 0;
    const r = await runWorkerReactLoop({ worker, goal: 'g', ticketId: 't', batchId: 'b', worktreePath: root, maxLoops: 10, guardGate: makeGuard(root), chat: async () => script[i++] });
    expect(r.intercepted).toBe(true);
    expect(r.filesWritten).toEqual([]);

    const root2 = tmp();
    const s2 = [reply([tc('run_command', { command: 'npm test' })]), reply([tc('finish', { summary: 'done' })])];
    let j = 0;
    const r2 = await runWorkerReactLoop({ worker, goal: 'g', ticketId: 't', batchId: 'b', worktreePath: root2, maxLoops: 10, guardGate: makeGuard(root2, (cmd) => ({ executed: true, rejected: false, timedOut: false, command: cmd, exitCode: 1, stdout: '', stderr: 'fail' })), chat: async () => s2[j++] });
    expect(r2.testStatus).toBe('fail');
  });

  it('surfaces model errors and loop exhaustion instead of faking success', async () => {
    const root = tmp();
    const e = await runWorkerReactLoop({ worker, goal: 'g', ticketId: 't', batchId: 'b', worktreePath: root, maxLoops: 3, guardGate: makeGuard(root), chat: async () => { throw new Error('brain offline'); } });
    expect(e.finished).toBe(false);
    expect(e.error).toContain('brain offline');

    const l = await runWorkerReactLoop({ worker, goal: 'g', ticketId: 't', batchId: 'b', worktreePath: root, maxLoops: 2, guardGate: makeGuard(root), chat: async () => reply([tc('list_dir', {})]) });
    expect(l.finished).toBe(false);
    expect(l.loops).toBe(2);
  });
});

describe('parseAssignments', () => {
  const ids = ['emp-backend', 'emp-frontend'];
  it('parses valid JSON (even wrapped in prose/code fences), drops unknown and duplicate workers', () => {
    const txt = '好的\n```json\n{"assignments":[{"workerId":"emp-backend","goal":"写接口"},{"workerId":"emp-ghost","goal":"x"},{"workerId":"emp-backend","goal":"dup"},{"workerId":"emp-frontend","goal":"写页面"}]}\n```';
    expect(parseAssignments(txt, ids)).toEqual([{ workerId: 'emp-backend', goal: '写接口' }, { workerId: 'emp-frontend', goal: '写页面' }]);
  });
  it('returns [] on garbage', () => {
    expect(parseAssignments('canned reply', ids)).toEqual([]);
    expect(parseAssignments('{bad json}', ids)).toEqual([]);
  });
});
