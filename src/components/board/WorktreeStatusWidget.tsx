import React from 'react';
import { FolderGit2, FolderOpen } from 'lucide-react';
import { useCompanyStore } from '../../stores/companyStore';

export const WorktreeStatusWidget: React.FC = () => {
  const tickets = useCompanyStore((s) => s.tickets);
  const openWorktreeInExplorer = useCompanyStore((s) => s.openWorktreeInExplorer);
  const setCenterTab = useCompanyStore((s) => s.setCenterTab);

  // Highlight active worktrees (tk-102, tk-103, etc.)
  const activeWorktreeTickets = tickets.filter(
    (t) => t.status === 'in_progress' || t.status === 'reviewing'
  );

  return (
    <div
      data-testid="worktree-status-widget"
      className="border-b border-slate-800 p-3.5"
    >
      <div className="mb-2 flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
          <FolderGit2 className="h-4 w-4 text-emerald-400" />
          <span>🗂️ 关联 Worktree 状态</span>
        </h3>
        <button
          type="button"
          onClick={() => setCenterTab('board')}
          className="text-[11px] text-indigo-400 hover:text-indigo-300 cursor-pointer"
        >
          查看看板
        </button>
      </div>

      <ul className="space-y-2 text-xs">
        {activeWorktreeTickets.map((tk) => (
          <li
            key={tk.id}
            data-testid={`worktree-item-${tk.id}`}
            className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/90 bg-slate-900/70 px-2.5 py-2"
          >
            <div className="min-w-0">
              <div className="font-medium text-slate-200 truncate">
                • {tk.id}: {tk.resultSummary}
              </div>
              <div className="font-mono text-[11px] text-slate-400 truncate">
                {tk.worktreePath} (改动 {tk.filesChanged})
              </div>
            </div>
            <button
              type="button"
              data-testid={`widget-open-worktree-${tk.id}`}
              onClick={() => openWorktreeInExplorer(tk.worktreePath)}
              title={`在文件管理器打开 ${tk.worktreePath}`}
              className="shrink-0 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-indigo-600 hover:text-white transition cursor-pointer"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};
