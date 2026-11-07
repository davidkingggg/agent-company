import { create } from 'zustand';
import type {
  AttentionDecisionAction,
  AttentionRequiredEvent,
  BatchDispatchRecord,
  CenterTab,
  ChatMessage,
  CompanyStateSnapshot,
  DmMessageRecord,
  DmSessionRecord,
  EmployeeProfile,
  MagpieQuotaState,
  RealtimeEventEnvelope,
  SpaceItem,
  TicketRecord,
  VaultChunkResult,
  VaultInfo,
  VaultNoteRecord,
} from '../types';

const DSH_BASE_URL = 'http://127.0.0.1:18889';
const MAGPIE_BASE_URL = 'http://127.0.0.1:18888';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
    };
  }
}

export function createInitialCompanyState(): CompanyStateSnapshot {
  const now = 1762530240000;

  const spaces: SpaceItem[] = [
    {
      id: 'space-hq',
      name: '战略指挥部',
      projectId: 'procurement-refactor',
      leaderId: 'emp-leader',
      roomTitle: '战略指挥部总调度室',
      defaultTab: 'chat',
    },
    {
      id: 'space-rd1',
      name: '研发一部',
      projectId: 'procurement-refactor',
      leaderId: 'emp-leader',
      roomTitle: '研发一部技术协同群',
      defaultTab: 'chat',
    },
    {
      id: 'space-procurement',
      name: '采供项目组',
      projectId: 'procurement-refactor',
      leaderId: 'emp-leader',
      roomTitle: '采供系统大重构项目组',
      defaultTab: 'chat',
    },
    {
      id: 'space-board',
      name: '工单总看板',
      projectId: 'procurement-refactor',
      leaderId: 'emp-leader',
      roomTitle: '采供系统大重构项目组',
      defaultTab: 'board',
    },
  ];

  const employees: EmployeeProfile[] = [
    {
      id: 'emp-leader',
      name: '张主管',
      role: '架构与研发主管',
      department: '研发一部',
      avatarColor: '#10B981',
      personaPrompt:
        '负责全局需求拆解、Worktree 分支派发、_fan_out 批次汇聚屏障把控与 git merge --squash 代码审查合并。',
      modelTier: 'reasoning',
      isLeader: true,
      status: 'leader_active',
      currentTicketId: null,
    },
    {
      id: 'emp-backend',
      name: '李后端',
      role: '高级后端工程师',
      department: '研发一部',
      avatarColor: '#F59E0B',
      personaPrompt:
        '专注微服务架构、Token 鉴权、RBAC 权限模型与 SQLite/PostgreSQL 高并发存储实现。',
      modelTier: 'reasoning',
      isLeader: false,
      status: 'working',
      currentTicketId: 'tk-102',
    },
    {
      id: 'emp-frontend',
      name: '王UI',
      role: '前端与UI设计师',
      department: '采供项目组',
      avatarColor: '#3B82F6',
      personaPrompt:
        '专注 React 19、Tailwind CSS 企业级桌面界面、Axios 鉴权拦截器与状态同步交互实现。',
      modelTier: 'creative',
      isLeader: false,
      status: 'in_dm',
      currentTicketId: 'tk-103',
    },
    {
      id: 'emp-qa',
      name: '赵QA',
      role: '测试与质量工程师',
      department: '研发一部',
      avatarColor: '#94A3B8',
      personaPrompt:
        '负责全链路自动化验收测试、边界条件覆盖与高危命令合规性回归验证。',
      modelTier: 'fast',
      isLeader: false,
      status: 'idle',
      currentTicketId: null,
    },
  ];

  const tickets: TicketRecord[] = [
    {
      id: 'tk-102',
      projectId: 'procurement-refactor',
      batchId: 'B04',
      title: '采供平台 Token 鉴权与 RBAC 接口重构',
      description: '在独立 Worktree 中实现双 Token 轮换与 RBAC 角色权限校验中间件',
      leaderId: 'emp-leader',
      assigneeId: 'emp-backend',
      status: 'in_progress',
      worktreePath: '.worktrees/tk-102',
      branchName: 'ticket-tk-102',
      filesChanged: 3,
      testPassed: false,
      resultSummary: '分支正常 (改动 3)',
      createdAt: now - 360000,
      updatedAt: now - 60000,
    },
    {
      id: 'tk-103',
      projectId: 'procurement-refactor',
      batchId: 'B04',
      title: '采供前端工作台与鉴权拦截器联调',
      description: '对接 REST JSON 鉴权契约，实现 Bearer Header 自动刷新与重放队列',
      leaderId: 'emp-leader',
      assigneeId: 'emp-frontend',
      status: 'reviewing',
      worktreePath: '.worktrees/tk-103',
      branchName: 'ticket-tk-103',
      filesChanged: 5,
      testPassed: true,
      resultSummary: '测试通过 (待合并)',
      createdAt: now - 350000,
      updatedAt: now - 30000,
    },
    {
      id: 'tk-101',
      projectId: 'procurement-refactor',
      batchId: 'B03',
      title: '采供系统数据库 Schema 与基础类型定义',
      description: '初始化核心表结构与通用错误码定义并合入主分支',
      leaderId: 'emp-leader',
      assigneeId: 'emp-leader',
      status: 'completed',
      worktreePath: '.worktrees/tk-101',
      branchName: 'ticket-tk-101',
      filesChanged: 4,
      testPassed: true,
      resultSummary: '已合并至 main (git merge --squash)',
      createdAt: now - 720000,
      updatedAt: now - 400000,
    },
    {
      id: 'tk-104',
      projectId: 'procurement-refactor',
      batchId: 'B04',
      title: '采供鉴权闭环端到端契约测试套件',
      description: '编写双 Token 过期刷新、并发重放与越权拦截集成测试',
      leaderId: 'emp-leader',
      assigneeId: 'emp-qa',
      status: 'planning',
      worktreePath: '.worktrees/tk-104',
      branchName: 'ticket-tk-104',
      filesChanged: 0,
      testPassed: false,
      resultSummary: '待前后端分支合入后触发',
      createdAt: now - 300000,
      updatedAt: now - 300000,
    },
    {
      id: 'tk-105',
      projectId: 'procurement-refactor',
      batchId: 'B04',
      title: '引入 @auth/core 外部依赖包安全审查',
      description: '李后端申请安装 @auth/core，已被安全网关拦截等待董事长审批',
      leaderId: 'emp-leader',
      assigneeId: 'emp-backend',
      status: 'blocked',
      worktreePath: '.worktrees/tk-102',
      branchName: 'ticket-tk-102',
      filesChanged: 3,
      testPassed: false,
      resultSummary: '高危拦截挂起：等待审批 npm i @auth/core',
      createdAt: now - 120000,
      updatedAt: now - 20000,
    },
  ];

  const batchB04: BatchDispatchRecord = {
    batchId: 'B04',
    projectId: 'procurement-refactor',
    roomId: 'space-procurement',
    leaderId: 'emp-leader',
    userGoal: '完成采供系统 Token 鉴权模块与前端工作台大重构，并通过契约测试',
    targetWorkers: ['emp-backend', 'emp-frontend', 'emp-qa'],
    ticketIds: ['tk-102', 'tk-103', 'tk-104'],
    completedResults: {
      'emp-backend': '已完成 RBAC 鉴权核心接口草案 (.worktrees/tk-102)',
      'emp-frontend': '已完成前端鉴权拦截器与私聊契约对齐 (.worktrees/tk-103)',
    },
    status: 'waiting',
    currentCalls: 14,
    maxCalls: 400,
    currentHops: 2,
    maxHops: 108,
    createdAt: now - 360000,
    updatedAt: now - 20000,
  };

  const dmSessions: DmSessionRecord[] = [
    {
      id: 'dm-101',
      batchId: 'B04',
      ticketId: 'tk-102',
      initiatorId: 'emp-backend',
      initiatorName: '李后端',
      targetId: 'emp-frontend',
      targetName: '王UI',
      question: '采供重构鉴权 Token 刷新契约用 Header 还是 Cookie？错误码结构如何统一？',
      memoryCapsule: {
        topic: '采供系统 Token 鉴权契约对齐',
        relevantRefs: ['[[API规范v2]]', '[[采供安全基线]]'],
        brief: '后端准备将 JWT 升级为双 Token 轮换机制，需与前端对齐 Header 透传格式与 401 刷新重放规范。',
      },
      roundCount: 2,
      maxRounds: 3,
      status: 'completed',
      conclusion: '统一采用 REST JSON 契约，通过 Authorization Bearer Header 透传刷新令牌，错误码统一返回 { code, message, traceId }。',
      antiDeadlockStripped: true,
      messages: [
        {
          id: 'dm-msg-1',
          dmSessionId: 'dm-101',
          roundNumber: 1,
          senderId: 'emp-backend',
          senderName: '李后端',
          content:
            '呼叫 @王UI，我正在 .worktrees/tk-102 编写鉴权中间件。根据 [[API规范v2]]，双 Token 刷新建议走 REST JSON + Authorization Bearer Header，前端拦截器是否方便对接？',
          createdAt: now - 240000,
        },
        {
          id: 'dm-msg-2',
          dmSessionId: 'dm-101',
          roundNumber: 1,
          senderId: 'emp-frontend',
          senderName: '王UI',
          content:
            '收到 @李后端！桌面端 Tauri Webview 下使用 Bearer Header 比跨站 Cookie 更稳定。请确保 401 响应体包含标准错误码 `AUTH_TOKEN_EXPIRED` 以便我触发静默刷新队列。',
          createdAt: now - 210000,
        },
        {
          id: 'dm-msg-3',
          dmSessionId: 'dm-101',
          roundNumber: 2,
          senderId: 'emp-backend',
          senderName: '李后端',
          content:
            '已确认！我会在 `POST /api/v2/auth/refresh` 返回 `{ code: 0, data: { accessToken, refreshToken, expiresIn: 3600 } }`，异常统一返回 `{ code: "AUTH_TOKEN_EXPIRED", message, traceId }`。',
          createdAt: now - 180000,
        },
        {
          id: 'dm-msg-4',
          dmSessionId: 'dm-101',
          roundNumber: 2,
          senderId: 'emp-frontend',
          senderName: '王UI',
          content:
            '完全对齐！我已在 .worktrees/tk-103 同步更新 TypeScript 接口定义并通过全部单元测试。结论：统一采用 REST JSON 契约。',
          createdAt: now - 150000,
        },
      ],
      createdAt: now - 240000,
      updatedAt: now - 150000,
    },
  ];

  const messages: ChatMessage[] = [
    {
      id: 'msg-101',
      roomId: 'space-procurement',
      projectId: 'procurement-refactor',
      batchId: 'B04',
      senderId: 'chairman',
      senderName: '董事长',
      senderRole: 'Chairman',
      kind: 'user_goal',
      timestampLabel: '10:22',
      content: '请张主管组织团队完成采供系统 Token 鉴权模块与前端工作台大重构，要求在独立 Worktree 并发开发并完成接口对齐。',
      createdAt: now - 400000,
    },
    {
      id: 'msg-102',
      roomId: 'space-procurement',
      projectId: 'procurement-refactor',
      batchId: 'B04',
      senderId: 'emp-leader',
      senderName: '张主管',
      senderRole: '架构与研发主管',
      kind: 'leader_dispatch',
      timestampLabel: '10:24',
      content: '已将重构目标拆解为并发工单，开辟独立 Git Worktree 隔离环境并启动 `_fan_out` 批次汇聚屏障：',
      meta: {
        batchId: 'B04',
        tickets: [
          {
            ticketId: 'tk-102',
            assigneeId: 'emp-backend',
            assigneeName: '李后端',
            worktreePath: 'worktrees/tk-102',
            title: '采供平台 Token 鉴权与 RBAC 接口重构',
          },
          {
            ticketId: 'tk-103',
            assigneeId: 'emp-frontend',
            assigneeName: '王UI',
            worktreePath: 'worktrees/tk-103',
            title: '采供前端工作台与鉴权拦截器联调',
          },
        ],
      },
      createdAt: now - 360000,
    },
    {
      id: 'msg-103',
      roomId: 'space-procurement',
      projectId: 'procurement-refactor',
      batchId: 'B04',
      senderId: 'emp-backend',
      senderName: '李后端',
      senderRole: '高级后端工程师',
      kind: 'dm_handoff_card',
      timestampLabel: '10:26',
      content: '统一采用 REST JSON 契约',
      meta: {
        batchId: 'B04',
        dmSessionId: 'dm-101',
        initiatorId: 'emp-backend',
        initiatorName: '李后端',
        targetId: 'emp-frontend',
        targetName: '王UI',
        roundCount: 2,
        conclusion: '统一采用 REST JSON 契约',
        memoryCapsule: dmSessions[0].memoryCapsule,
      },
      createdAt: now - 150000,
    },
    {
      id: 'msg-104',
      roomId: 'space-procurement',
      projectId: 'procurement-refactor',
      batchId: 'B04',
      senderId: 'emp-frontend',
      senderName: '王UI',
      senderRole: '前端与UI设计师',
      kind: 'worker_progress',
      timestampLabel: '10:27',
      content:
        '已完成 `.worktrees/tk-103` 前端鉴权拦截器改造，参考 `[[API规范v2]]` 与 `[[采供安全基线]]`，单测全部通过 ($\\mathcal{O}(1)$ 令牌刷新队列)：\n```ts\nexport async function refreshBearerToken(refreshToken: string) {\n  return invokeApi(\'/api/v2/auth/refresh\', { method: \'POST\', token: refreshToken });\n}\n```',
      meta: {
        batchId: 'B04',
        worktreePath: '.worktrees/tk-103',
      },
      createdAt: now - 90000,
    },
  ];

  const attentionQueue: AttentionRequiredEvent[] = [
    {
      id: 'att-201',
      batchId: 'B04',
      ticketId: 'tk-102',
      workerId: 'emp-backend',
      workerName: '李后端',
      riskCategory: 'package_install',
      commandOrPath: 'npm i @auth/core',
      reason: '采供平台 Token 鉴权',
      status: 'pending',
      createdAt: now - 60000,
    },
  ];

  const quotas: MagpieQuotaState = {
    pools: [
      {
        id: 'pool-free-codebuddy',
        name: 'CodeBuddy',
        tier: 'free',
        remainingPercent: 82,
        status: 'active',
        models: ['codebuddy-deepseek-v3', 'codebuddy-claude-3-7'],
        displayLabel: 'CodeBuddy: 82% 免费额度',
      },
      {
        id: 'pool-main-deepseek',
        name: 'DeepSeek V3',
        tier: 'main',
        remainingPercent: 100,
        status: 'standby',
        models: ['deepseek-reasoner', 'deepseek-chat'],
        displayLabel: 'DeepSeek V3: 正常 (备用)',
      },
      {
        id: 'pool-main-claude',
        name: 'Claude 3.7 / Kimi',
        tier: 'fallback',
        remainingPercent: 96,
        status: 'standby',
        models: ['claude-3-7-sonnet', 'kimi-k2'],
        displayLabel: 'Claude 3.7 / Kimi: 96% (兜底)',
      },
    ],
    activePool: 'pool-free-codebuddy',
    fallbackCount: 0,
    totalCalls: 14,
  };

  const vaultInfo: VaultInfo = {
    vaultPath: '~/.agent-company/vault/projects/procurement-refactor',
    vectorCount: 28,
    lastSyncedAt: now - 30000,
    embeddingEngine: 'magpie',
    watcherDebounceMs: 1000,
  };

  const vaultNotes: VaultNoteRecord[] = [
    {
      id: 'note-project-main',
      projectId: 'procurement-refactor',
      empId: null,
      title: 'project.md — 采供系统大重构共享记忆',
      filePath: '~/.agent-company/vault/projects/procurement-refactor/project.md',
      frontmatter: {
        project: 'procurement-refactor',
        owner: 'emp-leader',
        tags: ['architecture', 'auth', 'worktree'],
      },
      section: '项目背景',
      content:
        '---\nproject: procurement-refactor\nowner: emp-leader\n---\n# 项目背景\n采供系统 v2.0 升级采用双 Token 轮换架构，遵循 [[API规范v2]] 与 [[采供安全基线]]。\n\n# 对话记录\n- 批次 #B04：李后端与王UI通过 `ask_colleague` 达成 REST JSON 鉴权契约对齐。',
      wikiLinks: ['[[API规范v2]]', '[[采供安全基线]]'],
      updatedAt: now - 30000,
    },
    {
      id: 'note-emp-backend',
      projectId: 'procurement-refactor',
      empId: 'emp-backend',
      title: 'memory/emp-backend.md — 李后端个人专属心得',
      filePath: '~/.agent-company/vault/projects/procurement-refactor/memory/emp-backend.md',
      frontmatter: {
        employee: 'emp-backend',
        name: '李后端',
        tier: 'reasoning',
      },
      section: '记忆',
      content:
        '---\nemployee: emp-backend\nname: 李后端\n---\n# 记忆\n在 `.worktrees/tk-102` 编写鉴权逻辑时，与 [[王UI]] 对齐了 [[API规范v2]] 的 Bearer Header 规范以及 [[采供安全基线]] 的签名校验。',
      wikiLinks: ['[[王UI]]', '[[API规范v2]]', '[[采供安全基线]]'],
      updatedAt: now - 45000,
    },
    {
      id: 'note-emp-frontend',
      projectId: 'procurement-refactor',
      empId: 'emp-frontend',
      title: 'memory/emp-frontend.md — 王UI个人专属心得',
      filePath: '~/.agent-company/vault/projects/procurement-refactor/memory/emp-frontend.md',
      frontmatter: {
        employee: 'emp-frontend',
        name: '王UI',
        tier: 'creative',
      },
      section: '记忆',
      content:
        '---\nemployee: emp-frontend\nname: 王UI\n---\n# 记忆\n前端工作台在 `.worktrees/tk-103` 实现了无感 Token 刷新拦截器，关联 [[API规范v2]]。',
      wikiLinks: ['[[API规范v2]]'],
      updatedAt: now - 40000,
    },
  ];

  return {
    spaces,
    activeProjectId: 'procurement-refactor',
    employees,
    tickets,
    batches: [batchB04],
    pendingRecoveryBatches: [batchB04],
    messages,
    dmSessions,
    attentionQueue,
    quotas,
    vaultInfo,
    vaultNotes,
  };
}

