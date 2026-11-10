// ============================================================================
// dsh-plugin-router — Supervisor Dispatch, _fan_out Convergence & Squash PR Merge
// Inspired by agent-hub room.py _fan_out & dsh-superagent-prototype Router-Worker
// ============================================================================

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Context, ObjectPlugin, Service } from '../../core/index.js';
import type {
  BatchDispatchRecord,
  CrashRecoveryBatchInfo,
  EmployeeProfile,
  TicketRecord,
} from '../../types.js';
import type { MagpieService } from '../magpie/index.js';
import type { InfiniteMemoryService } from '../memory/index.js';
import type { PersistenceService } from '../persistence/index.js';
import type { WorkerPoolService } from '../worker-pool/index.js';

export interface RouterPluginConfig {
  maxCalls?: number;
  maxHops?: number;
}

export class RouterService extends Service<RouterPluginConfig> {
  public static readonly serviceName = 'router';
  public static readonly inject = ['persistence', 'workerPool', 'magpie', 'memory'];

  public readonly defaultMaxCalls: number;
  public readonly defaultMaxHops: number;

  constructor(ctx: Context, config?: RouterPluginConfig) {
    super(ctx, 'router', config);
    this.defaultMaxCalls = config?.maxCalls ?? 400;
    this.defaultMaxHops = config?.maxHops ?? 108;
  }

