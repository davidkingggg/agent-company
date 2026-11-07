// ============================================================================
// Shared TypeScript Domain & Plugin Contracts (dsh-bundle/src/types.ts)
// ============================================================================

export type ModelTier = 'reasoning' | 'fast' | 'creative';

export type TicketStatus = 'planning' | 'in_progress' | 'reviewing' | 'completed' | 'blocked';

export type BatchStatus = 'waiting' | 'converged' | 'failed';

export type EmployeeStatus = 'idle' | 'working' | 'in_dm' | 'blocked' | 'leader_active';

export interface EmployeeProfile {
  id: string;                 // e.g. "emp-leader", "emp-backend", "emp-frontend", "emp-qa"
  name: string;               // e.g. "张主管", "李后端", "王UI", "赵QA"
  role: string;               // e.g. "研发主管", "高级后端工程师", "UI/前端工程师", "测试工程师"
  department: string;         // e.g. "研发一部", "采供项目组"
  avatarColor: string;
  personaPrompt: string;
  modelTier: ModelTier;
  isLeader: boolean;
  status: EmployeeStatus;
  currentTicketId?: string | null;
  createdAt?: number;
}

export interface MemoryCapsule {
  topic: string;
  relevantRefs: string[];     // Obsidian wiki-links, e.g. ["[[API规范v2]]"]
  brief: string;
}

export interface AskColleagueInput {
  targetColleague: string;    // Target employee name or id, e.g. "emp-frontend" or "王UI"
  question: string;           // Clear alignment question
  memoryCapsule?: MemoryCapsule;
}

export interface DmTranscriptEntry {
  round: number;
  senderId: string;
  senderName: string;
  content: string;
  timestamp: number;
}

