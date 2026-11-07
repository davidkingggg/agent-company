import React from 'react';
import { MessageSquareShare, Sparkles, Lock, ChevronRight } from 'lucide-react';
import { useCompanyStore } from '../../stores/companyStore';
import type { MemoryCapsule } from '../../types';

export interface DmHandoffCardProps {
  dmSessionId: string;
  initiatorName: string;
  targetName: string;
  roundCount: number;
  conclusion: string;
  memoryCapsule?: MemoryCapsule;
}

export const DmHandoffCard: React.FC<DmHandoffCardProps> = ({
  dmSessionId,
  initiatorName,
  targetName,
  roundCount,
  conclusion,
  memoryCapsule,
}) => {
  const openDmDrawer = useCompanyStore((s) => s.openDmDrawer);
  const setCenterTab = useCompanyStore((s) => s.setCenterTab);
  const setWikiLinkFilter = useCompanyStore((s) => s.setWikiLinkFilter);

  const handleWikiClick = (ref: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setWikiLinkFilter(ref);
    setCenterTab('vault');
  };

  return (
    <div
      data-testid={`dm-handoff-card-${dmSessionId}`}
      className="my-2 rounded-xl border border-indigo-500/40 bg-indigo-950/30 p-3.5 shadow-sm transition hover:border-indigo-400/60"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-indigo-200">
          <MessageSquareShare className="h-4 w-4 text-indigo-400" />
          <span>
            [{initiatorName} -&gt; {targetName} 私聊交接卡]
          </span>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
          <Lock className="h-3 w-3" />
          单层防死锁 · &le;3轮限制
        </span>
      </div>

      <div className="mt-2 text-xs text-slate-300">
        调用 <code className="rounded bg-slate-800 px-1.5 py-0.5 text-indigo-300">ask_colleague</code> 完成对齐
      </div>

      <div className="mt-1.5 rounded-lg bg-slate-900/80 p-2.5 text-xs text-slate-100 border border-slate-800">
        <span className="font-semibold text-emerald-400">结论：</span>
        <span>{conclusion}</span>
      </div>

      {memoryCapsule && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
          <Sparkles className="h-3.5 w-3.5 text-amber-400" />
          <span>记忆胶囊：{memoryCapsule.topic}</span>
          {memoryCapsule.relevantRefs.map((ref) => (
            <button
              key={ref}
              type="button"
              onClick={(e) => handleWikiClick(ref, e)}
              className="rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-mono text-amber-300 hover:bg-amber-500/30 transition"
            >
              {ref}
            </button>
          ))}
        </div>
      )}

      <div className="mt-3 flex items-center justify-end">
        <button
          type="button"
          data-testid={`open-dm-drawer-btn-${dmSessionId}`}
          onClick={() => openDmDrawer(dmSessionId)}
          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600/80 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 transition cursor-pointer"
        >
          <span>[点击滑出完整 {roundCount} 轮私聊记录]</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
