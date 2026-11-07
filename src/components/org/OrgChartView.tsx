import React from 'react';
import { UserPlus, Cpu, BookOpen, Edit3, GitBranch, Network } from 'lucide-react';
import { useCompanyStore } from '../../stores/companyStore';
import type { EmployeeProfile } from '../../types';

export function getStatusIndicator(status: EmployeeProfile['status']): {
  dot: string;
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case 'leader_active':
      return {
        dot: '🟢',
        label: '张主管调度中',
        badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
      };
    case 'working':
      return {
        dot: '🟡',
        label: 'Worktree 开发中',
        badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
      };
    case 'in_dm':
      return {
        dot: '🔵',
        label: 'ask_colleague 私聊中',
        badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/30',
      };
    case 'blocked':
      return {
        dot: '🔴',
        label: '等待董事长审批',
        badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-500/30',
      };
    default:
      return {
        dot: '⚪',
        label: '空闲待命',
        badgeClass: 'bg-slate-800 text-slate-300 border-slate-700',
      };
  }
}

export const OrgChartView: React.FC = () => {
  const employees = useCompanyStore((s) => s.employees);
  const activeProjectId = useCompanyStore((s) => s.activeProjectId);
  const openOnboardingModal = useCompanyStore((s) => s.openOnboardingModal);
  const setCenterTab = useCompanyStore((s) => s.setCenterTab);

  const leaders = employees.filter((e) => e.isLeader);
  const members = employees.filter((e) => !e.isLeader);

  const renderEmployeeCard = (emp: EmployeeProfile) => {
    const statusInfo = getStatusIndicator(emp.status);
    const memoryPath = `~/.agent-company/vault/projects/${activeProjectId}/memory/${emp.id}.md`;

    return (
      <div
        key={emp.id}
        data-testid={`org-card-${emp.id}`}
        className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/80 p-4 shadow-md hover:border-indigo-500/40 transition"
      >
        <div>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div
                className="flex h-9 w-9 items-center justify-center rounded-lg font-bold text-white shadow"
                style={{ backgroundColor: emp.avatarColor }}
              >
                {emp.name.slice(0, 1)}
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-sm font-bold text-slate-100">
                  <span>{statusInfo.dot}</span>
                  <span>{emp.name}</span>
                  <span className="font-mono text-xs font-normal text-slate-400">({emp.id})</span>
                </div>
                <div className="text-xs text-slate-400">
                  {emp.role} · {emp.department}
                </div>
              </div>
            </div>

            <button
              type="button"
              data-testid={`edit-emp-btn-${emp.id}`}
              onClick={() => openOnboardingModal(emp)}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200 cursor-pointer"
              title="编辑员工配置"
            >
              <Edit3 className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <span className={`rounded-md border px-2 py-0.5 font-medium ${statusInfo.badgeClass}`}>
              {statusInfo.label}
            </span>
            <span
              data-testid={`emp-tier-${emp.id}`}
              className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 px-2 py-0.5 font-mono text-indigo-300 border border-indigo-500/30"
            >
              <Cpu className="h-3 w-3" />
              Magpie Tier: {emp.modelTier}
            </span>
            {emp.currentTicketId && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-emerald-300">
                <GitBranch className="h-3 w-3" />
                .worktrees/{emp.currentTicketId}
              </span>
            )}
          </div>

          <p className="mt-3 rounded-lg bg-slate-950/70 p-2.5 text-xs text-slate-300 border border-slate-800/80 leading-relaxed">
            {emp.personaPrompt}
          </p>
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-slate-800/80 pt-2.5 text-[11px]">
          <button
            type="button"
            data-testid={`emp-memory-link-${emp.id}`}
            onClick={() => setCenterTab('vault')}
            className="inline-flex items-center gap-1 font-mono text-amber-300 hover:text-amber-200 truncate cursor-pointer"
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{memoryPath}</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col bg-slate-950 p-5 overflow-y-auto" data-testid="org-chart-view">
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-100">
            <Network className="h-5 w-5 text-indigo-400" />
            <span>👥 公司组织架构与数字员工名录 (Org Chart)</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            每位数字员工绑定独立 Magpie 模型路由档位 (<code className="text-indigo-300">reasoning / fast / creative</code>) 与专属 Obsidian 记忆文件
          </p>
        </div>

        <button
          type="button"
          data-testid="open-onboarding-modal-btn"
          onClick={() => openOnboardingModal(null)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 shadow transition cursor-pointer"
        >
          <UserPlus className="h-4 w-4" />
          <span>[+ 入职新员工]</span>
        </button>
      </div>

      {/* Hierarchy Tree: Supervisor Top Node */}
      <div className="mb-6">
        <div className="mb-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
          主管调度层 (Router &amp; PR Merge Gatekeeper)
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {leaders.map(renderEmployeeCard)}
        </div>
      </div>

      {/* Direct Reports / Worker Pool */}
      <div>
        <div className="mb-2 text-xs font-bold uppercase tracking-wider text-indigo-400">
          执行员工层 (Pure API Tool-Calling Loop &amp; Isolated Git Worktree Pool)
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {members.map(renderEmployeeCard)}
        </div>
      </div>
    </div>
  );
};
