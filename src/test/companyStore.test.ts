import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useCompanyStore } from '../stores/companyStore';

describe('Zustand Store: useCompanyStore (F21–F26 Domain & IPC Logic)', () => {
  beforeEach(() => {
    useCompanyStore.getState().resetToInitialState();
    vi.restoreAllMocks();
  });

  it('initializes with complete Spec Section 三 seed state', () => {
    const state = useCompanyStore.getState();
    expect(state.spaces.map((s) => s.name)).toEqual([
      '战略指挥部',
      '研发一部',
      '采供项目组',
      '工单总看板',
    ]);
    expect(state.employees.map((e) => e.name)).toEqual([
      '张主管',
      '李后端',
      '王UI',
      '赵QA',
    ]);
    expect(state.tickets.some((t) => t.id === 'tk-102')).toBe(true);
    expect(state.tickets.some((t) => t.id === 'tk-103')).toBe(true);
    expect(state.batches[0].batchId).toBe('B04');
    expect(state.pendingRecoveryBatches).toHaveLength(1);
    expect(state.dmSessions[0].id).toBe('dm-101');
    expect(state.dmSessions[0].roundCount).toBe(2);
    expect(state.dmSessions[0].maxRounds).toBe(3);
    expect(state.dmSessions[0].antiDeadlockStripped).toBe(true);
    expect(state.attentionQueue[0].commandOrPath).toBe('npm i @auth/core');
    expect(state.quotas.pools[0].remainingPercent).toBe(82);
  });

  it('switches spaces and automatically updates activeCenterTab for 工单总看板', () => {
    const store = useCompanyStore.getState();
    store.selectSpace('space-board');
    expect(useCompanyStore.getState().activeSpaceId).toBe('space-board');
    expect(useCompanyStore.getState().activeCenterTab).toBe('board');

    store.selectSpace('space-hq');
    expect(useCompanyStore.getState().activeSpaceId).toBe('space-hq');
    expect(useCompanyStore.getState().activeCenterTab).toBe('chat');
  });

  it('dispatches valid task goal and rejects empty goal (Boundary/Negative)', async () => {
    const store = useCompanyStore.getState();
    const emptyRes = await store.dispatchTask('   ');
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.error).toBe('EMPTY_GOAL');
    expect(useCompanyStore.getState().errorBanner).toContain('任务目标不能为空');

    const prevMsgCount = useCompanyStore.getState().messages.length;
    const prevTicketCount = useCompanyStore.getState().tickets.length;
    const validRes = await store.dispatchTask('重构供应商结算中心接口与前端页面');
    expect(validRes.ok).toBe(true);
    expect(validRes.batchId).toBeDefined();
    expect(useCompanyStore.getState().messages.length).toBe(prevMsgCount + 2);
    expect(useCompanyStore.getState().tickets.length).toBe(prevTicketCount + 2);
  });

  it('recovers unfinished batch with resume (preserving budget & reusing completed results) or abandon', async () => {
    const store = useCompanyStore.getState();
    const beforeCalls = store.batches[0].currentCalls;
    const res = await store.recoverBatch('B04', 'resume');
    expect(res.ok).toBe(true);
    expect(res.status).toBe('converged');
    expect(useCompanyStore.getState().pendingRecoveryBatches).toHaveLength(0);
    expect(useCompanyStore.getState().batches[0].currentCalls).toBe(beforeCalls + 1);
    expect(useCompanyStore.getState().batches[0].completedResults['emp-qa']).toBeDefined();

    // Test abandon path after reset
    useCompanyStore.getState().resetToInitialState();
    const abandonRes = await useCompanyStore.getState().recoverBatch('B04', 'abandon');
    expect(abandonRes.ok).toBe(true);
    expect(abandonRes.status).toBe('failed');
    expect(useCompanyStore.getState().pendingRecoveryBatches).toHaveLength(0);
    expect(useCompanyStore.getState().batches[0].status).toBe('failed');
  });

  it('injects Chairman intervention into DM session and rejects blank intervention', async () => {
    const store = useCompanyStore.getState();
    const badRes = await store.interveneDm('dm-101', '  ');
    expect(badRes.ok).toBe(false);
    expect(badRes.error).toBe('EMPTY_INTERVENTION');

    const goodRes = await store.interveneDm(
      'dm-101',
      '请同时在响应头加入 X-Request-ID 追踪字段'
    );
    expect(goodRes.ok).toBe(true);
    const updatedDm = useCompanyStore.getState().dmSessions[0];
    expect(updatedDm.status).toBe('intervened');
    expect(updatedDm.messages[updatedDm.messages.length - 1].senderId).toBe('chairman');
    expect(updatedDm.conclusion).toContain('X-Request-ID');
  });

  it('handles Attention Gate decisions: approve, modify (with empty validation), and reject', async () => {
    const store = useCompanyStore.getState();

    // Negative: empty modifiedCommand
    const emptyMod = await store.decideAttention('att-201', 'modify', '   ');
    expect(emptyMod.ok).toBe(false);
    expect(emptyMod.error).toBe('EMPTY_MODIFIED_COMMAND');

    // Modify with valid safe command
    const modRes = await store.decideAttention(
      'att-201',
      'modify',
      'npm i @auth/core@0.34.2 --ignore-scripts'
    );
    expect(modRes.ok).toBe(true);
    expect(useCompanyStore.getState().attentionQueue).toHaveLength(0);

    // Reset and test approve
    useCompanyStore.getState().resetToInitialState();
    const appRes = await useCompanyStore.getState().decideAttention('att-201', 'approve');
    expect(appRes.ok).toBe(true);
    expect(useCompanyStore.getState().attentionQueue).toHaveLength(0);

    // Reset and test reject
    useCompanyStore.getState().resetToInitialState();
    const rejRes = await useCompanyStore.getState().decideAttention('att-201', 'reject');
    expect(rejRes.ok).toBe(true);
    expect(useCompanyStore.getState().attentionQueue).toHaveLength(0);
    const lastMsg =
      useCompanyStore.getState().messages[useCompanyStore.getState().messages.length - 1];
    expect(lastMsg.content).toContain('已拒绝并打回高危命令');
  });

  it('validates employee onboarding (missing fields & duplicate ID) and creates Obsidian memory note', async () => {
    const store = useCompanyStore.getState();

    // Missing required fields
    const missingRes = await store.saveEmployee({
      id: '',
      name: '孙安全',
      role: '',
      department: '安全部',
      avatarColor: '#EF4444',
      personaPrompt: '',
      modelTier: 'reasoning',
      isLeader: false,
    });
    expect(missingRes.ok).toBe(false);
    expect(missingRes.error).toBe('MISSING_REQUIRED_FIELDS');

    // Duplicate employee ID
    const dupRes = await store.saveEmployee({
      id: 'emp-backend',
      name: '重复员工',
      role: '后端开发',
      department: '研发一部',
      avatarColor: '#EF4444',
      personaPrompt: '负责后端开发',
      modelTier: 'reasoning',
      isLeader: false,
    });
    expect(dupRes.ok).toBe(false);
    expect(dupRes.error).toBe('DUPLICATE_EMPLOYEE_ID');

    // Valid new employee onboarding
    const okRes = await store.saveEmployee({
      id: 'emp-security',
      name: '孙安全',
      role: '安全审计专家',
      department: '安全合规部',
      avatarColor: '#10B981',
      personaPrompt: '负责代码沙箱审计与依赖漏洞扫描',
      modelTier: 'reasoning',
      isLeader: false,
    });
    expect(okRes.ok).toBe(true);
    expect(useCompanyStore.getState().employees.some((e) => e.id === 'emp-security')).toBe(true);
    expect(
      useCompanyStore.getState().vaultNotes.some((n) => n.empId === 'emp-security')
    ).toBe(true);
  });

  it('processes all 10 realtime SSE event types via handleRealtimeEvent', () => {
    const store = useCompanyStore.getState();
    const now = Date.now();

    // 1. chat:message
    store.handleRealtimeEvent({
      type: 'chat:message',
      timestamp: now,
      payload: {
        id: 'msg-sse-1',
        roomId: 'space-procurement',
        projectId: 'procurement-refactor',
        senderId: 'emp-qa',
        senderName: '赵QA',
        senderRole: '测试工程师',
        kind: 'worker_progress',
        content: 'SSE 实时消息测试通过',
        createdAt: now,
      },
    });
    expect(useCompanyStore.getState().messages.some((m) => m.id === 'msg-sse-1')).toBe(true);

    // 2. ticket:updated
    store.handleRealtimeEvent({
      type: 'ticket:updated',
      timestamp: now,
      payload: {
        ...useCompanyStore.getState().tickets[0],
        id: 'tk-102',
        filesChanged: 9,
        testPassed: true,
      },
    });
    expect(
      useCompanyStore.getState().tickets.find((t) => t.id === 'tk-102')?.filesChanged
    ).toBe(9);

    // 3. employee:status
    store.handleRealtimeEvent({
      type: 'employee:status',
      timestamp: now,
      payload: { id: 'emp-qa', status: 'working', currentTicketId: 'tk-104' },
    });
    expect(useCompanyStore.getState().employees.find((e) => e.id === 'emp-qa')?.status).toBe(
      'working'
    );

    // 4. attention:required & 5. attention:resolved
    store.handleRealtimeEvent({
      type: 'attention:required',
      timestamp: now,
      payload: {
        id: 'att-999',
        ticketId: 'tk-102',
        workerId: 'emp-backend',
        workerName: '李后端',
        riskCategory: 'destructive_cmd',
        commandOrPath: 'rm -rf /tmp/build',
        reason: '清理构建缓存',
        status: 'pending',
        createdAt: now,
      },
    });
    expect(useCompanyStore.getState().attentionQueue.some((a) => a.id === 'att-999')).toBe(true);

    store.handleRealtimeEvent({
      type: 'attention:resolved',
      timestamp: now,
      payload: { id: 'att-999', status: 'rejected' },
    });
    expect(useCompanyStore.getState().attentionQueue.some((a) => a.id === 'att-999')).toBe(false);

    // 6. memory:synced
    store.handleRealtimeEvent({
      type: 'memory:synced',
      timestamp: now,
      payload: { chunkCount: 42, embeddingSource: 'local-onnx' },
    });
    expect(useCompanyStore.getState().vaultInfo.vectorCount).toBe(42);
    expect(useCompanyStore.getState().vaultInfo.embeddingEngine).toBe('local-onnx');

    // 7. dm:updated
    store.handleRealtimeEvent({
      type: 'dm:updated',
      timestamp: now,
      payload: {
        ...useCompanyStore.getState().dmSessions[0],
        id: 'dm-102',
        roundCount: 3,
      },
    });
    expect(useCompanyStore.getState().dmSessions.some((d) => d.id === 'dm-102')).toBe(true);

    // 8. batch:recovery_available & 9. batch:updated
    store.handleRealtimeEvent({
      type: 'batch:recovery_available',
      timestamp: now,
      payload: {
        ...useCompanyStore.getState().batches[0],
        batchId: 'B09',
      },
    });
    expect(
      useCompanyStore.getState().pendingRecoveryBatches.some((b) => b.batchId === 'B09')
    ).toBe(true);

    store.handleRealtimeEvent({
      type: 'batch:updated',
      timestamp: now,
      payload: {
        ...useCompanyStore.getState().batches[0],
        batchId: 'B09',
        status: 'converged',
      },
    });
    expect(
      useCompanyStore.getState().pendingRecoveryBatches.some((b) => b.batchId === 'B09')
    ).toBe(false);

    // 10. quota:updated
    store.handleRealtimeEvent({
      type: 'quota:updated',
      timestamp: now,
      payload: {
        ...useCompanyStore.getState().quotas,
        fallbackCount: 3,
      },
    });
    expect(useCompanyStore.getState().quotas.fallbackCount).toBe(3);
  });

  it('simulates quota exhaustion failover and offline ONNX embedding switch', async () => {
    const store = useCompanyStore.getState();
    await store.simulateQuotaExhaustion({
      poolId: 'pool-free-codebuddy',
      remainingPercent: 0,
      forceOfflineEmbeddings: true,
    });

    const state = useCompanyStore.getState();
    expect(state.quotas.activePool).toBe('pool-main-deepseek');
    expect(state.quotas.fallbackCount).toBe(1);
    expect(state.vaultInfo.embeddingEngine).toBe('local-onnx');
  });

  it('searches and edits Obsidian Vault notes with wiki-link extraction', async () => {
    const store = useCompanyStore.getState();
    const results = await store.searchMemory('API规范v2');
    expect(results.length).toBeGreaterThan(0);

    const beforeCount = useCompanyStore.getState().vaultInfo.vectorCount;
    await store.editVaultNote({
      projectId: 'procurement-refactor',
      empId: null,
      section: '项目背景',
      content: '# 项目背景\n新增 [[分布式锁规范]] 与 [[API规范v2]] 双链笔记',
    });

    const updatedNote = useCompanyStore
      .getState()
      .vaultNotes.find((n) => n.empId === null);
    expect(updatedNote?.wikiLinks).toContain('[[分布式锁规范]]');
    expect(useCompanyStore.getState().vaultInfo.vectorCount).toBe(beforeCount + 1);
  });
});
