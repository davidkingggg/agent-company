import React, { useState } from 'react';
import { Send, GitBranch, Terminal, ShieldAlert, CheckCircle2, Layers } from 'lucide-react';
import { useCompanyStore } from '../../stores/companyStore';
import { DmHandoffCard } from './DmHandoffCard';
import type { ChatMessage } from '../../types';

function renderFormattedContent(
  content: string,
  onWikiLinkClick: (link: string) => void
): React.ReactNode {
  const codeBlockParts = content.split(/```(\w*)\n([\s\S]*?)```/g);
  const elements: React.ReactNode[] = [];

  for (let i = 0; i < codeBlockParts.length; i += 3) {
    const textSegment = codeBlockParts[i];
    const lang = codeBlockParts[i + 1];
    const codeContent = codeBlockParts[i + 2];

    if (textSegment) {
      const wikiParts = textSegment.split(/(\[\[[^\]]+\]\])/g);
      elements.push(
        <span key={`txt-${i}`} className="whitespace-pre-wrap leading-relaxed">
          {wikiParts.map((part, idx) => {
            if (part.startsWith('[[') && part.endsWith(']]')) {
              return (
                <button
                  key={`wiki-${i}-${idx}`}
                  type="button"
                  onClick={() => onWikiLinkClick(part)}
                  className="mx-0.5 inline-flex items-center rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-xs text-amber-300 hover:bg-amber-500/30 transition cursor-pointer"
                >
                  {part}
                </button>
              );
            }
            return <React.Fragment key={`seg-${i}-${idx}`}>{part}</React.Fragment>;
          })}
        </span>
      );
    }

    if (codeContent !== undefined) {
      elements.push(
        <pre
          key={`code-${i}`}
          data-testid="chat-code-block"
          className="my-2 overflow-x-auto rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-emerald-300"
        >
          {lang && (
            <div className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">
              {lang}
            </div>
          )}
          <code>{codeContent.trim()}</code>
        </pre>
      );
    }
  }

  return elements;
}