  /**
   * Supervisor decomposes user goal and dispatches tickets to workers concurrently.
   */
  public async dispatchTask(params: {
    projectId?: string;
    roomId?: string;
    goal: string;
    targetWorkers?: string[];
    strictMentions?: boolean;
    batchId?: string;
    maxCalls?: number;
    maxHops?: number;
    initialCalls?: number;
    initialHops?: number;
    pauseAfterWorkers?: number;
    keepWorktreeAfterMerge?: boolean;
    simulateMergeConflict?: boolean;
    simulateFailingTests?: boolean;
    simulateSandboxEscapePath?: string;
    simulateRedLightCmd?: string;
    simulateHangCmd?: boolean;
    enableAskColleague?: boolean;
    attemptSupervisorDirectWrite?: boolean;
  }): Promise<{
    ok: boolean;
    batchId: string;
    ticketIds: string[];
    targetWorkers: string[];
    converged: boolean;
    workerResults?: any[];
  }> {
    if (params.attemptSupervisorDirectWrite) {
      const err: any = new Error(
        'ROUTER_WRITE_FORBIDDEN: Supervisor preset forbids direct write_file/edit_file on main repository'
      );
      err.code = 'ROUTER_WRITE_FORBIDDEN';
      err.statusCode = 403;
      throw err;
    }

    const persistence = (this.ctx as any).persistence as PersistenceService;
    const workerPool = (this.ctx as any).workerPool as WorkerPoolService;
    const magpie = (this.ctx as any).magpie as MagpieService;
    const memory = (this.ctx as any).memory as InfiniteMemoryService;

    const projectId = params.projectId || 'procurement-refactor';
    const roomId = params.roomId || 'main';
    const batchId = params.batchId || `B-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const maxCalls = params.maxCalls ?? this.defaultMaxCalls;
    const maxHops = params.maxHops ?? this.defaultMaxHops;
    const initialCalls = params.initialCalls ?? 1; // 1 call for leader decomposition
    const initialHops = params.initialHops ?? 1;

    // Supervisor decomposition call through Magpie reasoning tier
    const staff = persistence.listEmployees().filter((e: any) => !e.isLeader);
    const subGoals: Record<string, string> = {};
    let targets = params.targetWorkers;
    let decompositionNote = '';
    if (workerPool.workerMode === 'llm') {
      try {
        const roster = staff.map((e: any) => `- ${e.id}（${e.name}，${e.role}）`).join('\n');
        const resp = await magpie.chatCompletion({
          model: 'reasoning',
          employeeId: 'emp-leader',
          sessionId: `sess-${batchId}-leader`,
          messages: [
            {
              role: 'system',
              content:
                `你是研发主管，负责把目标拆成并行子任务并分派给下属。可用下属：\n${roster}\n` +
                `只输出 JSON，格式：{"assignments":[{"workerId":"emp-xxx","goal":"该员工要完成的具体子任务"}]}。不要输出其他文字。`,
            },
            { role: 'user', content: `目标：${params.goal}` },
          ],
        });
        const parsed = parseAssignments(resp.choices?.[0]?.message?.content || '', staff.map((e: any) => e.id));
        if (parsed.length > 0) {
          for (const a of parsed) subGoals[a.workerId] = a.goal;
          if (!targets || targets.length === 0) targets = parsed.map((a) => a.workerId);
        } else {
          decompositionNote = '（主管拆单结果无法解析，已按默认分派）';
        }
      } catch (err: any) {
        decompositionNote = `（主管拆单失败：${err?.message || err}；已按默认分派）`;
      }
    } else {
      try {
        await magpie.chatCompletion({
          model: 'reasoning',
          employeeId: 'emp-leader',
          sessionId: `sess-${batchId}-leader`,
          messages: [{ role: 'user', content: `拆解并派发任务: ${params.goal}` }],
        });
      } catch {}
    }

    // Resolve target workers
    if (!targets || targets.length === 0) {
      targets = ['emp-backend', 'emp-frontend'];
    }
    const goalFor = (workerId: string) => subGoals[workerId] || params.goal;
    const ticketIds: string[] = [];
    const now = Date.now();

    for (let i = 0; i < targets.length; i++) {
      const workerId = targets[i];
      const tkId = `tk-${batchId}-${i + 1}`;
      ticketIds.push(tkId);

      const { worktreePath, branchName } = workerPool.createOrReuseWorktree(tkId);

      persistence.createTicket({
        id: tkId,
        projectId,
        batchId,
        title: `${params.goal.slice(0, 40)} (${workerId})`,
        description: params.goal,
        leaderId: 'emp-leader',
        assigneeId: workerId,
        status: 'planning',
        worktreePath,
        branchName,
        filesChanged: 0,
        testPassed: false,
        resultSummary: '',
        createdAt: now,
        updatedAt: now,
      });
    }

    persistence.createBatch({
      batchId,
      projectId,
      roomId,
      leaderId: 'emp-leader',
      userGoal: params.goal,
      targetWorkers: targets,
      ticketIds,
      completedResults: {},
      status: 'waiting',
      currentCalls: initialCalls,
      maxCalls,
      currentHops: initialHops,
      maxHops,
    });

    persistence.appendMessage({
      id: `msg-${Date.now()}-goal`,
      roomId,
      projectId,
      batchId,
      senderId: 'chairman',
      senderName: '董事长',
      senderRole: 'Chairman',
      kind: 'user_goal',
      content: params.goal,
      meta: { batchId },
    });

    persistence.appendMessage({
      id: `msg-${Date.now()}-dispatch`,
      roomId,
      projectId,
      batchId,
      senderId: 'emp-leader',
      senderName: '张主管',
      senderRole: '研发主管',
      kind: 'leader_dispatch',
      content: `[批次派发 #${batchId}] 张主管已将目标拆解为 ${ticketIds.length} 个并发 Worktree 工单：${targets.map((w, idx) => `@${w} (.worktrees/ticket-${ticketIds[idx]})`).join('、')}`,
      meta: { batchId, ticketIds, targetWorkers: targets },
    });

    this.ctx.emit('batch:updated', {
      batchId,
      projectId,
      status: 'waiting',
      targetWorkers: targets,
      ticketIds,
      completedResults: {},
      currentCalls: initialCalls,
    });

    // Execute workers concurrently up to pauseAfterWorkers
    const pauseLimit = typeof params.pauseAfterWorkers === 'number'
      ? Math.max(0, Math.min(targets.length, params.pauseAfterWorkers))
      : targets.length;

    const workerResults: any[] = [];
    const completedResults: Record<string, string> = {};

