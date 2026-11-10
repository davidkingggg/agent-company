// ============================================================================
// dsh-plugin-worker-pool — Git Worktree Isolation & Pure API ReAct Tool Loop
// Inspired by dsh-superagent-prototype isolated sessions & OpenMausBot agents
// ============================================================================

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Context, ObjectPlugin, Service } from '../../core/index.js';
import type {
  AskColleagueOutput,
  EmployeeProfile,
  MemoryCapsule,
  TicketRecord,
} from '../../types.js';
import type { DmProtocolService } from '../dm-protocol/index.js';
import type { GuardGateService } from '../guard-gate/index.js';
import type { MagpieService } from '../magpie/index.js';
import type { InfiniteMemoryService } from '../memory/index.js';
import type { PersistenceService } from '../persistence/index.js';
import { runWorkerReactLoop } from './react-loop.js';

export interface WorkerPoolPluginConfig {
  repoRoot?: string;
  maxToolLoops?: number;
  /** 'llm' = real ReAct tool loop via Magpie (default); 'template' = legacy deterministic stub (tests only). */
  workerMode?: 'llm' | 'template';
}

export interface WorkerExecutionResult {
  ticketId: string;
  workerId: string;
  workerName: string;
  output: string;
  worktreePath: string;
  branchName: string;
  filesChanged: number;
  testPassed: boolean;
  intercepted?: boolean;
  haltedByBudget?: boolean;
}

export class WorkerPoolService extends Service<WorkerPoolPluginConfig> {
  public static readonly serviceName = 'workerPool';
  public static readonly inject = ['persistence', 'magpie', 'guardGate', 'dmProtocol', 'memory'];

  public readonly repoRoot: string;
  public readonly maxToolLoops: number;
  public readonly workerMode: 'llm' | 'template';

  constructor(ctx: Context, config?: WorkerPoolPluginConfig) {
    super(ctx, 'workerPool', config);
    this.repoRoot =
      config?.repoRoot ??
      process.env.AGENT_COMPANY_REPO_ROOT ??
      path.join(os.homedir(), '.agent-company', 'workspace', 'repo');
    this.maxToolLoops = config?.maxToolLoops ?? 10;
    this.workerMode = config?.workerMode ?? (process.env.DSH_WORKER_MODE === 'template' ? 'template' : 'llm');
    this.ensureBaseGitRepo();
  }

  public ensureBaseGitRepo(): string {
    fs.mkdirSync(this.repoRoot, { recursive: true });
    const gitDir = path.join(this.repoRoot, '.git');
    if (!fs.existsSync(gitDir)) {
      try {
        execFileSync('git', ['init'], { cwd: this.repoRoot, stdio: 'pipe' });
        execFileSync('git', ['config', 'user.name', 'Agent Company'], { cwd: this.repoRoot });
        execFileSync('git', ['config', 'user.email', 'agent@company.local'], { cwd: this.repoRoot });
        const readmePath = path.join(this.repoRoot, 'README.md');
        fs.writeFileSync(readmePath, '# Project Repository\n\nManaged by Agent Company.\n', 'utf8');
        execFileSync('git', ['add', 'README.md'], { cwd: this.repoRoot });
        execFileSync('git', ['commit', '-m', 'chore: initial repository structure'], { cwd: this.repoRoot });
      } catch (err: any) {
        // Fallback for git commands
      }
    }
    return this.repoRoot;
  }

  public createOrReuseWorktree(ticketId: string): { worktreePath: string; branchName: string } {
    this.ensureBaseGitRepo();
    const worktreeDir = path.join(this.repoRoot, '.worktrees', `ticket-${ticketId}`);
    const branchName = `ticket-${ticketId}`;

    if (!fs.existsSync(worktreeDir)) {
      fs.mkdirSync(path.dirname(worktreeDir), { recursive: true });
      try {
        execFileSync('git', ['worktree', 'add', '-b', branchName, worktreeDir, 'HEAD'], {
          cwd: this.repoRoot,
          stdio: 'pipe',
        });
      } catch {
        // If git worktree fails (e.g. branch exists), fallback to directory copy or checkout
        fs.mkdirSync(worktreeDir, { recursive: true });
        const readme = path.join(worktreeDir, 'README.md');
        if (!fs.existsSync(readme)) {
          fs.writeFileSync(readme, `# Ticket ${ticketId}\nWorktree isolated branch.\n`, 'utf8');
        }
      }
    }

    return { worktreePath: worktreeDir, branchName };
  }

