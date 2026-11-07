import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Context } from '../src/core/index.js';
import { PersistencePlugin, PersistenceService } from '../src/plugins/persistence/index.js';

describe('dsh-plugin-persistence (src/plugins/persistence/index.ts)', () => {
  let tmpDir: string;
  let dbPath: string;
  let ctx: Context;
  let persistence: PersistenceService;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-persistence-test-'));
    dbPath = path.join(tmpDir, 'company.sqlite');
    ctx = new Context();
    ctx.plugin(PersistencePlugin, { dbPath });
    await ctx.start();
    persistence = ctx.persistence as PersistenceService;
  });

  afterEach(async () => {
    await ctx.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enables SQLite WAL mode, loads sqlite-vec, creates all 9 tables + vector_index, and seeds 4 employees', () => {
    expect(persistence.getJournalMode()).toBe('wal');

    const tables = persistence.listTables();
    const expectedTables = [
      'attention_events',
      'batch_dispatches',
      'dm_messages',
      'dm_sessions',
      'employees',
      'messages',
      'tickets',
      'vector_chunks',
      'vector_index',
      'wal_events',
    ];
    for (const t of expectedTables) {
      expect(tables).toContain(t);
    }

    const employees = persistence.listEmployees();
    expect(employees).toHaveLength(4);
    expect(employees.map((e) => e.name)).toEqual(['张主管', '李后端', '王UI', '赵QA']);

    const leader = persistence.getEmployee('张主管');
    expect(leader?.id).toBe('emp-leader');
    expect(leader?.isLeader).toBe(true);
    expect(leader?.modelTier).toBe('reasoning');

    const ui = persistence.getEmployee('emp-frontend');
    expect(ui?.name).toBe('王UI');
    expect(ui?.modelTier).toBe('creative');
  });

  it('tracks tickets, _fan_out batch convergence, budget gates (calls/hops), and crash recovery', () => {
    // 1. Create batch B04 with 3 target workers
    const batch = persistence.createBatch({
      batchId: 'B04',
      projectId: 'procurement-refactor',
      roomId: 'main',
      leaderId: 'emp-leader',
      userGoal: '重构采供系统鉴权与前端表单',
      targetWorkers: ['emp-backend', 'emp-frontend', 'emp-qa'],
      ticketIds: ['tk-102', 'tk-103', 'tk-104'],
    });
    expect(batch.status).toBe('waiting');
    expect(batch.currentCalls).toBe(0);
    expect(batch.maxCalls).toBe(400);

    // 2. Create tickets
    const tk102 = persistence.createTicket({
      id: 'tk-102',
      projectId: 'procurement-refactor',
      batchId: 'B04',
      title: '实现 Token 鉴权中间件',
      description: '编写 JWT 与采供 Token 校验逻辑',
      leaderId: 'emp-leader',
      assigneeId: 'emp-backend',
      status: 'in_progress',
      worktreePath: '/repo/.worktrees/ticket-tk-102',
    });
    expect(tk102.branchName).toBe('ticket-tk-102');

    const tk103 = persistence.createTicket({
      id: 'tk-103',
      projectId: 'procurement-refactor',
      batchId: 'B04',
      title: '重构采购表单 UI',
      description: '对接 REST JSON 契约',
      leaderId: 'emp-leader',
      assigneeId: 'emp-frontend',
      status: 'in_progress',
      worktreePath: '/repo/.worktrees/ticket-tk-103',
    });
    expect(tk103.status).toBe('in_progress');

    // 3. Increment calls budget gate
    const callState1 = persistence.incrementCalls('B04', 12);
    expect(callState1).toEqual({
      currentCalls: 12,
      maxCalls: 400,
      exhausted: false,
    });

    const hopState1 = persistence.incrementHops('B04', 2);
    expect(hopState1.currentHops).toBe(3);
    expect(hopState1.exhausted).toBe(false);

    // 4. Record partial worker completion (2 of 3 completed)
    const r1 = persistence.recordWorkerResult('B04', 'emp-backend', '已完成鉴权接口，改动 3 个文件');
    expect(r1.isConverged).toBe(false);
    expect(r1.completedCount).toBe(1);

    const r2 = persistence.recordWorkerResult('B04', 'emp-frontend', '已完成表单组件，单测通过');
    expect(r2.isConverged).toBe(false);
    expect(r2.completedCount).toBe(2);

    // 5. Simulate startup crash recovery check when 2/3 workers have completed
    const recoveryList = persistence.checkCrashRecovery();
    expect(recoveryList).toHaveLength(1);
    expect(recoveryList[0].batch.batchId).toBe('B04');
    expect(recoveryList[0].completedCount).toBe(2);
    expect(recoveryList[0].totalWorkers).toBe(3);
    expect(recoveryList[0].uncompletedWorkers).toEqual(['emp-qa']);
    expect(recoveryList[0].bannerPrompt).toBe(
      '发现未完成的协同任务（已完成 2/3 成员产出），是否无缝接续？'
    );
    expect(recoveryList[0].batch.currentCalls).toBe(12);

    // 6. Complete final worker -> batch converges automatically
    const r3 = persistence.recordWorkerResult('B04', 'emp-qa', '全量集成测试通过');
    expect(r3.isConverged).toBe(true);
    expect(r3.batch.status).toBe('converged');

    // After convergence, checkCrashRecovery() returns empty
    expect(persistence.checkCrashRecovery()).toHaveLength(0);

    // 7. Flush WAL checkpoint cleanly
    const checkpoint = persistence.flushWal();
    expect(checkpoint.busy).toBe(0);
  });

  it('persists group chat messages, 1v1 DM sessions/messages, and abandon batch flow', () => {
    const msg = persistence.appendMessage({
      id: 'msg-1',
      roomId: 'main',
      projectId: 'procurement-refactor',
      batchId: 'B05',
      senderId: 'chairman',
      senderName: '董事长',
      senderRole: 'CEO',
      kind: 'user_goal',
      content: '启动 B05 订单导出模块重构',
    });
    expect(persistence.listMessages('main', 'procurement-refactor')).toHaveLength(1);
    expect(msg.content).toContain('B05');

    const dm = persistence.createDmSession({
      id: 'dm-101',
      batchId: 'B05',
      ticketId: 'tk-201',
      initiatorId: 'emp-backend',
      targetId: 'emp-frontend',
      question: '导出接口返回字段用 camelCase 还是 snake_case？',
      memoryCapsule: {
        topic: '订单导出接口契约',
        relevantRefs: ['[[API规范v2]]'],
        brief: '后端准备输出 REST JSON',
      },
      status: 'active',
    });
    expect(dm.memoryCapsule?.relevantRefs).toEqual(['[[API规范v2]]']);

    persistence.appendDmMessage({
      id: 'dmm-1',
      dmSessionId: 'dm-101',
      roundNumber: 1,
      senderId: 'emp-frontend',
      senderName: '王UI',
      content: '统一使用 camelCase，遵循 [[API规范v2]]。',
    });

    const updatedDm = persistence.updateDmSession('dm-101', {
      roundCount: 1,
      status: 'completed',
      conclusion: '统一采用 camelCase JSON 契约',
    });
    expect(updatedDm?.messages).toHaveLength(1);
    expect(updatedDm?.conclusion).toBe('统一采用 camelCase JSON 契约');

    // Test markBatchAbandoned
    persistence.createBatch({
      batchId: 'B05',
      leaderId: 'emp-leader',
      targetWorkers: ['emp-backend'],
      ticketIds: ['tk-201'],
    });
    persistence.createTicket({
      id: 'tk-201',
      projectId: 'procurement-refactor',
      batchId: 'B05',
      leaderId: 'emp-leader',
      assigneeId: 'emp-backend',
      status: 'in_progress',
      worktreePath: '/repo/.worktrees/ticket-tk-201',
    });

    const abandoned = persistence.markBatchAbandoned('B05');
    expect(abandoned?.status).toBe('failed');
    expect(persistence.getTicket('tk-201')?.status).toBe('blocked');
  });
});