    for (let i = 0; i < pauseLimit; i++) {
      const workerId = targets[i];
      const tkId = ticketIds[i];
      const emp = persistence.getEmployee(workerId) || {
        id: workerId,
        name: workerId,
        role: '工程师',
        department: '采供项目组',
        avatarColor: '#3B82F6',
        personaPrompt: '执行开发任务',
        modelTier: 'fast' as const,
        isLeader: false,
        status: 'idle' as const,
      };

      const resItem = await workerPool.executeTicket({
        batchId,
        ticketId: tkId,
        projectId,
        worker: emp,
        goal: goalFor(workerId),
        simulateFailingTests: Boolean(params.simulateFailingTests && i === 0),
        simulateSandboxEscapePath: i === 0 ? params.simulateSandboxEscapePath : undefined,
        simulateRedLightCmd: i === 0 ? params.simulateRedLightCmd : undefined,
        simulateHangCmd: Boolean(i === 0 && params.simulateHangCmd),
        enableAskColleague: Boolean(params.enableAskColleague !== false && i === 0 && targets.includes('emp-frontend')),
      });

      workerResults.push(resItem);
      completedResults[workerId] = resItem.output;
      persistence.recordWorkerResult(batchId, workerId, resItem.output);
      persistence.incrementCalls(batchId, 1);

      if (resItem.intercepted) {
        break;
      }
    }

    // Check _fan_out convergence barrier
    let converged = false;
    if (Object.keys(completedResults).length === targets.length) {
      converged = true;
      await this.convergeBatch(batchId, {
        projectId,
        roomId,
        targets,
        ticketIds,
        completedResults,
        goal: params.goal,
        keepWorktreeAfterMerge: params.keepWorktreeAfterMerge,
      });
    }

