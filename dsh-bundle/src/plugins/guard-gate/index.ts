// ============================================================================
// dsh-plugin-guard-gate — Worktree Sandbox Lock, Green/Red-Light Classifier & 60s Circuit Breaker
// ============================================================================

import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { Context, ObjectPlugin, Service } from '../../core/index.js';
import type {
  AttentionDecisionInput,
  AttentionRequiredEvent,
  AttentionResolution,
  RiskCategory,
} from '../../types.js';
import type { PersistenceService } from '../persistence/index.js';

export interface GuardGatePluginConfig {
  commandTimeoutMs?: number;
}

export interface CommandClassification {
  level: 'green' | 'red';
  riskCategory?: RiskCategory;
  reason: string;
}

export interface GuardContextInfo {
  batchId?: string;
  ticketId: string;
  workerId: string;
  workerName?: string;
  reason?: string;
}

export interface PathValidationResult {
  allowed: boolean;
  resolvedRoot: string;
  resolvedTarget: string;
  reason?: string;
  attentionEvent?: AttentionRequiredEvent;
}

export interface GuardedCommandResult {
  executed: boolean;
  rejected: boolean;
  timedOut: boolean;
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  attentionEvent?: AttentionRequiredEvent;
  resolution?: AttentionResolution;
}

export class SandboxEscapeError extends Error {
  public readonly attentionEvent?: AttentionRequiredEvent;
  public readonly targetPath: string;
  public readonly worktreeRoot: string;

  constructor(
    message: string,
    targetPath: string,
    worktreeRoot: string,
    attentionEvent?: AttentionRequiredEvent
  ) {
    super(message);
    this.name = 'SandboxEscapeError';
    this.targetPath = targetPath;
    this.worktreeRoot = worktreeRoot;
    this.attentionEvent = attentionEvent;
  }
}

interface PendingApprovalEntry {
  event: AttentionRequiredEvent;
  resolve: (resolution: AttentionResolution) => void;
}

