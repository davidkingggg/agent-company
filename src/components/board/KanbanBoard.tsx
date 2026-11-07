import React from 'react';
import { GitBranch, FolderOpen, CheckCircle2, Clock, AlertOctagon, FileDiff } from 'lucide-react';
import { useCompanyStore } from '../../stores/companyStore';
import type { TicketStatus } from '../../types';

const COLUMNS: Array<{ status: TicketStatus; label: string; badgeClass: string }> = [
  { status: 'planning', label: '规划中 (planning)', badgeClass: 'bg-slate-800 text-slate-300' },
  { status: 'in_progress', label: '开发中 (in_progress)', badgeClass: 'bg-amber-500/20 text-amber-300' },
  { status: 'reviewing', label: '审查待合并 (reviewing)', badgeClass: 'bg-indigo-500/20 text-indigo-300' },
  { status: 'completed', label: '已合并完成 (completed)', badgeClass: 'bg-emerald-500/20 text-emerald-300' },
  { status: 'blocked', label: '阻塞/待审批 (blocked)', badgeClass: 'bg-rose-500/20 text-rose-300' },
];

// Kanban ticket card integrates with open_in_explorer / openInExplorer action
export const KanbanBoard: React.FC = () => {
  const tickets = useCompanyStore((s) => s.tickets);
  const employees = useCompanyStore((s) => s.employees);
  const openWorktreeInExplorer = useCompanyStore((s) => s.openWorktreeInExplorer);
  const lastOpenedExplorerPath = useCompanyStore((s) => s.lastOpenedExplorerPath);

  const getEmployeeName = (empId: string) =>
    employees.find((e) => e.id === empId)?.name ?? empId;

  return (
    <div className="flex h-full flex-col bg-slate-950 p-4 overflow-hidden" data-testid="kanban-board-view">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-slate-100">
            🗂️ 工单总看板 (Ticket &amp; Git Worktree 物理隔离状态追踪)
          </h2>
          <p className="text-xs text-slate-400">
            每个工单在独立 <code className="text-emerald-300">.worktrees/ticket-&#123;id&#125;</code> 分支下并发运行与单测，由张主管审查后执行 <code className="text-indigo-300">git merge --squash</code>
          </p>
        </div>

        {lastOpenedExplorerPath && (
          <div
            data-testid="explorer-opened-feedback"
            className="rounded-lg border border-indigo-500/40 bg-indigo-950/40 px-3 py-1.5 text-xs text-indigo-200"
          >
            已在文件管理器打开：<code className="font-mono">{lastOpenedExplorerPath}</code>
          </div>
        )}
      </div>

      {/* 5-Column Kanban Grid */}
      <div className="grid flex-1 grid-cols-1 gap-3 overflow-y-auto md:grid-cols-5">
        {COLUMNS.map((col) => {
          const colTickets = tickets.filter((t) => t.status === col.status);
          return (
            <div
              key={col.status}
              data-testid={`kanban-col-${col.status}`}
              className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/50 p-3"
            >
              <div className="mb-3 flex items-center justify-between">
                <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${col.badgeClass}`}>
                  {col.label}
                </span>
                <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs font-mono text-slate-400">
                  {colTickets.length}
                </span>
              </div>

              <div className="space-y-2.5 flex-1 overflow-y-auto">
                {colTickets.map((ticket) => (
                  <div
                    key={ticket.id}
                    data-testid={`kanban-card-${ticket.id}`}
                    className="rounded-lg border border-slate-800 bg-slate-950/90 p-3 shadow-sm hover:border-slate-700 transition"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-bold text-indigo-300">{ticket.id}</span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300">
                        @{getEmployeeName(ticket.assigneeId)}
                      </span>
                    </div>

                    <h4 className="mt-1.5 text-xs font-semibold text-slate-100 leading-snug">
                      {ticket.title}
                    </h4>

                    <div className="mt-2 flex items-center gap-1 text-[11px] font-mono text-emerald-400">
                      <GitBranch className="h-3 w-3 shrink-0" />
                      <span className="truncate">{ticket.worktreePath}</span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                      <span className="inline-flex items-center gap-1 rounded bg-slate-800/90 px-1.5 py-0.5 text-slate-300">
                        <FileDiff className="h-3 w-3 text-amber-400" />
                        改动 {ticket.filesChanged}
                      </span>

                      {ticket.testPassed ? (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          测试通过 (待合并)
                        </span>
                      ) : ticket.status === 'blocked' ? (
                        <span className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-300">
                          <AlertOctagon className="h-3 w-3" />
                          高危拦截挂起
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                          <Clock className="h-3 w-3" />
                          分支正常
                        </span>
                      )}
                    </div>

                    <p className="mt-1.5 text-[11px] text-slate-400">{ticket.resultSummary}</p>

                    <div className="mt-2.5 flex justify-end border-t border-slate-800/80 pt-2">
                      <button
                        type="button"
                        data-testid={`open-worktree-btn-${ticket.id}`}
                        onClick={() => openWorktreeInExplorer(ticket.worktreePath)}
                        className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-indigo-600 hover:text-white transition cursor-pointer"
                      >
                        <FolderOpen className="h-3 w-3" />
                        <span>[打开目录]</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
