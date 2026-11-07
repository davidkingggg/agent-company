// ============================================================================
// dsh-plugin-persistence — SQLite WAL Event Log, Schema, Budget Gate & Crash Recovery
// ============================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import { Context, Service, ObjectPlugin } from '../../core/index.js';
import type {
  AttentionRequiredEvent,
  AttentionStatus,
  BatchDispatchRecord,
  BatchStatus,
  ChatMessage,
  CrashRecoveryBatchInfo,
  DmMessageRecord,
  DmSessionRecord,
  EmployeeProfile,
  EmployeeStatus,
  TicketRecord,
  TicketStatus,
  WalEventRecord,
} from '../../types.js';

export interface PersistencePluginConfig {
  dbPath?: string;
  seedDefaults?: boolean;
}

export const DEFAULT_EMPLOYEES: EmployeeProfile[] = [
  {
    id: 'emp-leader',
    name: '张主管',
    role: '研发主管',
    department: '研发一部',
    avatarColor: '#10B981',
    personaPrompt:
      '你是张主管（研发主管），负责将董事长的业务目标拆解为独立子工单（Ticket），分配给最匹配的工程师，并在 _fan_out 汇聚屏障后审查代码与合并分支。',
    modelTier: 'reasoning',
    isLeader: true,
    status: 'idle',
    currentTicketId: null,
  },
  {
    id: 'emp-backend',
    name: '李后端',
    role: '高级后端工程师',
    department: '采供项目组',
    avatarColor: '#F59E0B',
    personaPrompt:
      '你是李后端（高级后端工程师），负责在独立 Git Worktree 中编写服务端接口、鉴权与数据库逻辑，并在遇到前后端契约问题时通过 ask_colleague 与王UI 对齐。',
    modelTier: 'fast',
    isLeader: false,
    status: 'idle',
    currentTicketId: null,
  },
  {
    id: 'emp-frontend',
    name: '王UI',
    role: 'UI/前端工程师',
    department: '采供项目组',
    avatarColor: '#3B82F6',
    personaPrompt:
      '你是王UI（UI/前端工程师），负责在独立 Git Worktree 中构建前端交互界面与状态管理，配合后端对齐 REST JSON 契约。',
    modelTier: 'creative',
    isLeader: false,
    status: 'idle',
    currentTicketId: null,
  },
  {
    id: 'emp-qa',
    name: '赵QA',
    role: '测试工程师',
    department: '采供项目组',
    avatarColor: '#8B5CF6',
    personaPrompt:
      '你是赵QA（测试工程师），负责编写自动化验证用例与回归测试，保障每个工单分支的质量。',
    modelTier: 'fast',
    isLeader: false,
    status: 'idle',
    currentTicketId: null,
  },
];

export class PersistenceService extends Service<PersistencePluginConfig> {
  public static readonly serviceName = 'persistence';
  public readonly db: Database.Database;
  public readonly dbPath: string;
  private isClosed = false;

  constructor(ctx: Context, config?: PersistencePluginConfig) {
    super(ctx, 'persistence', config);
    const resolvedPath =
      config?.dbPath ??
      process.env.AGENT_COMPANY_DB_PATH ??
      path.join(os.homedir(), '.agent-company', 'state', 'company.sqlite');

    this.dbPath = resolvedPath;

    if (resolvedPath !== ':memory:') {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    }

    this.db = new Database(resolvedPath);
    this.initializePragmas();
    this.loadVecExtension();
    this.initializeSchema();

    if (config?.seedDefaults !== false) {
      this.seedDefaultEmployees();
    }

    this.ctx.effect(() => () => {
      this.close();
    });
  }

  private initializePragmas(): void {
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
  }

  private loadVecExtension(): void {
    sqliteVec.load(this.db);
  }

