import React from 'react';
import { RotateCcw, XOctagon, Database } from 'lucide-react';
import { useCompanyStore } from '../../stores/companyStore';

export const CrashRecoveryBanner: React.FC = () => {
  const pendingRecoveryBatches = useCompanyStore((s) => s.pendingRecoveryBatches);
  const recoverBatch = useCompanyStore((s) => s.recoverBatch);

  if (pendingRecoveryBatches.length === 0) return null;

  const batch = pendingRecoveryBatches[0];
  const completedCount = Object.keys(batch.completedResults).length;
  const totalWorkers = batch.targetWorkers.length || 3;

  return (
    <div
      data-testid="crash-recovery-banner"
      className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/40 bg-amber-950/40 px-4 py-2.5 text-xs text-amber-100"
    >
      <div className="flex items-center gap-2">
        <Database className="h-4 w-4 text-amber-400 shrink-0" />
        <div>
          <span className="font-semibold">
            发现未完成的协同任务（已完成 {completedCount}/{totalWorkers} 成员产出），是否无缝接续？
          </span>
          <span className="ml-2 font-mono text-[11px] text-amber-300/90">
            [SQLite WAL 批次 #{batch.batchId} · 预算断点 Calls: {batch.currentCalls}/{batch.maxCalls}]
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid={`recover-resume-btn-${batch.batchId}`}
          onClick={() => recoverBatch(batch.batchId, 'resume')}
          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-500 transition cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>[恢复执行]</span>
        </button>

        <button
          type="button"
          data-testid={`recover-abandon-btn-${batch.batchId}`}
          onClick={() => recoverBatch(batch.batchId, 'abandon')}
          className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1 font-medium text-slate-300 hover:bg-rose-600 hover:text-white transition cursor-pointer"
        >
          <XOctagon className="h-3.5 w-3.5" />
          <span>[放弃]</span>
        </button>
      </div>
    </div>
  );
};