export interface CompanyStoreState extends CompanyStateSnapshot {
  activeSpaceId: string;
  activeCenterTab: CenterTab;
  selectedDmSessionId: string | null;
  isDmDrawerOpen: boolean;
  isOnboardingModalOpen: boolean;
  editingEmployee: EmployeeProfile | null;
  connectionStatus: 'connected' | 'local_ready' | 'reconnecting';
  lastOpenedExplorerPath: string | null;
  selectedWikiLinkFilter: string | null;
  memorySearchResults: VaultChunkResult[];
  vaultNotes: VaultNoteRecord[];
  errorBanner: string | null;

  // Actions
  resetToInitialState: () => void;
  selectSpace: (spaceId: string) => void;
  setCenterTab: (tab: CenterTab) => void;
  openDmDrawer: (dmSessionId: string) => void;
  closeDmDrawer: () => void;
  openOnboardingModal: (employee?: EmployeeProfile | null) => void;
  closeOnboardingModal: () => void;
  setWikiLinkFilter: (wikiLink: string | null) => void;
  clearErrorBanner: () => void;

  // Backend / IPC / Domain Actions
  hydrateFromBackend: () => Promise<boolean>;
  connectEventStream: () => () => void;
  handleRealtimeEvent: (event: RealtimeEventEnvelope) => void;
  dispatchTask: (
    goal: string,
    options?: { simulateRedLightCmd?: string; simulateHangCmd?: boolean }
  ) => Promise<{ ok: boolean; batchId?: string; error?: string }>;
  recoverBatch: (
    batchId: string,
    action: 'resume' | 'abandon'
  ) => Promise<{ ok: boolean; status: string }>;
  interveneDm: (
    dmSessionId: string,
    message: string
  ) => Promise<{ ok: boolean; error?: string }>;
  decideAttention: (
    attentionId: string,
    action: AttentionDecisionAction,
    modifiedCommand?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  saveEmployee: (
    input: Omit<EmployeeProfile, 'status'> & { status?: EmployeeProfile['status'] },
    isUpdate?: boolean
  ) => Promise<{ ok: boolean; employee?: EmployeeProfile; error?: string }>;
  openWorktreeInExplorer: (worktreePath: string) => Promise<{ ok: boolean; path: string }>;
  simulateQuotaExhaustion: (options?: {
    poolId?: string;
    remainingPercent?: number;
    forceOfflineEmbeddings?: boolean;
  }) => Promise<{ ok: boolean }>;
  searchMemory: (query: string) => Promise<VaultChunkResult[]>;
  editVaultNote: (input: {
    projectId?: string;
    empId?: string | null;
    section: '项目背景' | '对话记录' | '记忆';
    content: string;
  }) => Promise<{ ok: boolean }>;
  gracefulShutdown: () => Promise<{ ok: boolean; steps: string[] }>;
}

async function safeFetchJson(url: string, init?: RequestInit): Promise<unknown | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers || {}),
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export const useCompanyStore = create<CompanyStoreState>((set, get) => {
  const initial = createInitialCompanyState();

  return {
    ...initial,
    vaultNotes: initial.vaultNotes ?? [],
    activeSpaceId: 'space-procurement',
    activeCenterTab: 'chat',
    selectedDmSessionId: 'dm-101',
    isDmDrawerOpen: false,
    isOnboardingModalOpen: false,
    editingEmployee: null,
    connectionStatus: 'local_ready',
    lastOpenedExplorerPath: null,
    selectedWikiLinkFilter: null,
    memorySearchResults: [],
    errorBanner: null,

    resetToInitialState: () => {
      const fresh = createInitialCompanyState();
      set({
        ...fresh,
        vaultNotes: fresh.vaultNotes ?? [],
        activeSpaceId: 'space-procurement',
        activeCenterTab: 'chat',
        selectedDmSessionId: 'dm-101',
        isDmDrawerOpen: false,
        isOnboardingModalOpen: false,
        editingEmployee: null,
        connectionStatus: 'local_ready',
        lastOpenedExplorerPath: null,
        selectedWikiLinkFilter: null,
        memorySearchResults: [],
        errorBanner: null,
      });
    },

    selectSpace: (spaceId: string) => {
      const space = get().spaces.find((s) => s.id === spaceId);
      set({
        activeSpaceId: spaceId,
        activeProjectId: space?.projectId ?? get().activeProjectId,
        activeCenterTab: space?.defaultTab ?? 'chat',
      });
    },

    setCenterTab: (tab: CenterTab) => {
      set({ activeCenterTab: tab });
    },

    openDmDrawer: (dmSessionId: string) => {
      set({
        selectedDmSessionId: dmSessionId,
        isDmDrawerOpen: true,
      });
    },

    closeDmDrawer: () => {
      set({ isDmDrawerOpen: false });
    },

    openOnboardingModal: (employee = null) => {
      set({
        editingEmployee: employee ?? null,
        isOnboardingModalOpen: true,
        errorBanner: null,
      });
    },

    closeOnboardingModal: () => {
      set({
        editingEmployee: null,
        isOnboardingModalOpen: false,
      });
    },

    setWikiLinkFilter: (wikiLink: string | null) => {
      set({ selectedWikiLinkFilter: wikiLink });
    },

    clearErrorBanner: () => {
      set({ errorBanner: null });
    },

    hydrateFromBackend: async () => {
      const data = (await safeFetchJson(`${DSH_BASE_URL}/api/state`)) as Partial<CompanyStateSnapshot> | null;
      if (!data || typeof data !== 'object') {
        return false;
      }
      set((state) => ({
        spaces: Array.isArray(data.spaces) && data.spaces.length > 0 ? data.spaces : state.spaces,
        activeProjectId: data.activeProjectId || state.activeProjectId,
        employees:
          Array.isArray(data.employees) && data.employees.length > 0
            ? data.employees
            : state.employees,
        tickets:
          Array.isArray(data.tickets) && data.tickets.length > 0 ? data.tickets : state.tickets,
        batches:
          Array.isArray(data.batches) && data.batches.length > 0 ? data.batches : state.batches,
        pendingRecoveryBatches: Array.isArray(data.pendingRecoveryBatches)
          ? data.pendingRecoveryBatches
          : state.pendingRecoveryBatches,
        messages:
          Array.isArray(data.messages) && data.messages.length > 0 ? data.messages : state.messages,
        dmSessions:
          Array.isArray(data.dmSessions) && data.dmSessions.length > 0
            ? data.dmSessions
            : state.dmSessions,
        attentionQueue: Array.isArray(data.attentionQueue)
          ? data.attentionQueue
          : state.attentionQueue,
        quotas: data.quotas ?? state.quotas,
        vaultInfo: data.vaultInfo ? { ...state.vaultInfo, ...data.vaultInfo } : state.vaultInfo,
        connectionStatus: 'connected',
      }));
      return true;
    },

    connectEventStream: () => {
      if (typeof window === 'undefined' || typeof window.EventSource === 'undefined') {
        return () => {};
      }
      try {
        const es = new window.EventSource(`${DSH_BASE_URL}/api/events`);
        es.onopen = () => {
          set({ connectionStatus: 'connected' });
        };
        es.onmessage = (ev) => {
          try {
            const parsed = JSON.parse(ev.data) as RealtimeEventEnvelope;
            if (parsed && parsed.type) {
              get().handleRealtimeEvent(parsed);
            }
          } catch {
            // ignore malformed frame
          }
        };
        es.onerror = () => {
          set({ connectionStatus: 'local_ready' });
        };
        return () => {
          es.close();
        };
      } catch {
        return () => {};
      }
    },

    handleRealtimeEvent: (event: RealtimeEventEnvelope) => {
      const { type, payload } = event;
      switch (type) {
        case 'chat:message': {
          const msg = payload as ChatMessage;
          if (!msg || !msg.id) return;
          set((state) => ({
            messages: state.messages.some((m) => m.id === msg.id)
              ? state.messages.map((m) => (m.id === msg.id ? msg : m))
              : [...state.messages, msg],
          }));
          break;
        }
        case 'batch:updated': {
          const batch = payload as BatchDispatchRecord;
          if (!batch || !batch.batchId) return;
          set((state) => ({
            batches: state.batches.some((b) => b.batchId === batch.batchId)
              ? state.batches.map((b) => (b.batchId === batch.batchId ? batch : b))
              : [...state.batches, batch],
            pendingRecoveryBatches:
              batch.status === 'waiting'
                ? state.pendingRecoveryBatches.map((b) =>
                    b.batchId === batch.batchId ? batch : b
                  )
                : state.pendingRecoveryBatches.filter((b) => b.batchId !== batch.batchId),
          }));
          break;
        }
        case 'batch:recovery_available': {
          const batch = payload as BatchDispatchRecord;
          if (!batch || !batch.batchId) return;
          set((state) => ({
            pendingRecoveryBatches: state.pendingRecoveryBatches.some(
              (b) => b.batchId === batch.batchId
            )
              ? state.pendingRecoveryBatches.map((b) =>
                  b.batchId === batch.batchId ? batch : b
                )
              : [...state.pendingRecoveryBatches, batch],
          }));
          break;
        }
        case 'ticket:updated': {
          const ticket = payload as TicketRecord;
          if (!ticket || !ticket.id) return;
          set((state) => ({
            tickets: state.tickets.some((t) => t.id === ticket.id)
              ? state.tickets.map((t) => (t.id === ticket.id ? ticket : t))
              : [...state.tickets, ticket],
          }));
          break;
        }
        case 'employee:status': {
          const empUpdate = payload as {
            id: string;
            status: EmployeeProfile['status'];
            currentTicketId?: string | null;
          };
          if (!empUpdate || !empUpdate.id) return;
          set((state) => ({
            employees: state.employees.map((emp) =>
              emp.id === empUpdate.id
                ? {
                    ...emp,
                    status: empUpdate.status,
                    currentTicketId:
                      empUpdate.currentTicketId !== undefined
                        ? empUpdate.currentTicketId
                        : emp.currentTicketId,
                  }
                : emp
            ),
          }));
          break;
        }
        case 'dm:updated': {
          const dm = payload as DmSessionRecord;
          if (!dm || !dm.id) return;
          set((state) => ({
            dmSessions: state.dmSessions.some((s) => s.id === dm.id)
              ? state.dmSessions.map((s) => (s.id === dm.id ? dm : s))
              : [...state.dmSessions, dm],
          }));
          break;
        }
        case 'attention:required': {
          const att = payload as AttentionRequiredEvent;
          if (!att || !att.id) return;
          set((state) => ({
            attentionQueue: state.attentionQueue.some((a) => a.id === att.id)
              ? state.attentionQueue.map((a) => (a.id === att.id ? att : a))
              : [att, ...state.attentionQueue],
          }));
          break;
        }
        case 'attention:resolved': {
          const resolved = payload as { id: string; status: AttentionRequiredEvent['status']; modifiedCommand?: string };
          if (!resolved || !resolved.id) return;
          set((state) => ({
            attentionQueue: state.attentionQueue.filter((a) => a.id !== resolved.id),
          }));
          break;
        }
        case 'memory:synced': {
          const syncInfo = payload as {
            filePath?: string;
            chunkCount?: number;
            embeddingSource?: 'magpie' | 'local-onnx';
          };
          set((state) => ({
            vaultInfo: {
              ...state.vaultInfo,
              vectorCount: syncInfo.chunkCount ?? state.vaultInfo.vectorCount + 1,
              embeddingEngine: syncInfo.embeddingSource ?? state.vaultInfo.embeddingEngine,
              lastSyncedAt: Date.now(),
            },
          }));
          break;
        }
        case 'quota:updated': {
          const q = payload as MagpieQuotaState;
          if (!q || !Array.isArray(q.pools)) return;
          set({ quotas: q });
          break;
        }
      }
    },

    dispatchTask: async (goal, options) => {
      const trimmed = goal.trim();
      if (!trimmed) {
        set({ errorBanner: '任务目标不能为空，请输入需要张主管拆解的需求描述。' });
        return { ok: false, error: 'EMPTY_GOAL' };
      }

      const state = get();
      const now = Date.now();
      const nextNum = state.batches.length + 4;
      const batchId = `B0${nextNum}`;
      const tkBackId = `tk-${105 + state.tickets.length}`;
      const tkFrontId = `tk-${106 + state.tickets.length}`;

      const userMsg: ChatMessage = {
        id: `msg-user-${now}`,
        roomId: state.activeSpaceId,
        projectId: state.activeProjectId,
        batchId,
        senderId: 'chairman',
        senderName: '董事长',
        senderRole: 'Chairman',
        kind: 'user_goal',
        timestampLabel: '刚刚',
        content: trimmed,
        createdAt: now,
      };

      const newTickets: TicketRecord[] = [
        {
          id: tkBackId,
          projectId: state.activeProjectId,
          batchId,
          title: `${trimmed.slice(0, 22)} (后端实现)`,
          description: `由张主管拆解派发：${trimmed}`,
          leaderId: 'emp-leader',
          assigneeId: 'emp-backend',
          status: 'in_progress',
          worktreePath: `.worktrees/${tkBackId}`,
          branchName: `ticket-${tkBackId}`,
          filesChanged: 2,
          testPassed: true,
          resultSummary: `分支正常 (改动 2)`,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: tkFrontId,
          projectId: state.activeProjectId,
          batchId,
          title: `${trimmed.slice(0, 22)} (前端联调)`,
          description: `由张主管拆解派发：${trimmed}`,
          leaderId: 'emp-leader',
          assigneeId: 'emp-frontend',
          status: 'in_progress',
          worktreePath: `.worktrees/${tkFrontId}`,
          branchName: `ticket-${tkFrontId}`,
          filesChanged: 1,
          testPassed: true,
          resultSummary: `分支正常 (改动 1)`,
          createdAt: now,
          updatedAt: now,
        },
      ];

      const leaderDispatchMsg: ChatMessage = {
        id: `msg-dispatch-${now}`,
        roomId: state.activeSpaceId,
        projectId: state.activeProjectId,
        batchId,
        senderId: 'emp-leader',
        senderName: '张主管',
        senderRole: '架构与研发主管',
        kind: 'leader_dispatch',
        timestampLabel: '刚刚',
        content: `已接收董事长指令「${trimmed}」，完成需求拆解并开辟独立 Git Worktree 并发执行：`,
        meta: {
          batchId,
          tickets: [
            {
              ticketId: tkBackId,
              assigneeId: 'emp-backend',
              assigneeName: '李后端',
              worktreePath: `worktrees/${tkBackId}`,
              title: newTickets[0].title,
            },
            {
              ticketId: tkFrontId,
              assigneeId: 'emp-frontend',
              assigneeName: '王UI',
              worktreePath: `worktrees/${tkFrontId}`,
              title: newTickets[1].title,
            },
          ],
        },
        createdAt: now + 10,
      };

      const newBatch: BatchDispatchRecord = {
        batchId,
        projectId: state.activeProjectId,
        roomId: state.activeSpaceId,
        leaderId: 'emp-leader',
        userGoal: trimmed,
        targetWorkers: ['emp-backend', 'emp-frontend'],
        ticketIds: [tkBackId, tkFrontId],
        completedResults: {},
        status: 'waiting',
        currentCalls: (state.batches[0]?.currentCalls ?? 14) + 2,
        maxCalls: 400,
        currentHops: (state.batches[0]?.currentHops ?? 2) + 1,
        maxHops: 108,
        createdAt: now,
        updatedAt: now,
      };

      set((prev) => ({
        errorBanner: null,
        messages: [...prev.messages, userMsg, leaderDispatchMsg],
        tickets: [...newTickets, ...prev.tickets],
        batches: [newBatch, ...prev.batches],
        quotas: {
          ...prev.quotas,
          totalCalls: prev.quotas.totalCalls + 2,
        },
      }));

      await safeFetchJson(`${DSH_BASE_URL}/api/tasks/dispatch`, {
        method: 'POST',
        body: JSON.stringify({
          projectId: state.activeProjectId,
          roomId: state.activeSpaceId,
          goal: trimmed,
          ...options,
        }),
      });

      return { ok: true, batchId };
    },

    recoverBatch: async (batchId, action) => {
      const state = get();
      const target =
        state.pendingRecoveryBatches.find((b) => b.batchId === batchId) ||
        state.batches.find((b) => b.batchId === batchId);

      const now = Date.now();
      const nextStatus = action === 'resume' ? 'converged' : 'failed';

      const completedCount = target ? Object.keys(target.completedResults).length : 2;
      const totalWorkers = target ? target.targetWorkers.length : 3;

      const noticeMsg: ChatMessage = {
        id: `msg-recover-${now}`,
        roomId: state.activeSpaceId,
        projectId: state.activeProjectId,
        batchId,
        senderId: 'emp-leader',
        senderName: '张主管',
        senderRole: '架构与研发主管',
        kind: 'leader_review',
        timestampLabel: '刚刚',
        content:
          action === 'resume'
            ? `⚡ [断点续跑完成] 批次 #${batchId} 已直接复用崩溃前已完成的 ${completedCount}/${totalWorkers} 名成员产出（保留预算计数 Calls=${target?.currentCalls ?? 14}），仅重跑未完成工单并通过 _fan_out 汇聚与 git merge --squash 合并！`
            : `🛑 [批次已放弃] 批次 #${batchId} 已按董事长指令终止并清理临时挂起状态。`,
        createdAt: now,
      };

      set((prev) => ({
        pendingRecoveryBatches: prev.pendingRecoveryBatches.filter((b) => b.batchId !== batchId),
        batches: prev.batches.map((b) =>
          b.batchId === batchId
            ? {
                ...b,
                status: nextStatus,
                completedResults:
                  action === 'resume'
                    ? {
                        ...b.completedResults,
                        'emp-qa': '断点续跑完成全链路回归测试并通过验收',
                      }
                    : b.completedResults,
                currentCalls: action === 'resume' ? b.currentCalls + 1 : b.currentCalls,
              }
            : b
        ),
        tickets:
          action === 'resume'
            ? prev.tickets.map((t) =>
                t.batchId === batchId && t.status === 'planning'
                  ? {
                      ...t,
                      status: 'completed',
                      testPassed: true,
                      filesChanged: 2,
                      resultSummary: '断点续跑完成并已合并',
                    }
                  : t
              )
            : prev.tickets,
        messages: [...prev.messages, noticeMsg],
      }));

      await safeFetchJson(`${DSH_BASE_URL}/api/batches/${batchId}/recover`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });

      return { ok: true, status: nextStatus };
    },

    interveneDm: async (dmSessionId, message) => {
      const trimmed = message.trim();
      if (!trimmed) {
        return { ok: false, error: 'EMPTY_INTERVENTION' };
      }

      const now = Date.now();
      const interventionRecord: DmMessageRecord = {
        id: `dm-chairman-${now}`,
        dmSessionId,
        roundNumber: 0,
        senderId: 'chairman',
        senderName: '👑 董事长 (介入指令)',
        content: trimmed,
        createdAt: now,
      };

      set((prev) => ({
        dmSessions: prev.dmSessions.map((session) =>
          session.id === dmSessionId
            ? {
                ...session,
                status: 'intervened',
                conclusion: `${session.conclusion}（已纳入董事长介入指令：${trimmed}）`,
                messages: [...session.messages, interventionRecord],
                updatedAt: now,
              }
            : session
        ),
      }));

      await safeFetchJson(`${DSH_BASE_URL}/api/dm/${dmSessionId}/intervene`, {
        method: 'POST',
        body: JSON.stringify({ message: trimmed }),
      });

      return { ok: true };
    },

    decideAttention: async (attentionId, action, modifiedCommand) => {
      if (action === 'modify' && (!modifiedCommand || !modifiedCommand.trim())) {
        set({ errorBanner: '修改后的执行命令不能为空。' });
        return { ok: false, error: 'EMPTY_MODIFIED_COMMAND' };
      }

      const state = get();
      const target = state.attentionQueue.find((a) => a.id === attentionId);
      if (!target) {
        return { ok: false, error: 'ATTENTION_NOT_FOUND' };
      }

      const now = Date.now();
      const finalCmd =
        action === 'modify' ? modifiedCommand!.trim() : target.commandOrPath;

      const statusMap: Record<AttentionDecisionAction, AttentionRequiredEvent['status']> = {
        approve: 'approved',
        modify: 'modified',
        reject: 'rejected',
      };

      const actionLabelMap: Record<AttentionDecisionAction, string> = {
        approve: `✅ 已批准一次执行：\`${finalCmd}\``,
        modify: `✏️ 已修改命令并放行：\`${finalCmd}\` (原命令: \`${target.commandOrPath}\`)`,
        reject: `🚫 已拒绝并打回高危命令：\`${target.commandOrPath}\`，员工将切换安全替代方案`,
      };

      const auditMessage: ChatMessage = {
        id: `msg-att-${now}`,
        roomId: state.activeSpaceId,
        projectId: state.activeProjectId,
        batchId: target.batchId,
        senderId: 'system',
        senderName: '安全护栏网关',
        senderRole: 'Guard Gate',
        kind: 'system_notice',
        timestampLabel: '刚刚',
        content: `[董事长审批决议] 针对 ${target.workerName} (${target.ticketId})：${actionLabelMap[action]}`,
        createdAt: now,
      };

      set((prev) => ({
        errorBanner: null,
        attentionQueue: prev.attentionQueue.filter((a) => a.id !== attentionId),
        tickets: prev.tickets.map((tk) =>
          tk.id === target.ticketId || tk.status === 'blocked'
            ? {
                ...tk,
                status: action === 'reject' ? 'in_progress' : 'reviewing',
                testPassed: action !== 'reject',
                resultSummary:
                  action === 'reject'
                    ? '已打回高危指令，采用内置零依赖方案继续开发'
                    : `审批放行 (${finalCmd})，测试通过 (待合并)`,
              }
            : tk
        ),
        messages: [...prev.messages, auditMessage],
      }));

      await safeFetchJson(`${DSH_BASE_URL}/api/attention/${attentionId}/decide`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          modifiedCommand: action === 'modify' ? finalCmd : undefined,
        }),
      });

      return { ok: true };
    },

    saveEmployee: async (input, isUpdate = false) => {
      const id = input.id.trim();
      const name = input.name.trim();
      const role = input.role.trim();
      const department = input.department.trim() || '研发一部';
      const personaPrompt = input.personaPrompt.trim();

      if (!id || !name || !role || !personaPrompt) {
        set({ errorBanner: '员工工号、姓名、岗位角色与人设提示词均为必填项。' });
        return { ok: false, error: 'MISSING_REQUIRED_FIELDS' };
      }

      const existing = get().employees.find((e) => e.id === id);
      if (existing && !isUpdate) {
        set({ errorBanner: `员工工号 "${id}" 已存在，请使用唯一工号。` });
        return { ok: false, error: 'DUPLICATE_EMPLOYEE_ID' };
      }

      const newProfile: EmployeeProfile = {
        id,
        name,
        role,
        department,
        avatarColor: input.avatarColor || '#6366F1',
        personaPrompt,
        modelTier: input.modelTier || 'reasoning',
        isLeader: Boolean(input.isLeader),
        status: input.status ?? existing?.status ?? 'idle',
        currentTicketId: existing?.currentTicketId ?? null,
      };

      const now = Date.now();
      const memoryFilePath = `~/.agent-company/vault/projects/${get().activeProjectId}/memory/${id}.md`;
      const empMemoryNote: VaultNoteRecord = {
        id: `note-${id}`,
        projectId: get().activeProjectId,
        empId: id,
        title: `memory/${id}.md — ${name}个人专属心得`,
        filePath: memoryFilePath,
        frontmatter: {
          employee: id,
          name,
          role,
          tier: newProfile.modelTier,
        },
        section: '记忆',
        content: `---\nemployee: ${id}\nname: ${name}\nrole: ${role}\ntier: ${newProfile.modelTier}\n---\n# 记忆\n${personaPrompt}\n关联规范：[[API规范v2]]`,
        wikiLinks: ['[[API规范v2]]'],
        updatedAt: now,
      };

      set((prev) => ({
        errorBanner: null,
        isOnboardingModalOpen: false,
        editingEmployee: null,
        employees: existing
          ? prev.employees.map((e) => (e.id === id ? newProfile : e))
          : [...prev.employees, newProfile],
        vaultNotes: prev.vaultNotes.some((n) => n.empId === id)
          ? prev.vaultNotes.map((n) => (n.empId === id ? empMemoryNote : n))
          : [...prev.vaultNotes, empMemoryNote],
        vaultInfo: {
          ...prev.vaultInfo,
          vectorCount: prev.vaultInfo.vectorCount + (existing ? 0 : 1),
          lastSyncedAt: now,
        },
      }));

      await safeFetchJson(`${DSH_BASE_URL}/api/employees`, {
        method: 'POST',
        body: JSON.stringify(newProfile),
      });

      return { ok: true, employee: newProfile };
    },

    openWorktreeInExplorer: async (worktreePath: string) => {
      set({ lastOpenedExplorerPath: worktreePath });
      if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__?.invoke) {
        try {
          await window.__TAURI_INTERNALS__.invoke('open_in_explorer', { path: worktreePath });
        } catch {
          // ignore offline tauri invoke error
        }
      }
      return { ok: true, path: worktreePath };
    },

    simulateQuotaExhaustion: async (options) => {
      const poolId = options?.poolId ?? 'pool-free-codebuddy';
      const remainingPercent = options?.remainingPercent ?? 0;
      const forceOfflineEmbeddings = options?.forceOfflineEmbeddings;

      set((prev) => {
        const updatedPools = prev.quotas.pools.map((pool) => {
          if (pool.id === poolId) {
            return {
              ...pool,
              remainingPercent,
              status: remainingPercent === 0 ? ('exhausted' as const) : ('active' as const),
              displayLabel:
                pool.id === 'pool-free-codebuddy'
                  ? `CodeBuddy: ${remainingPercent}% 免费额度`
                  : pool.displayLabel,
            };
          }
          if (remainingPercent === 0 && pool.id === 'pool-main-deepseek') {
            return {
              ...pool,
              status: 'active' as const,
              displayLabel: 'DeepSeek V3: 已接管主力流量 (切流生效)',
            };
          }
          return pool;
        });

        const nextActivePool =
          remainingPercent === 0 ? 'pool-main-deepseek' : prev.quotas.activePool;
        const nextFallbackCount =
          remainingPercent === 0 ? prev.quotas.fallbackCount + 1 : prev.quotas.fallbackCount;

        return {
          quotas: {
            ...prev.quotas,
            pools: updatedPools,
            activePool: nextActivePool,
            fallbackCount: nextFallbackCount,
          },
          vaultInfo: {
            ...prev.vaultInfo,
            embeddingEngine:
              forceOfflineEmbeddings !== undefined
                ? forceOfflineEmbeddings
                  ? 'local-onnx'
                  : 'magpie'
                : prev.vaultInfo.embeddingEngine,
          },
        };
      });

      await safeFetchJson(`${MAGPIE_BASE_URL}/v1/magpie/quotas/simulate`, {
        method: 'POST',
        body: JSON.stringify({
          poolId,
          remainingPercent,
          forceOfflineEmbeddings,
        }),
      });

      return { ok: true };
    },

    searchMemory: async (query: string) => {
      const q = query.trim().toLowerCase();
      const state = get();
      const localMatches: VaultChunkResult[] = state.vaultNotes
        .filter(
          (note) =>
            !q ||
            note.content.toLowerCase().includes(q) ||
            note.title.toLowerCase().includes(q) ||
            note.wikiLinks.some((link) => link.toLowerCase().includes(q))
        )
        .map((note, idx) => ({
          chunkId: `chunk-${note.id}-${idx}`,
          projectId: note.projectId,
          empId: note.empId,
          filePath: note.filePath,
          section: note.section,
          content: note.content,
          wikiLinks: note.wikiLinks,
          embeddingSource: state.vaultInfo.embeddingEngine,
          score: 0.96 - idx * 0.04,
          updatedAt: note.updatedAt,
        }));

      set({ memorySearchResults: localMatches });

      const remote = (await safeFetchJson(
        `${DSH_BASE_URL}/api/memory/search?q=${encodeURIComponent(query)}&projectId=${encodeURIComponent(
          state.activeProjectId
        )}`
      )) as { results?: VaultChunkResult[] } | null;

      if (remote && Array.isArray(remote.results) && remote.results.length > 0) {
        set({ memorySearchResults: remote.results });
        return remote.results;
      }

      return localMatches;
    },

    editVaultNote: async ({ projectId, empId = null, section, content }) => {
      const now = Date.now();
      const extractedLinks = Array.from(content.matchAll(/\[\[([^\]]+)\]\]/g)).map(
        (m) => `[[${m[1]}]]`
      );
      const targetProjectId = projectId ?? get().activeProjectId;

      set((prev) => {
        const updatedNotes = prev.vaultNotes.map((note) => {
          if ((empId && note.empId === empId) || (!empId && note.empId === null)) {
            return {
              ...note,
              section,
              content,
              wikiLinks:
                extractedLinks.length > 0
                  ? Array.from(new Set(extractedLinks))
                  : note.wikiLinks,
              updatedAt: now,
            };
          }
          return note;
        });

        return {
          vaultNotes: updatedNotes,
          vaultInfo: {
            ...prev.vaultInfo,
            vectorCount: prev.vaultInfo.vectorCount + 1,
            lastSyncedAt: now,
          },
        };
      });

      await safeFetchJson(`${DSH_BASE_URL}/api/vault/edit`, {
        method: 'POST',
        body: JSON.stringify({
          projectId: targetProjectId,
          empId,
          section,
          content,
        }),
      });

      return { ok: true };
    },

    gracefulShutdown: async () => {
      const steps = [
        '1. 停止 Agent Loop',
        '2. 刷新 SQLite WAL 缓存 (PRAGMA wal_checkpoint(TRUNCATE))',
        '3. 终止 Magpie Sidecar (127.0.0.1:18888)',
        '4. 安全退出应用',
      ];
      await safeFetchJson(`${DSH_BASE_URL}/api/shutdown`, { method: 'POST' });
      if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__?.invoke) {
        try {
          await window.__TAURI_INTERNALS__.invoke('graceful_shutdown');
        } catch {
          // ignore in unit test
        }
      }
      return { ok: true, steps };
    },
  };
});