  public getJournalMode(): string {
    const mode = this.db.pragma('journal_mode', { simple: true });
    return String(mode).toLowerCase();
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tickets (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        batch_id TEXT,
        title TEXT DEFAULT '',
        description TEXT DEFAULT '',
        leader_id TEXT NOT NULL,
        assignee_id TEXT NOT NULL,
        status TEXT NOT NULL,
        worktree_path TEXT NOT NULL,
        branch_name TEXT DEFAULT '',
        files_changed INTEGER DEFAULT 0,
        test_passed INTEGER DEFAULT 0,
        result_summary TEXT DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS batch_dispatches (
        batch_id TEXT PRIMARY KEY,
        project_id TEXT DEFAULT 'default',
        room_id TEXT DEFAULT 'main',
        leader_id TEXT NOT NULL,
        user_goal TEXT DEFAULT '',
        target_workers TEXT NOT NULL,
        ticket_ids TEXT DEFAULT '[]',
        completed_results TEXT NOT NULL,
        status TEXT NOT NULL,
        current_calls INTEGER NOT NULL DEFAULT 0,
        max_calls INTEGER NOT NULL DEFAULT 400,
        current_hops INTEGER NOT NULL DEFAULT 1,
        max_hops INTEGER NOT NULL DEFAULT 108,
        created_at INTEGER DEFAULT 0,
        updated_at INTEGER DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        department TEXT NOT NULL DEFAULT '研发一部',
        avatar_color TEXT NOT NULL DEFAULT '#4F46E5',
        persona_prompt TEXT NOT NULL,
        model_tier TEXT NOT NULL,
        is_leader INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'idle',
        current_ticket_id TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        batch_id TEXT,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        sender_role TEXT NOT NULL,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        meta_json TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dm_sessions (
        id TEXT PRIMARY KEY,
        batch_id TEXT,
        ticket_id TEXT,
        initiator_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        question TEXT NOT NULL,
        memory_capsule_json TEXT,
        round_count INTEGER NOT NULL DEFAULT 0,
        max_rounds INTEGER NOT NULL DEFAULT 3,
        status TEXT NOT NULL,
        conclusion TEXT DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dm_messages (
        id TEXT PRIMARY KEY,
        dm_session_id TEXT NOT NULL,
        round_number INTEGER NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS attention_events (
        id TEXT PRIMARY KEY,
        batch_id TEXT,
        ticket_id TEXT NOT NULL,
        worker_id TEXT NOT NULL,
        worker_name TEXT NOT NULL,
        risk_category TEXT NOT NULL,
        command_or_path TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        modified_command TEXT,
        resolved_at INTEGER,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vector_chunks (
        chunk_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        emp_id TEXT,
        file_path TEXT NOT NULL,
        section TEXT NOT NULL,
        content TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        wiki_links_json TEXT DEFAULT '[]',
        embedding_source TEXT NOT NULL,
        embedding_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wal_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        batch_id TEXT,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS vector_index USING vec0(
        chunk_id TEXT PRIMARY KEY,
        embedding FLOAT[384]
      );
    `);
  }

  public listTables(): string[] {
    const rows = this.db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC`)
      .all() as Array<{ name: string }>;
    return rows.map((r) => r.name);
  }

  public seedDefaultEmployees(): void {
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM employees').get() as { cnt: number };
    if (row.cnt > 0) return;

    const now = Date.now();
    const insert = this.db.prepare(`
      INSERT INTO employees (
        id, name, role, department, avatar_color, persona_prompt, model_tier, is_leader, status, current_ticket_id, created_at
      ) VALUES (
        @id, @name, @role, @department, @avatarColor, @personaPrompt, @modelTier, @isLeader, @status, @currentTicketId, @createdAt
      )
    `);

    const tx = this.db.transaction((employees: EmployeeProfile[]) => {
      for (const emp of employees) {
        insert.run({
          id: emp.id,
          name: emp.name,
          role: emp.role,
          department: emp.department,
          avatarColor: emp.avatarColor,
          personaPrompt: emp.personaPrompt,
          modelTier: emp.modelTier,
          isLeader: emp.isLeader ? 1 : 0,
          status: emp.status,
          currentTicketId: emp.currentTicketId ?? null,
          createdAt: emp.createdAt ?? now,
        });
      }
    });

    tx(DEFAULT_EMPLOYEES);
  }

  // ==========================================================================
  // Employee CRUD
  // ==========================================================================

  private mapEmployeeRow(row: any): EmployeeProfile {
    return {
      id: row.id,
      name: row.name,
      role: row.role,
      department: row.department,
      avatarColor: row.avatar_color,
      personaPrompt: row.persona_prompt,
      modelTier: row.model_tier,
      isLeader: Boolean(row.is_leader),
      status: row.status,
      currentTicketId: row.current_ticket_id ?? null,
      createdAt: row.created_at,
    };
  }

  public listEmployees(): EmployeeProfile[] {
    const rows = this.db
      .prepare('SELECT * FROM employees ORDER BY is_leader DESC, created_at ASC, id ASC')
      .all();
    return rows.map((r) => this.mapEmployeeRow(r));
  }

  public getEmployee(idOrName: string): EmployeeProfile | undefined {
    const row = this.db
      .prepare('SELECT * FROM employees WHERE id = ? OR name = ? LIMIT 1')
      .get(idOrName, idOrName);
    return row ? this.mapEmployeeRow(row) : undefined;
  }

  public saveEmployee(
    profile: Omit<EmployeeProfile, 'status'> & { status?: EmployeeStatus }
  ): EmployeeProfile {
    const existing = this.getEmployee(profile.id);
    const now = Date.now();
    const status = profile.status ?? existing?.status ?? 'idle';
    const createdAt = existing?.createdAt ?? profile.createdAt ?? now;

    this.db
      .prepare(
        `
      INSERT INTO employees (
        id, name, role, department, avatar_color, persona_prompt, model_tier, is_leader, status, current_ticket_id, created_at
      ) VALUES (
        @id, @name, @role, @department, @avatarColor, @personaPrompt, @modelTier, @isLeader, @status, @currentTicketId, @createdAt
      )
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        role = excluded.role,
        department = excluded.department,
        avatar_color = excluded.avatar_color,
        persona_prompt = excluded.persona_prompt,
        model_tier = excluded.model_tier,
        is_leader = excluded.is_leader,
        status = excluded.status,
        current_ticket_id = excluded.current_ticket_id
    `
      )
      .run({
        id: profile.id,
        name: profile.name,
        role: profile.role,
        department: profile.department,
        avatarColor: profile.avatarColor,
        personaPrompt: profile.personaPrompt,
        modelTier: profile.modelTier,
        isLeader: profile.isLeader ? 1 : 0,
        status,
        currentTicketId: profile.currentTicketId ?? existing?.currentTicketId ?? null,
        createdAt,
      });

    const saved = this.getEmployee(profile.id)!;
    this.ctx.emit('employee:status', saved);
    return saved;
  }

  public updateEmployeeStatus(
    id: string,
    status: EmployeeStatus,
    currentTicketId?: string | null
  ): EmployeeProfile | undefined {
    const existing = this.getEmployee(id);
    if (!existing) return undefined;

    const nextTicketId =
      currentTicketId !== undefined ? currentTicketId : existing.currentTicketId ?? null;

    this.db
      .prepare('UPDATE employees SET status = ?, current_ticket_id = ? WHERE id = ?')
      .run(status, nextTicketId, existing.id);

    const updated = this.getEmployee(existing.id);
    if (updated) {
      this.ctx.emit('employee:status', updated);
    }
    return updated;
  }

  // ==========================================================================
  // Ticket CRUD
  // ==========================================================================

  private mapTicketRow(row: any): TicketRecord {
    return {
      id: row.id,
      projectId: row.project_id,
      batchId: row.batch_id ?? '',
      title: row.title ?? '',
      description: row.description ?? '',
      leaderId: row.leader_id,
      assigneeId: row.assignee_id,
      status: row.status as TicketStatus,
      worktreePath: row.worktree_path,
      branchName: row.branch_name ?? '',
      filesChanged: Number(row.files_changed ?? 0),
      testPassed: Boolean(row.test_passed),
      resultSummary: row.result_summary ?? '',
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  public createTicket(
    input: Omit<
      TicketRecord,
      | 'createdAt'
      | 'updatedAt'
      | 'filesChanged'
      | 'testPassed'
      | 'resultSummary'
      | 'branchName'
      | 'title'
      | 'description'
      | 'batchId'
    > &
      Partial<
        Pick<
          TicketRecord,
          | 'createdAt'
          | 'updatedAt'
          | 'filesChanged'
          | 'testPassed'
          | 'resultSummary'
          | 'branchName'
          | 'title'
          | 'description'
          | 'batchId'
        >
      >
  ): TicketRecord {
    const now = Date.now();
    const record: TicketRecord = {
      id: input.id,
      projectId: input.projectId,
      batchId: input.batchId ?? '',
      title: input.title ?? '',
      description: input.description ?? '',
      leaderId: input.leaderId,
      assigneeId: input.assigneeId,
      status: input.status,
      worktreePath: input.worktreePath,
      branchName: input.branchName ?? `ticket-${input.id}`,
      filesChanged: input.filesChanged ?? 0,
      testPassed: input.testPassed ?? false,
      resultSummary: input.resultSummary ?? '',
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };

    this.db
      .prepare(
        `
      INSERT INTO tickets (
        id, project_id, batch_id, title, description, leader_id, assignee_id, status,
        worktree_path, branch_name, files_changed, test_passed, result_summary, created_at, updated_at
      ) VALUES (
        @id, @projectId, @batchId, @title, @description, @leaderId, @assigneeId, @status,
        @worktreePath, @branchName, @filesChanged, @testPassed, @resultSummary, @createdAt, @updatedAt
      )
    `
      )
      .run({
        ...record,
        testPassed: record.testPassed ? 1 : 0,
      });

    this.logWalEvent('ticket:created', { ticketId: record.id, status: record.status }, record.batchId);
    this.ctx.emit('ticket:updated', record);
    return record;
  }

  public getTicket(id: string): TicketRecord | undefined {
    const row = this.db.prepare('SELECT * FROM tickets WHERE id = ?').get(id);
    return row ? this.mapTicketRow(row) : undefined;
  }

  public updateTicket(
    id: string,
    patch: Partial<
      Pick<
        TicketRecord,
        'status' | 'worktreePath' | 'branchName' | 'filesChanged' | 'testPassed' | 'resultSummary' | 'title' | 'description'
      >
    >
  ): TicketRecord | undefined {
    const existing = this.getTicket(id);
    if (!existing) return undefined;

    const updated: TicketRecord = {
      ...existing,
      ...patch,
      updatedAt: Date.now(),
    };

    this.db
      .prepare(
        `
      UPDATE tickets SET
        title = @title,
        description = @description,
        status = @status,
        worktree_path = @worktreePath,
        branch_name = @branchName,
        files_changed = @filesChanged,
        test_passed = @testPassed,
        result_summary = @resultSummary,
        updated_at = @updatedAt
      WHERE id = @id
    `
      )
      .run({
        ...updated,
        testPassed: updated.testPassed ? 1 : 0,
      });

    this.logWalEvent(
      'ticket:updated',
      { ticketId: updated.id, status: updated.status, filesChanged: updated.filesChanged, testPassed: updated.testPassed },
      updated.batchId
    );
    this.ctx.emit('ticket:updated', updated);
    return updated;
  }

  public listTickets(projectId?: string, batchId?: string): TicketRecord[] {
    if (projectId && batchId) {
      return this.db
        .prepare('SELECT * FROM tickets WHERE project_id = ? AND batch_id = ? ORDER BY created_at ASC')
        .all(projectId, batchId)
        .map((r) => this.mapTicketRow(r));
    }
    if (projectId) {
      return this.db
        .prepare('SELECT * FROM tickets WHERE project_id = ? ORDER BY created_at ASC')
        .all(projectId)
        .map((r) => this.mapTicketRow(r));
    }
    if (batchId) {
      return this.db
        .prepare('SELECT * FROM tickets WHERE batch_id = ? ORDER BY created_at ASC')
        .all(batchId)
        .map((r) => this.mapTicketRow(r));
    }
    return this.db
      .prepare('SELECT * FROM tickets ORDER BY created_at ASC')
      .all()
      .map((r) => this.mapTicketRow(r));
  }

  // ==========================================================================
  // Batch Dispatches (`_fan_out`), Budget Gate & Crash Recovery
  // ==========================================================================

  private mapBatchRow(row: any): BatchDispatchRecord {
    let targetWorkers: string[] = [];
    let ticketIds: string[] = [];
    let completedResults: Record<string, string> = {};

    try {
      targetWorkers = JSON.parse(row.target_workers || '[]');
    } catch {
      targetWorkers = [];
    }
    try {
      ticketIds = JSON.parse(row.ticket_ids || '[]');
    } catch {
      ticketIds = [];
    }
    try {
      completedResults = JSON.parse(row.completed_results || '{}');
    } catch {
      completedResults = {};
    }

    return {
      batchId: row.batch_id,
      projectId: row.project_id ?? 'default',
      roomId: row.room_id ?? 'main',
      leaderId: row.leader_id,
      userGoal: row.user_goal ?? '',
      targetWorkers,
      ticketIds,
      completedResults,
      status: row.status as BatchStatus,
      currentCalls: Number(row.current_calls ?? 0),
      maxCalls: Number(row.max_calls ?? 400),
      currentHops: Number(row.current_hops ?? 1),
      maxHops: Number(row.max_hops ?? 108),
      createdAt: Number(row.created_at ?? 0),
      updatedAt: Number(row.updated_at ?? 0),
    };
  }

  public createBatch(input: {
    batchId: string;
    projectId?: string;
    roomId?: string;
    leaderId: string;
    userGoal?: string;
    targetWorkers: string[];
    ticketIds?: string[];
    completedResults?: Record<string, string>;
    status?: BatchStatus;
    currentCalls?: number;
    maxCalls?: number;
    currentHops?: number;
    maxHops?: number;
  }): BatchDispatchRecord {
    const now = Date.now();
    const record: BatchDispatchRecord = {
      batchId: input.batchId,
      projectId: input.projectId ?? 'default',
      roomId: input.roomId ?? 'main',
      leaderId: input.leaderId,
      userGoal: input.userGoal ?? '',
      targetWorkers: input.targetWorkers,
      ticketIds: input.ticketIds ?? [],
      completedResults: input.completedResults ?? {},
      status: input.status ?? 'waiting',
      currentCalls: input.currentCalls ?? 0,
      maxCalls: input.maxCalls ?? 400,
      currentHops: input.currentHops ?? 1,
      maxHops: input.maxHops ?? 108,
      createdAt: now,
      updatedAt: now,
    };

    this.db
      .prepare(
        `
      INSERT INTO batch_dispatches (
        batch_id, project_id, room_id, leader_id, user_goal, target_workers, ticket_ids,
        completed_results, status, current_calls, max_calls, current_hops, max_hops, created_at, updated_at
      ) VALUES (
        @batchId, @projectId, @roomId, @leaderId, @userGoal, @targetWorkers, @ticketIds,
        @completedResults, @status, @currentCalls, @maxCalls, @currentHops, @maxHops, @createdAt, @updatedAt
      )
    `
      )
      .run({
        batchId: record.batchId,
        projectId: record.projectId,
        roomId: record.roomId,
        leaderId: record.leaderId,
        userGoal: record.userGoal,
        targetWorkers: JSON.stringify(record.targetWorkers),
        ticketIds: JSON.stringify(record.ticketIds),
        completedResults: JSON.stringify(record.completedResults),
        status: record.status,
        currentCalls: record.currentCalls,
        maxCalls: record.maxCalls,
        currentHops: record.currentHops,
        maxHops: record.maxHops,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      });

    this.logWalEvent(
      'batch:created',
      { batchId: record.batchId, targetWorkers: record.targetWorkers, status: record.status },
      record.batchId
    );
    this.ctx.emit('batch:updated', record);
    return record;
  }

  public getBatch(batchId: string): BatchDispatchRecord | undefined {
    const row = this.db.prepare('SELECT * FROM batch_dispatches WHERE batch_id = ?').get(batchId);
    return row ? this.mapBatchRow(row) : undefined;
  }

  public listBatches(projectId?: string): BatchDispatchRecord[] {
    if (projectId) {
      return this.db
        .prepare('SELECT * FROM batch_dispatches WHERE project_id = ? ORDER BY created_at DESC')
        .all(projectId)
        .map((r) => this.mapBatchRow(r));
    }
    return this.db
      .prepare('SELECT * FROM batch_dispatches ORDER BY created_at DESC')
      .all()
      .map((r) => this.mapBatchRow(r));
  }

  /**
   * Atomically records a worker's completion output into `batch_dispatches.completed_results`
   * and evaluates whether the `_fan_out` convergence barrier is satisfied.
   */
  public recordWorkerResult(
    batchId: string,
    workerId: string,
    resultSummary: string
  ): {
    batch: BatchDispatchRecord;
    isConverged: boolean;
    completedCount: number;
    totalWorkers: number;
  } {
    const tx = this.db.transaction(() => {
      const existing = this.getBatch(batchId);
      if (!existing) {
        throw new Error(`Batch "${batchId}" not found`);
      }

      const completedResults: Record<string, string> = {
        ...existing.completedResults,
        [workerId]: resultSummary,
      };

      const completedCount = existing.targetWorkers.filter((w) => w in completedResults).length;
      const totalWorkers = existing.targetWorkers.length;
      const isConverged = totalWorkers > 0 && completedCount >= totalWorkers;
      const nextStatus: BatchStatus = isConverged ? 'converged' : existing.status;
      const now = Date.now();

      this.db
        .prepare(
          `
        UPDATE batch_dispatches
        SET completed_results = ?, status = ?, updated_at = ?
        WHERE batch_id = ?
      `
        )
        .run(JSON.stringify(completedResults), nextStatus, now, batchId);

      this.logWalEvent(
        'batch:worker_completed',
        { batchId, workerId, completedCount, totalWorkers, isConverged },
        batchId
      );

      const updated = this.getBatch(batchId)!;
      return {
        batch: updated,
        isConverged,
        completedCount,
        totalWorkers,
      };
    });

    const res = tx();
    this.ctx.emit('batch:updated', res.batch);
    return res;
  }

  public updateBatchStatus(batchId: string, status: BatchStatus): BatchDispatchRecord | undefined {
    const now = Date.now();
    this.db
      .prepare('UPDATE batch_dispatches SET status = ?, updated_at = ? WHERE batch_id = ?')
      .run(status, now, batchId);
    const updated = this.getBatch(batchId);
    if (updated) {
      this.logWalEvent('batch:status_changed', { batchId, status }, batchId);
      this.ctx.emit('batch:updated', updated);
    }
    return updated;
  }

  /**
   * Atomically increments `current_calls` in `batch_dispatches` (Cost Budget Gate: default max 400).
   */
  public incrementCalls(
    batchId: string,
    count = 1
  ): { currentCalls: number; maxCalls: number; exhausted: boolean } {
    const tx = this.db.transaction(() => {
      const batch = this.getBatch(batchId);
      if (!batch) {
        throw new Error(`Batch "${batchId}" not found`);
      }
      const nextCalls = batch.currentCalls + count;
      const now = Date.now();
      this.db
        .prepare('UPDATE batch_dispatches SET current_calls = ?, updated_at = ? WHERE batch_id = ?')
        .run(nextCalls, now, batchId);

      const exhausted = nextCalls >= batch.maxCalls;
      this.logWalEvent(
        'budget:calls_incremented',
        { batchId, currentCalls: nextCalls, maxCalls: batch.maxCalls, exhausted },
        batchId
      );

      return {
        currentCalls: nextCalls,
        maxCalls: batch.maxCalls,
        exhausted,
      };
    });

    const result = tx();
    const updated = this.getBatch(batchId);
    if (updated) {
      this.ctx.emit('batch:updated', updated);
    }
    return result;
  }

  /**
   * Atomically increments `current_hops` in `batch_dispatches` (Depth Gate: default max 108).
   */
  public incrementHops(
    batchId: string,
    count = 1
  ): { currentHops: number; maxHops: number; exhausted: boolean } {
    const tx = this.db.transaction(() => {
      const batch = this.getBatch(batchId);
      if (!batch) {
        throw new Error(`Batch "${batchId}" not found`);
      }
      const nextHops = batch.currentHops + count;
      const now = Date.now();
      this.db
        .prepare('UPDATE batch_dispatches SET current_hops = ?, updated_at = ? WHERE batch_id = ?')
        .run(nextHops, now, batchId);

      const exhausted = nextHops >= batch.maxHops;
      this.logWalEvent(
        'budget:hops_incremented',
        { batchId, currentHops: nextHops, maxHops: batch.maxHops, exhausted },
        batchId
      );

      return {
        currentHops: nextHops,
        maxHops: batch.maxHops,
        exhausted,
      };
    });

    return tx();
  }

  /**
   * Crash Recovery Detector (Spec Section 二.5):
   * Runs `SELECT * FROM batch_dispatches WHERE status = 'waiting'` and returns
   * detailed recovery metadata including `uncompletedWorkers` and the exact UI banner prompt.
   */
  public checkCrashRecovery(): CrashRecoveryBatchInfo[] {
    const rows = this.db
      .prepare(`SELECT * FROM batch_dispatches WHERE status = 'waiting' ORDER BY created_at DESC`)
      .all();

    const infos: CrashRecoveryBatchInfo[] = rows.map((row) => {
      const batch = this.mapBatchRow(row);
      const uncompletedWorkers = batch.targetWorkers.filter(
        (workerId) => !(workerId in batch.completedResults)
      );
      const totalWorkers = batch.targetWorkers.length;
      const completedCount = totalWorkers - uncompletedWorkers.length;
      const bannerPrompt = `发现未完成的协同任务（已完成 ${completedCount}/${totalWorkers} 成员产出），是否无缝接续？`;

      return {
        batch,
        completedCount,
        totalWorkers,
        uncompletedWorkers,
        bannerPrompt,
      };
    });

    if (infos.length > 0) {
      this.ctx.emit(
        'batch:recovery_available',
        infos.map((i) => i.batch)
      );
    }

    return infos;
  }

  public getPendingRecoveryBatches(): BatchDispatchRecord[] {
    return this.checkCrashRecovery().map((i) => i.batch);
  }

  /**
   * Marks an unfinished waiting batch as `'failed'` when the Chairman clicks `[放弃]`
   * and transitions any unfinished tickets in that batch to `'blocked'`.
   */
  public markBatchAbandoned(batchId: string): BatchDispatchRecord | undefined {
    const tx = this.db.transaction(() => {
      const batch = this.getBatch(batchId);
      if (!batch) return undefined;

      const now = Date.now();
      this.db
        .prepare(`UPDATE batch_dispatches SET status = 'failed', updated_at = ? WHERE batch_id = ?`)
        .run(now, batchId);

      this.db
        .prepare(
          `UPDATE tickets SET status = 'blocked', updated_at = ? WHERE batch_id = ? AND status != 'completed'`
        )
        .run(now, batchId);

      this.logWalEvent('batch:abandoned', { batchId }, batchId);
      return this.getBatch(batchId);
    });

    const updated = tx();
    if (updated) {
      this.ctx.emit('batch:updated', updated);
    }
    return updated;
  }

  // ==========================================================================
  // Group Chat Messages
  // ==========================================================================

  private mapMessageRow(row: any): ChatMessage {
    let meta: Record<string, unknown> | null = null;
    if (row.meta_json) {
      try {
        meta = JSON.parse(row.meta_json);
      } catch {
        meta = null;
      }
    }
    return {
      id: row.id,
      roomId: row.room_id,
      projectId: row.project_id,
      batchId: row.batch_id ?? null,
      senderId: row.sender_id,
      senderName: row.sender_name,
      senderRole: row.sender_role,
      kind: row.kind,
      content: row.content,
      meta,
      createdAt: Number(row.created_at),
    };
  }

  public appendMessage(
    msg: Omit<ChatMessage, 'createdAt'> & { createdAt?: number }
  ): ChatMessage {
    const createdAt = msg.createdAt ?? Date.now();
    const record: ChatMessage = {
      ...msg,
      batchId: msg.batchId ?? null,
      meta: msg.meta ?? null,
      createdAt,
    };

    this.db
      .prepare(
        `
      INSERT INTO messages (
        id, room_id, project_id, batch_id, sender_id, sender_name, sender_role, kind, content, meta_json, created_at
      ) VALUES (
        @id, @roomId, @projectId, @batchId, @senderId, @senderName, @senderRole, @kind, @content, @metaJson, @createdAt
      )
    `
      )
      .run({
        id: record.id,
        roomId: record.roomId,
        projectId: record.projectId,
        batchId: record.batchId,
        senderId: record.senderId,
        senderName: record.senderName,
        senderRole: record.senderRole,
        kind: record.kind,
        content: record.content,
        metaJson: record.meta ? JSON.stringify(record.meta) : null,
        createdAt: record.createdAt,
      });

    this.ctx.emit('chat:message', record);
    return record;
  }

  public listMessages(roomId?: string, projectId?: string, limit = 200): ChatMessage[] {
    if (roomId && projectId) {
      return this.db
        .prepare(
          'SELECT * FROM messages WHERE room_id = ? AND project_id = ? ORDER BY created_at ASC LIMIT ?'
        )
        .all(roomId, projectId, limit)
        .map((r) => this.mapMessageRow(r));
    }
    if (roomId) {
      return this.db
        .prepare('SELECT * FROM messages WHERE room_id = ? ORDER BY created_at ASC LIMIT ?')
        .all(roomId, limit)
        .map((r) => this.mapMessageRow(r));
    }
    if (projectId) {
      return this.db
        .prepare('SELECT * FROM messages WHERE project_id = ? ORDER BY created_at ASC LIMIT ?')
        .all(projectId, limit)
        .map((r) => this.mapMessageRow(r));
    }
    return this.db
      .prepare('SELECT * FROM messages ORDER BY created_at ASC LIMIT ?')
      .all(limit)
      .map((r) => this.mapMessageRow(r));
  }

  public deleteMessage(msgId: string): boolean {
    const res = this.db.prepare('DELETE FROM messages WHERE id = ?').run(msgId);
    return res.changes > 0;
  }

  // ==========================================================================
  // 1v1 DM Sessions & Messages (`ask_colleague`)
  // ==========================================================================

  private mapDmSessionRow(row: any): DmSessionRecord {
    let memoryCapsule = null;
    if (row.memory_capsule_json) {
      try {
        memoryCapsule = JSON.parse(row.memory_capsule_json);
      } catch {
        memoryCapsule = null;
      }
    }
    const messages = this.listDmMessages(row.id);
    return {
      id: row.id,
      batchId: row.batch_id ?? null,
      ticketId: row.ticket_id ?? null,
      initiatorId: row.initiator_id,
      targetId: row.target_id,
      question: row.question,
      memoryCapsule,
      roundCount: Number(row.round_count ?? 0),
      maxRounds: Number(row.max_rounds ?? 3),
      status: row.status,
      conclusion: row.conclusion ?? '',
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      messages,
    };
  }

  private mapDmMessageRow(row: any): DmMessageRecord {
    return {
      id: row.id,
      dmSessionId: row.dm_session_id,
      roundNumber: Number(row.round_number),
      senderId: row.sender_id,
      senderName: row.sender_name,
      content: row.content,
      createdAt: Number(row.created_at),
    };
  }

  public createDmSession(
    input: Omit<DmSessionRecord, 'createdAt' | 'updatedAt' | 'roundCount' | 'maxRounds' | 'conclusion' | 'messages'> &
      Partial<Pick<DmSessionRecord, 'createdAt' | 'updatedAt' | 'roundCount' | 'maxRounds' | 'conclusion'>>
  ): DmSessionRecord {
    const now = Date.now();
    const record: DmSessionRecord = {
      id: input.id,
      batchId: input.batchId ?? null,
      ticketId: input.ticketId ?? null,
      initiatorId: input.initiatorId,
      targetId: input.targetId,
      question: input.question,
      memoryCapsule: input.memoryCapsule ?? null,
      roundCount: input.roundCount ?? 0,
      maxRounds: input.maxRounds ?? 3,
      status: input.status,
      conclusion: input.conclusion ?? '',
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
      messages: [],
    };

    this.db
      .prepare(
        `
      INSERT INTO dm_sessions (
        id, batch_id, ticket_id, initiator_id, target_id, question, memory_capsule_json,
        round_count, max_rounds, status, conclusion, created_at, updated_at
      ) VALUES (
        @id, @batchId, @ticketId, @initiatorId, @targetId, @question, @memoryCapsuleJson,
        @roundCount, @maxRounds, @status, @conclusion, @createdAt, @updatedAt
      )
    `
      )
      .run({
        id: record.id,
        batchId: record.batchId,
        ticketId: record.ticketId,
        initiatorId: record.initiatorId,
        targetId: record.targetId,
        question: record.question,
        memoryCapsuleJson: record.memoryCapsule ? JSON.stringify(record.memoryCapsule) : null,
        roundCount: record.roundCount,
        maxRounds: record.maxRounds,
        status: record.status,
        conclusion: record.conclusion,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      });

    this.ctx.emit('dm:updated', record);
    return record;
  }

  public getDmSession(id: string): DmSessionRecord | undefined {
    const row = this.db.prepare('SELECT * FROM dm_sessions WHERE id = ?').get(id);
    return row ? this.mapDmSessionRow(row) : undefined;
  }

  public updateDmSession(
    id: string,
    patch: Partial<Pick<DmSessionRecord, 'roundCount' | 'status' | 'conclusion'>>
  ): DmSessionRecord | undefined {
    const existing = this.getDmSession(id);
    if (!existing) return undefined;

    const roundCount = patch.roundCount ?? existing.roundCount;
    const status = patch.status ?? existing.status;
    const conclusion = patch.conclusion ?? existing.conclusion;
    const updatedAt = Date.now();

    this.db
      .prepare(
        `
      UPDATE dm_sessions
      SET round_count = ?, status = ?, conclusion = ?, updated_at = ?
      WHERE id = ?
    `
      )
      .run(roundCount, status, conclusion, updatedAt, id);

    const updated = this.getDmSession(id);
    if (updated) {
      this.ctx.emit('dm:updated', updated);
    }
    return updated;
  }

  public listDmSessions(batchId?: string): DmSessionRecord[] {
    if (batchId) {
      return this.db
        .prepare('SELECT * FROM dm_sessions WHERE batch_id = ? ORDER BY created_at ASC')
        .all(batchId)
        .map((r) => this.mapDmSessionRow(r));
    }
    return this.db
      .prepare('SELECT * FROM dm_sessions ORDER BY created_at ASC')
      .all()
      .map((r) => this.mapDmSessionRow(r));
  }

  public appendDmMessage(
    msg: Omit<DmMessageRecord, 'createdAt'> & { createdAt?: number }
  ): DmMessageRecord {
    const createdAt = msg.createdAt ?? Date.now();
    const record: DmMessageRecord = {
      ...msg,
      createdAt,
    };

    this.db
      .prepare(
        `
      INSERT INTO dm_messages (
        id, dm_session_id, round_number, sender_id, sender_name, content, created_at
      ) VALUES (
        @id, @dmSessionId, @roundNumber, @senderId, @senderName, @content, @createdAt
      )
    `
      )
      .run(record);

    const session = this.getDmSession(record.dmSessionId);
    if (session) {
      this.ctx.emit('dm:updated', session);
    }
    return record;
  }

  public listDmMessages(dmSessionId: string): DmMessageRecord[] {
    return this.db
      .prepare('SELECT * FROM dm_messages WHERE dm_session_id = ? ORDER BY created_at ASC, id ASC')
      .all(dmSessionId)
      .map((r) => this.mapDmMessageRow(r));
  }

  // ==========================================================================
  // Attention Events (Chairman Security Approval Gate)
  // ==========================================================================

  private mapAttentionRow(row: any): AttentionRequiredEvent {
    return {
      id: row.id,
      batchId: row.batch_id ?? undefined,
      ticketId: row.ticket_id,
      workerId: row.worker_id,
      workerName: row.worker_name,
      riskCategory: row.risk_category,
      commandOrPath: row.command_or_path,
      reason: row.reason,
      status: row.status,
      modifiedCommand: row.modified_command ?? undefined,
      createdAt: Number(row.created_at),
      resolvedAt: row.resolved_at ? Number(row.resolved_at) : undefined,
    };
  }

  public createAttentionEvent(
    event: Omit<AttentionRequiredEvent, 'createdAt' | 'status'> & {
      status?: AttentionStatus;
      createdAt?: number;
    }
  ): AttentionRequiredEvent {
    const createdAt = event.createdAt ?? Date.now();
    const record: AttentionRequiredEvent = {
      ...event,
      status: event.status ?? 'pending',
      createdAt,
    };

    this.db
      .prepare(
        `
      INSERT INTO attention_events (
        id, batch_id, ticket_id, worker_id, worker_name, risk_category,
        command_or_path, reason, status, modified_command, resolved_at, created_at
      ) VALUES (
        @id, @batchId, @ticketId, @workerId, @workerName, @riskCategory,
        @commandOrPath, @reason, @status, @modifiedCommand, @resolvedAt, @createdAt
      )
    `
      )
      .run({
        id: record.id,
        batchId: record.batchId ?? null,
        ticketId: record.ticketId,
        workerId: record.workerId,
        workerName: record.workerName,
        riskCategory: record.riskCategory,
        commandOrPath: record.commandOrPath,
        reason: record.reason,
        status: record.status,
        modifiedCommand: record.modifiedCommand ?? null,
        resolvedAt: record.resolvedAt ?? null,
        createdAt: record.createdAt,
      });

    this.logWalEvent(
      'attention:created',
      {
        attentionId: record.id,
        riskCategory: record.riskCategory,
        commandOrPath: record.commandOrPath,
      },
      record.batchId
    );
    return record;
  }

  public getAttentionEvent(id: string): AttentionRequiredEvent | undefined {
    const row = this.db.prepare('SELECT * FROM attention_events WHERE id = ?').get(id);
    return row ? this.mapAttentionRow(row) : undefined;
  }

  public resolveAttentionEvent(
    id: string,
    status: Exclude<AttentionStatus, 'pending'>,
    modifiedCommand?: string
  ): AttentionRequiredEvent | undefined {
    const existing = this.getAttentionEvent(id);
    if (!existing) return undefined;

    const resolvedAt = Date.now();
    this.db
      .prepare(
        `
      UPDATE attention_events
      SET status = ?, modified_command = ?, resolved_at = ?
      WHERE id = ?
    `
      )
      .run(status, modifiedCommand ?? existing.modifiedCommand ?? null, resolvedAt, id);

    this.logWalEvent(
      'attention:resolved',
      { attentionId: id, status, modifiedCommand },
      existing.batchId
    );
    return this.getAttentionEvent(id);
  }

  public listAttentionEvents(status?: AttentionStatus): AttentionRequiredEvent[] {
    if (status) {
      return this.db
        .prepare('SELECT * FROM attention_events WHERE status = ? ORDER BY created_at DESC')
        .all(status)
        .map((r) => this.mapAttentionRow(r));
    }
    return this.db
      .prepare('SELECT * FROM attention_events ORDER BY created_at DESC')
      .all()
      .map((r) => this.mapAttentionRow(r));
  }

  // ==========================================================================
  // WAL Event Log & Checkpoint Flush
  // ==========================================================================

  public logWalEvent(
    eventType: string,
    payload: Record<string, unknown>,
    batchId?: string | null
  ): WalEventRecord {
    const createdAt = Date.now();
    const res = this.db
      .prepare(
        `INSERT INTO wal_events (event_type, batch_id, payload_json, created_at) VALUES (?, ?, ?, ?)`
      )
      .run(eventType, batchId ?? null, JSON.stringify(payload), createdAt);

    return {
      id: Number(res.lastInsertRowid),
      eventType,
      batchId: batchId ?? null,
      payload,
      createdAt,
    };
  }

  public listWalEvents(batchId?: string): WalEventRecord[] {
    const rows = batchId
      ? this.db
          .prepare('SELECT * FROM wal_events WHERE batch_id = ? ORDER BY id ASC')
          .all(batchId)
      : this.db.prepare('SELECT * FROM wal_events ORDER BY id ASC').all();

    return rows.map((r: any) => ({
      id: Number(r.id),
      eventType: r.event_type,
      batchId: r.batch_id ?? null,
      payload: JSON.parse(r.payload_json || '{}'),
      createdAt: Number(r.created_at),
    }));
  }

  /**
   * Flushes the SQLite WAL cache (`PRAGMA wal_checkpoint(TRUNCATE);`) during
   * the mandatory 4-step shutdown hook.
   */
  public flushWal(): { busy: number; log: number; checkpointed: number } {
    if (this.isClosed) {
      return { busy: 0, log: 0, checkpointed: 0 };
    }
    const rows = this.db.pragma('wal_checkpoint(TRUNCATE)') as Array<{
      busy: number;
      log: number;
      checkpointed: number;
    }>;
    const first = rows?.[0] ?? { busy: 0, log: 0, checkpointed: 0 };
    return {
      busy: Number(first.busy ?? 0),
      log: Number(first.log ?? 0),
      checkpointed: Number(first.checkpointed ?? 0),
    };
  }

  public close(): void {
    if (this.isClosed) return;
    try {
      this.flushWal();
    } catch {
      // Ignore checkpoint error if already closing
    }
    this.isClosed = true;
    this.db.close();
  }
}

export const PersistencePlugin: ObjectPlugin<PersistencePluginConfig> = {
  name: 'dsh-plugin-persistence',
  apply(ctx: Context, config: PersistencePluginConfig) {
    new PersistenceService(ctx, config);
  },
};

export default PersistencePlugin;