export interface AskColleagueOutput {
  dmSessionId: string;
  targetColleagueId: string;
  targetColleagueName: string;
  roundsUsed: number;         // Guaranteed <= 3
  conclusion: string;
  transcript: DmTranscriptEntry[];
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
  targetWorkers: string[];                // Parsed from JSON Array
  ticketIds: string[];                    // Parsed from JSON Array
  completedResults: Record<string, string>; // Parsed from JSON Object
  status: BatchStatus;
  currentCalls: number;
  maxCalls: number;
  currentHops: number;
  maxHops: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface CrashRecoveryBatchInfo {
  batch: BatchDispatchRecord;
  completedCount: number;
  totalWorkers: number;
  uncompletedWorkers: string[];
  bannerPrompt: string;
}

export type RiskCategory =
  | 'destructive_cmd'
  | 'env_modification'
  | 'package_install'
  | 'external_network'
  | 'timeout_60s'
  | 'sandbox_escape';

export type AttentionStatus = 'pending' | 'approved' | 'modified' | 'rejected';

export interface AttentionRequiredEvent {
  id: string;
  batchId?: string;
  ticketId: string;
  workerId: string;
  workerName: string;
  riskCategory: RiskCategory;
  commandOrPath: string;
  reason: string;
  status: AttentionStatus;
  modifiedCommand?: string;
  createdAt: number;
  resolvedAt?: number;
}

export type AttentionDecisionAction = 'approve' | 'modify' | 'reject';

export interface AttentionDecisionInput {
  attentionId: string;
  action: AttentionDecisionAction;
  modifiedCommand?: string;   // Required when action === 'modify'
  comment?: string;
}

export interface AttentionResolution {
  attentionId: string;
  action: AttentionDecisionAction;
  approved: boolean;
  finalCommand: string;
  comment?: string;
  resolvedAt: number;
}

export type MessageKind =
  | 'user_goal'
  | 'leader_dispatch'
  | 'worker_progress'
  | 'dm_handoff_card'
  | 'leader_review'
  | 'system_notice';

export interface ChatMessage {
  id: string;
  roomId: string;
  projectId: string;
  batchId?: string | null;
  senderId: string;
  senderName: string;
  senderRole: string;
  kind: MessageKind;
  content: string;
  meta?: Record<string, unknown> | null;
  createdAt: number;
}

export interface DmSessionRecord {
  id: string;
  batchId?: string | null;
  ticketId?: string | null;
  initiatorId: string;
  targetId: string;
  question: string;
  memoryCapsule?: MemoryCapsule | null;
  roundCount: number;
  maxRounds: number;
  status: 'active' | 'completed' | 'intervened';
  conclusion: string;
  createdAt: number;
  updatedAt: number;
  messages?: DmMessageRecord[];
}

export interface DmMessageRecord {
  id: string;
  dmSessionId: string;
  roundNumber: number;        // 1, 2, or 3 (0 for chairman intervention)
  senderId: string;
  senderName: string;
  content: string;
  createdAt: number;
}

export interface WalEventRecord {
  id: number;
  eventType: string;
  batchId?: string | null;
  payload: Record<string, unknown>;
  createdAt: number;
}

export type EmbeddingSource = 'magpie' | 'local-onnx';

export interface VectorChunkRecord {
  chunkId: string;
  projectId: string;
  empId?: string | null;
  filePath: string;
  section: string;
  content: string;
  contentHash: string;
  wikiLinks: string[];
  embeddingSource: EmbeddingSource;
  embedding: number[];
  updatedAt: number;
}

export interface MemorySearchResult {
  chunkId: string;
  projectId: string;
  empId?: string | null;
  filePath: string;
  section: string;
  content: string;
  wikiLinks: string[];
  embeddingSource: EmbeddingSource;
  score: number;              // Cosine similarity in [-1, 1]
  distance: number;           // L2 distance from sqlite-vec
  updatedAt: number;
}

export interface VaultNoteMetadata {
  type: 'project-note' | 'member-memory';
  project: string;
  room_id?: string;
  member?: string;
  persona?: string;
  role?: string;
  tags: string[];
  updated: string;
  [key: string]: unknown;
}

export interface VaultSyncEvent {
  filePath: string;
  projectId: string;
  empId?: string | null;
  chunkCount: number;
  embeddingSource: EmbeddingSource;
  latencyMs: number;
  timestamp: number;
}

export interface MagpiePoolInfo {
  id: string;
  name: string;
  tier: 'free' | 'main' | 'fallback';
  remainingPercent: number;
  status: 'active' | 'standby' | 'exhausted' | 'rate_limited';
  models: string[];
}

export interface MagpieQuotaState {
  pools: MagpiePoolInfo[];
  activePool: string;
  fallbackCount: number;
  totalCalls: number;
  forceOfflineEmbeddings?: boolean;
}

export interface MagpieSimulateInput {
  poolId?: string;
  remainingPercent?: number;
  forceRateLimit?: boolean;
  forceOfflineEmbeddings?: boolean;
}

export interface MagpieRouteInfo {
  session: string;
  selectedPool: string;
  selectedModel: string;
  fallbacksTried: string[];
}

export interface ChatCompletionToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatCompletionMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: ChatCompletionToolCall[];
}

export interface ChatCompletionTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatCompletionRequest {
  model: ModelTier | string;
  messages: ChatCompletionMessage[];
  tools?: ChatCompletionTool[];
  stream?: boolean;
  reasoning_effort?: 'low' | 'medium' | 'high';
  temperature?: number;
  max_tokens?: number;
  employeeId?: string;
  sessionId?: string;
  onToken?: (delta: string) => void;
}

export interface ChatCompletionChoice {
  index: number;
  message: ChatCompletionMessage;
  finish_reason: 'stop' | 'tool_calls' | 'length' | string | null;
}

export interface ChatCompletionResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: ChatCompletionChoice[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  selectedPool?: string;
  selectedModel?: string;
  failoverUsed?: boolean;
}

export interface SpaceInfo {
  id: string;
  name: string;
  projectId: string;
  leaderId: string;
}

export interface VaultInfoState {
  vaultPath: string;
  vectorCount: number;
  lastSyncedAt: number;
  embeddingEngine: EmbeddingSource;
}

export interface CompanyStateSnapshot {
  spaces: SpaceInfo[];
  activeProjectId: string;
  employees: EmployeeProfile[];
  tickets: TicketRecord[];
  batches: BatchDispatchRecord[];
  pendingRecoveryBatches: BatchDispatchRecord[];
  messages: ChatMessage[];
  dmSessions: DmSessionRecord[];
  attentionQueue: AttentionRequiredEvent[];
  quotas: MagpieQuotaState;
  vaultInfo: VaultInfoState;
}

export type DshEventType =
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

export interface DshEventEnvelope<T = unknown> {
  type: DshEventType;
  timestamp: number;
  payload: T;
}
