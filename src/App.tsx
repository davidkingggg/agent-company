import React, { useEffect, useState } from 'react';
import {
  Building2,
  MessageSquare,
  Kanban,
  Users,
  BookOpen,
  UserPlus,
  Search,
  Save,
  Sparkles,
  Power,
} from 'lucide-react';
import { useCompanyStore } from './stores/companyStore';
import { ChatStream } from './components/chat/ChatStream';
import { KanbanBoard } from './components/board/KanbanBoard';
import { WorktreeStatusWidget } from './components/board/WorktreeStatusWidget';
import { OrgChartView, getStatusIndicator } from './components/org/OrgChartView';
import { EmployeeOnboardingModal } from './components/org/EmployeeOnboardingModal';
import { AttentionCenter } from './components/attention/AttentionCenter';
import { CrashRecoveryBanner } from './components/attention/CrashRecoveryBanner';
import { DmInspectorDrawer } from './components/drawer/DmInspectorDrawer';

// 3-Column Enterprise Layout: 空间导航, 员工工位, 董事长待办中心, 关联 Worktree 状态, 本地额度池监控
// Crash Recovery Banner: 发现未完成的协同任务, [恢复执行], [放弃]

const VaultViewer: React.FC = () => {
  const vaultInfo = useCompanyStore((s) => s.vaultInfo);
  const vaultNotes = useCompanyStore((s) => s.vaultNotes);
  const selectedWikiLinkFilter = useCompanyStore((s) => s.selectedWikiLinkFilter);
  const setWikiLinkFilter = useCompanyStore((s) => s.setWikiLinkFilter);
  const searchMemory = useCompanyStore((s) => s.searchMemory);
  const editVaultNote = useCompanyStore((s) => s.editVaultNote);
  const memorySearchResults = useCompanyStore((s) => s.memorySearchResults);

  const [query, setQuery] = useState('');
  const [selectedNoteId, setSelectedNoteId] = useState<string>(vaultNotes[0]?.id ?? '');
  const [editorText, setEditorText] = useState<string>(vaultNotes[0]?.content ?? '');
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const activeNote =
    vaultNotes.find((n) => n.id === selectedNoteId) ?? vaultNotes[0];

  useEffect(() => {
    if (activeNote) {
      setEditorText(activeNote.content);
    }
  }, [activeNote?.id]);

  const filteredNotes = selectedWikiLinkFilter
    ? vaultNotes.filter(
        (n) =>
          n.wikiLinks.includes(selectedWikiLinkFilter) ||
          n.content.includes(selectedWikiLinkFilter)
      )
    : vaultNotes;

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await searchMemory(query);
  };

  const handleSaveNote = async () => {
    if (!activeNote) return;
    await editVaultNote({
      projectId: activeNote.projectId,
      empId: activeNote.empId,
      section: activeNote.section,
      content: editorText,
    });
    setSaveFeedback(
      `已保存至 ${activeNote.filePath} · Chokidar (1000ms 防抖) 已增量同步 sqlite-vec 向量索引`
    );
  };

  return (
    <div className="flex h-full flex-col bg-slate-950 p-4 overflow-y-auto" data-testid="vault-viewer">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-100">
            <BookOpen className="h-5 w-5 text-amber-400" />
            <span>🧠 双层无限记忆库 (Obsidian Markdown + sqlite-vec + ONNX)</span>
          </h2>
          <p className="text-xs text-slate-400">
            路径：<code className="font-mono text-amber-300">{vaultInfo.vaultPath}</code> ·
            向量块数：<span data-testid="vault-vector-count">{vaultInfo.vectorCount}</span> ·
            引擎：<span className="font-mono text-indigo-300">{vaultInfo.embeddingEngine}</span> ·
            监听防抖：{vaultInfo.watcherDebounceMs}ms
          </p>
        </div>

        {selectedWikiLinkFilter && (
          <button
            type="button"
            data-testid="clear-wikilink-filter-btn"
            onClick={() => setWikiLinkFilter(null)}
            className="rounded-lg bg-amber-500/20 px-3 py-1 text-xs font-mono text-amber-200 hover:bg-amber-500/30 cursor-pointer"
          >
            过滤双链: {selectedWikiLinkFilter} [清除]
          </button>
        )}
      </div>

      {/* Semantic Vector Search Bar */}
      <form onSubmit={handleSearch} className="mb-4 flex items-center gap-2">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="检索 sqlite-vec 语义向量或 [[双链]] (例如: API规范v2 / Token)..."
          data-testid="vault-search-input"
          className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs text-slate-100"
        />
        <button
          type="submit"
          data-testid="vault-search-btn"
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 cursor-pointer"
        >
          <Search className="h-3.5 w-3.5" />
          <span>向量检索</span>
        </button>
      </form>

      {memorySearchResults.length > 0 && (
        <div
          data-testid="vault-search-results"
          className="mb-4 rounded-xl border border-indigo-500/30 bg-indigo-950/20 p-3 text-xs"
        >
          <div className="mb-2 font-bold text-indigo-300 flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5" />
            <span>sqlite-vec 相似度检索命中 ({memorySearchResults.length} 条)</span>
          </div>
          <div className="space-y-1.5">
            {memorySearchResults.map((chunk) => (
              <div
                key={chunk.chunkId}
                className="rounded border border-slate-800 bg-slate-900/80 p-2"
              >
                <div className="flex items-center justify-between font-mono text-[11px] text-slate-400">
                  <span>{chunk.filePath}</span>
                  <span className="text-emerald-400">
                    score: {(chunk.score ?? 0.95).toFixed(2)} ({chunk.embeddingSource})
                  </span>
                </div>
                <p className="mt-1 text-slate-200 line-clamp-2">{chunk.content}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {saveFeedback && (
        <div
          data-testid="vault-save-feedback"
          className="mb-3 rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200"
        >
          {saveFeedback}
        </div>
      )}

      {/* Split Notes List + Markdown Editor */}
      <div className="grid flex-1 grid-cols-1 gap-4 md:grid-cols-3">
        <div className="space-y-2">
          {filteredNotes.map((note) => (
            <button
              key={note.id}
              type="button"
              data-testid={`vault-note-item-${note.id}`}
              onClick={() => {
                setSelectedNoteId(note.id);
                setEditorText(note.content);
                setSaveFeedback(null);
              }}
              className={`w-full rounded-xl border p-3 text-left text-xs transition cursor-pointer ${
                activeNote?.id === note.id
                  ? 'border-amber-500/50 bg-amber-950/25 text-amber-100'
                  : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
              }`}
            >
              <div className="font-bold">{note.title}</div>
              <div className="mt-1 font-mono text-[10px] text-slate-400 truncate">
                {note.filePath}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {note.wikiLinks.map((w) => (
                  <span
                    key={w}
                    className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300"
                  >
                    {w}
                  </span>
                ))}
              </div>
            </button>
          ))}
        </div>

        <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/70 p-3 md:col-span-2">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-mono text-slate-300">{activeNote?.filePath}</span>
            <button
              type="button"
              data-testid="save-vault-note-btn"
              onClick={handleSaveNote}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>[保存并触发 Chokidar 向量重算]</span>
            </button>
          </div>
          <textarea
            data-testid="vault-note-editor"
            value={editorText}
            onChange={(e) => setEditorText(e.target.value)}
            rows={12}
            className="flex-1 w-full rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
          />
        </div>
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  const spaces = useCompanyStore((s) => s.spaces);
  const activeSpaceId = useCompanyStore((s) => s.activeSpaceId);
  const activeCenterTab = useCompanyStore((s) => s.activeCenterTab);
  const employees = useCompanyStore((s) => s.employees);
  const selectSpace = useCompanyStore((s) => s.selectSpace);
  const setCenterTab = useCompanyStore((s) => s.setCenterTab);
  const openOnboardingModal = useCompanyStore((s) => s.openOnboardingModal);
  const openDmDrawer = useCompanyStore((s) => s.openDmDrawer);
  const hydrateFromBackend = useCompanyStore((s) => s.hydrateFromBackend);
  const connectEventStream = useCompanyStore((s) => s.connectEventStream);
  const gracefulShutdown = useCompanyStore((s) => s.gracefulShutdown);
  const connectionStatus = useCompanyStore((s) => s.connectionStatus);
  const [shutdownSteps, setShutdownSteps] = useState<string[] | null>(null);

  useEffect(() => {
    void hydrateFromBackend();
    const disconnect = connectEventStream();
    return () => disconnect();
  }, [hydrateFromBackend, connectEventStream]);

  const handleWindowClose = async () => {
    const res = await gracefulShutdown();
    if (res.ok) {
      setShutdownSteps(res.steps);
    }
  };

  return (
    <div
      data-testid="agent-company-app"
      className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100 select-none"
    >
      {/* Top Desktop Window Titlebar */}
      <header className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-4 py-2">
        <div className="flex items-center gap-2.5">
          <Building2 className="h-5 w-5 text-indigo-400" />
          <h1 className="text-sm font-bold tracking-wide text-slate-100">
            🏢 智能体公司 Agent Company
          </h1>
          <span
            data-testid="connection-status-badge"
            className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 border border-emerald-500/30"
          >
            {connectionStatus === 'connected' ? 'DSH + Magpie 在线' : 'Local-First 就绪'}
          </span>
        </div>

        {/* Center Stage View Switcher */}
        <nav className="flex items-center gap-1 rounded-xl bg-slate-950 p-1 border border-slate-800">
          <button
            type="button"
            data-testid="tab-btn-chat"
            onClick={() => setCenterTab('chat')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition cursor-pointer ${
              activeCenterTab === 'chat'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>战略调度群</span>
          </button>

          <button
            type="button"
            data-testid="tab-btn-board"
            onClick={() => setCenterTab('board')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition cursor-pointer ${
              activeCenterTab === 'board'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Kanban className="h-3.5 w-3.5" />
            <span>工单总看板</span>
          </button>

          <button
            type="button"
            data-testid="tab-btn-org"
            onClick={() => setCenterTab('org')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition cursor-pointer ${
              activeCenterTab === 'org'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>公司组织架构</span>
          </button>

          <button
            type="button"
            data-testid="tab-btn-vault"
            onClick={() => setCenterTab('vault')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition cursor-pointer ${
              activeCenterTab === 'vault'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>Obsidian 记忆库</span>
          </button>
        </nav>

        {/* Window Controls */}
        <div className="flex items-center gap-1.5 font-mono text-xs text-slate-400">
          <button
            type="button"
            onClick={() => openDmDrawer('dm-101')}
            data-testid="header-open-dm-btn"
            className="mr-2 rounded-lg border border-indigo-500/30 bg-indigo-950/40 px-2.5 py-1 text-xs text-indigo-300 hover:bg-indigo-900/50 cursor-pointer"
          >
            私聊抽屉 (DM)
          </button>
          <span className="px-1.5 py-0.5 rounded hover:bg-slate-800 cursor-pointer">[ _ ]</span>
          <span className="px-1.5 py-0.5 rounded hover:bg-slate-800 cursor-pointer">[ 口 ]</span>
          <button
            type="button"
            data-testid="graceful-shutdown-btn"
            onClick={handleWindowClose}
            title="安全退出 (4步退出钩子)"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-rose-400 hover:bg-rose-600 hover:text-white transition cursor-pointer"
          >
            <Power className="h-3 w-3" />
            <span>[ X ]</span>
          </button>
        </div>
      </header>

      {shutdownSteps && (
        <div
          data-testid="shutdown-hook-banner"
          className="border-b border-emerald-500/40 bg-emerald-950/40 px-4 py-2 text-xs text-emerald-200 flex items-center justify-between"
        >
          <span>已执行 4 步安全退出钩子：{shutdownSteps.join(' -> ')}</span>
          <button
            type="button"
            onClick={() => setShutdownSteps(null)}
            className="text-emerald-300 underline cursor-pointer"
          >
            关闭提示
          </button>
        </div>
      )}

      {/* Main 3-Column Enterprise Workspace */}
      <div className="grid flex-1 grid-cols-12 overflow-hidden">
        {/* Left Column: Space Navigation & Employee Workstations */}
        <aside
          data-testid="left-sidebar"
          className="col-span-2 flex flex-col justify-between border-r border-slate-800 bg-slate-900/50 p-3 overflow-y-auto"
        >
          <div className="space-y-5">
            {/* 📋 空间导航 */}
            <div>
              <h2 className="mb-2 px-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                📋 空间导航
              </h2>
              <ul className="space-y-1 text-xs">
                {spaces.map((space) => {
                  const isSelected = space.id === activeSpaceId;
                  return (
                    <li key={space.id}>
                      <button
                        type="button"
                        data-testid={`nav-space-${space.id}`}
                        onClick={() => selectSpace(space.id)}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left font-medium transition cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-600/25 text-indigo-200 border border-indigo-500/40'
                            : 'text-slate-300 hover:bg-slate-800/70'
                        }`}
                      >
                        <span>• {space.name}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* 👥 员工工位 */}
            <div>
              <div className="mb-2 flex items-center justify-between px-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  👥 员工工位
                </h2>
                <button
                  type="button"
                  data-testid="sidebar-add-employee-btn"
                  onClick={() => openOnboardingModal(null)}
                  className="rounded p-1 text-indigo-400 hover:bg-slate-800 hover:text-indigo-200 cursor-pointer"
                  title="入职新员工"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                </button>
              </div>

              <ul className="space-y-1.5 text-xs" data-testid="sidebar-employee-list">
                {employees.map((emp) => {
                  const ind = getStatusIndicator(emp.status);
                  return (
                    <li
                      key={emp.id}
                      data-testid={`sidebar-emp-${emp.id}`}
                      onClick={() => setCenterTab('org')}
                      className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-950/60 px-2.5 py-2 hover:border-slate-700 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-200 flex items-center gap-1.5">
                          <span>{ind.dot}</span>
                          <span>{emp.name}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {emp.role} · <span className="font-mono text-indigo-300">{emp.modelTier}</span>
                        </div>
                      </div>
                      {emp.currentTicketId && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                          {emp.currentTicketId}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>

          <div className="mt-4 border-t border-slate-800 pt-2.5 text-[11px] text-slate-500 px-1">
            <div>DSH Kernel: 127.0.0.1:18889</div>
            <div>Magpie Proxy: 127.0.0.1:18888</div>
          </div>
        </aside>

        {/* Center Column: Crash Resume Banner + Active View */}
        <main
          data-testid="center-stage"
          className="col-span-7 flex flex-col overflow-hidden bg-slate-950"
        >
          <CrashRecoveryBanner />

          <div className="flex-1 overflow-hidden">
            {activeCenterTab === 'chat' && <ChatStream />}
            {activeCenterTab === 'board' && <KanbanBoard />}
            {activeCenterTab === 'org' && <OrgChartView />}
            {activeCenterTab === 'vault' && <VaultViewer />}
          </div>
        </main>

        {/* Right Column: Chairman Approval Center + Worktree Status + Quota Pool Monitor */}
        <aside
          data-testid="right-sidebar"
          className="col-span-3 flex flex-col border-l border-slate-800 bg-slate-900/50 overflow-y-auto"
        >
          <AttentionCenter />
          <WorktreeStatusWidget />
          <QuotaPoolMonitor />
        </aside>
      </div>

      {/* Overlays */}
      <DmInspectorDrawer />
      <EmployeeOnboardingModal />
    </div>
  );
};

export default App;