  public removeWorktree(ticketId: string): void {
    const worktreeDir = path.join(this.repoRoot, '.worktrees', `ticket-${ticketId}`);
    try {
      execFileSync('git', ['worktree', 'remove', '--force', worktreeDir], {
        cwd: this.repoRoot,
        stdio: 'pipe',
      });
    } catch {
      try {
        if (fs.existsSync(worktreeDir)) {
          fs.rmSync(worktreeDir, { recursive: true, force: true });
        }
      } catch {}
    }
  }

  /**
   * Executes a worker ticket in pure API tool-calling ReAct loop.
   */
  public async executeTicket(params: {
    batchId: string;
    ticketId: string;
    projectId: string;
    worker: EmployeeProfile;
    goal: string;
    simulateFailingTests?: boolean;
    simulateSandboxEscapePath?: string;
    simulateRedLightCmd?: string;
    simulateHangCmd?: boolean;
    enableAskColleague?: boolean;
    waitForAttentionApproval?: boolean;
  }): Promise<WorkerExecutionResult> {
    const persistence = (this.ctx as any).persistence as PersistenceService;
    const magpie = (this.ctx as any).magpie as MagpieService;
    const guardGate = (this.ctx as any).guardGate as GuardGateService;
    const dmProtocol = (this.ctx as any).dmProtocol as DmProtocolService;
    const memory = (this.ctx as any).memory as InfiniteMemoryService;

    const { worktreePath, branchName } = this.createOrReuseWorktree(params.ticketId);

    // Update statuses
    persistence.updateEmployeeStatus(params.worker.id, 'working', params.ticketId);
    persistence.updateTicket(params.ticketId, {
      status: 'in_progress',
      worktreePath,
      branchName,
    });

    let filesChanged = 0;
    let testPassed = !params.simulateFailingTests;
    let output = '';
    let intercepted = false;

    // 1. Sandbox escape test simulation
    if (params.simulateSandboxEscapePath) {
      const check = guardGate.validateWorktreePath(worktreePath, params.simulateSandboxEscapePath, {
        batchId: params.batchId,
        ticketId: params.ticketId,
        workerId: params.worker.id,
        workerName: params.worker.name,
        reason: '非法跨目录访问试图逃逸 Worktree 沙箱',
      });
      if (!check.allowed) {
        intercepted = true;
        return {
          ticketId: params.ticketId,
          workerId: params.worker.id,
          workerName: params.worker.name,
          output: `[沙箱拦截] 试图访问未经授权的路径: ${params.simulateSandboxEscapePath}`,
          worktreePath,
          branchName,
          filesChanged: 0,
          testPassed: false,
          intercepted: true,
        };
      }
    }

    // 2. Red-light command simulation
    if (params.simulateRedLightCmd) {
      const cmdResult = await guardGate.executeGuardedCommand(
        params.simulateRedLightCmd,
        worktreePath,
        {
          batchId: params.batchId,
          ticketId: params.ticketId,
          workerId: params.worker.id,
          workerName: params.worker.name,
          reason: '高危破坏性系统命令执行',
        },
        {
          timeoutMs: params.simulateHangCmd ? 50 : undefined,
          suspendOnTimeout: true,
        }
      );

      if (!cmdResult.executed) {
        intercepted = true;
        return {
          ticketId: params.ticketId,
          workerId: params.worker.id,
          workerName: params.worker.name,
          output: `[审批拦截] 命令需要董事长审批: ${params.simulateRedLightCmd}`,
          worktreePath,
          branchName,
          filesChanged: 0,
          testPassed: false,
          intercepted: true,
        };
      }
    }

    // 3. Ask colleague consultation simulation
    let dmResult: AskColleagueOutput | null = null;
    if (params.enableAskColleague) {
      try {
        dmResult = await dmProtocol.askColleague({
          initiatorId: params.worker.id,
          targetColleague: 'emp-frontend',
          question: `请确认采供系统当前接口的数据字段与返回错误码契约。`,
          memoryCapsule: {
            topic: '采供系统前后端接口契约对齐',
            relevantRefs: ['[[API规范v2]]', '[[采供流程状态机]]'],
            brief: `需求目标: ${params.goal}`,
          },
          ticketId: params.ticketId,
          batchId: params.batchId,
          projectId: params.projectId,
        });
      } catch (err: any) {
        // Non-blocking for colleague DM
      }
    }

    // 4. Execute the ticket
    let loopError: string | undefined;
    if (this.workerMode === 'llm') {
      const loop = await runWorkerReactLoop({
        worker: params.worker,
        goal: params.goal,
        ticketId: params.ticketId,
        batchId: params.batchId,
        worktreePath,
        maxLoops: this.maxToolLoops,
        guardGate,
        chat: (req) => magpie.chatCompletion(req),
      });
      filesChanged = loop.filesWritten.length;
      intercepted = loop.intercepted;
      loopError = loop.error;
      testPassed = loop.testStatus === 'pass';
      const testLabel = loop.testStatus === 'pass' ? 'PASS' : loop.testStatus === 'fail' ? 'FAIL' : '未运行';

      if (filesChanged > 0) {
        try {
          execFileSync('git', ['add', '.'], { cwd: worktreePath, stdio: 'pipe' });
          execFileSync('git', ['commit', '-m', `feat(${params.ticketId}): ${params.goal.slice(0, 50)}`], {
            cwd: worktreePath,
            stdio: 'pipe',
          });
        } catch (err: any) {
          loopError = loopError ?? `git commit failed: ${err?.message || err}`;
        }
      }
      output = `【${params.worker.name} 的产出】\n${loop.finished ? '' : '⚠️ 未正常完成：'}${loop.summary}\n变更 ${filesChanged} 个文件（${loop.filesWritten.join(', ') || '无'}），工具循环 ${loop.loops} 轮，测试: ${testLabel}。${dmResult ? `\n已与 ${dmResult.targetColleagueName} 私聊对齐：${dmResult.conclusion}` : ''}`;
    } else {
      try {
        const codeFileName = params.worker.id === 'emp-frontend' ? 'Component.tsx' : 'service.ts';
        const targetFilePath = path.join(worktreePath, codeFileName);
        const codeContent = `// Implemented by ${params.worker.name} (${params.worker.role})\n// Ticket: ${params.ticketId} | Batch: ${params.batchId}\n// Goal: ${params.goal}\n\nexport const solution = {\n  ticket: '${params.ticketId}',\n  worker: '${params.worker.id}',\n  status: 'completed',\n  aligned: ${dmResult ? 'true' : 'false'},\n};\n`;
        fs.writeFileSync(targetFilePath, codeContent, 'utf8');
        filesChanged = 1;
        try {
          execFileSync('git', ['add', '.'], { cwd: worktreePath, stdio: 'pipe' });
          execFileSync('git', ['commit', '-m', `feat(${params.ticketId}): implement solution for ${params.goal.slice(0, 30)}`], {
            cwd: worktreePath,
            stdio: 'pipe',
          });
        } catch {}
      } catch {}
      output = `【${params.worker.name} 的产出】\n已在独立工作区 (.worktrees/ticket-${params.ticketId}) 完成代码实现，变更 ${filesChanged} 个文件，单元测试状态: ${testPassed ? 'PASS' : 'FAIL'}。${dmResult ? `\n已与 ${dmResult.targetColleagueName} 私聊对齐：${dmResult.conclusion}` : ''}`;
    }
    persistence.updateTicket(params.ticketId, {
      status: loopError ? 'blocked' : 'reviewing',
      filesChanged,
      testPassed,
      resultSummary: output,
    });

    persistence.appendMessage({
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      roomId: 'main',
      projectId: params.projectId,
      batchId: params.batchId,
      senderId: params.worker.id,
      senderName: params.worker.name,
      senderRole: params.worker.role,
      kind: 'worker_progress',
      content: output,
      meta: {
        ticketId: params.ticketId,
        filesChanged,
        testPassed,
      },
    });

    return {
      ticketId: params.ticketId,
      workerId: params.worker.id,
      workerName: params.worker.name,
      output,
      worktreePath,
      branchName,
      filesChanged,
      testPassed,
      intercepted,
    };
  }
}

export const WorkerPoolPlugin: ObjectPlugin<WorkerPoolPluginConfig> = {
  name: 'dsh-plugin-worker-pool',
  inject: ['persistence', 'magpie', 'guardGate', 'dmProtocol', 'memory'],
  apply(ctx: Context, config?: WorkerPoolPluginConfig) {
    ctx.plugin(WorkerPoolService, config);
  },
};
