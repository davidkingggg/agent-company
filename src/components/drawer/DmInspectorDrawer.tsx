import React, { useState } from 'react';
import { X, Lock, Sparkles, Crown, Send, MessageSquareCode, CheckCircle2 } from 'lucide-react';
import { useCompanyStore } from '../../stores/companyStore';

export const DmInspectorDrawer: React.FC = () => {
  const [interventionText, setInterventionText] = useState('');
  const isDmDrawerOpen = useCompanyStore((s) => s.isDmDrawerOpen);
  const selectedDmSessionId = useCompanyStore((s) => s.selectedDmSessionId);
  const dmSessions = useCompanyStore((s) => s.dmSessions);
  const closeDmDrawer = useCompanyStore((s) => s.closeDmDrawer);
  const openDmDrawer = useCompanyStore((s) => s.openDmDrawer);
  const interveneDm = useCompanyStore((s) => s.interveneDm);
  const setCenterTab = useCompanyStore((s) => s.setCenterTab);
  const setWikiLinkFilter = useCompanyStore((s) => s.setWikiLinkFilter);

  if (!isDmDrawerOpen) return null;

  const session =
    dmSessions.find((s) => s.id === selectedDmSessionId) ?? dmSessions[0];

  if (!session) return null;

  const handleIntervene = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await interveneDm(session.id, interventionText);
    if (res.ok) {
      setInterventionText('');
    }
  };

  const handleWikiClick = (ref: string) => {
    setWikiLinkFilter(ref);
    setCenterTab('vault');
    closeDmDrawer();
  };

  return (
    <div
      data-testid="dm-inspector-drawer"
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col border-l border-slate-700 bg-slate-900/95 shadow-2xl backdrop-blur-md"
    >
      {/* Drawer Header */}
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <MessageSquareCode className="h-5 w-5 text-indigo-400" />
          <div>
            <h3 className="text-sm font-bold text-slate-100">
              员工私聊抽屉 (DM Inspector / ask_colleague 监视)
            </h3>
            <p className="text-xs text-slate-400">
              {session.initiatorName || session.initiatorId} -&gt;{' '}
              {session.targetName || session.targetId} · 会话 #{session.id}
            </p>
          </div>
        </div>
        <button
          type="button"
          data-testid="close-dm-drawer-btn"
          onClick={closeDmDrawer}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          aria-label="关闭私聊抽屉"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Session Switcher if multiple */}
      {dmSessions.length > 1 && (
        <div className="flex gap-1.5 border-b border-slate-800 bg-slate-950/60 px-5 py-2 overflow-x-auto">
          {dmSessions.map((dm) => (
            <button
              key={dm.id}
              type="button"
              onClick={() => openDmDrawer(dm.id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                dm.id === session.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {dm.initiatorName || dm.initiatorId} → {dm.targetName || dm.targetId}
            </button>
          ))}
        </div>
      )}

      {/* Anti-Deadlock & Round Cap Guardrail Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-indigo-950/40 px-5 py-2.5 text-xs">
        <span
          data-testid="dm-anti-deadlock-badge"
          className="inline-flex items-center gap-1.5 font-medium text-indigo-300"
        >
          <Lock className="h-3.5 w-3.5 text-indigo-400" />
          已剥离二级 ask_colleague 权限 (单层防死锁)
        </span>
        <span
          data-testid="dm-round-cap-badge"
          className="rounded-full bg-slate-800 px-2.5 py-0.5 font-mono text-slate-200 border border-slate-700"
        >
          Round {session.roundCount}/{session.maxRounds} 轮次上限
        </span>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {/* Memory Capsule Card */}
        {session.memoryCapsule && (
          <div
            data-testid="dm-memory-capsule"
            className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3.5"
          >
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
              <Sparkles className="h-4 w-4 text-amber-400" />
              <span>伴生记忆胶囊 (Memory Capsule)：{session.memoryCapsule.topic}</span>
            </div>
            <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
              {session.memoryCapsule.brief}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-400">关联 Obsidian 双链：</span>
              {session.memoryCapsule.relevantRefs.map((ref) => (
                <button
                  key={ref}
                  type="button"
                  data-testid={`capsule-wikilink-${ref}`}
                  onClick={() => handleWikiClick(ref)}
                  className="rounded bg-amber-500/20 px-2 py-0.5 font-mono text-xs text-amber-200 hover:bg-amber-500/35 transition cursor-pointer"
                >
                  {ref}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Question */}
        <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-3 text-xs text-slate-300">
          <span className="font-semibold text-indigo-300">咨询问题：</span>
          {session.question}
        </div>

        {/* Dialogue Transcript */}
        <div className="space-y-3" data-testid="dm-transcript-list">
          {session.messages.map((m) => {
            const isChairman = m.senderId === 'chairman';
            return (
              <div
                key={m.id}
                data-testid={`dm-msg-${m.id}`}
                className={`rounded-xl border p-3 text-xs ${
                  isChairman
                    ? 'border-amber-500/50 bg-amber-950/30 text-amber-100'
                    : m.senderId === session.initiatorId
                    ? 'border-slate-800 bg-slate-950/70 text-slate-200'
                    : 'border-indigo-500/30 bg-indigo-950/25 text-slate-100'
                }`}
              >
                <div className="mb-1 flex items-center justify-between">
                  <span className="font-bold flex items-center gap-1.5">
                    {isChairman && <Crown className="h-3.5 w-3.5 text-amber-400" />}
                    {m.senderName}
                  </span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                    {isChairman
                      ? '董事长介入'
                      : `Round ${m.roundNumber}/${session.maxRounds}`}
                  </span>
                </div>
                <p className="leading-relaxed whitespace-pre-wrap">{m.content}</p>
              </div>
            );
          })}
        </div>

        {/* Alignment Conclusion */}
        <div
          data-testid="dm-conclusion-box"
          className="rounded-xl border border-emerald-500/40 bg-emerald-950/25 p-3.5 text-xs"
        >
          <div className="flex items-center gap-1.5 font-bold text-emerald-300 mb-1">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            <span>对齐结论 (作为 Tool Result 同步返回调用方，不打破 _fan_out 屏障)</span>
          </div>
          <p className="text-slate-200 leading-relaxed">{session.conclusion}</p>
        </div>
      </div>

      {/* Chairman Eavesdropping & Intervention Form */}
      <form
        onSubmit={handleIntervene}
        data-testid="dm-intervention-form"
        className="border-t border-slate-800 bg-slate-950/90 p-4"
      >
        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-amber-300">
          <Crown className="h-3.5 w-3.5 text-amber-400" />
          <span>董事长旁听与实时介入 (注入指令至当前私聊对齐)</span>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={interventionText}
            onChange={(e) => setInterventionText(e.target.value)}
            placeholder="输入董事长介入指令..."
            aria-label="输入董事长介入指令..."
            data-testid="dm-intervention-input"
            className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-amber-500 focus:outline-none"
          />
          <button
            type="submit"
            data-testid="dm-intervention-submit"
            className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-500 transition cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            <span>[注入介入指令]</span>
          </button>
        </div>
      </form>
    </div>
  );
};
