import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from '../App';
import { useCompanyStore } from '../stores/companyStore';

describe('Desktop UI Integration Tests Across F21–F26', () => {
  beforeEach(() => {
    useCompanyStore.getState().resetToInitialState();
  });

  it('F21: renders 3-column enterprise layout matching Spec Section 三 wireframe', () => {
    render(<App />);

    // Titlebar
    expect(screen.getByText(/智能体公司 Agent Company/)).toBeInTheDocument();

    // Left Sidebar: Spaces & Employees
    expect(screen.getByText('📋 空间导航')).toBeInTheDocument();
    expect(screen.getByText('• 战略指挥部')).toBeInTheDocument();
    expect(screen.getByText('• 研发一部')).toBeInTheDocument();
    expect(screen.getByText('• 采供项目组')).toBeInTheDocument();
    expect(screen.getByText('• 工单总看板')).toBeInTheDocument();

    expect(screen.getByText('👥 员工工位')).toBeInTheDocument();
    expect(screen.getByTestId('sidebar-emp-emp-leader')).toHaveTextContent('张主管');
    expect(screen.getByTestId('sidebar-emp-emp-backend')).toHaveTextContent('李后端');
    expect(screen.getByTestId('sidebar-emp-emp-frontend')).toHaveTextContent('王UI');
    expect(screen.getByTestId('sidebar-emp-emp-qa')).toHaveTextContent('赵QA');

    // Right Sidebar: Attention Center, Worktree Status, Quota Monitor
    expect(screen.getByTestId('attention-center-title')).toHaveTextContent(
      '📌 董事长待办中心 (1)'
    );
    expect(screen.getByTestId('worktree-status-widget')).toHaveTextContent(
      '🗂️ 关联 Worktree 状态'
    );
    expect(screen.getByTestId('quota-pool-monitor')).toHaveTextContent(
      '🔋 本地额度池监控'
    );
    expect(screen.getByTestId('quota-pool-pool-free-codebuddy')).toHaveTextContent(
      'CodeBuddy: 82% 免费额度'
    );
    expect(screen.getByTestId('quota-pool-pool-main-deepseek')).toHaveTextContent(
      'DeepSeek V3: 正常 (备用)'
    );
  });

  it('F21 & F16: renders Crash Breakpoint Resume Banner and supports [恢复执行] & [放弃]', async () => {
    render(<App />);

    const banner = screen.getByTestId('crash-recovery-banner');
    expect(banner).toHaveTextContent(
      '发现未完成的协同任务（已完成 2/3 成员产出），是否无缝接续？'
    );

    const resumeBtn = screen.getByTestId('recover-resume-btn-B04');
    fireEvent.click(resumeBtn);

    await waitFor(() => {
      expect(screen.queryByTestId('crash-recovery-banner')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('chat-message-list')).toHaveTextContent(
      '断点续跑完成'
    );
  });

  it('F22: renders Main Group Chat Stream, Batch Dispatch #B04 card, Code Blocks, and dispatches new task', async () => {
    render(<App />);

    expect(screen.getByTestId('chat-room-title')).toHaveTextContent(
      '💬 # 采供系统大重构项目组'
    );
    expect(screen.getByTestId('batch-dispatch-card-B04')).toHaveTextContent(
      '[张主管 - 10:24] 批次派发 #B04'
    );
    expect(screen.getByTestId('batch-dispatch-card-B04')).toHaveTextContent(
      '@李后端 [worktrees/tk-102]'
    );
    expect(screen.getByTestId('batch-dispatch-card-B04')).toHaveTextContent(
      '@王UI [worktrees/tk-103]'
    );

    // Code block rendering
    expect(screen.getByTestId('chat-code-block')).toHaveTextContent('refreshBearerToken');

    // Dispatch new goal
    const input = screen.getByTestId('task-dispatch-input');
    const submitBtn = screen.getByTestId('task-dispatch-submit');

    fireEvent.change(input, { target: { value: '新增采供合同电子签章微服务与前端预览' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByTestId('chat-message-list')).toHaveTextContent(
        '新增采供合同电子签章微服务与前端预览'
      );
    });
  });

  it('F22 & F23: clicks inline DM Handoff Card to open DM Inspector Drawer, displays Memory Capsule & Anti-Deadlock badge, and submits Chairman intervention', async () => {
    render(<App />);

    const handoffCard = screen.getByTestId('dm-handoff-card-dm-101');
    expect(handoffCard).toHaveTextContent('[李后端 -> 王UI 私聊交接卡]');
    expect(handoffCard).toHaveTextContent('统一采用 REST JSON 契约');

    const openDrawerBtn = screen.getByTestId('open-dm-drawer-btn-dm-101');
    expect(openDrawerBtn).toHaveTextContent('[点击滑出完整 2 轮私聊记录]');
    fireEvent.click(openDrawerBtn);

    const drawer = await screen.findByTestId('dm-inspector-drawer');
    expect(drawer).toBeInTheDocument();
    expect(screen.getByTestId('dm-anti-deadlock-badge')).toHaveTextContent(
      '已剥离二级 ask_colleague 权限'
    );
    expect(screen.getByTestId('dm-round-cap-badge')).toHaveTextContent(
      'Round 2/3 轮次上限'
    );
    expect(screen.getByTestId('dm-memory-capsule')).toHaveTextContent(
      '采供系统 Token 鉴权契约对齐'
    );
    expect(screen.getByTestId('capsule-wikilink-[[API规范v2]]')).toBeInTheDocument();

    // Submit Chairman intervention
    const intInput = screen.getByTestId('dm-intervention-input');
    const intSubmit = screen.getByTestId('dm-intervention-submit');
    fireEvent.change(intInput, {
      target: { value: '请强制校验 refresh_token 绑定设备指纹' },
    });
    fireEvent.click(intSubmit);

    await waitFor(() => {
      expect(screen.getByTestId('dm-transcript-list')).toHaveTextContent(
        '请强制校验 refresh_token 绑定设备指纹'
      );
    });
  });

  it('F24: switches to Kanban Board, displays all 5 columns and .worktrees/ticket-xxx paths, and opens worktree directory', async () => {
    render(<App />);

    fireEvent.click(screen.getByTestId('tab-btn-board'));

    expect(await screen.findByTestId('kanban-board-view')).toBeInTheDocument();
    expect(screen.getByTestId('kanban-col-planning')).toBeInTheDocument();
    expect(screen.getByTestId('kanban-col-in_progress')).toBeInTheDocument();
    expect(screen.getByTestId('kanban-col-reviewing')).toBeInTheDocument();
    expect(screen.getByTestId('kanban-col-completed')).toBeInTheDocument();
    expect(screen.getByTestId('kanban-col-blocked')).toBeInTheDocument();

    expect(screen.getByTestId('kanban-card-tk-102')).toHaveTextContent('.worktrees/tk-102');
    expect(screen.getByTestId('kanban-card-tk-103')).toHaveTextContent('测试通过 (待合并)');

    fireEvent.click(screen.getByTestId('open-worktree-btn-tk-102'));
    expect(await screen.findByTestId('explorer-opened-feedback')).toHaveTextContent(
      '.worktrees/tk-102'
    );
  });

  it('F25: renders Org Chart and onboards a new employee via EmployeeOnboardingModal', async () => {
    render(<App />);

    fireEvent.click(screen.getByTestId('tab-btn-org'));
    expect(await screen.findByTestId('org-chart-view')).toBeInTheDocument();

    expect(screen.getByTestId('org-card-emp-leader')).toHaveTextContent('张主管');
    expect(screen.getByTestId('org-card-emp-backend')).toHaveTextContent('李后端');

    fireEvent.click(screen.getByTestId('open-onboarding-modal-btn'));
    expect(await screen.findByTestId('employee-onboarding-modal')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('emp-id-input'), {
      target: { value: 'emp-devops' },
    });
    fireEvent.change(screen.getByTestId('emp-name-input'), {
      target: { value: '周运维' },
    });
    fireEvent.change(screen.getByTestId('emp-role-input'), {
      target: { value: 'DevOps 架构师' },
    });
    fireEvent.change(screen.getByTestId('emp-persona-input'), {
      target: { value: '负责 CI/CD 流水线与构建产物校验' },
    });
    fireEvent.click(screen.getByTestId('submit-onboarding-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('employee-onboarding-modal')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('org-card-emp-devops')).toHaveTextContent('周运维');
  });

  it('F26: Chairman Approval Center supports [批准一次], [拒绝], and [修改输入] inline editor', async () => {
    render(<App />);

    const card = screen.getByTestId('attention-card-att-201');
    expect(card).toHaveTextContent('⚠️ [高危拦截] 李后端申请');
    expect(card).toHaveTextContent('执行命令: npm i @auth/core');
    expect(card).toHaveTextContent('变更理由: 采供平台 Token 鉴权');

    // Click [修改输入]
    fireEvent.click(screen.getByTestId('modify-btn-att-201'));
    const modInput = await screen.findByTestId('modify-cmd-input-att-201');
    expect(modInput).toHaveValue('npm i @auth/core');

    fireEvent.change(modInput, {
      target: { value: 'npm i @auth/core --save-exact' },
    });
    fireEvent.click(screen.getByTestId('confirm-modify-btn-att-201'));

    await waitFor(() => {
      expect(screen.getByTestId('attention-empty-state')).toBeInTheDocument();
    });
  });

  it('F21: simulates Magpie quota exhaustion and switches to Obsidian Vault viewer', async () => {
    render(<App />);

    fireEvent.click(screen.getByTestId('simulate-quota-exhaustion-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('quota-pool-pool-free-codebuddy')).toHaveTextContent(
        'CodeBuddy: 0% 免费额度'
      );
      expect(screen.getByTestId('quota-pool-pool-main-deepseek')).toHaveTextContent(
        '主力激活'
      );
    });

    // Switch to Obsidian Vault tab
    fireEvent.click(screen.getByTestId('tab-btn-vault'));
    expect(await screen.findByTestId('vault-viewer')).toBeInTheDocument();
    expect(screen.getByTestId('vault-vector-count')).toHaveTextContent('28');

    fireEvent.click(screen.getByTestId('save-vault-note-btn'));
    expect(await screen.findByTestId('vault-save-feedback')).toHaveTextContent(
      'Chokidar (1000ms 防抖) 已增量同步 sqlite-vec 向量索引'
    );
  });
});
