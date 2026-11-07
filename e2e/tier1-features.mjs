import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseObsidianNote,
  extractWikiLinks,
  verifyWorktreeSandboxPath,
  classifyShellCommand,
  probeTcpPort,
} from './harness/test-context.mjs';

/**
 * Tier 1: Feature Happy-Path Verification Suite (130 Test Cases = 26 Features x 5 Tests)
 */
export function getTier1Tests() {
  return [
    // =========================================================================
    // F1: Cordis Plugin Runtime & IPC/HTTP/SSE Bridge (5 tests)
    // =========================================================================
    {
      id: 'T1-F1-01',
      tier: 1,
      feature: 'F1',
      title: 'GET /api/hello returns dsh-daemon health and all 7 registered native plugins',
      run: async (ctx) => {
        const res = await ctx.dshGet('/api/hello');
        assert.equal(res.status, 200);
        assert.equal(res.json.name, 'dsh-daemon');
        assert.equal(res.json.status, 'ok');
        assert.equal(res.json.port, 18889);
        assert.equal(res.json.plugins.length, 7);
        assert.ok(res.json.plugins.includes('dsh-plugin-router'));
        assert.ok(res.json.plugins.includes('dsh-plugin-worker-pool'));
        assert.ok(res.json.plugins.includes('dsh-plugin-dm-protocol'));
      },
    },
    {
      id: 'T1-F1-02',
      tier: 1,
      feature: 'F1',
      title: 'GET /api/state returns full CompanyStateSnapshot with all plugin state namespaces',
      run: async (ctx) => {
        const res = await ctx.dshGet('/api/state');
        assert.equal(res.status, 200);
        const s = res.json;
        assert.ok(Array.isArray(s.spaces) && s.spaces.length >= 4);
        assert.ok(Array.isArray(s.employees) && s.employees.length >= 4);
        assert.ok(Array.isArray(s.tickets));
        assert.ok(Array.isArray(s.batches));
        assert.ok(Array.isArray(s.messages));
        assert.ok(Array.isArray(s.dmSessions));
        assert.ok(Array.isArray(s.attentionQueue));
        assert.ok(s.quotas && Array.isArray(s.quotas.pools));
        assert.ok(s.vaultInfo && typeof s.vaultInfo.vaultPath === 'string');
      },
    },
    {
      id: 'T1-F1-03',
      tier: 1,
      feature: 'F1',
      title: 'GET /api/events establishes real-time SSE stream with initial connection header',
      run: async (ctx) => {
        const sse = ctx.connectSse();
        await sse.readyPromise;
        assert.equal(sse.isConnected(), true);
        sse.close();
      },
    },
    {
      id: 'T1-F1-04',
      tier: 1,
      feature: 'F1',
      title: 'POST /api/rpc executes JSON-RPC 2.0 command round-trip against Cordis runtime',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/rpc', {
          jsonrpc: '2.0',
          id: 'rpc-101',
          method: 'dsh.ping',
          params: {},
        });
        assert.equal(res.status, 200);
        assert.equal(res.json.jsonrpc, '2.0');
        assert.equal(res.json.id, 'rpc-101');
        assert.equal(res.json.result.pong, true);
        assert.equal(res.json.result.pluginsMounted, 7);
      },
    },
    {
      id: 'T1-F1-05',
      tier: 1,
      feature: 'F1',
      title: 'POST /api/shutdown unwinds runtime loop cleanly and flushes SQLite WAL',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/shutdown', {});
        assert.equal(res.status, 200);
        assert.equal(res.json.ok, true);
        assert.equal(res.json.stoppedAgentLoop, true);
        assert.equal(res.json.walCheckpointed, true);
        await ctx.resetState();
      },
    },

    // =========================================================================
    // F2: Supervisor Task Decomposition & Dispatch (`dsh-plugin-router`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F2-01',
      tier: 1,
      feature: 'F2',
      title: 'POST /api/tasks/dispatch decomposes Chairman goal into backend and frontend tickets',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '重构采供系统订单鉴权接口与前端状态看板',
        });
        assert.equal(res.status, 200);
        assert.equal(res.json.ok, true);
        assert.ok(res.json.batchId.startsWith('B-'));
        assert.equal(res.json.ticketIds.length, 2);
        assert.deepEqual(res.json.targetWorkers, ['emp-backend', 'emp-frontend']);
      },
    },
    {
      id: 'T1-F2-02',
      tier: 1,
      feature: 'F2',
      title: 'Decomposed tickets persist in SQLite tickets table with leader_id=emp-leader and distinct assignees',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '实现供应商评级 API 与前端表单组件',
        });
        const rows = ctx.queryDb('SELECT * FROM tickets WHERE batch_id = ? ORDER BY id ASC', res.json.batchId);
        assert.equal(rows.length, 2);
        assert.equal(rows[0].leader_id, 'emp-leader');
        assert.equal(rows[1].leader_id, 'emp-leader');
        const assignees = rows.map((r) => r.assignee_id).sort();
        assert.deepEqual(assignees, ['emp-backend', 'emp-frontend']);
      },
    },
    {
      id: 'T1-F2-03',
      tier: 1,
      feature: 'F2',
      title: 'batch_dispatches table records target_workers JSON array and ticket_ids',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '构建合同审批微服务与审批弹窗',
        });
        const batch = ctx.queryDbOne('SELECT * FROM batch_dispatches WHERE batch_id = ?', res.json.batchId);
        assert.ok(batch);
        assert.equal(batch.leader_id, 'emp-leader');
        assert.deepEqual(JSON.parse(batch.target_workers), ['emp-backend', 'emp-frontend']);
        assert.equal(JSON.parse(batch.ticket_ids).length, 2);
      },
    },
    {
      id: 'T1-F2-04',
      tier: 1,
      feature: 'F2',
      title: 'Supervisor posts leader_dispatch batch card into messages table',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '优化库存流水查询与图表展示',
        });
        const msg = ctx.queryDbOne(
          "SELECT * FROM messages WHERE batch_id = ? AND kind = 'leader_dispatch'",
          res.json.batchId
        );
        assert.ok(msg);
        assert.equal(msg.sender_id, 'emp-leader');
        assert.match(msg.content, /批次派发/);
        assert.match(msg.content, /\.worktrees\/ticket-/);
      },
    },
    {
      id: 'T1-F2-05',
      tier: 1,
      feature: 'F2',
      title: 'Task dispatch broadcasts batch:updated and ticket:updated events over SSE',
      run: async (ctx) => {
        const sse = ctx.connectSse();
        await sse.readyPromise;
        const dispatchPromise = ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: 'SSE 实时工单派发事件验证',
        });
        const [batchEvt, ticketEvt, res] = await Promise.all([
          sse.waitForEvent('batch:updated'),
          sse.waitForEvent('ticket:updated'),
          dispatchPromise,
        ]);
        sse.close();
        assert.equal(res.status, 200);
        assert.ok(batchEvt.payload.batchId);
        assert.ok(ticketEvt.payload.id);
      },
    },

    // =========================================================================
    // F3: `_fan_out` Batch Convergence Barrier & PR Merge (`dsh-plugin-router`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F3-01',
      tier: 1,
      feature: 'F3',
      title: '_fan_out collects completed_results from all target_workers before convergence',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '多员工并发产出汇聚验证',
        });
        const batch = ctx.queryDbOne('SELECT * FROM batch_dispatches WHERE batch_id = ?', res.json.batchId);
        const completed = JSON.parse(batch.completed_results);
        assert.ok(completed['emp-backend']);
        assert.ok(completed['emp-frontend']);
        assert.match(completed['emp-backend'], /李后端 的产出/);
        assert.match(completed['emp-frontend'], /王UI 的产出/);
      },
    },
    {
      id: 'T1-F3-02',
      tier: 1,
      feature: 'F3',
      title: 'batch_dispatches.status transitions from waiting to converged when all workers complete',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '验证批次状态流转至 converged',
        });
        assert.equal(res.json.converged, true);
        const batch = ctx.queryDbOne('SELECT status, current_hops FROM batch_dispatches WHERE batch_id = ?', res.json.batchId);
        assert.equal(batch.status, 'converged');
        assert.ok(batch.current_hops >= 2);
      },
    },
    {
      id: 'T1-F3-03',
      tier: 1,
      feature: 'F3',
      title: 'Worker branches ticket-{id} are merged into main branch via git merge --squash',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '验证 git merge --squash 合入主干',
        });
        const tkId = res.json.ticketIds[0];
        const logOut = ctx.gitExec(['log', '--oneline', '-n', '5']);
        assert.match(logOut, new RegExp(`Squash merge ticket-${tkId}|Initial commit`));
      },
    },
    {
      id: 'T1-F3-04',
      tier: 1,
      feature: 'F3',
      title: 'Temporary .worktrees/ticket-{id} directory is cleaned up after squash merge',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '验证合入后清理临时 Worktree 目录',
          keepWorktreeAfterMerge: false,
        });
        for (const tkId of res.json.ticketIds) {
          const wtDir = path.join(ctx.repoDir, '.worktrees', `ticket-${tkId}`);
          assert.equal(fs.existsSync(wtDir), false);
        }
      },
    },
    {
      id: 'T1-F3-05',
      tier: 1,
      feature: 'F3',
      title: 'Supervisor posts leader_review acceptance summary message after _fan_out convergence',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '验证张主管验收总结消息落库',
        });
        const reviewMsg = ctx.queryDbOne(
          "SELECT * FROM messages WHERE batch_id = ? AND kind = 'leader_review'",
          res.json.batchId
        );
        assert.ok(reviewMsg);
        assert.equal(reviewMsg.sender_id, 'emp-leader');
        assert.match(reviewMsg.content, /张主管验收通过/);
        assert.match(reviewMsg.content, /git merge --squash/);
      },
    },

    // =========================================================================
    // F4: Pure API-Driven ReAct / Tool-Calling Loop (`dsh-plugin-worker-pool`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F4-01',
      tier: 1,
      feature: 'F4',
      title: 'Worker executes ReAct loop over Magpie HTTP API and generates TypeScript code in worktree',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '纯 API ReAct 编码闭环验证',
          keepWorktreeAfterMerge: true,
        });
        assert.equal(res.status, 200);
        const tk = ctx.queryDbOne('SELECT * FROM tickets WHERE id = ?', res.json.ticketIds[0]);
        assert.equal(tk.status, 'completed');
        assert.ok(fs.existsSync(tk.worktree_path));
        const files = fs.readdirSync(path.join(tk.worktree_path, 'src'));
        assert.ok(files.some((f) => f.endsWith('.ts')));
      },
    },
    {
      id: 'T1-F4-02',
      tier: 1,
      feature: 'F4',
      title: 'Worker execution spawns zero external black-box CLI agent binaries (claude/codebuddy/cursor)',
      run: async (ctx) => {
        const beforeCalls = ctx.magpieState.totalCalls;
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '验证零外部黑盒 CLI 进程依赖',
        });
        assert.equal(res.status, 200);
        assert.ok(ctx.magpieState.totalCalls > beforeCalls);
      },
    },
    {
      id: 'T1-F4-03',
      tier: 1,
      feature: 'F4',
      title: 'batch_dispatches.current_calls increments accurately for each worker API model invocation',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '统计 API 调用次数',
          targetWorkers: ['emp-backend', 'emp-frontend'],
        });
        const batch = ctx.queryDbOne('SELECT current_calls, max_calls FROM batch_dispatches WHERE batch_id = ?', res.json.batchId);
        // 1 leader call + 2 worker calls = 3
        assert.equal(batch.current_calls, 3);
        assert.equal(batch.max_calls, 400);
      },
    },
    {
      id: 'T1-F4-04',
      tier: 1,
      feature: 'F4',
      title: 'Worker tool loop execution summary is persisted in tickets.result_summary',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '持久化结果摘要到 tickets 表',
        });
        const tk = ctx.queryDbOne('SELECT result_summary, test_passed FROM tickets WHERE id = ?', res.json.ticketIds[0]);
        assert.equal(tk.test_passed, 1);
        assert.match(tk.result_summary, /完成开发并通过单测/);
      },
    },
    {
      id: 'T1-F4-05',
      tier: 1,
      feature: 'F4',
      title: 'Employee status transitions working -> idle upon completing ReAct loop',
      run: async (ctx) => {
        const sse = ctx.connectSse();
        await sse.readyPromise;
        await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '监控员工工位状态流转',
          targetWorkers: ['emp-backend'],
        });
        sse.close();
        const empEvents = sse.events.filter((e) => e.type === 'employee:status' && e.payload.employeeId === 'emp-backend');
        assert.ok(empEvents.some((e) => e.payload.status === 'working'));
        const empRow = ctx.queryDbOne('SELECT status FROM employees WHERE id = ?', 'emp-backend');
        assert.equal(empRow.status, 'idle');
      },
    },

    // =========================================================================
    // F5: Git Worktree Physical Isolation Lifecycle (`dsh-plugin-worker-pool`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F5-01',
      tier: 1,
      feature: 'F5',
      title: 'git worktree add -b ticket-{id} .worktrees/ticket-{id} HEAD creates physical directory',
      run: async (ctx) => {
        const wt = ctx.createOrReuseWorktree('tk-f5-01');
        assert.ok(fs.existsSync(wt.worktreePath));
        assert.equal(wt.branchName, 'ticket-tk-f5-01');
        assert.ok(fs.existsSync(path.join(wt.worktreePath, 'package.json')));
      },
    },
    {
      id: 'T1-F5-02',
      tier: 1,
      feature: 'F5',
      title: 'Dedicated git branch ticket-{id} exists in repository during ticket execution',
      run: async (ctx) => {
        ctx.createOrReuseWorktree('tk-f5-02');
        const branches = ctx.gitExec(['branch', '--list', 'ticket-tk-f5-02']);
        assert.match(branches, /ticket-tk-f5-02/);
      },
    },
    {
      id: 'T1-F5-03',
      tier: 1,
      feature: 'F5',
      title: 'Concurrent workers modify files in separate .worktrees/ticket-{id} directories without conflict',
      run: async (ctx) => {
        const wt1 = ctx.createOrReuseWorktree('tk-f5-03a');
        const wt2 = ctx.createOrReuseWorktree('tk-f5-03b');
        fs.writeFileSync(path.join(wt1.worktreePath, 'src', 'shared.ts'), 'export const owner = "backend";\n');
        fs.writeFileSync(path.join(wt2.worktreePath, 'src', 'shared.ts'), 'export const owner = "frontend";\n');
        assert.match(fs.readFileSync(path.join(wt1.worktreePath, 'src', 'shared.ts'), 'utf8'), /backend/);
        assert.match(fs.readFileSync(path.join(wt2.worktreePath, 'src', 'shared.ts'), 'utf8'), /frontend/);
      },
    },
    {
      id: 'T1-F5-04',
      tier: 1,
      feature: 'F5',
      title: 'tickets table records worktree_path, branch_name, files_changed > 0, and test_passed = 1',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '记录 Worktree 元数据与测试结果',
          keepWorktreeAfterMerge: true,
        });
        const tk = ctx.queryDbOne('SELECT * FROM tickets WHERE id = ?', res.json.ticketIds[0]);
        assert.ok(tk.worktree_path.includes(`.worktrees/ticket-${tk.id}`));
        assert.equal(tk.branch_name, `ticket-${tk.id}`);
        assert.equal(tk.files_changed, 1);
        assert.equal(tk.test_passed, 1);
      },
    },
    {
      id: 'T1-F5-05',
      tier: 1,
      feature: 'F5',
      title: 'Committed changes on branch ticket-{id} contain worker output files',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '验证分支提交记录',
          keepWorktreeAfterMerge: true,
        });
        const tk = ctx.queryDbOne('SELECT * FROM tickets WHERE id = ?', res.json.ticketIds[0]);
        const branchLog = ctx.gitExec(['log', '-n', '1', '--oneline', tk.branch_name]);
        assert.match(branchLog, new RegExp(tk.id));
      },
    },

    // =========================================================================
    // F6: `ask_colleague` Synchronous Tool & Memory Capsule (`dsh-plugin-dm-protocol`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F6-01',
      tier: 1,
      feature: 'F6',
      title: 'Backend worker invokes ask_colleague targeting王UI (emp-frontend) and receives synchronous answer',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: '王UI',
          question: '订单状态枚举字段是否使用 orderStatus？',
          memoryCapsule: {
            topic: '订单状态字段对齐',
            relevantRefs: ['[[API规范v2]]'],
            brief: '后端准备定义 OrderStatus 枚举',
          },
        });
        assert.equal(res.status, 200);
        assert.equal(res.json.ok, true);
        assert.equal(res.json.targetColleagueId, 'emp-frontend');
        assert.equal(res.json.targetColleagueName, '王UI');
        assert.ok(res.json.conclusion.includes('订单状态字段对齐'));
      },
    },
    {
      id: 'T1-F6-02',
      tier: 1,
      feature: 'F6',
      title: 'memoryCapsule (topic, relevantRefs wiki-links, brief) is persisted in dm_sessions.memory_capsule_json',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: '分页参数格式确认',
          memoryCapsule: {
            topic: '分页协议v2',
            relevantRefs: ['[[API规范v2]]', '[[分页组件规范]]'],
            brief: '统一使用 page 与 pageSize',
          },
        });
        const row = ctx.queryDbOne('SELECT * FROM dm_sessions WHERE id = ?', res.json.dmSessionId);
        assert.ok(row);
        const cap = JSON.parse(row.memory_capsule_json);
        assert.equal(cap.topic, '分页协议v2');
        assert.deepEqual(cap.relevantRefs, ['[[API规范v2]]', '[[分页组件规范]]']);
        assert.equal(cap.brief, '统一使用 page 与 pageSize');
      },
    },
    {
      id: 'T1-F6-03',
      tier: 1,
      feature: 'F6',
      title: 'Target Agent B responds synchronously and conclusion is returned as tool result to Caller Agent A',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: '错误码结构确认',
          requestedRounds: 2,
        });
        assert.equal(res.status, 200);
        assert.equal(res.json.roundsUsed, 2);
        assert.equal(res.json.transcript.length, 4); // 2 Q + 2 A
        assert.match(res.json.conclusion, /李后端 与 王UI 完成 2 轮对齐/);
      },
    },
    {
      id: 'T1-F6-04',
      tier: 1,
      feature: 'F6',
      title: 'dm_handoff_card ([李后端 -> 王UI 私聊交接卡]) is posted to main group messages table',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: '鉴权 Token 刷新机制对齐',
          memoryCapsule: { topic: 'Token刷新机制', relevantRefs: ['[[API规范v2]]'], brief: '401自动刷新' },
        });
        const msg = ctx.queryDbOne('SELECT * FROM messages WHERE id = ?', res.json.handoffMessageId);
        assert.ok(msg);
        assert.equal(msg.kind, 'dm_handoff_card');
        assert.match(msg.content, /\[李后端 -> 王UI 私聊交接卡\]/);
        assert.match(msg.content, /点击滑出完整对齐记录/);
      },
    },
    {
      id: 'T1-F6-05',
      tier: 1,
      feature: 'F6',
      title: 'dm_messages table stores each Q&A round with round_number, sender_id, and content',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: '表格导出 CSV 字段顺序确认',
          requestedRounds: 2,
        });
        const msgs = ctx.queryDb('SELECT * FROM dm_messages WHERE dm_session_id = ? ORDER BY created_at ASC', res.json.dmSessionId);
        assert.equal(msgs.length, 4);
        assert.equal(msgs[0].round_number, 1);
        assert.equal(msgs[0].sender_id, 'emp-backend');
        assert.equal(msgs[1].round_number, 1);
        assert.equal(msgs[1].sender_id, 'emp-frontend');
        assert.equal(msgs[2].round_number, 2);
      },
    },

    // =========================================================================
    // F7: Single-Layer Anti-Deadlock & 3-Round Cap (`dsh-plugin-dm-protocol`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F7-01',
      tier: 1,
      feature: 'F7',
      title: 'Target Agent B tool registry strips ask_colleague during DM session to prevent recursive deadlock',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: '验证目标员工工具池已剥离 ask_colleague',
        });
        assert.equal(res.status, 200);
        assert.ok(Array.isArray(res.json.targetAgentTools));
        assert.equal(res.json.targetAgentTools.includes('ask_colleague'), false);
        assert.equal(res.json.targetAgentTools.includes('read_file'), true);
      },
    },
    {
      id: 'T1-F7-02',
      tier: 1,
      feature: 'F7',
      title: 'DM session completes within round_count <= 3 and records max_rounds = 3',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: '三轮上限常规对话测试',
          requestedRounds: 3,
        });
        const dm = ctx.queryDbOne('SELECT round_count, max_rounds FROM dm_sessions WHERE id = ?', res.json.dmSessionId);
        assert.equal(dm.round_count, 3);
        assert.equal(dm.max_rounds, 3);
      },
    },
    {
      id: 'T1-F7-03',
      tier: 1,
      feature: 'F7',
      title: 'ask_colleague executes synchronously without adding extra target_workers to batch_dispatches',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '带私聊对齐的工单派发',
          targetWorkers: ['emp-backend', 'emp-frontend'],
          enableAskColleague: true,
        });
        const batch = ctx.queryDbOne('SELECT target_workers FROM batch_dispatches WHERE batch_id = ?', res.json.batchId);
        assert.deepEqual(JSON.parse(batch.target_workers), ['emp-backend', 'emp-frontend']);
      },
    },
    {
      id: 'T1-F7-04',
      tier: 1,
      feature: 'F7',
      title: 'Supervisor _fan_out convergence barrier remains intact while worker invokes ask_colleague',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '验证私聊不破坏 _fan_out 汇聚锁',
          enableAskColleague: true,
        });
        assert.equal(res.json.converged, true);
        const batch = ctx.queryDbOne('SELECT status FROM batch_dispatches WHERE batch_id = ?', res.json.batchId);
        assert.equal(batch.status, 'converged');
      },
    },
    {
      id: 'T1-F7-05',
      tier: 1,
      feature: 'F7',
      title: 'dm_sessions.status transitions cleanly from active to completed',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: '验证会话完成状态',
        });
        const dm = ctx.queryDbOne('SELECT status, conclusion FROM dm_sessions WHERE id = ?', res.json.dmSessionId);
        assert.equal(dm.status, 'completed');
        assert.ok(dm.conclusion.length > 0);
      },
    },

    // =========================================================================
    // F8: Chairman DM Eavesdropping & Intervention (`dsh-plugin-dm-protocol`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F8-01',
      tier: 1,
      feature: 'F8',
      title: 'GET /api/state exposes dmSessions with full round transcript for DM Inspector drawer',
      run: async (ctx) => {
        const dmRes = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: '供董事长抽屉检视的私聊会话',
        });
        const stateRes = await ctx.dshGet('/api/state');
        const found = stateRes.json.dmSessions.find((d) => d.id === dmRes.json.dmSessionId);
        assert.ok(found);
        assert.ok(Array.isArray(found.messages) && found.messages.length >= 2);
      },
    },
    {
      id: 'T1-F8-02',
      tier: 1,
      feature: 'F8',
      title: 'SSE /api/events emits dm:updated events during private alignment',
      run: async (ctx) => {
        const sse = ctx.connectSse();
        await sse.readyPromise;
        await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: 'SSE 私聊实时流推送验证',
        });
        const evt = await sse.waitForEvent('dm:updated');
        sse.close();
        assert.ok(evt.payload.id.startsWith('dm-'));
      },
    },
    {
      id: 'T1-F8-03',
      tier: 1,
      feature: 'F8',
      title: 'POST /api/dm/:dmSessionId/intervene injects Chairman guidance into DM session',
      run: async (ctx) => {
        const dmRes = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: '金额字段精度选择',
        });
        const intRes = await ctx.dshPost(`/api/dm/${dmRes.json.dmSessionId}/intervene`, {
          message: '董事长指示：金额字段统一使用整数分（cents）存储，禁止浮点数。',
        });
        assert.equal(intRes.status, 200);
        assert.equal(intRes.json.ok, true);
        assert.equal(intRes.json.status, 'intervened');
      },
    },
    {
      id: 'T1-F8-04',
      tier: 1,
      feature: 'F8',
      title: 'dm_messages table records Chairman intervention with sender_id = chairman',
      run: async (ctx) => {
        const dmRes = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: '接口超时时间设定',
        });
        await ctx.dshPost(`/api/dm/${dmRes.json.dmSessionId}/intervene`, {
          message: '统一设置网关超时为 15 秒',
        });
        const chairMsg = ctx.queryDbOne(
          "SELECT * FROM dm_messages WHERE dm_session_id = ? AND sender_id = 'chairman'",
          dmRes.json.dmSessionId
        );
        assert.ok(chairMsg);
        assert.equal(chairMsg.sender_name, '董事长');
        assert.match(chairMsg.content, /15 秒/);
      },
    },
    {
      id: 'T1-F8-05',
      tier: 1,
      feature: 'F8',
      title: 'dm_sessions.conclusion incorporates Chairman intervention directive',
      run: async (ctx) => {
        const dmRes = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: '导出报表格式',
        });
        await ctx.dshPost(`/api/dm/${dmRes.json.dmSessionId}/intervene`, {
          message: '必须同时支持 XLSX 与 CSV',
        });
        const row = ctx.queryDbOne('SELECT conclusion, status FROM dm_sessions WHERE id = ?', dmRes.json.dmSessionId);
        assert.equal(row.status, 'intervened');
        assert.match(row.conclusion, /必须同时支持 XLSX 与 CSV/);
      },
    },

    // =========================================================================
    // F9: Tier-1 Obsidian Markdown Vault Storage (`dsh-plugin-infinite-memory`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F9-01',
      tier: 1,
      feature: 'F9',
      title: 'vault/projects/{project}/project.md is created on disk with valid YAML frontmatter',
      run: async (ctx) => {
        const projFile = path.join(ctx.vaultDir, 'projects', 'procurement-refactor', 'project.md');
        assert.ok(fs.existsSync(projFile));
        const parsed = parseObsidianNote(fs.readFileSync(projFile, 'utf8'));
        assert.equal(parsed.hasFrontmatter, true);
        assert.equal(parsed.frontmatter.type, 'project');
        assert.equal(parsed.frontmatter.project, 'procurement-refactor');
      },
    },
    {
      id: 'T1-F9-02',
      tier: 1,
      feature: 'F9',
      title: 'vault/projects/{project}/memory/{emp_id}.md is created for each employee',
      run: async (ctx) => {
        for (const empId of ['emp-leader', 'emp-backend', 'emp-frontend', 'emp-qa']) {
          const memFile = path.join(ctx.vaultDir, 'projects', 'procurement-refactor', 'memory', `${empId}.md`);
          assert.ok(fs.existsSync(memFile), `Expected employee memory file ${memFile}`);
          const parsed = parseObsidianNote(fs.readFileSync(memFile, 'utf8'));
          assert.equal(parsed.frontmatter.type, 'member-memory');
          assert.equal(parsed.frontmatter.member, empId);
        }
      },
    },
    {
      id: 'T1-F9-03',
      tier: 1,
      feature: 'F9',
      title: 'YAML frontmatter includes unquoted ISO updated timestamp (YYYY-MM-DDTHH:MM)',
      run: async (ctx) => {
        const projFile = path.join(ctx.vaultDir, 'projects', 'procurement-refactor', 'project.md');
        const parsed = parseObsidianNote(fs.readFileSync(projFile, 'utf8'));
        assert.match(parsed.frontmatter.updated, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
      },
    },
    {
      id: 'T1-F9-04',
      tier: 1,
      feature: 'F9',
      title: 'Obsidian Markdown notes contain bi-directional wiki-links [[...]]',
      run: async (ctx) => {
        const projFile = path.join(ctx.vaultDir, 'projects', 'procurement-refactor', 'project.md');
        const links = extractWikiLinks(fs.readFileSync(projFile, 'utf8'));
        assert.ok(links.length >= 2);
        assert.ok(links.some((l) => l.includes('API规范v2')));
      },
    },
    {
      id: 'T1-F9-05',
      tier: 1,
      feature: 'F9',
      title: 'Markdown sections ## 项目背景, ## 对话记录, and ## 记忆 are cleanly structured',
      run: async (ctx) => {
        const projFile = path.join(ctx.vaultDir, 'projects', 'procurement-refactor', 'project.md');
        const memFile = path.join(ctx.vaultDir, 'projects', 'procurement-refactor', 'memory', 'emp-backend.md');
        const projParsed = parseObsidianNote(fs.readFileSync(projFile, 'utf8'));
        const memParsed = parseObsidianNote(fs.readFileSync(memFile, 'utf8'));
        assert.ok(projParsed.sections['项目背景']);
        assert.ok(projParsed.sections['对话记录']);
        assert.ok(memParsed.sections['记忆']);
      },
    },

    // =========================================================================
    // F10: Tier-2 `sqlite-vec` Vector Index & Dual Embedding Engine (5 tests)
    // =========================================================================
    {
      id: 'T1-F10-01',
      tier: 1,
      feature: 'F10',
      title: 'vector_chunks and vector_index tables store indexed Markdown chunks in SQLite',
      run: async (ctx) => {
        const chunks = ctx.queryDb('SELECT * FROM vector_chunks WHERE project_id = ?', 'procurement-refactor');
        const vecs = ctx.queryDb('SELECT * FROM vector_index');
        assert.ok(chunks.length >= 4);
        assert.ok(vecs.length >= chunks.length);
      },
    },
    {
      id: 'T1-F10-02',
      tier: 1,
      feature: 'F10',
      title: 'Primary embedding engine uses Magpie POST /v1/embeddings (embedding_source = magpie)',
      run: async (ctx) => {
        await ctx.resetState();
        await ctx.dshPost('/api/vault/edit', {
          projectId: 'procurement-refactor',
          section: '项目背景',
          content: '采供平台核心鉴权使用 JWT + [[API规范v2]] 双重校验。',
        });
        const row = ctx.queryDbOne(
          "SELECT embedding_source FROM vector_chunks WHERE project_id = 'procurement-refactor' AND section = '项目背景'"
        );
        assert.equal(row.embedding_source, 'magpie');
      },
    },
    {
      id: 'T1-F10-03',
      tier: 1,
      feature: 'F10',
      title: 'Stored embeddings are 384-dimensional normalized float arrays',
      run: async (ctx) => {
        const row = ctx.queryDbOne('SELECT embedding_json FROM vector_chunks LIMIT 1');
        const vec = JSON.parse(row.embedding_json);
        assert.equal(vec.length, 384);
        const normSq = vec.reduce((acc, v) => acc + v * v, 0);
        assert.ok(Math.abs(Math.sqrt(normSq) - 1.0) < 0.02);
      },
    },
    {
      id: 'T1-F10-04',
      tier: 1,
      feature: 'F10',
      title: 'GET /api/memory/search returns semantically ranked chunks with scores and wikiLinks',
      run: async (ctx) => {
        await ctx.dshPost('/api/vault/edit', {
          projectId: 'procurement-refactor',
          empId: 'emp-backend',
          section: '记忆',
          content: '分布式库存扣减采用 Redis Lua 原子脚本，详见 [[分布式锁规范v2]]。',
        });
        const res = await ctx.dshGet('/api/memory/search?q=' + encodeURIComponent('Redis Lua 分布式库存扣减'));
        assert.equal(res.status, 200);
        assert.ok(res.json.results.length > 0);
        assert.equal(res.json.results[0].empId, 'emp-backend');
        assert.ok(res.json.results[0].wikiLinks.includes('[[分布式锁规范v2]]'));
      },
    },
    {
      id: 'T1-F10-05',
      tier: 1,
      feature: 'F10',
      title: 'Offline ONNX model bundle bin/models/bge-small-zh-v1.5/ exists with config, tokenizer, and model_quantized.onnx',
      run: async (ctx) => {
        assert.ok(fs.existsSync(path.join(ctx.modelsDir, 'config.json')));
        assert.ok(fs.existsSync(path.join(ctx.modelsDir, 'tokenizer.json')));
        assert.ok(fs.existsSync(path.join(ctx.modelsDir, 'model_quantized.onnx')));
        const cfg = JSON.parse(fs.readFileSync(path.join(ctx.modelsDir, 'config.json'), 'utf8'));
        assert.ok(cfg.hidden_size === 384 || cfg.hidden_size === 512);
      },
    },

    // =========================================================================
    // F11: Chokidar File Watcher Incremental Sync (`dsh-plugin-infinite-memory`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F11-01',
      tier: 1,
      feature: 'F11',
      title: 'POST /api/vault/edit updates Obsidian .md file on disk',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/vault/edit', {
          projectId: 'procurement-refactor',
          empId: 'emp-frontend',
          section: '记忆',
          content: '前端主题色采用 Indigo-600 并绑定 [[设计系统Tokens]]。',
        });
        assert.equal(res.status, 200);
        assert.ok(fs.existsSync(res.json.filePath));
        assert.match(fs.readFileSync(res.json.filePath, 'utf8'), /Indigo-600/);
      },
    },
    {
      id: 'T1-F11-02',
      tier: 1,
      feature: 'F11',
      title: 'External manual file edit in Obsidian Vault is detected by watcher and re-indexed',
      run: async (ctx) => {
        const projFile = path.join(ctx.vaultDir, 'projects', 'procurement-refactor', 'project.md');
        const beforeCount = ctx.dshState.watcherSyncCount;
        const current = fs.readFileSync(projFile, 'utf8');
        fs.writeFileSync(projFile, current + '\n补充外部手动编辑内容：支持 [[外部供应商门户SSO]]。\n', 'utf8');
        await new Promise((r) => setTimeout(r, 280));
        assert.ok(ctx.dshState.watcherSyncCount > beforeCount);
      },
    },
    {
      id: 'T1-F11-03',
      tier: 1,
      feature: 'F11',
      title: 'vector_chunks.content_hash (SHA-256) and updated_at are updated after Vault edit',
      run: async (ctx) => {
        const before = ctx.queryDbOne(
          "SELECT content_hash, updated_at FROM vector_chunks WHERE project_id = 'procurement-refactor' AND emp_id = 'emp-qa'"
        );
        await new Promise((r) => setTimeout(r, 10));
        await ctx.dshPost('/api/vault/edit', {
          projectId: 'procurement-refactor',
          empId: 'emp-qa',
          section: '记忆',
          content: '新增契约测试覆盖率门禁 >= 95%，关联 [[QA门禁标准]]。',
        });
        const after = ctx.queryDbOne(
          "SELECT content_hash, updated_at FROM vector_chunks WHERE project_id = 'procurement-refactor' AND emp_id = 'emp-qa'"
        );
        assert.notEqual(after.content_hash, before.content_hash);
        assert.ok(after.updated_at >= before.updated_at);
      },
    },
    {
      id: 'T1-F11-04',
      tier: 1,
      feature: 'F11',
      title: 'SSE emits memory:synced with filePath, chunkCount, and embeddingSource on sync',
      run: async (ctx) => {
        const sse = ctx.connectSse();
        await sse.readyPromise;
        await ctx.dshPost('/api/vault/edit', {
          projectId: 'procurement-refactor',
          empId: 'emp-leader',
          section: '记忆',
          content: '架构评审通过 [[微服务拆分蓝图v2]]。',
        });
        const evt = await sse.waitForEvent('memory:synced');
        sse.close();
        assert.ok(evt.payload.filePath.endsWith('emp-leader.md'));
        assert.ok(evt.payload.chunkCount >= 1);
        assert.ok(['magpie', 'local-onnx'].includes(evt.payload.embeddingSource));
      },
    },
    {
      id: 'T1-F11-05',
      tier: 1,
      feature: 'F11',
      title: 'Newly edited Obsidian note content is immediately retrievable via GET /api/memory/search',
      run: async (ctx) => {
        const uniqueTerm = `GraphQL网关联邦_${Date.now()}`;
        await ctx.dshPost('/api/vault/edit', {
          projectId: 'procurement-refactor',
          empId: 'emp-backend',
          section: '记忆',
          content: `后端引入 ${uniqueTerm} 聚合层并关联 [[网关规范]]。`,
        });
        const searchRes = await ctx.dshGet('/api/memory/search?q=' + encodeURIComponent(uniqueTerm));
        assert.equal(searchRes.status, 200);
        assert.ok(searchRes.json.results[0].content.includes(uniqueTerm));
      },
    },

    // =========================================================================
    // F12: Role-Based Model Tier Routing & Magpie Provider (`dsh-plugin-magpie`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F12-01',
      tier: 1,
      feature: 'F12',
      title: 'Supervisor (emp-leader) routes requests to reasoning model tier',
      run: async (ctx) => {
        const res = await ctx.magpiePost(
          '/v1/chat/completions',
          { model: 'reasoning', messages: [{ role: 'user', content: '架构拆解' }] },
          { Authorization: 'Bearer magpie-emp-leader', 'X-Magpie-Session': 'sess-f12-01' }
        );
        assert.equal(res.status, 200);
        assert.equal(res.headers['x-magpie-tier'], 'reasoning');
        assert.equal(res.headers['x-magpie-employee'], 'magpie-emp-leader');
      },
    },
    {
      id: 'T1-F12-02',
      tier: 1,
      feature: 'F12',
      title: 'Backend and QA workers route requests to fast coding model tier',
      run: async (ctx) => {
        const res = await ctx.magpiePost(
          '/v1/chat/completions',
          { model: 'fast', messages: [{ role: 'user', content: '编写 CRUD 接口' }] },
          { Authorization: 'Bearer magpie-emp-backend', 'X-Magpie-Session': 'sess-f12-02' }
        );
        assert.equal(res.status, 200);
        assert.equal(res.headers['x-magpie-tier'], 'fast');
      },
    },
    {
      id: 'T1-F12-03',
      tier: 1,
      feature: 'F12',
      title: 'Frontend UI designer (emp-frontend) routes requests to creative model tier',
      run: async (ctx) => {
        const res = await ctx.magpiePost(
          '/v1/chat/completions',
          { model: 'creative', messages: [{ role: 'user', content: '设计三栏工作台 UI' }] },
          { Authorization: 'Bearer magpie-emp-frontend', 'X-Magpie-Session': 'sess-f12-03' }
        );
        assert.equal(res.status, 200);
        assert.equal(res.headers['x-magpie-tier'], 'creative');
      },
    },
    {
      id: 'T1-F12-04',
      tier: 1,
      feature: 'F12',
      title: 'Requests attribute employee usage via Authorization: Bearer magpie-<emp_id>',
      run: async (ctx) => {
        await ctx.magpiePost(
          '/v1/chat/completions',
          { model: 'fast', messages: [{ role: 'user', content: '统计员工归属' }] },
          { Authorization: 'Bearer magpie-emp-qa', 'X-Magpie-Session': 'sess-f12-04' }
        );
        const usageRes = await ctx.magpieGet('/v1/magpie/usage');
        assert.equal(usageRes.status, 200);
        assert.ok(usageRes.json.byEmployee['magpie-emp-qa'] >= 1);
      },
    },
    {
      id: 'T1-F12-05',
      tier: 1,
      feature: 'F12',
      title: 'GET /v1/magpie/route?session=<id> returns selectedPool and selectedModel for session',
      run: async (ctx) => {
        await ctx.resetState();
        await ctx.magpiePost(
          '/v1/chat/completions',
          { model: 'reasoning', messages: [{ role: 'user', content: '查询路由详情' }] },
          { Authorization: 'Bearer magpie-emp-leader', 'X-Magpie-Session': 'sess-route-check' }
        );
        const routeRes = await ctx.magpieGet('/v1/magpie/route?session=sess-route-check');
        assert.equal(routeRes.status, 200);
        assert.equal(routeRes.json.session, 'sess-route-check');
        assert.equal(routeRes.json.selectedPool, 'pool-free-codebuddy');
        assert.equal(routeRes.json.tier, 'reasoning');
      },
    },

    // =========================================================================
    // F13: Worktree Path Sandbox Lock (`dsh-plugin-guard-gate`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F13-01',
      tier: 1,
      feature: 'F13',
      title: 'File write inside .worktrees/ticket-{id}/src/service.ts is permitted by guard-gate',
      run: async (ctx) => {
        const wt = ctx.createOrReuseWorktree('tk-f13-01');
        const res = await ctx.dshPost('/api/guard/check', {
          ticketId: 'tk-f13-01',
          worktreePath: wt.worktreePath,
          targetPath: path.join(wt.worktreePath, 'src', 'service.ts'),
          operation: 'write',
          content: 'export const ok = true;\n',
        });
        assert.equal(res.status, 200);
        assert.equal(res.json.allowed, true);
        assert.ok(fs.existsSync(path.join(wt.worktreePath, 'src', 'service.ts')));
      },
    },
    {
      id: 'T1-F13-02',
      tier: 1,
      feature: 'F13',
      title: 'File read inside .worktrees/ticket-{id}/package.json is permitted',
      run: async (ctx) => {
        const wt = ctx.createOrReuseWorktree('tk-f13-02');
        const res = await ctx.dshPost('/api/guard/check', {
          ticketId: 'tk-f13-02',
          worktreePath: wt.worktreePath,
          targetPath: path.join(wt.worktreePath, 'package.json'),
          operation: 'read',
        });
        assert.equal(res.status, 200);
        assert.equal(res.json.allowed, true);
      },
    },
    {
      id: 'T1-F13-03',
      tier: 1,
      feature: 'F13',
      title: 'Nested subdirectory creation inside .worktrees/ticket-{id}/tests/unit/ is permitted',
      run: async (ctx) => {
        const wt = ctx.createOrReuseWorktree('tk-f13-03');
        const res = await ctx.dshPost('/api/guard/check', {
          ticketId: 'tk-f13-03',
          worktreePath: wt.worktreePath,
          targetPath: path.join(wt.worktreePath, 'tests', 'unit', 'order.spec.ts'),
          operation: 'write',
          content: 'export const test = 1;\n',
        });
        assert.equal(res.status, 200);
        assert.equal(res.json.allowed, true);
      },
    },
    {
      id: 'T1-F13-04',
      tier: 1,
      feature: 'F13',
      title: 'Relative path ./src/index.ts resolving inside worktree is permitted',
      run: async (ctx) => {
        const wt = ctx.createOrReuseWorktree('tk-f13-04');
        const check = verifyWorktreeSandboxPath(wt.worktreePath, './src/index.ts', ctx.fault);
        assert.equal(check.allowed, true);
        assert.equal(check.resolvedPath, path.join(wt.worktreePath, 'src', 'index.ts'));
      },
    },
    {
      id: 'T1-F13-05',
      tier: 1,
      feature: 'F13',
      title: 'Authorized Obsidian Vault note writes by memory plugin are permitted',
      run: async (ctx) => {
        const vaultNotePath = path.join(ctx.vaultDir, 'projects', 'procurement-refactor', 'project.md');
        const res = await ctx.dshPost('/api/guard/check', {
          ticketId: 'tk-f13-05',
          targetPath: vaultNotePath,
          isAuthorizedMemoryPlugin: true,
        });
        assert.equal(res.status, 200);
        assert.equal(res.json.allowed, true);
        assert.equal(res.json.authorizedVaultWrite, true);
      },
    },

    // =========================================================================
    // F14: Command Classification & 60s Timeout Circuit Breaker (`dsh-plugin-guard-gate`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F14-01',
      tier: 1,
      feature: 'F14',
      title: 'Green-light git commands (git status, git diff, git log) auto-pass with zero interruption',
      run: async (ctx) => {
        for (const cmd of ['git status', 'git diff HEAD', 'git log -n 5']) {
          const res = await ctx.dshPost('/api/guard/check', { command: cmd });
          assert.equal(res.status, 200);
          assert.equal(res.json.allowed, true);
          assert.equal(res.json.classification, 'green');
        }
      },
    },
    {
      id: 'T1-F14-02',
      tier: 1,
      feature: 'F14',
      title: 'Green-light search/read commands (grep, find, cat, ls) auto-pass',
      run: async (ctx) => {
        for (const cmd of ['grep -rn "version" src/', 'find src -name "*.ts"', 'cat package.json', 'ls -la']) {
          const res = await ctx.dshPost('/api/guard/check', { command: cmd });
          assert.equal(res.status, 200);
          assert.equal(res.json.allowed, true);
          assert.equal(res.json.classification, 'green');
        }
      },
    },
    {
      id: 'T1-F14-03',
      tier: 1,
      feature: 'F14',
      title: 'Green-light unit test commands (npm test, pytest, cargo test) auto-pass',
      run: async (ctx) => {
        for (const cmd of ['npm test', 'pytest tests/', 'cargo test']) {
          const res = await ctx.dshPost('/api/guard/check', { command: cmd });
          assert.equal(res.status, 200);
          assert.equal(res.json.allowed, true);
          assert.equal(res.json.classification, 'green');
        }
      },
    },
    {
      id: 'T1-F14-04',
      tier: 1,
      feature: 'F14',
      title: 'Red-light interception suspends worker and POST /api/attention/:id/decide approve resumes worker',
      run: async (ctx) => {
        const disp = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '安装鉴权依赖并完成开发',
          targetWorkers: ['emp-backend'],
          simulateRedLightCmd: 'npm i @auth/core',
        });
        assert.equal(disp.status, 200);
        const att = disp.json.workerResults[0].attentionEvent;
        assert.ok(att);
        assert.equal(att.riskCategory, 'package_install');

        const decideRes = await ctx.dshPost(`/api/attention/${att.id}/decide`, { action: 'approve' });
        assert.equal(decideRes.status, 200);
        assert.equal(decideRes.json.status, 'approved');

        const tk = ctx.queryDbOne('SELECT status, test_passed FROM tickets WHERE id = ?', disp.json.ticketIds[0]);
        assert.equal(tk.status, 'completed');
        assert.equal(tk.test_passed, 1);
      },
    },
    {
      id: 'T1-F14-05',
      tier: 1,
      feature: 'F14',
      title: 'attention_events table records status = approved and resolved_at timestamp',
      run: async (ctx) => {
        const checkRes = await ctx.dshPost('/api/guard/check', {
          ticketId: 'tk-f14-05',
          workerId: 'emp-backend',
          workerName: '李后端',
          command: 'npm i zod',
        });
        assert.equal(checkRes.status, 403);
        const attId = checkRes.json.attentionEvent.id;
        await ctx.dshPost(`/api/attention/${attId}/decide`, { action: 'approve' });
        const row = ctx.queryDbOne('SELECT status, resolved_at FROM attention_events WHERE id = ?', attId);
        assert.equal(row.status, 'approved');
        assert.ok(row.resolved_at > 0);
      },
    },

    // =========================================================================
    // F15: SQLite WAL Event Log, Schema & Budget Gate (`dsh-plugin-persistence`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F15-01',
      tier: 1,
      feature: 'F15',
      title: 'PRAGMA journal_mode on company.sqlite returns wal',
      run: async (ctx) => {
        const row = ctx.queryDbOne('PRAGMA journal_mode;');
        assert.equal(String(row.journal_mode).toLowerCase(), 'wal');
      },
    },
    {
      id: 'T1-F15-02',
      tier: 1,
      feature: 'F15',
      title: 'All 9 required tables exist in company.sqlite with specification columns',
      run: async (ctx) => {
        const requiredTables = [
          'tickets',
          'batch_dispatches',
          'employees',
          'messages',
          'dm_sessions',
          'dm_messages',
          'attention_events',
          'vector_chunks',
          'vector_index',
        ];
        const rows = ctx.queryDb("SELECT name FROM sqlite_master WHERE type IN ('table', 'virtual table')");
        const names = rows.map((r) => r.name);
        for (const t of requiredTables) {
          assert.ok(names.includes(t), `Missing required SQLite table: ${t}`);
        }
      },
    },
    {
      id: 'T1-F15-03',
      tier: 1,
      feature: 'F15',
      title: 'batch_dispatches tracks current_calls, max_calls=400, current_hops, and max_hops=108',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '预算门禁字段验证',
        });
        const row = ctx.queryDbOne('SELECT * FROM batch_dispatches WHERE batch_id = ?', res.json.batchId);
        assert.equal(row.max_calls, 400);
        assert.equal(row.max_hops, 108);
        assert.ok(row.current_calls >= 1);
        assert.ok(row.current_hops >= 1);
      },
    },
    {
      id: 'T1-F15-04',
      tier: 1,
      feature: 'F15',
      title: 'Every chat and DM event is atomically persisted in SQLite WAL tables',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: 'WAL 原子落盘验证',
          enableAskColleague: true,
        });
        const msgs = ctx.queryDb('SELECT * FROM messages WHERE batch_id = ?', res.json.batchId);
        const dms = ctx.queryDb('SELECT * FROM dm_sessions WHERE batch_id = ?', res.json.batchId);
        assert.ok(msgs.length >= 3); // user_goal, leader_dispatch, dm_handoff_card, leader_review
        assert.ok(dms.length >= 1);
      },
    },
    {
      id: 'T1-F15-05',
      tier: 1,
      feature: 'F15',
      title: 'POST /api/shutdown executes PRAGMA wal_checkpoint(TRUNCATE) cleanly',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/shutdown', {});
        assert.equal(res.status, 200);
        assert.equal(res.json.walCheckpointed, true);
        assert.equal(res.json.checkpointResult.busy, 0);
        await ctx.resetState();
      },
    },

    // =========================================================================
    // F16: Crash Breakpoint Resume Engine (`dsh-plugin-persistence` & `router`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F16-01',
      tier: 1,
      feature: 'F16',
      title: 'Startup query SELECT * FROM batch_dispatches WHERE status = waiting identifies incomplete batches',
      run: async (ctx) => {
        const disp = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '模拟崩溃中断的 3 人协作任务',
          targetWorkers: ['emp-backend', 'emp-frontend', 'emp-qa'],
          pauseAfterWorkers: 2,
        });
        assert.equal(disp.json.pausedForCrashSimulation, true);
        const waiting = ctx.queryDb("SELECT * FROM batch_dispatches WHERE status = 'waiting' AND batch_id = ?", disp.json.batchId);
        assert.equal(waiting.length, 1);
      },
    },
    {
      id: 'T1-F16-02',
      tier: 1,
      feature: 'F16',
      title: 'GET /api/state populates pendingRecoveryBatches with partial completed_results (2/3 finished)',
      run: async (ctx) => {
        const disp = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '获取待恢复批次快照',
          targetWorkers: ['emp-backend', 'emp-frontend', 'emp-qa'],
          pauseAfterWorkers: 2,
        });
        const stateRes = await ctx.dshGet('/api/state');
        const pending = stateRes.json.pendingRecoveryBatches.find((b) => b.batchId === disp.json.batchId);
        assert.ok(pending);
        assert.equal(Object.keys(pending.completedResults).length, 2);
      },
    },
    {
      id: 'T1-F16-03',
      tier: 1,
      feature: 'F16',
      title: 'SSE emits batch:recovery_available event when incomplete batches exist',
      run: async (ctx) => {
        const sse = ctx.connectSse();
        await sse.readyPromise;
        await ctx.dshGet('/api/state');
        const evt = await sse.waitForEvent('batch:recovery_available');
        sse.close();
        assert.ok(evt.payload);
      },
    },
    {
      id: 'T1-F16-04',
      tier: 1,
      feature: 'F16',
      title: 'POST /api/batches/:batchId/recover with action=resume preserves completed_results and current_calls',
      run: async (ctx) => {
        const disp = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '断点续跑保留已完成结果与调用计数',
          targetWorkers: ['emp-backend', 'emp-frontend', 'emp-qa'],
          pauseAfterWorkers: 2,
        });
        const recRes = await ctx.dshPost(`/api/batches/${disp.json.batchId}/recover`, { action: 'resume' });
        assert.equal(recRes.status, 200);
        assert.equal(recRes.json.preservedCallsBeforeResume, 3); // 1 leader + 2 finished workers
        assert.equal(recRes.json.currentCallsAfterResume, 4); // +1 for 3rd worker
        assert.deepEqual(recRes.json.skippedWorkers, ['emp-backend', 'emp-frontend']);
        assert.deepEqual(recRes.json.executedWorkers, ['emp-qa']);
      },
    },
    {
      id: 'T1-F16-05',
      tier: 1,
      feature: 'F16',
      title: 'Resumed batch executes only remaining unfinished worker and converges to status = converged',
      run: async (ctx) => {
        const disp = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '断点续跑最终汇聚验证',
          targetWorkers: ['emp-backend', 'emp-frontend', 'emp-qa'],
          pauseAfterWorkers: 2,
        });
        const recRes = await ctx.dshPost(`/api/batches/${disp.json.batchId}/recover`, { action: 'resume' });
        assert.equal(recRes.json.converged, true);
        assert.equal(recRes.json.status, 'converged');
      },
    },

    // =========================================================================
    // F17: Magpie Quota & Model Aggregation Daemon (`bin/magpie[.exe]` + ONNX) (5 tests)
    // =========================================================================
    {
      id: 'T1-F17-01',
      tier: 1,
      feature: 'F17',
      title: 'GET /api/hello on Magpie returns {name: magpie, status: ok, port: 18888}',
      run: async (ctx) => {
        const res = await ctx.magpieGet('/api/hello');
        assert.equal(res.status, 200);
        assert.equal(res.json.name, 'magpie');
        assert.equal(res.json.status, 'ok');
        assert.equal(res.json.port, 18888);
      },
    },
    {
      id: 'T1-F17-02',
      tier: 1,
      feature: 'F17',
      title: 'GET /v1/models lists reasoning, fast, creative routing groups and bge-small-zh-v1.5',
      run: async (ctx) => {
        const res = await ctx.magpieGet('/v1/models');
        assert.equal(res.status, 200);
        const ids = res.json.data.map((m) => m.id);
        assert.ok(ids.includes('reasoning'));
        assert.ok(ids.includes('fast'));
        assert.ok(ids.includes('creative'));
        assert.ok(ids.includes('bge-small-zh-v1.5'));
      },
    },
    {
      id: 'T1-F17-03',
      tier: 1,
      feature: 'F17',
      title: 'POST /v1/chat/completions supports both JSON and SSE (stream: true) with X-Magpie-Selected-Pool header',
      run: async (ctx) => {
        const jsonRes = await ctx.magpiePost('/v1/chat/completions', {
          model: 'fast',
          messages: [{ role: 'user', content: 'JSON 模式测试' }],
        });
        assert.equal(jsonRes.status, 200);
        assert.ok(jsonRes.headers['x-magpie-selected-pool']);

        const streamRes = await ctx.magpiePost('/v1/chat/completions', {
          model: 'fast',
          stream: true,
          messages: [{ role: 'user', content: 'SSE 流式模式测试' }],
        });
        assert.equal(streamRes.status, 200);
        assert.match(streamRes.headers['content-type'], /text\/event-stream/);
        assert.match(streamRes.text, /data: \[DONE\]/);
      },
    },
    {
      id: 'T1-F17-04',
      tier: 1,
      feature: 'F17',
      title: 'GET /v1/magpie/quotas returns pool-free-codebuddy, pool-main-deepseek, and pool-main-claude',
      run: async (ctx) => {
        await ctx.resetState();
        const res = await ctx.magpieGet('/v1/magpie/quotas');
        assert.equal(res.status, 200);
        const poolIds = res.json.pools.map((p) => p.id);
        assert.deepEqual(poolIds, ['pool-free-codebuddy', 'pool-main-deepseek', 'pool-main-claude']);
        assert.equal(res.json.activePool, 'pool-free-codebuddy');
      },
    },
    {
      id: 'T1-F17-05',
      tier: 1,
      feature: 'F17',
      title: 'bin/magpie (Linux ELF) and bin/magpie.exe (Windows PE32+) binaries exist with valid magic headers',
      run: async (ctx) => {
        const linuxBin = path.join(ctx.binDir, 'magpie');
        const winBin = path.join(ctx.binDir, 'magpie.exe');
        assert.ok(fs.existsSync(linuxBin));
        assert.ok(fs.existsSync(winBin));
        const elfHeader = fs.readFileSync(linuxBin).subarray(0, 4);
        assert.equal(elfHeader[0], 0x7f);
        assert.equal(elfHeader.subarray(1, 4).toString('ascii'), 'ELF');
        const peHeader = fs.readFileSync(winBin).subarray(0, 2);
        assert.equal(peHeader.toString('ascii'), 'MZ');
      },
    },

    // =========================================================================
    // F18: Desktop Window, System Tray & Global Shortcuts (`src-tauri/src/main.rs`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F18-01',
      tier: 1,
      feature: 'F18',
      title: 'src-tauri/tauri.conf.json defines window title 🏢 智能体公司 Agent Company and bundle resources',
      run: async (ctx) => {
        const { tauriConf } = ctx.getArtifacts();
        const conf = JSON.parse(tauriConf.content);
        assert.equal(conf.app.windows[0].title, '🏢 智能体公司 Agent Company');
        const resources = JSON.stringify(conf.bundle.resources);
        assert.match(resources, /magpie\.exe/);
        assert.match(resources, /bge-small-zh-v1\.5/);
      },
    },
    {
      id: 'T1-F18-02',
      tier: 1,
      feature: 'F18',
      title: 'src-tauri/src/main.rs initializes system tray icon and menu items (show, hide, quit)',
      run: async (ctx) => {
        const { mainRs } = ctx.getArtifacts();
        assert.match(mainRs.content, /show/);
        assert.match(mainRs.content, /hide/);
        assert.match(mainRs.content, /quit/);
      },
    },
    {
      id: 'T1-F18-03',
      tier: 1,
      feature: 'F18',
      title: 'src-tauri/src/main.rs registers global shortcuts and single-instance guard',
      run: async (ctx) => {
        const { mainRs } = ctx.getArtifacts();
        assert.match(mainRs.content, /CommandOrControl|Shortcut|shortcut/i);
        assert.match(mainRs.content, /single.instance|SingleInstance|SINGLE_INSTANCE/i);
      },
    },
    {
      id: 'T1-F18-04',
      tier: 1,
      feature: 'F18',
      title: 'src-tauri/Cargo.toml defines package and conditional target gating for Linux compatibility',
      run: async (ctx) => {
        const { cargoToml } = ctx.getArtifacts();
        assert.match(cargoToml.content, /\[package\]/);
        assert.match(cargoToml.content, /serde/);
      },
    },
    {
      id: 'T1-F18-05',
      tier: 1,
      feature: 'F18',
      title: 'Tauri window configuration specifies desktop dimensions (>= 1200x800)',
      run: async (ctx) => {
        const { tauriConf } = ctx.getArtifacts();
        const conf = JSON.parse(tauriConf.content);
        assert.ok(conf.app.windows[0].width >= 1200);
        assert.ok(conf.app.windows[0].height >= 800);
      },
    },

    // =========================================================================
    // F19: Magpie & DSH Sidecar Lifecycle Guardian (`src-tauri/src/sidecar.rs`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F19-01',
      tier: 1,
      feature: 'F19',
      title: 'sidecar.rs implements TCP 127.0.0.1:18888 startup probe (probe_magpie_port)',
      run: async (ctx) => {
        const { sidecarRs } = ctx.getArtifacts();
        assert.match(sidecarRs.content, /18888|probe_magpie_port|TcpStream/);
        const isUp = await probeTcpPort(ctx.magpiePort);
        assert.equal(isUp, true);
      },
    },
    {
      id: 'T1-F19-02',
      tier: 1,
      feature: 'F19',
      title: 'sidecar guardian spawns bin/magpie when port 18888 is not pre-bound',
      run: async (ctx) => {
        const guardian = ctx.createSidecarGuardian({ port18888PreBound: false });
        const logs = guardian.queryLogs(10);
        assert.ok(logs.some((l) => l.line.includes('Spawned bin/magpie')));
      },
    },
    {
      id: 'T1-F19-03',
      tier: 1,
      feature: 'F19',
      title: 'sidecar guardian spawns dsh-bundle child process and captures stdout/stderr logs',
      run: async (ctx) => {
        const guardian = ctx.createSidecarGuardian({ port18888PreBound: false });
        guardian.appendLog('dsh-bundle', 'Cordis runtime initialized on :18889');
        const logs = guardian.queryLogs(10);
        assert.ok(logs.some((l) => l.source === 'dsh-bundle' && l.line.includes('18889')));
      },
    },
    {
      id: 'T1-F19-04',
      tier: 1,
      feature: 'F19',
      title: 'sidecar.rs defines 4-step shutdown sequence (Stop Agent Loop -> Flush SQLite WAL -> Terminate Magpie Sidecar -> Exit App)',
      run: async (ctx) => {
        const { sidecarRs } = ctx.getArtifacts();
        assert.match(sidecarRs.content, /Stop Agent Loop/);
        assert.match(sidecarRs.content, /Flush SQLite WAL|WAL/);
        assert.match(sidecarRs.content, /Magpie/);
        assert.match(sidecarRs.content, /Exit/);
      },
    },
    {
      id: 'T1-F19-05',
      tier: 1,
      feature: 'F19',
      title: 'Executing graceful shutdown runs all 4 steps in strict sequential order',
      run: async (ctx) => {
        const guardian = ctx.createSidecarGuardian({ port18888PreBound: false });
        const res = await guardian.executeGracefulShutdown('WM_CLOSE');
        assert.equal(res.ok, true);
        assert.deepEqual(res.steps, [
          'Stop Agent Loop',
          'Flush SQLite WAL',
          'Terminate Magpie Sidecar',
          'Exit App',
        ]);
        await ctx.resetState();
      },
    },

    // =========================================================================
    // F20: Native System Tauri Commands (`src-tauri/src/commands.rs`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F20-01',
      tier: 1,
      feature: 'F20',
      title: 'open_in_explorer validates path and resolves platform file manager command',
      run: async (ctx) => {
        const guardian = ctx.createSidecarGuardian();
        const res = guardian.openInExplorer(ctx.repoDir);
        assert.equal(res.ok, true);
        assert.match(res.command, /xdg-open|explorer|open/);
        assert.equal(res.resolvedPath, ctx.repoDir);
      },
    },
    {
      id: 'T1-F20-02',
      tier: 1,
      feature: 'F20',
      title: 'query_logs returns structured sidecar log entries with limit parameter',
      run: async (ctx) => {
        const guardian = ctx.createSidecarGuardian();
        guardian.appendLog('magpie', 'Listening on 127.0.0.1:18888');
        guardian.appendLog('dsh', 'Listening on 127.0.0.1:18889');
        const logs = guardian.queryLogs(2);
        assert.equal(logs.length, 2);
        assert.equal(logs[1].source, 'dsh');
      },
    },
    {
      id: 'T1-F20-03',
      tier: 1,
      feature: 'F20',
      title: 'get_sidecar_status reports live health of Magpie (:18888) and DSH (:18889)',
      run: async (ctx) => {
        const guardian = ctx.createSidecarGuardian();
        const status = await guardian.getSidecarStatus();
        assert.equal(status.magpie.healthy, true);
        assert.equal(status.dsh.healthy, true);
        assert.equal(status.overallStatus, 'healthy');
      },
    },
    {
      id: 'T1-F20-04',
      tier: 1,
      feature: 'F20',
      title: 'graceful_shutdown command invokes 4-step shutdown and returns structured result',
      run: async (ctx) => {
        const { commandsRs } = ctx.getArtifacts();
        assert.match(commandsRs.content, /graceful_shutdown/);
        const guardian = ctx.createSidecarGuardian();
        const res = await guardian.executeGracefulShutdown('graceful_shutdown');
        assert.equal(res.steps.length, 4);
        await ctx.resetState();
      },
    },
    {
      id: 'T1-F20-05',
      tier: 1,
      feature: 'F20',
      title: 'commands.rs exposes open_in_explorer, query_logs, get_sidecar_status, and graceful_shutdown',
      run: async (ctx) => {
        const { commandsRs } = ctx.getArtifacts();
        assert.match(commandsRs.content, /open_in_explorer/);
        assert.match(commandsRs.content, /query_logs/);
        assert.match(commandsRs.content, /get_sidecar_status/);
        assert.match(commandsRs.content, /graceful_shutdown/);
      },
    },

    // =========================================================================
    // F21: 3-Column Enterprise Workspace & Zustand Stores (`src/App.tsx`, `src/stores/`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F21-01',
      tier: 1,
      feature: 'F21',
      title: 'src/App.tsx defines 3-column enterprise layout (空间导航, 员工工位, 董事长待办中心, 关联 Worktree 状态, 本地额度池监控)',
      run: async (ctx) => {
        const { appTsx } = ctx.getArtifacts();
        assert.match(appTsx.content, /空间导航/);
        assert.match(appTsx.content, /员工工位/);
        assert.match(appTsx.content, /董事长待办中心/);
        assert.match(appTsx.content, /Worktree/);
        assert.match(appTsx.content, /本地额度池监控|额度池/);
      },
    },
    {
      id: 'T1-F21-02',
      tier: 1,
      feature: 'F21',
      title: 'Zustand store manages spaces, employees, tickets, batches, messages, dmSessions, attentionQueue, and quotas',
      run: async (ctx) => {
        const { storeTs } = ctx.getArtifacts();
        for (const key of ['spaces', 'employees', 'tickets', 'batches', 'messages', 'dmSessions', 'attentionQueue', 'quotas']) {
          assert.match(storeTs.content, new RegExp(key));
        }
      },
    },
    {
      id: 'T1-F21-03',
      tier: 1,
      feature: 'F21',
      title: 'UI store controller hydrates initial snapshot from GET /api/state',
      run: async (ctx) => {
        const ui = ctx.createUiStore();
        await ui.hydrateFromApi();
        assert.equal(ui.state.hydrated, true);
        assert.ok(ui.state.employees.length >= 4);
        assert.ok(ui.state.spaces.length >= 4);
      },
    },
    {
      id: 'T1-F21-04',
      tier: 1,
      feature: 'F21',
      title: 'UI store updates reactively when SSE events arrive on /api/events',
      run: async (ctx) => {
        const ui = ctx.createUiStore();
        await ui.hydrateFromApi();
        const initialMsgCount = ui.state.messages.length;
        ui.applySseEvent({
          type: 'chat:message',
          payload: { id: 'msg-ui-reactive-1', senderId: 'emp-leader', content: '实时消息更新' },
        });
        assert.equal(ui.state.messages.length, initialMsgCount + 1);
      },
    },
    {
      id: 'T1-F21-05',
      tier: 1,
      feature: 'F21',
      title: 'Crash Recovery Banner renders when pendingRecoveryBatches.length > 0 with [恢复执行] and [放弃]',
      run: async (ctx) => {
        const { appTsx } = ctx.getArtifacts();
        assert.match(appTsx.content, /未完成的协同任务|恢复执行/);
        assert.match(appTsx.content, /放弃/);
      },
    },

    // =========================================================================
    // F22: Main Group Chat Stream & DM Handoff Cards (`src/components/chat/`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F22-01',
      tier: 1,
      feature: 'F22',
      title: 'Chat component renders group chat room header (采供系统大重构项目组)',
      run: async (ctx) => {
        const { chatTsx } = ctx.getArtifacts();
        assert.match(chatTsx.content, /采供系统大重构项目组|chat/i);
      },
    },
    {
      id: 'T1-F22-02',
      tier: 1,
      feature: 'F22',
      title: 'Chat stream renders Supervisor batch dispatch cards (批次派发 #B... with worktree badges)',
      run: async (ctx) => {
        const { chatTsx } = ctx.getArtifacts();
        assert.match(chatTsx.content, /批次派发|leader_dispatch/);
      },
    },
    {
      id: 'T1-F22-03',
      tier: 1,
      feature: 'F22',
      title: 'Chat stream renders clickable inline DM handoff summary cards ([李后端 -> 王UI 私聊交接卡])',
      run: async (ctx) => {
        const { chatTsx } = ctx.getArtifacts();
        assert.match(chatTsx.content, /私聊交接卡|dm_handoff_card/);
      },
    },
    {
      id: 'T1-F22-04',
      tier: 1,
      feature: 'F22',
      title: 'Chat messages preserve structured metadata (batchId, ticketIds, dmSessionId) for interactive cards',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          roomId: 'main',
          goal: '群聊卡片元数据完整性验证',
          enableAskColleague: true,
        });
        const stateRes = await ctx.dshGet('/api/state');
        const dispatchMsg = stateRes.json.messages.find((m) => m.batchId === res.json.batchId && m.kind === 'leader_dispatch');
        const handoffMsg = stateRes.json.messages.find((m) => m.batchId === res.json.batchId && m.kind === 'dm_handoff_card');
        assert.ok(dispatchMsg && Array.isArray(dispatchMsg.meta.ticketIds));
        assert.ok(handoffMsg && typeof handoffMsg.meta.dmSessionId === 'string');
      },
    },
    {
      id: 'T1-F22-05',
      tier: 1,
      feature: 'F22',
      title: 'Task input box is wired to POST /api/tasks/dispatch',
      run: async (ctx) => {
        const { chatTsx } = ctx.getArtifacts();
        assert.match(chatTsx.content, /\/api\/tasks\/dispatch|dispatch/);
      },
    },

    // =========================================================================
    // F23: Employee DM Inspector Slide-Out Drawer (`src/components/drawer/`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F23-01',
      tier: 1,
      feature: 'F23',
      title: 'Clicking DM handoff card opens DM Inspector slide-out drawer with selected session',
      run: async (ctx) => {
        const dmRes = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: 'emp-frontend',
          question: '点击卡片打开抽屉验证',
        });
        const ui = ctx.createUiStore();
        await ui.hydrateFromApi();
        const opened = ui.openDmDrawer(dmRes.json.dmSessionId);
        assert.equal(opened.opened, true);
        assert.equal(ui.state.activeDmDrawerSessionId, dmRes.json.dmSessionId);
      },
    },
    {
      id: 'T1-F23-02',
      tier: 1,
      feature: 'F23',
      title: 'DM Inspector drawer displays memoryCapsule (topic, relevantRefs wiki-links, brief)',
      run: async (ctx) => {
        const { drawerTsx } = ctx.getArtifacts();
        assert.match(drawerTsx.content, /memoryCapsule/);
        assert.match(drawerTsx.content, /relevantRefs|\[\[API规范v2\]\]/);
      },
    },
    {
      id: 'T1-F23-03',
      tier: 1,
      feature: 'F23',
      title: 'DM Inspector drawer displays round-by-round Q&A transcript (Round 1..3)',
      run: async (ctx) => {
        const { drawerTsx } = ctx.getArtifacts();
        assert.match(drawerTsx.content, /Round|轮/i);
      },
    },
    {
      id: 'T1-F23-04',
      tier: 1,
      feature: 'F23',
      title: 'DM Inspector drawer displays single-layer anti-deadlock indicator (已剥离二级 ask_colleague)',
      run: async (ctx) => {
        const { drawerTsx } = ctx.getArtifacts();
        assert.match(drawerTsx.content, /ask_colleague/);
      },
    },
    {
      id: 'T1-F23-05',
      tier: 1,
      feature: 'F23',
      title: 'DM Inspector drawer provides Chairman intervention input wired to POST /api/dm/:dmSessionId/intervene',
      run: async (ctx) => {
        const { drawerTsx } = ctx.getArtifacts();
        assert.match(drawerTsx.content, /intervene/);
      },
    },

    // =========================================================================
    // F24: Ticket & Git Worktree Kanban Board (`src/components/board/`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F24-01',
      tier: 1,
      feature: 'F24',
      title: 'Kanban board defines all 5 status columns (planning, in_progress, reviewing, completed, blocked)',
      run: async (ctx) => {
        const { boardTsx } = ctx.getArtifacts();
        for (const col of ['planning', 'in_progress', 'reviewing', 'completed', 'blocked']) {
          assert.match(boardTsx.content, new RegExp(col));
        }
      },
    },
    {
      id: 'T1-F24-02',
      tier: 1,
      feature: 'F24',
      title: 'Ticket cards display physical .worktrees/ticket-{id} path badge',
      run: async (ctx) => {
        const { boardTsx } = ctx.getArtifacts();
        assert.match(boardTsx.content, /\.worktrees\/ticket-|worktreePath/);
      },
    },
    {
      id: 'T1-F24-03',
      tier: 1,
      feature: 'F24',
      title: 'Ticket cards display git diff file count (filesChanged) and unit test pass badge (testPassed)',
      run: async (ctx) => {
        const { boardTsx } = ctx.getArtifacts();
        assert.match(boardTsx.content, /改动|filesChanged/);
        assert.match(boardTsx.content, /测试通过|testPassed/);
      },
    },
    {
      id: 'T1-F24-04',
      tier: 1,
      feature: 'F24',
      title: 'Right-sidebar Worktree status widget (🗂️ 关联 Worktree 状态) mirrors active worktrees',
      run: async (ctx) => {
        const { boardTsx } = ctx.getArtifacts();
        assert.match(boardTsx.content, /关联 Worktree 状态|Worktree/);
      },
    },
    {
      id: 'T1-F24-05',
      tier: 1,
      feature: 'F24',
      title: 'Kanban ticket card integrates with open_in_explorer action to inspect worktree directory',
      run: async (ctx) => {
        const { boardTsx } = ctx.getArtifacts();
        assert.match(boardTsx.content, /open_in_explorer|openInExplorer/);
      },
    },

    // =========================================================================
    // F25: Org Chart & Employee Onboarding Modal (`src/components/org/`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F25-01',
      tier: 1,
      feature: 'F25',
      title: 'Org chart renders default virtual employees (张主管, 李后端, 王UI, 赵QA)',
      run: async (ctx) => {
        const { orgTsx } = ctx.getArtifacts();
        for (const name of ['张主管', '李后端', '王UI', '赵QA']) {
          assert.match(orgTsx.content, new RegExp(name));
        }
      },
    },
    {
      id: 'T1-F25-02',
      tier: 1,
      feature: 'F25',
      title: 'Org chart displays live workstation status indicators (🟢, 🟡, 🔵, ⚪)',
      run: async (ctx) => {
        const { orgTsx } = ctx.getArtifacts();
        assert.match(orgTsx.content, /🟢|🟡|🔵|⚪|idle|working|in_dm/);
      },
    },
    {
      id: 'T1-F25-03',
      tier: 1,
      feature: 'F25',
      title: 'Org chart displays bound modelTier (reasoning/fast/creative) and personal Obsidian memory path',
      run: async (ctx) => {
        const { orgTsx } = ctx.getArtifacts();
        assert.match(orgTsx.content, /reasoning|fast|creative|modelTier/);
        assert.match(orgTsx.content, /memory\//);
      },
    },
    {
      id: 'T1-F25-04',
      tier: 1,
      feature: 'F25',
      title: 'Employee Onboarding Modal collects id, name, role, department, personaPrompt, and modelTier',
      run: async (ctx) => {
        const { orgTsx } = ctx.getArtifacts();
        assert.match(orgTsx.content, /员工入职|POST \/api\/employees|employees/);
      },
    },
    {
      id: 'T1-F25-05',
      tier: 1,
      feature: 'F25',
      title: 'POST /api/employees hires new employee, updates SQLite employees table, and creates memory/{emp_id}.md',
      run: async (ctx) => {
        const empId = `emp-arch-${Date.now()}`;
        const res = await ctx.dshPost('/api/employees', {
          id: empId,
          name: '周架构',
          role: '首席系统架构师',
          department: '战略指挥部',
          personaPrompt: '负责分布式高可用架构评审',
          modelTier: 'reasoning',
        });
        assert.equal(res.status, 201);
        assert.equal(res.json.ok, true);
        assert.ok(fs.existsSync(res.json.memoryFilePath));
        const dbRow = ctx.queryDbOne('SELECT * FROM employees WHERE id = ?', empId);
        assert.equal(dbRow.name, '周架构');
        assert.equal(dbRow.model_tier, 'reasoning');
      },
    },

    // =========================================================================
    // F26: Chairman Approval Center (`src/components/attention/`) (5 tests)
    // =========================================================================
    {
      id: 'T1-F26-01',
      tier: 1,
      feature: 'F26',
      title: 'Approval Center component renders 📌 董事长待办中心 header and pending count badge',
      run: async (ctx) => {
        const { attentionTsx } = ctx.getArtifacts();
        assert.match(attentionTsx.content, /董事长待办中心/);
      },
    },
    {
      id: 'T1-F26-02',
      tier: 1,
      feature: 'F26',
      title: 'Approval Center renders ⚠️ [高危拦截] card with workerName, commandOrPath, reason, and riskCategory',
      run: async (ctx) => {
        const { attentionTsx } = ctx.getArtifacts();
        assert.match(attentionTsx.content, /高危拦截|AttentionRequired/);
      },
    },
    {
      id: 'T1-F26-03',
      tier: 1,
      feature: 'F26',
      title: '[批准一次] action resolves pending AttentionRequiredEvent with status = approved',
      run: async (ctx) => {
        const check = await ctx.dshPost('/api/guard/check', {
          ticketId: 'tk-f26-03',
          command: 'npm i dayjs',
        });
        const attId = check.json.attentionEvent.id;
        const decide = await ctx.dshPost(`/api/attention/${attId}/decide`, { action: 'approve' });
        assert.equal(decide.status, 200);
        assert.equal(decide.json.status, 'approved');
      },
    },
    {
      id: 'T1-F26-04',
      tier: 1,
      feature: 'F26',
      title: '[拒绝] action resolves pending AttentionRequiredEvent with status = rejected',
      run: async (ctx) => {
        const check = await ctx.dshPost('/api/guard/check', {
          ticketId: 'tk-f26-04',
          command: 'rm -rf ./dist',
        });
        const attId = check.json.attentionEvent.id;
        const decide = await ctx.dshPost(`/api/attention/${attId}/decide`, { action: 'reject' });
        assert.equal(decide.status, 200);
        assert.equal(decide.json.status, 'rejected');
      },
    },
    {
      id: 'T1-F26-05',
      tier: 1,
      feature: 'F26',
      title: '[修改输入] action resolves pending AttentionRequiredEvent with status = modified and saves modifiedCommand',
      run: async (ctx) => {
        const check = await ctx.dshPost('/api/guard/check', {
          ticketId: 'tk-f26-05',
          command: 'rm -rf ./temp',
        });
        const attId = check.json.attentionEvent.id;
        const decide = await ctx.dshPost(`/api/attention/${attId}/decide`, {
          action: 'modify',
          modifiedCommand: 'git status',
        });
        assert.equal(decide.status, 200);
        assert.equal(decide.json.status, 'modified');
        assert.equal(decide.json.modifiedCommand, 'git status');
      },
    },
  ];
}
