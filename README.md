# 🏢 智能体公司 (Agent Company) — v2.0 生产级桌面系统

> **系统愿景**：基于 **DeepSeek Harness (DSH)** 插件体系与 **Tauri v2** 桌面底座，构建一个具备**纯 API 驱动自主闭环、Git Worktree 隔离工作区、嵌入式私聊对齐、双层无限记忆（Obsidian + SQLite-Vec）、Magpie 额度汇聚池、崩溃断点续跑与极简打扰安全护栏**的本地化 AI 虚拟企业。

---

## 一、 核心架构与六大技术决策

| 核心维度 | 关键决策 | 落地实现规范 |
| :--- | :--- | :--- |
| **1. 执行器与驱动形态** | **纯 API 驱动（统一走 DSH 原生 Loop）** | 彻底剥离对外部 CLI 子进程的依赖。所有员工统一使用 DSH 提供的标准 ReAct/Tool-Calling 原生循环，通过 Magpie (`127.0.0.1:18888/v1`) 暴露的统一 OpenAI/Anthropic 兼容端点收发模型推理。 |
| **2. 并发改代码隔离** | **Git Worktree 物理隔离 + 主管 PR 合并制** | 每个工单在 `.worktrees/ticket-{id}` 独立分支目录下独立运行与测试，严禁直接在主仓库并发写文件；完成后由张主管在主干审查并 `git merge --squash` 合并。 |
| **3. 私聊与批次汇聚** | **内嵌工具调用（`ask_colleague` Tool）** | 私聊作为 Worker 执行内部的同步工具调用，携带 `memoryCapsule`（`topic`, `relevantRefs`, `brief`）。单次最多 3 轮交互，**硬性剥离目标员工的 `ask_colleague` 权限（单层防死锁）**；不打破主管 `_fan_out` 批次汇聚屏障。 |
| **4. 嵌入模型与同步** | **Magpie 优先 + 本地 ONNX 离线保底 + 文件监听** | 优先走 Magpie 网关的 `/v1/embeddings`；断网或 `503` 时自动切换本地 `bge-small-zh-v1.5` ONNX 模型；内置 `chokidar` (1000ms 防抖) 监听 Obsidian 手动修改并增量重算向量。 |
| **5. 安全与审批护栏** | **沙箱路径锁 + 命令白名单 + 超时熔断** | 文件读写硬性锁定在当前 `.worktrees/ticket-{id}`；`git status/diff/log`、`grep`、`ls`、`npm test` 等绿灯命令自动放行；高危红灯操作（`rm/del`、环境变量篡改、`npm i`、外网脚本、超 60 秒超时）立即挂起并推送至右侧 `📌 董事长待办中心`。 |
| **6. 状态持久化与续跑** | **SQLite WAL 增量事务日志 + 断点续跑** | 所有消息流、`_fan_out` 批次进度、`current_calls/max_calls` 预算实时写入 SQLite WAL (`PRAGMA journal_mode = WAL;`)；崩溃重启后自动检测 `status = 'waiting'` 批次并弹出 `[恢复执行] / [放弃]` 横幅，复用已完成工单产出与预算断点。 |

---

## 二、 目录结构

```text
agent-company/
├── src-tauri/                 # Tauri v2 桌面底座 (Rust)
│   ├── Cargo.toml
│   ├── tauri.conf.json        # 权限配置、窗口定义、打包脚本
│   └── src/
│       ├── lib.rs             # 模块导出与测试入口
│       ├── main.rs            # 系统入口、托盘图标、全局快捷键
│       ├── sidecar.rs         # :18888 探测、Magpie.exe 与 DSH 进程守护、4步安全退出钩子
│       └── commands.rs        # 原生系统命令 (open_in_explorer, query_logs, get_sidecar_status, graceful_shutdown)
├── src/                       # 桌面交互前端 (React 19 + TypeScript + Tailwind + Zustand)
│   ├── components/
│   │   ├── chat/              # 战略调度群聊流、批次派发卡 #B04、私聊交接卡、Markdown/代码/公式渲染
│   │   ├── drawer/            # 员工私聊抽屉 (DM Inspector: 记忆胶囊、<=3轮对话、单层防死锁标识、董事长介入)
│   │   ├── board/             # 工单总看板 (5列 Kanban + .worktrees/ticket-xxx 状态追踪)
│   │   ├── org/               # 公司组织架构图、工位实时状态 (🟢/🟡/🔵/⚪) 与新员工入职模态框
│   │   └── attention/         # 董事长待办中心 (批准一次/拒绝/修改输入)、崩溃续跑横幅、本地额度池监控
│   ├── stores/                # Zustand 全局状态与 HTTP/SSE (:18889/:18888) + Tauri IPC 桥接
│   ├── types.ts               # 全局领域契约定义
│   ├── App.tsx                # 三栏式企业桌面主界面
│   └── main.tsx               # React 19 渲染入口
├── dsh-bundle/                # DeepSeek Harness (DSH) 插件化运行内核 (TypeScript)
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── core/              # Cordis 风格插件底座 (Context, Service, Event)
│       ├── plugins/
│       │   ├── worker-pool/   # 纯 API ReAct 工具调用循环 + Git Worktree 物理隔离
│       │   ├── router/        # 张主管拆单、_fan_out 汇聚屏障、git merge --squash 与断点恢复
│       │   ├── dm-protocol/   # ask_colleague 同步私聊、记忆胶囊、单层剥离防死锁、3轮上限、董事长介入
│       │   ├── memory/        # Obsidian 双链 Markdown + sqlite-vec 向量索引 + ONNX 离线回退 + Chokidar 监听
│       │   ├── magpie/        # Magpie 模型分级路由 (reasoning/fast/creative) 与自动故障转移
│       │   ├── guard-gate/    # Worktree 路径沙箱锁、命令红绿灯分级、60秒超时熔断
│       │   └── persistence/   # SQLite WAL 事务表与预算计数门控
│       └── index.ts           # DSH 内核启动与 HTTP/SSE (:18889) + stdio JSON-RPC 桥接
├── magpie-src/                # Magpie 本地额度与模型汇聚网关源码 (Pure Go)
├── bin/                       # 本地二进制与离线模型依赖
│   ├── magpie                 # Linux x86_64 原生可执行文件
│   ├── magpie.exe             # Windows PE32+ x86_64 可执行文件
│   └── models/
│       └── bge-small-zh-v1.5/ # 离线 Embedding 备用模型 (ONNX)
└── e2e/                       # 端到端四层黑盒验收测试套件
```

---

## 三、 构建与测试命令

### 1. 桌面前端 (`src/`)
```bash
npm install
npm test          # 运行 Vitest 前端组件与 Zustand 状态库单元测试
npm run build     # 执行 TypeScript 类型检查与 Vite 生产构建 (输出至 dist/)
npm run dev       # 启动本地开发预览服务器 (http://127.0.0.1:1420)
```

### 2. DSH 插件运行内核 (`dsh-bundle/`)
```bash
cd dsh-bundle
npm install
npm test
npm run build
```

### 3. Tauri v2 Rust 桌面底座 (`src-tauri/`)
```bash
cd src-tauri
cargo test
cargo build
```

### 4. 全链路端到端验收 (`e2e/`)
```bash
node e2e/run-e2e.mjs --tier=all
```