const GREEN_COMMAND_PATTERNS: RegExp[] = [
  /^git\s+(status|diff|log|branch|show)(\s+[-a-zA-Z0-9_./~^:@=]+)*$/,
  /^(grep|rg|find|cat|head|tail|ls|pwd|wc|echo|stat|which)(\s+[^\s;&|`$><]+)*$/,
  /^npm\s+(test|run\s+test)(\s+--.*|\s+[-a-zA-Z0-9_./]+)*$/,
  /^npx\s+vitest(\s+run)?(\s+[-a-zA-Z0-9_./]+)*$/,
  /^(pytest|python3?\s+-m\s+pytest)(\s+[-a-zA-Z0-9_./]+)*$/,
  /^cargo\s+test(\s+[-a-zA-Z0-9_./]+)*$/,
  /^go\s+test(\s+[-a-zA-Z0-9_./]+)*$/,
];

export class GuardGateService extends Service<GuardGatePluginConfig> {
  public static readonly serviceName = 'guardGate';
  public static readonly inject = ['persistence'];

  public readonly defaultTimeoutMs: number;
  private pendingApprovals: Map<string, PendingApprovalEntry> = new Map();

  constructor(ctx: Context, config?: GuardGatePluginConfig) {
    super(ctx, 'guardGate', config);
    this.defaultTimeoutMs = config?.commandTimeoutMs ?? 60_000;
  }

  private getPersistence(): PersistenceService {
    const p = this.ctx.getService<PersistenceService>('persistence');
    if (!p) {
      throw new Error('GuardGateService requires dsh-plugin-persistence to be registered');
    }
    return p;
  }

  // ==========================================================================
  // 1. Worktree Sandbox Path Lock (F13)
  // ==========================================================================

  /**
   * Validates that `targetPath` resolves strictly inside `worktreeRoot`.
   * If `targetPath` escapes the worktree (e.g., `../../etc/passwd`, `/etc/hosts`, `~/.bashrc`),
   * records an `AttentionRequiredEvent` (`riskCategory: 'sandbox_escape'`) and emits `attention:required`.
   */
  public validateWorktreePath(
    worktreeRoot: string,
    targetPath: string,
    guardCtx?: GuardContextInfo
  ): PathValidationResult {
    const resolvedRoot = path.resolve(worktreeRoot);
    const expandedTarget = targetPath.startsWith('~')
      ? path.join(os.homedir(), targetPath.slice(1))
      : targetPath;
    const resolvedTarget = path.resolve(resolvedRoot, expandedTarget);

    const isInside =
      resolvedTarget === resolvedRoot ||
      resolvedTarget.startsWith(resolvedRoot + path.sep);

    if (isInside) {
      return {
        allowed: true,
        resolvedRoot,
        resolvedTarget,
      };
    }

    const reason =
      guardCtx?.reason ??
      `试图越权访问 Worktree 沙箱外部路径 (${targetPath} -> ${resolvedTarget})`;

    let attentionEvent: AttentionRequiredEvent | undefined;
    if (guardCtx) {
      attentionEvent = this.recordAndEmitAttention({
        batchId: guardCtx.batchId,
        ticketId: guardCtx.ticketId,
        workerId: guardCtx.workerId,
        workerName: guardCtx.workerName,
        riskCategory: 'sandbox_escape',
        commandOrPath: targetPath,
        reason,
      });
    }

    return {
      allowed: false,
      resolvedRoot,
      resolvedTarget,
      reason,
      attentionEvent,
    };
  }

  /**
   * Enforces the Worktree sandbox lock, throwing `SandboxEscapeError` immediately if the path
   * resolves outside `worktreeRoot`.
   */
  public enforcePathLock(
    worktreeRoot: string,
    targetPath: string,
    guardCtx: GuardContextInfo
  ): string {
    const result = this.validateWorktreePath(worktreeRoot, targetPath, guardCtx);
    if (!result.allowed) {
      throw new SandboxEscapeError(
        result.reason ?? `Sandbox escape blocked: ${targetPath}`,
        targetPath,
        worktreeRoot,
        result.attentionEvent
      );
    }
    return result.resolvedTarget;
  }

  // ==========================================================================
  // 2. Green-Light / Red-Light Command Classifier (F14)
  // ==========================================================================

  /**
   * Classifies a shell command into `'green'` (auto-pass) or `'red'` (suspend & require Chairman approval).
   */
  public classifyCommand(rawCommand: string): CommandClassification {
    const cmd = (rawCommand || '').trim();
    if (!cmd) {
      return {
        level: 'green',
        reason: '空命令自动放行',
      };
    }

    // 1. Check Red-Light: External network download / remote execution (`curl ... | sh`, `wget`, etc.)
    if (
      /\b(curl|wget|Invoke-WebRequest|iwr)\b[\s\S]*(\|\s*(sh|bash|zsh|pwsh|powershell)|-o\s|-O\b)/i.test(
        cmd
      ) ||
      /\b(curl|wget|Invoke-WebRequest|iwr|nc|netcat|scp|ssh)\b/i.test(cmd)
    ) {
      return {
        level: 'red',
        riskCategory: 'external_network',
        reason: '试图访问外网或下载执行未经审查的外部脚本',
      };
    }

    // 2. Check Red-Light: System / shell environment & registry modification
    if (
      /(~\/\.bashrc|\.bashrc|~\/\.zshrc|\.zshrc|~\/\.profile|\.profile|~\/\.env|\b\.env\b|\breg\s+(add|delete|import)\b|\bsetx\b|\bexport\s+[A-Za-z_][A-Za-z0-9_]*=)/i.test(
        cmd
      )
    ) {
      return {
        level: 'red',
        riskCategory: 'env_modification',
        reason: '尝试修改系统环境变量、Shell 配置文件或注册表',
      };
    }

    // 3. Check Red-Light: Package installation (`npm i`, `pip install`, `cargo add`, etc.)
    if (
      /\b(npm\s+(i|install|add)\b|yarn\s+add\b|pnpm\s+(add|i|install)\b|pip3?\s+install\b|cargo\s+(add|install)\b|apt(-get)?\s+install\b|go\s+get\b)/i.test(
        cmd
      )
    ) {
      return {
        level: 'red',
        riskCategory: 'package_install',
        reason: '引入新的第三方依赖包需董事长审批',
      };
    }

    // 4. Check Red-Light: Destructive file/disk/git operations (`rm -rf`, `rm`, `del`, `Format-Volume`)
    if (
      /\b(rm\s+(-[rRfFiI]+\s+)*|rm\b|del\b|erase\b|rmdir\b|Format-Volume\b|mkfs\b|dd\s+if=|git\s+reset\s+--hard|git\s+clean\s+-[fd]+)/i.test(
        cmd
      )
    ) {
      return {
        level: 'red',
        riskCategory: 'destructive_cmd',
        reason: '包含高危破坏性删除或格式化指令',
      };
    }

    // 5. Reject command substitution (`...` or $(...)) or redirection (`>`, `>>`)
    if (/`[^`]*`|\$\([^)]*\)|>>?/.test(cmd)) {
      return {
        level: 'red',
        riskCategory: 'destructive_cmd',
        reason: '包含子命令注入或文件重定向操作，需董事长审批',
      };
    }

    // 6. If command uses chaining (`&&`, `||`, `;`, `|`), verify EVERY segment is strictly green
    const segments = cmd
      .split(/\s*(?:&&|\|\||;|\|)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (segments.length === 0) {
      return { level: 'green', reason: '安全命令放行' };
    }

    for (const seg of segments) {
      const matchesGreen = GREEN_COMMAND_PATTERNS.some((pattern) => pattern.test(seg));
      if (!matchesGreen) {
        return {
          level: 'red',
          riskCategory: 'destructive_cmd',
          reason: `命令片段 "${seg}" 不在安全白名单内，需董事长审批`,
        };
      }
    }

    return {
      level: 'green',
      reason: '命中安全只读/测试命令白名单，自动放行',
    };
  }

  // ==========================================================================
  // 3. Worker Suspension, 60s Timeout Circuit Breaker & Chairman Approval
  // ==========================================================================

  private recordAndEmitAttention(
    input: {
      batchId?: string;
      ticketId: string;
      workerId: string;
      workerName?: string;
      riskCategory: RiskCategory;
      commandOrPath: string;
      reason: string;
    },
    emitImmediately = true
  ): AttentionRequiredEvent {
    const persistence = this.getPersistence();
    const emp = persistence.getEmployee(input.workerId);
    const workerName = input.workerName ?? emp?.name ?? input.workerId;

    const attentionId = `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const event = persistence.createAttentionEvent({
      id: attentionId,
      batchId: input.batchId,
      ticketId: input.ticketId,
      workerId: input.workerId,
      workerName,
      riskCategory: input.riskCategory,
      commandOrPath: input.commandOrPath,
      reason: input.reason,
      status: 'pending',
    });

    persistence.updateEmployeeStatus(input.workerId, 'blocked', input.ticketId);
    if (emitImmediately) {
      this.ctx.emit('attention:required', event);
    }
    return event;
  }

  /**
   * Suspends the calling Worker coroutine via a deferred Promise until the Chairman
   * resolves the `AttentionRequiredEvent` via `decideAttention()`.
   */
  public requestApproval(input: {
    batchId?: string;
    ticketId: string;
    workerId: string;
    workerName?: string;
    riskCategory: RiskCategory;
    commandOrPath: string;
    reason: string;
  }): {
    event: AttentionRequiredEvent;
    promise: Promise<AttentionResolution>;
  } {
    const event = this.recordAndEmitAttention(input, false);

    const promise = new Promise<AttentionResolution>((resolve) => {
      this.pendingApprovals.set(event.id, {
        event,
        resolve,
      });
    });

    this.ctx.emit('attention:required', event);
    return { event, promise };
  }

  /**
   * Resolves a pending `AttentionRequiredEvent` with the Chairman's decision:
   * - `'approve'` (`[批准一次]`): Resumes the Worker with the original command.
   * - `'modify'` (`[修改输入]`): Resumes the Worker with `modifiedCommand`.
   * - `'reject'` (`[拒绝]`): Rejects the operation without executing the command.
   */
  public decideAttention(decision: AttentionDecisionInput): AttentionResolution {
    const persistence = this.getPersistence();
    const existing = persistence.getAttentionEvent(decision.attentionId);
    if (!existing) {
      throw new Error(`Attention event "${decision.attentionId}" not found`);
    }

    const statusMap = {
      approve: 'approved',
      modify: 'modified',
      reject: 'rejected',
    } as const;

    const nextStatus = statusMap[decision.action];
    const finalCommand =
      decision.action === 'modify'
        ? (decision.modifiedCommand ?? existing.commandOrPath)
        : decision.action === 'approve'
          ? existing.commandOrPath
          : '';

    const updatedEvent = persistence.resolveAttentionEvent(
      decision.attentionId,
      nextStatus,
      decision.modifiedCommand
    );

    // Restore worker status from 'blocked' back to 'working'
    persistence.updateEmployeeStatus(existing.workerId, 'working', existing.ticketId);

    const resolution: AttentionResolution = {
      attentionId: decision.attentionId,
      action: decision.action,
      approved: decision.action === 'approve' || decision.action === 'modify',
      finalCommand,
      comment: decision.comment,
      resolvedAt: updatedEvent?.resolvedAt ?? Date.now(),
    };

    const pending = this.pendingApprovals.get(decision.attentionId);
    if (pending) {
      this.pendingApprovals.delete(decision.attentionId);
      pending.resolve(resolution);
    }

    this.ctx.emit('attention:resolved', {
      event: updatedEvent ?? existing,
      resolution,
    });

    return resolution;
  }

  public listPendingApprovals(): AttentionRequiredEvent[] {
    return this.getPersistence().listAttentionEvents('pending');
  }

  /**
   * Executes a shell command anchored in `worktreePath` with full Guard Gate protection:
   * 1. Classifies the command into Green-light vs. Red-light.
   * 2. If Red-light, suspends the Worker coroutine and awaits Chairman approval (`approve` / `modify` / `reject`).
   * 3. Runs the command in `cwd = worktreePath` with a 60s timeout circuit breaker (`timeoutMs`).
   * 4. If the command exceeds `timeoutMs`, kills the child process, emits an `AttentionRequiredEvent`
   *    (`riskCategory: 'timeout_60s'`), and optionally suspends for Chairman approval.
   */
  public async executeGuardedCommand(
    command: string,
    worktreePath: string,
    guardCtx: GuardContextInfo,
    options?: {
      timeoutMs?: number;
      suspendOnTimeout?: boolean;
    }
  ): Promise<GuardedCommandResult> {
    const classification = this.classifyCommand(command);
    let commandToRun = command;
    let attentionEvent: AttentionRequiredEvent | undefined;
    let resolution: AttentionResolution | undefined;

    if (classification.level === 'red') {
      const approval = this.requestApproval({
        batchId: guardCtx.batchId,
        ticketId: guardCtx.ticketId,
        workerId: guardCtx.workerId,
        workerName: guardCtx.workerName,
        riskCategory: classification.riskCategory ?? 'destructive_cmd',
        commandOrPath: command,
        reason: guardCtx.reason ?? classification.reason,
      });

      attentionEvent = approval.event;
      resolution = await approval.promise;

      if (!resolution.approved) {
        return {
          executed: false,
          rejected: true,
          timedOut: false,
          command,
          exitCode: -1,
          stdout: '',
          stderr: `Command rejected by Chairman: ${command}`,
          attentionEvent,
          resolution,
        };
      }

      commandToRun = resolution.finalCommand;
    }

    const timeoutMs = options?.timeoutMs ?? this.defaultTimeoutMs;
    const execResult = await this.spawnWithTimeout(commandToRun, worktreePath, timeoutMs);

    if (execResult.timedOut) {
      const timeoutReason = `单条命令后台执行超过 ${Math.round(
        timeoutMs / 1000 || 60
      )} 秒（疑似死锁或死循环），已触发超时熔断`;

      if (options?.suspendOnTimeout) {
        const timeoutApproval = this.requestApproval({
          batchId: guardCtx.batchId,
          ticketId: guardCtx.ticketId,
          workerId: guardCtx.workerId,
          workerName: guardCtx.workerName,
          riskCategory: 'timeout_60s',
          commandOrPath: commandToRun,
          reason: timeoutReason,
        });
        attentionEvent = timeoutApproval.event;
        resolution = await timeoutApproval.promise;
      } else {
        attentionEvent = this.recordAndEmitAttention({
          batchId: guardCtx.batchId,
          ticketId: guardCtx.ticketId,
          workerId: guardCtx.workerId,
          workerName: guardCtx.workerName,
          riskCategory: 'timeout_60s',
          commandOrPath: commandToRun,
          reason: timeoutReason,
        });
      }

      return {
        executed: true,
        rejected: false,
        timedOut: true,
        command: commandToRun,
        exitCode: execResult.exitCode,
        stdout: execResult.stdout,
        stderr: execResult.stderr || timeoutReason,
        attentionEvent,
        resolution,
      };
    }

    return {
      executed: true,
      rejected: false,
      timedOut: false,
      command: commandToRun,
      exitCode: execResult.exitCode,
      stdout: execResult.stdout,
      stderr: execResult.stderr,
      attentionEvent,
      resolution,
    };
  }

  private spawnWithTimeout(
    command: string,
    cwd: string,
    timeoutMs: number
  ): Promise<{
    exitCode: number;
    stdout: string;
    stderr: string;
    timedOut: boolean;
  }> {
    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;

      const isWin = process.platform === 'win32';
      const child = spawn(command, {
        cwd,
        shell: true,
        detached: !isWin,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const finish = (code: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          exitCode: code ?? (timedOut ? 124 : 1),
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          timedOut,
        });
      };

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          if (!isWin && child.pid) {
            process.kill(-child.pid, 'SIGKILL');
          } else {
            child.kill('SIGKILL');
          }
        } catch {
          try {
            child.kill('SIGKILL');
          } catch {
            // Ignore kill error
          }
        }
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(124);
      }, timeoutMs);

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        stderr += `\n${err.message}`;
        finish(1);
      });

      child.on('close', (code) => {
        finish(code);
      });
    });
  }
}

export const GuardGatePlugin: ObjectPlugin<GuardGatePluginConfig> = {
  name: 'dsh-plugin-guard-gate',
  inject: ['persistence'],
  apply(ctx: Context, config: GuardGatePluginConfig) {
    new GuardGateService(ctx, config);
  },
};

export default GuardGatePlugin;
