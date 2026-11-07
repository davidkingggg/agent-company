import React, { useState } from 'react';
import { ShieldAlert, Check, XCircle, Edit2, CheckCircle2 } from 'lucide-react';
import { useCompanyStore } from '../../stores/companyStore';
import type { RiskCategory } from '../../types';

const RISK_LABELS: Record<RiskCategory, string> = {
  package_install: '新依赖包引入 (package_install)',
  destructive_cmd: '高危破坏性指令 (destructive_cmd)',
  env_modification: '系统环境变量修改 (env_modification)',
  external_network: '外网脚本传输 (external_network)',
  timeout_60s: '执行超60秒熔断 (timeout_60s)',
  sandbox_escape: 'Worktree路径越界 (sandbox_escape)',
};

export const AttentionCenter: React.FC = () => {
  const attentionQueue = useCompanyStore((s) => s.attentionQueue);
  const decideAttention = useCompanyStore((s) => s.decideAttention);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [modifiedText, setModifiedText] = useState<string>('');

  const startModify = (id: string, currentCmd: string) => {
    setEditingId(id);
    setModifiedText(currentCmd);
  };

  const submitModify = async (id: string) => {
    const res = await decideAttention(id, 'modify', modifiedText);
    if (res.ok) {
      setEditingId(null);
      setModifiedText('');
    }
  };

  return (
    <div
      data-testid="attention-center"
      className="border-b border-slate-800 p-3.5"
    >
      <div className="mb-2.5 flex items-center justify-between">
        <h3
          data-testid="attention-center-title"
          className="flex items-center gap-1.5 text-xs font-bold text-slate-100"
        >
          <span>📌 董事长待办中心 ({attentionQueue.length})</span>
        </h3>
        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
          极简打扰护栏
        </span>
      </div>

      {attentionQueue.length === 0 ? (
        <div
          data-testid="attention-empty-state"
          className="flex items-center gap-2 rounded-xl border border-slate-800/80 bg-slate-900/40 p-3 text-xs text-slate-400"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>当前无挂起高危操作，常规绿灯命令自动秒级放行。</span>
        </div>
      ) : (
        <div className="space-y-2.5">
          {attentionQueue.map((item) => (
            <div
              key={item.id}
              data-testid={`attention-card-${item.id}`}
              className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-3 text-xs shadow-sm"
            >
              <div className="flex items-center justify-between gap-1 font-bold text-amber-300">
                <span className="flex items-center gap-1">
                  <ShieldAlert className="h-4 w-4 text-amber-400 shrink-0" />
                  ⚠️ [高危拦截] {item.workerName}申请
                </span>
                <span className="font-mono text-[10px] text-slate-400">{item.ticketId}</span>
              </div>

              <div className="mt-1 text-[11px] text-amber-200/80">
                分类：{RISK_LABELS[item.riskCategory] ?? item.riskCategory}
              </div>

              <div className="mt-1.5 rounded bg-slate-950/90 px-2.5 py-1.5 font-mono text-xs text-rose-300 border border-slate-800">
                执行命令: {item.commandOrPath}
              </div>

              <div className="mt-1.5 text-slate-300">
                变更理由: {item.reason}
              </div>

              {editingId === item.id ? (
                <div className="mt-2.5 space-y-2 border-t border-slate-800 pt-2" data-testid={`modify-box-${item.id}`}>
                  <input
                    type="text"
                    value={modifiedText}
                    onChange={(e) => setModifiedText(e.target.value)}
                    data-testid={`modify-cmd-input-${item.id}`}
                    aria-label="修改执行命令"
                    className="w-full rounded border border-indigo-500/50 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700 cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      data-testid={`confirm-modify-btn-${item.id}`}
                      onClick={() => submitModify(item.id)}
                      className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500 cursor-pointer"
                    >
                      [确认修改并执行]
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid={`approve-btn-${item.id}`}
                    onClick={() => decideAttention(item.id, 'approve')}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/90 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 transition cursor-pointer"
                  >
                    <Check className="h-3 w-3" />
                    <span>[批准一次]</span>
                  </button>

                  <button
                    type="button"
                    data-testid={`reject-btn-${item.id}`}
                    onClick={() => decideAttention(item.id, 'reject')}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600/80 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 transition cursor-pointer"
                  >
                    <XCircle className="h-3 w-3" />
                    <span>[拒绝]</span>
                  </button>

                  <button
                    type="button"
                    data-testid={`modify-btn-${item.id}`}
                    onClick={() => startModify(item.id, item.commandOrPath)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-indigo-600 hover:text-white transition cursor-pointer"
                  >
                    <Edit2 className="h-3 w-3" />
                    <span>[修改输入]</span>
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
