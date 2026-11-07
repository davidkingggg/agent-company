// ============================================================================
// Shared Domain & IPC/HTTP/SSE Contracts for Agent Company (v2.0)
// ============================================================================

export type ModelTier = 'reasoning' | 'fast' | 'creative';

export type TicketStatus = 'planning' | 'in_progress' | 'reviewing' | 'completed' | 'blocked';

export type BatchStatus = 'waiting' | 'converged' | 'failed';

export type EmployeeStatus = 'idle' | 'working' | 'in_dm' | 'blocked' | 'leader_active';

export type RiskCategory =
  | 'destructive_cmd'
  | 'env_modification'
  | 'package_install'
  | 'external_network'
  | 'timeout_60s'
  | 'sandbox_escape';

export type AttentionDecisionAction = 'approve' | 'modify' | 'reject';

export type CenterTab = 'chat' | 'board' | 'org' | 'vault';

export interface EmployeeProfile {
  id: string;
  name: string;
  role: string;
  department: string;
  avatarColor: string;
  personaPrompt: string;
  modelTier: ModelTier;
  isLeader: boolean;
  status: EmployeeStatus;
  currentTicketId?: string | null;
}

export interface MemoryCapsule {
  topic: string;
  relevantRefs: string[];
  brief: string;
}

// Spec Section 二.2 verbatim interface
export interface AskColleagueInput {
  targetColleague: string;
  question: string;
  memoryCapsule?: MemoryCapsule;
}

export interface AskColleagueOutput {
  dmSessionId: string;
  targetColleagueId: string;
  targetColleagueName: string;
  roundsUsed: number;
  conclusion: string;
  transcript: Array<{
    round: number;
    senderId: string;
    senderName: string;
    content: string;
    timestamp: number;
  }>;
}

export interface DmMessageRecord {
  id: string;
  dmSessionId: string;
  roundNumber: number; // 1..3, or 0 for Chairman intervention
  senderId: string;
  senderName: string;
  content: string;
  createdAt: number;
}

export interface DmSessionRecord {
  id: string;
  batchId?: string;
  ticketId?: string;
  initiatorId: string;
  initiatorName?: string;
  targetId: string;
  targetName?: string;
  question: string;
  memoryCapsule?: MemoryCapsule;
  roundCount: number;
  maxRounds: number;
  status: 'active' | 'completed' | 'intervened';
  conclusion: string;
  antiDeadlockStripped?: boolean; // Always true: strips ask_colleague from target Agent B
  messages: DmMessageRecord[];
  createdAt: number;
  updatedAt: number;
}

export interface TicketRecord {
  id: string;
  projectId: string;
  batchId: string;
  title: string;
  description: string;
  leaderId: string;
  assigneeId: string;
  status: TicketStatus;
  worktreePath: string;
  branchName: string;
  filesChanged: number;
  testPassed: boolean;
  resultSummary: string;
  createdAt: number;
  updatedAt: number;
}

export interface BatchDispatchRecord {
  batchId: string;
  projectId: string;
  roomId: string;
  leaderId: string;
  userGoal: string;
  targetWorkers: string[];
  ticketIds: string[];
  completedResults: Record<string, string>;
  status: BatchStatus;
  currentCalls: number;
  maxCalls: number;
  currentHops: number;
  maxHops: number;
  createdAt?: number;
  updatedAt?: number;
}

export type ChatMessageKind =
  | 'user_goal'
  | 'leader_dispatch'
  | 'worker_progress'
  | 'dm_handoff_card'
  | 'leader_review'
  | 'system_notice';

export interface ChatMessageMeta {
  batchId?: string;
  tickets?: Array<{
    ticketId: string;
    assigneeId: string;
    assigneeName: string;
    worktreePath: string;
    title?: string;
  }>;
  dmSessionId?: string;
  initiatorId?: string;
  initiatorName?: string;
  targetId?: string;
  targetName?: string;
  roundCount?: number;
  conclusion?: string;
  memoryCapsule?: MemoryCapsule;
  worktreePath?: string;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  projectId: string;
  batchId?: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  kind: ChatMessageKind;
  content: string;
  timestampLabel?: string;
  meta?: ChatMessageMeta;
  createdAt: number;
}

export interface AttentionRequiredEvent {
  id: string;
  batchId?: string;
  ticketId: string;
  workerId: string;
  workerName: string;
  riskCategory: RiskCategory;
  commandOrPath: string;
  reason: string;
  status: 'pending' | 'approved' | 'modified' | 'rejected';
  modifiedCommand?: string;
  createdAt: number;
  resolvedAt?: number;
}

export interface AttentionDecisionInput {
  attentionId: string;
  action: AttentionDecisionAction;
  modifiedCommand?: string;
  comment?: string;
}

export interface QuotaPoolInfo {
  id: string;
  name: string;
  tier: 'free' | 'main' | 'fallback';
  remainingPercent: number;
  status: 'active' | 'standby' | 'exhausted';
  models: string[];
  displayLabel?: string;
}

export interface MagpieQuotaState {
  pools: QuotaPoolInfo[];
  activePool: string;
  fallbackCount: number;
  totalCalls: number;
}

export interface VaultChunkResult {
  chunkId: string;
  projectId: string;
  empId?: string | null;
  filePath: string;
  section: string;
  content: string;
  wikiLinks: string[];
  embeddingSource: 'magpie' | 'local-onnx';
  score?: number;
  updatedAt: number;
}

export interface VaultNoteRecord {
  id: string;
  projectId: string;
  empId?: string | null;
  title: string;
  filePath: string;
  frontmatter: Record<string, string | string[]>;
  section: '项目背景' | '对话记录' | '记忆';
  content: string;
  wikiLinks: string[];
  updatedAt: number;
}

export interface SpaceItem {
  id: string;
  name: string;
  projectId: string;
  leaderId: string;
  roomTitle: string;
  defaultTab?: CenterTab;
}

export interface VaultInfo {
  vaultPath: string;
  vectorCount: number;
  lastSyncedAt: number;
  embeddingEngine: 'magpie' | 'local-onnx';
  watcherDebounceMs: number;
}

export interface CompanyStateSnapshot {
  spaces: SpaceItem[];
  activeProjectId: string;
  employees: EmployeeProfile[];
  tickets: TicketRecord[];
  batches: BatchDispatchRecord[];
  pendingRecoveryBatches: BatchDispatchRecord[];
  messages: ChatMessage[];
  dmSessions: DmSessionRecord[];
  attentionQueue: AttentionRequiredEvent[];
  quotas: MagpieQuotaState;
  vaultInfo: VaultInfo;
  vaultNotes?: VaultNoteRecord[];
}

export type RealtimeEventType =
  | 'chat:message'
  | 'batch:updated'
  | 'batch:recovery_available'
  | 'ticket:updated'
  | 'employee:status'
  | 'dm:updated'
  | 'attention:required'
  | 'attention:resolved'
  | 'memory:synced'
  | 'quota:updated';

export interface RealtimeEventEnvelope<T = unknown> {
  type: RealtimeEventType;
  timestamp: number;
  payload: T;
}