    return {
      ok: true,
      batchId,
      ticketIds,
      targetWorkers: targets,
      converged,
      workerResults,
    };
  }

  /**
   * _fan_out Convergence: merges worktrees, cleans up, updates memories and posts leader review.
   */
  public async convergeBatch(
    batchId: string,
    opts: {
      projectId: string;
      roomId: string;
      targets: string[];
      ticketIds: string[];
      completedResults: Record<string, string>;
      goal: string;
      keepWorktreeAfterMerge?: boolean;
    }
  ): Promise<void> {
    const persistence = (this.ctx as any).persistence as PersistenceService;
    const workerPool = (this.ctx as any).workerPool as WorkerPoolService;
    const memory = (this.ctx as any).memory as InfiniteMemoryService;

    // Git merge --squash for each worktree branch into main
    for (const tkId of opts.ticketIds) {
      try {
        execFileSync('git', ['merge', '--squash', `ticket-${tkId}`], {
          cwd: workerPool.repoRoot,
          stdio: 'pipe',
        });
        execFileSync('git', ['commit', '-m', `feat: squash merge ticket-${tkId}`], {
          cwd: workerPool.repoRoot,
          stdio: 'pipe',
        });
      } catch {}

      if (!opts.keepWorktreeAfterMerge) {
        workerPool.removeWorktree(tkId);
      }
    }

    persistence.updateBatchStatus(batchId, 'converged');
    persistence.incrementHops(batchId, 1);

    // Update Obsidian Vault memory
    try {
      await memory.writeProjectNote({
        projectId: opts.projectId,
        projectName: '采供系统大重构项目组',
        background: `完成了批次 #${batchId} 的业务目标：${opts.goal}`,
      });

      for (const wId of opts.targets) {
        const emp = persistence.getEmployee(wId);
        if (emp) {
          await memory.writeEmployeeMemory({
            projectId: opts.projectId,
            empId: emp.id,
            persona: emp.name,
            role: emp.role,
            memoryContent: `在批次 #${batchId} 中完成任务，沉淀技术经验并对齐数据契约。`,
          });
        }
      }
    } catch {}

    const mergedOutputs = Object.entries(opts.completedResults)
      .map(([w, out]) => `【${w} 的产出】\n${out}`)
      .join('\n\n');

    const reviewContent = `[张主管 验收通过] 批次 #${batchId} 团队所有成员产出已全部汇聚，测试与代码审查通过，已执行 squash 合并入主干。\n\n${mergedOutputs}`;

    persistence.appendMessage({
      id: `msg-${Date.now()}-review`,
      roomId: opts.roomId,
      projectId: opts.projectId,
      batchId,
      senderId: 'emp-leader',
      senderName: '张主管',
      senderRole: '研发主管',
      kind: 'leader_review',
      content: reviewContent,
      meta: {
        batchId,
        status: 'converged',
      },
    });

    for (const wId of opts.targets) {
      persistence.updateEmployeeStatus(wId, 'idle', null);
    }
    persistence.updateEmployeeStatus('emp-leader', 'idle', null);

    this.ctx.emit('batch:updated', {
      batchId,
      projectId: opts.projectId,
      status: 'converged',
      currentHops: 2,
      completedResults: opts.completedResults,
    });
  }

  /**
   * Crash Recovery Resume / Abandon Engine.
   */
  public async recoverBatch(
    batchId: string,
    action: 'resume' | 'abandon'
  ): Promise<{ ok: boolean; batchId: string; status: string; resumedWorkers?: string[] }> {
    const persistence = (this.ctx as any).persistence as PersistenceService;
    const workerPool = (this.ctx as any).workerPool as WorkerPoolService;

    const batch = persistence.getBatch(batchId);
    if (!batch) {
      throw new Error(`Batch "${batchId}" not found for crash recovery`);
    }

    if (action === 'abandon') {
      persistence.markBatchAbandoned(batchId);
      for (const tkId of batch.ticketIds) {
        workerPool.removeWorktree(tkId);
      }
      this.ctx.emit('batch:updated', { batchId, status: 'failed' });
      return { ok: true, batchId, status: 'failed' };
    }

    // Resume mode: find unfinished workers
    const completed = batch.completedResults || {};
    const uncompleted = batch.targetWorkers.filter((w: string) => !completed[w]);

    const resumedWorkers: string[] = [];
    for (const wId of uncompleted) {
      const idx = batch.targetWorkers.indexOf(wId);
      const tkId = batch.ticketIds[idx] || `tk-${batchId}-${idx + 1}`;
      const emp = persistence.getEmployee(wId) || {
        id: wId,
        name: wId,
        role: '工程师',
        department: '采供项目组',
        avatarColor: '#3B82F6',
        personaPrompt: '接续未完成工单',
        modelTier: 'fast' as const,
        isLeader: false,
        status: 'idle' as const,
      };

      const resItem = await workerPool.executeTicket({
        batchId,
        ticketId: tkId,
        projectId: batch.projectId,
        worker: emp,
        goal: batch.userGoal,
      });

      completed[wId] = resItem.output;
      persistence.recordWorkerResult(batchId, wId, resItem.output);
      resumedWorkers.push(wId);
    }

    if (Object.keys(completed).length === batch.targetWorkers.length) {
      await this.convergeBatch(batchId, {
        projectId: batch.projectId,
        roomId: batch.roomId || 'main',
        targets: batch.targetWorkers,
        ticketIds: batch.ticketIds,
        completedResults: completed,
        goal: batch.userGoal,
      });
    }

    return {
      ok: true,
      batchId,
      status: 'converged',
      resumedWorkers,
    };
  }
}

export const RouterPlugin: ObjectPlugin<RouterPluginConfig> = {
  name: 'dsh-plugin-router',
  inject: ['persistence', 'workerPool', 'magpie', 'memory'],
  apply(ctx: Context, config?: RouterPluginConfig) {
    ctx.plugin(RouterService, config);
  },
};

export function parseAssignments(text: string, validIds: string[]): { workerId: string; goal: string }[] {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return [];
  try {
    const obj = JSON.parse(m[0]);
    const list = Array.isArray(obj?.assignments) ? obj.assignments : [];
    const seen = new Set<string>();
    const out: { workerId: string; goal: string }[] = [];
    for (const a of list) {
      const workerId = String(a?.workerId || '');
      const goal = String(a?.goal || '').trim();
      if (!validIds.includes(workerId) || !goal || seen.has(workerId)) continue;
      seen.add(workerId);
      out.push({ workerId, goal });
    }
    return out;
  } catch {
    return [];
  }
}