export const ChatStream: React.FC = () => {
  const [goalInput, setGoalInput] = useState('');
  const spaces = useCompanyStore((s) => s.spaces);
  const activeSpaceId = useCompanyStore((s) => s.activeSpaceId);
  const messages = useCompanyStore((s) => s.messages);
  const batches = useCompanyStore((s) => s.batches);
  const dispatchTask = useCompanyStore((s) => s.dispatchTask);
  const setCenterTab = useCompanyStore((s) => s.setCenterTab);
  const setWikiLinkFilter = useCompanyStore((s) => s.setWikiLinkFilter);
  const errorBanner = useCompanyStore((s) => s.errorBanner);

  const currentSpace = spaces.find((s) => s.id === activeSpaceId) ?? spaces[2];
  const activeBatch = batches[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await dispatchTask(goalInput);
    if (res.ok) {
      setGoalInput('');
    }
  };

  const handleWikiClick = (link: string) => {
    setWikiLinkFilter(link);
    setCenterTab('vault');
  };

  const renderMessageItem = (msg: ChatMessage) => {
    if (msg.kind === 'leader_dispatch') {
      const batchId = msg.meta?.batchId ?? msg.batchId ?? 'B04';
      const tickets = msg.meta?.tickets ?? [];

      return (
        <div
          key={msg.id}
          data-testid={`batch-dispatch-card-${batchId}`}
          className="rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-300">
              <Layers className="h-4 w-4 text-emerald-400" />
              <span>
                [{msg.senderName} - {msg.timestampLabel || '10:24'}] 批次派发 #{batchId}
              </span>
            </div>
            <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
              正在执行：Worktree 隔离开发
            </span>
          </div>

          <p className="mt-2 text-xs text-slate-300">{msg.content}</p>

          <ul className="mt-2.5 space-y-1.5 rounded-lg bg-slate-900/90 p-3 text-xs font-mono text-slate-200 border border-slate-800">
            {tickets.map((t) => (
              <li key={t.ticketId} className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitBranch className="h-3.5 w-3.5 text-emerald-400" />
                  <span>
                    • @{t.assigneeName} [{t.worktreePath}]
                  </span>
                </div>
                {t.title && <span className="text-slate-400 truncate max-w-xs">{t.title}</span>}
              </li>
            ))}
          </ul>
        </div>
      );
    }

    if (msg.kind === 'dm_handoff_card') {
      return (
        <DmHandoffCard
          key={msg.id}
          dmSessionId={msg.meta?.dmSessionId ?? 'dm-101'}
          initiatorName={msg.meta?.initiatorName ?? '李后端'}
          targetName={msg.meta?.targetName ?? '王UI'}
          roundCount={msg.meta?.roundCount ?? 2}
          conclusion={msg.meta?.conclusion ?? msg.content}
          memoryCapsule={msg.meta?.memoryCapsule}
        />
      );
    }

    const isChairman = msg.senderId === 'chairman';
    const isSystem = msg.senderId === 'system';

    return (
      <div
        key={msg.id}
        data-testid={`chat-msg-${msg.id}`}
        className={`rounded-xl border p-3.5 ${
          isChairman
            ? 'border-indigo-500/30 bg-indigo-950/20'
            : isSystem
            ? 'border-amber-500/30 bg-amber-950/20'
            : 'border-slate-800 bg-slate-900/60'
        }`}
      >
        <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-200">{msg.senderName}</span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-400">
              {msg.senderRole}
            </span>
            {msg.meta?.worktreePath && (
              <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[11px] text-emerald-300">
                <Terminal className="h-3 w-3" />
                {msg.meta.worktreePath}
              </span>
            )}
          </div>
          <span>{msg.timestampLabel || '10:25'}</span>
        </div>

        <div className="text-sm text-slate-200">
          {renderFormattedContent(msg.content, handleWikiClick)}
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col bg-slate-950" data-testid="chat-stream-view">
      {/* Room Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-4 py-3">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-bold text-slate-100" data-testid="chat-room-title">
            💬 # {currentSpace?.roomTitle || '采供系统大重构项目组'}
          </h2>
          <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300 border border-emerald-500/30">
            纯 API 驱动 (DSH Native Loop)
          </span>
        </div>

        {activeBatch && (
          <div
            data-testid="budget-gate-badge"
            className="flex items-center gap-3 text-xs text-slate-300 bg-slate-950/90 px-3 py-1 rounded-lg border border-slate-800"
          >
            <span className="inline-flex items-center gap-1 text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              _fan_out: {Object.keys(activeBatch.completedResults).length}/
              {activeBatch.targetWorkers.length}
            </span>
            <span className="text-slate-600">|</span>
            <span className="font-mono">
              Calls: {activeBatch.currentCalls}/{activeBatch.maxCalls}
            </span>
            <span className="text-slate-600">|</span>
            <span className="font-mono">
              Hops: {activeBatch.currentHops}/{activeBatch.maxHops}
            </span>
          </div>
        )}
      </div>

      {/* Error feedback banner if any */}
      {errorBanner && (
        <div
          data-testid="chat-error-banner"
          className="mx-4 mt-2 flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
        >
          <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      {/* Message Stream */}
      <div
        className="flex-1 space-y-3 overflow-y-auto p-4"
        data-testid="chat-message-list"
      >
        {messages.map(renderMessageItem)}
      </div>

      {/* Bottom Task Dispatch Bar */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-slate-800 bg-slate-900/80 p-3"
        data-testid="task-dispatch-form"
      >
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={goalInput}
            onChange={(e) => setGoalInput(e.target.value)}
            placeholder="给张主管下发新任务目标..."
            aria-label="给张主管下发新任务目标..."
            data-testid="task-dispatch-input"
            className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            data-testid="task-dispatch-submit"
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 transition cursor-pointer"
          >
            <Send className="h-4 w-4" />
            <span>发送指令</span>
          </button>
        </div>
      </form>
    </div>
  );
};
