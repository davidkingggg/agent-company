# agent-company 运维手册（Runbook）

> 本文件是 agent-company 系统的运维单一事实来源，供机主 David 以及维护本系统的其他 agent 阅读执行。
> 代码仓库：https://github.com/davidkingggg/agent-company 。本文件以机主 Google Drive 上的 `OPERATIONS-RUNBOOK.md` 为最新版（GitHub 仓库 `docs/` 下存有一份 2026-11-10 的存档，可能滞后）。
> ⚠️ 本仓库为公开仓库，此存档版已脱敏（IP/账号/地址已移除）；完整版见 Drive。\n> 最后更新：2026-11-10（M1–M3 部署完成、空间启动台上线、A 方案接线完成）
> 维护者：Muse（机主的个人 agent）。系统有变更时，先改系统、验证通过，再同步更新本文件。

---

## 0. 红线（任何维护动作之前先看）

1. **腾讯云新加坡服务器（<新加坡服务器IP，见Drive版>）跑着币安量化系统，只读检查，绝不重启、不改配置、不作本系统的入口。** 动它之前必须先得到 David 本人确认。
2. **任何密钥/令牌/口令都不写进本文件、不写进聊天、不写进 git。** 它们只存在于第 6 节列明的位置，需要时到存放处读取，用完不外传。
3. **第三方注册、登录验证、付费由 David 本人完成。** agent 只备好页面、事后验证。尤其：不买 Colab 计算单元、不替他注册任何新平台账号，未经他点头不做。
4. **Colab 主账号不用保活脚本绕断连**（封号风险）。大脑是班次制：开工拉起、下班自然回收。
5. **成本敏感**：不新增平台/订阅/基建。云 API 只作 Magpie 的紧急兜底，默认不配 key、零花费。
6. Magpie 在大脑离线时会**静默返回罐头回复冒充模型回答**。任何"模型可用"的结论都必须核对回复的 `model` 字段（见 5.2），只看 HTTP 200 会误判。

---

## 1. 系统总览

agent-company 是一家"AI 智能体公司"：DSH 内核负责组织与工单，Magpie 网关负责把员工的模型请求路由到本地大模型。整套系统用免费额度拼成，本地优先、近零 API 花费。

```
┌──────────────────── Simular Box "main"（公司本体）────────────────────┐
│  DSH 内核 :18889 ──► Magpie 网关 :18888 ──► brain-bridge :18900      │
│        ▲                                            │                  │
│  dsh-gate :18901（令牌门禁）                          │ 读 brain-url.txt │
└────────┬───────────────────────────────────────────┼──────────────────┘
         │ chisel 反向隧道（wss/TLS）                   │ cloudflared 快速隧道
         ▼                                            ▼
┌──────────────────── Colab 会话（大脑，班次制）─────────────────────────┐
│  chisel server :19000 ──► 反向监听 :10091 ──► （回到 Box 的 gate）     │
│  Ollama :11434  Qwen3.5-9B（主力）/ Gemma 4 12B（深度）/ Qwen3-14B（备）│
└────────────────────────────────────────────────────────────────────────┘
         ▲ 公网入口：cloudflared 隧道3 ──► :10091 ──► gate ──► DSH
机主入口：「agent-company」空间（Muse 应用内）─ 点「打开公司」
媒体部：Kaggle T4×2（SDXL 生图 / Wan2.2 视频，批量会话，与主链路独立）
```

数据流要点：
- 员工调模型：DSH → Magpie（:18888）→ brain-bridge（:18900，翻译模型名 + 流式聚合）→ 当班隧道 → Colab Ollama（:11434）。
- 机主用公司：空间「打开公司」→ 空间服务端带钥匙请求当班入口 URL → cloudflared 隧道3 → Colab :10091（chisel 反向监听）→ Box dsh-gate（:18901，验钥匙/Cookie）→ DSH（:18889）→ 返回实时状态在空间页内展示。

关键约束（决定了为什么是这个拓扑）：
- **Box 出站只有 HTTP 代理，且代理只透传 TLS 载荷**：SSH 隧道（22/443 端口均实测被掐）、cloudflared 本地运行（需直连 DNS + QUIC/UDP）全部不可行。能穿出 Box 的只有 TLS/WebSocket 类流量，所以入口走 chisel 的 wss。
- **Colab 免费会话**：最长约 12 小时、闲置约 90 分钟断连、无常驻服务；权重只能存 Google Drive，每班重新拉起。
- **trycloudflare 快速隧道地址每班随机变化**，所以每班必须做"登记"（把新地址写到 Box 与空间），见 3.1。

---

## 2. 组件清单

### 2.1 Simular Box "main"（公司本体）

- 地址：<Box 地址，见 Drive 版> ；Free/$0 Explore 套餐，每日 1,000 credits。
- 实测规格：4 核 Xeon Platinum 8581C / 7.7GiB RAM / 40GB / Ubuntu 24.04.5；位于美国爱荷华（us-central1），出口 IP 见 Drive 版；Box 出站走 HTTP 代理（shell 环境变量里有代理地址，systemd 服务需显式带同一组 Environment）。
- 代码：`~/agent-company`（GitHub 仓库克隆，main 分支）。

systemd 用户服务（`systemctl --user`，均应为 active）：

| 服务 | 端口 | 作用 | 说明 |
|---|---|---|---|
| magpie.service | 18888 | 模型网关 | 跑本地重编译的 `magpie-local`（见补丁 P2）；环境变量 `MAGPIE_UPSTREAM_URL=http://127.0.0.1:18900`、`MAGPIE_UPSTREAM_API_KEY=local-brain`（占位值，非秘密） |
| dsh.service | 18889 | DSH 内核 | `npm start`（tsx src/index.ts），依赖 magpie；带代理 Environment + `NODE_USE_ENV_PROXY=1` |
| brain-bridge.service | 18900 | 大脑桥 | `~/agent-company/brain-bridge/bridge.js`（Node 零依赖）；带代理 Environment；每请求现读 `brain-url.txt` |
| dsh-gate.service | 18901 | 入口令牌网关 | `~/agent-company/dsh-gate/gate.js`：无钥匙 401；`?key=<令牌>` 验过后种 Cookie（dshgate）并 302 去掉 key；之后带 Cookie 放行并流式代理到 18889；`/__gate_health` 免鉴权返回 ok |
| dsh-tunnel.service | — | chisel 客户端 | `~/bin/chisel client --auth agent:<口令> --proxy <Box 代理> --keepalive 25s <RELAY_URL> R:10091:127.0.0.1:18901`，Restart=always。**RELAY_URL 每班变化，登记时要改此单元并 daemon-reload + restart** |
| heartbeat.service | — | Box 保活心跳 | `~/heartbeat.sh`：记磁盘/内存快照 + 走代理查新加坡节点 443。**不要动它** |

关键文件（均在 Box 上）：
- `~/agent-company/brain-bridge/brain-url.txt`：当班大脑隧道地址（无换行），每班登记时覆写；不存在时 bridge 返回 503 brain offline。
- `~/agent-company/brain-bridge/brain-token.txt`：预留的大脑侧令牌（当前隧道为无令牌版，本文件存在但 Colab 侧未校验；bridge 转发时会自动带 Bearer）。
- `~/agent-company/dsh-gate/token.txt`：入口令牌（权限 600）。**只在 Box 本地读取用于拼入口链接，绝不外抄。**
- `~/agent-company/dsh-gate/proxy-connect.py`：HTTP CONNECT 代理助手（历史遗留，SSH 方案已弃用，留作参考）。

**Box 本地补丁（未回推 GitHub，改动都在 Box 克隆里，动仓库前先看这里）**：
- P1：`dsh-bundle/src/index.ts:44` 仓库原代码误写 `ctx.ready()`（Context 无此方法，DSH 启动即崩），已改 `ctx.start()`；备份 `src/index.ts.bak-m1`。
- P2：`magpie-src` 的 responder 上游超时写死 15 秒，本地生成必超；已改 600 秒并用 Box 上的 Go 工具链重编译为 `bin/magpie-local`，magpie.service 跑这个二进制；备份 `responder.go.bak-m2`。
- 其余本地新增（未跟踪文件）：brain-bridge/、dsh-gate/、bin/magpie-local、cloudflared 二进制在 `~/bin/cloudflared`（仅作工具留存；在 Box 上跑不起来，见 5.4）。

### 2.2 Colab 大脑（LLM，班次制）

- 笔记本「Company Brain - Qwen3.5-9B」：https://colab.research.google.com/drive/1D3CjB8nTtFNH9EHjJyRoUm9oQX79M956
- 历史备份「Company Brain - 对测备份 2026-11-09」：https://colab.research.google.com/drive/1gRPdRzj_nws5O3YWx1cEb-sBgdEOV6JQ （只留档，不日常使用）
- 运行时：T4 GPU（15GB），Ollama 监听 `0.0.0.0:11434`，`OLLAMA_NUM_PARALLEL=8`。
- 模型存 Google Drive 的 `ollama-models` 文件夹（`OLLAMA_MODELS` 指向它）：`qwen3.5:9b`（6.6GB，主力）、`qwen3:14b`（9.3GB，深度单工单备选）、`gemma4:12b`（8.0GB，深度档）。T4 显存装不下 9B 与 Gemma 同时常驻，Ollama 会自动换入换出，首次调用某模型要现加载（分钟级）。

笔记本 7 格（"全部运行"即完整开工）：
1. 说明文本。
2. 挂载 Drive（标准授权；可能触发手机数字匹配验证 → David 本人点，见 3.1 注）。
3. 安装并启动 Ollama：必须带 `OLLAMA_HOST=0.0.0.0`（否则隧道进来的请求被 Ollama 的回环限制回 403，见 5.1）且用 `start_new_session=True` 独立进程组启动（与内核同进程组会被"中断执行"误杀，见 5.6）。
4. 拉取/确认三个模型（已在 Drive 时只是确认）。
5. 健康检查：加载 9B 并试回复，打印"大脑就位"。
6. 开大脑隧道：cloudflared 快速隧道 → :11434，打印 `TUNNEL_URL=`；末尾对 qwen3.5:9b 发一发预热请求（防首单被边缘超时切断，见 5.3）。
7. 开中继与入口：chisel server（:19000，`--reverse`，口令读 Drive 文件 `agent-company-relay-auth.txt`，不存在则生成并落盘——**口令固定跨班不变，Box 侧配置依赖它**）；cloudflared 隧道2 → :19000 打印 `RELAY_URL=`；cloudflared 隧道3 → :10091 打印 `ENTRY_URL=`；自检（中继地址非 502、入口地址 401）。

模型选型实测（2026-11-08/09，Colab T4 + Ollama，同场对比）：
- Qwen3.5-9B：单流 ~30.9 tok/s，负载显存 ~7.7GB，五路并发总吞吐 63.9 tok/s → **主力大脑**。
- Gemma 4 12B：单流 ~27.4 tok/s，显存 ~14.0GB（贴 T4 上限），五路并发总吞吐 106.4 tok/s，拆工单标准更细 → **深度档/专项**。
- Magpie 路由（由 brain-bridge 翻译）：fast 组（deepseek-chat、codebuddy-deepseek-v3、fast）→ `qwen3.5:9b`；reasoning/creative 组（codebuddy-claude、claude-3-7-sonnet、kimi-k2、deepseek-reasoner 等）→ `gemma4:12b`；已是本地模型名的直通。

### 2.3 中继与入口链路

- chisel v1.12.0：server 在 Colab（:19000），client 在 Box（dsh-tunnel.service）。client 经 Box 的 HTTP 代理以 wss 连 RELAY_URL（TLS 载荷，代理放行），注册反向映射 `R:10091 → Box 127.0.0.1:18901`。
- 三条 cloudflared 快速隧道都在 Colab 侧运行（Colab 有直连出口）：隧道1 → Ollama（大脑），隧道2 → chisel server（中继），隧道3 → :10091（对外入口）。三条地址每班全部重新分配。
- 入口鉴权在 gate：链接形如 `<ENTRY_URL>/api/state?key=<令牌>`，首次带 key 换 Cookie，之后同浏览器会话免 key。无 key 直接访问返回 401。
- DSH 是纯 API 服务，没有 Web UI、没有 /health。主要路由：`GET /api/hello`、`GET /api/state`（公司状态：部门/员工/工单）、`GET /api/events`（SSE 事件流）、`POST /api/tasks/dispatch`（派工单）、`POST /api/rpc`、`POST /api/employees`、`GET /api/memory/search`。

### 2.4 空间启动台「agent-company」

- 位置：Muse 应用侧边栏，slug `agent-company`（全栈空间，私人，不公开分享）。这是机主的产品界面：状态展示 + 一键启动 + 打开公司。
- 状态字段（company_state）：`phase`（working / starting / start_requested / off）、`entryUrl`（服务端保存，含 key，**不下发到页面**）、`brainNote`、`relayNote`、`updatedAt`、`startRequestedAt`。
- Actions：`getState`（页面轮询，每 20 秒）、`requestStart`（一键启动登记）、`setState`（Muse 在开工/巡检/下班时外部调用维护状态）、`openCompany`（页面点"打开公司"时，服务端带 key 请求 entryUrl 并把公司实时状态回传页面展示）。
- 谁维护状态：08:00 唤醒任务与空间巡检（见 2.6）在每次状态变化时调 setState。**任何 agent 手动开/关公司后，也必须同步 setState，否则空间会显示过期状态。**

### 2.5 Kaggle 媒体部（与主链路独立，批量会话）

- 账号 davidkinggg，T4×2（2×15GB），30 小时/周；双卡显存不能合并使用。
- 「Media Studio - SDXL + Wan2.2」：https://www.kaggle.com/code/davidkinggg/media-studio-sdxl-wan2-2/edit —— SDXL 可用（1024×1024 约 70 秒含下载）；其提交版显示 Failed 是被 Wan 格拖累，交互用 SDXL 不受影响。**不要把 HF_HOME 放 /kaggle/working**（上限约 19.5GiB，Wan 仓库约 31GB 必爆）。
- 「Wan Studio - Wan2.2-5B」：https://www.kaggle.com/code/davidkinggg/wan-studio-wan2-2-5b/edit —— 用默认缓存（根盘大）。瓶颈是系统内存：832×480、33 帧/25 步约 200 秒可干净出片；49 帧会在导出阶段把内存撑爆。定位：1–3 秒短素材。
- 已否决：HyperFlow H3 Flash（全套 25GB+、官方地板 24GB 显存、许可排除美国而 Kaggle 机器在美国），不要再提议。

### 2.6 定时任务（Muse 侧 cron）

| 任务 | 时间 | 职责 |
|---|---|---|
| colab-brain-daily-wake | 每天 08:00 CST | 唤醒大脑（全部运行）→ 读三个新地址 → Box 登记（brain-url.txt + dsh-tunnel 中继地址）→ 验证（bridge health、入口 401）→ setState 空间为 working。成功静默；卡手机验证或失败才发消息 |
| simular-box-daily-wake | 每天约 09:18 CST | 唤醒 Box、跑 heartbeat；只读检查新加坡节点 quant-recorder 与 sing-box。**无重试窗口**（David 明确拒绝），唤醒失败直接报告 |
| agent-company-space-patrol | 每 15 分钟（07:00–21:00 生效） | 见 3.1/3.3：接一键启动请求、开工中接续、working 时探活（openCompany 连续两次失败 → 判下班并 setState off） |

其他例行：Box 内 heartbeat.service 随 Box 唤醒/开机自动跑。

---

## 3. 日常流程

### 3.1 开工（把公司带到"在岗可用"）

自动路径（工作日默认）：08:00 的 colab-brain-daily-wake 全自动完成下列全部步骤；David 在空间点「一键启动」时，由 agent-company-space-patrol 接单执行同一套步骤。手动开工照此清单执行：

1. **唤醒大脑**：打开 Company Brain 笔记本 → 连接 T4 → 全部运行。
   - 挂载 Drive 的标准授权弹窗照常点完（账号 <David 的 Google 账号>）。
   - 若出现**手机数字匹配验证**：停下，把验证数字和设备（Galaxy S25 Ultra）告诉 David，等他点完再继续；不要重发、不要反复触发。历史上出现过定时唤醒时提示不送达手机的情况——等不到就改手动重唤，不要干等。
   - 分不到 T4（"无法分配后端"）：取消后重试一次，通常第二次能分到。
2. **等就位**：第 5 格打印"大脑就位"；第 6 格打印 `TUNNEL_URL=` 并完成预热；第 7 格打印 `RELAY_URL=`、`ENTRY_URL=` 并自检通过（中继非 502、入口 401）。
3. **Box 登记**（在 Box 终端）：
   - `printf '%s' '<TUNNEL_URL>' > ~/agent-company/brain-bridge/brain-url.txt`
   - 编辑 dsh-tunnel.service：把 ExecStart 里 chisel 的服务器地址换成 `<RELAY_URL>`（口令、其余参数不动）→ `systemctl --user daemon-reload && systemctl --user restart dsh-tunnel` → 等约 20 秒，journal 出现 `Connected`。
   - 读 `~/agent-company/dsh-gate/token.txt`（仅本地用于下一步拼链接）。
4. **验证**（缺一不可，标准见第 4 节）：bridge /health 显示 brainConfigured:true；入口根路径不带 key 返回 401；经 Magpie 发测试问题，回复 `model` 为真实本地模型名。
5. **更新空间**：setState：phase="working"，entryUrl=`<ENTRY_URL>/api/state?key=<令牌>`，brainNote/relayNote 按当班实际情况，startRequestedAt=null。
6. 会话**保持连接不要断开**。Colab 约 12 小时上限、闲置约 90 分钟断连——在岗期间有工单流动即不算闲置；长时间无工单时会话可能提前结束，属已知现象（2026-11-10 晚班约提前 1 小时 20 分结束），巡检会翻 off，明早自动开工恢复。

### 3.2 在岗期间

- 员工经 DSH 派单（`POST /api/tasks/dispatch`），执行全程经 Magpie → bridge → Ollama。工单状态看 `GET /api/state` 或空间「打开公司」。
- **深度工单（reasoning 档）首次调用 Gemma 要现加载**，慢是正常的；配合预热与 bridge 的 600 秒超时，不要误判为故障。
- 巡检每 15 分钟用 openCompany 探活兼更新空间真实性，维护者不要与巡检抢着改状态：手动操作后自己 setState 一次即可，巡检下一轮会与现实对齐。

### 3.3 下班

- 自然下班：Colab 会话被回收 → 三条隧道与中继随之消失 → Box 侧服务仍在（bridge 返回 503、gate 经中继不可达）→ 巡检连续两次探活失败后 setState off。**不需要手动清理 Box**：brain-url.txt 与 dsh-tunnel 里的旧地址留着无害，下一班登记时覆写。
- 手动下班：断开并删除 Colab 运行时即可；然后 setState off（entryUrl 清空）。Box 本体不用停（它睡眠即下班，09:18 巡检只做保活与只读检查）。

---

## 4. 验证清单（声称"可用"之前逐项过）

| # | 检查 | 方法 | 通过标准 |
|---|---|---|---|
| V1 | 大脑在岗 | Colab 本地 `curl 127.0.0.1:11434/api/tags` | 返回 qwen3.5:9b、qwen3:14b、gemma4:12b |
| V2 | 大脑隧道通 | Box 上 `curl <TUNNEL_URL>/v1/models` | 200 且三模型齐全 |
| V3 | bridge 已登记 | `curl 127.0.0.1:18900/health` | brainConfigured: true |
| V4 | 日常档真实回复 | POST 18888，model="fast"，短问题 | 回复 `model` = `qwen3.5:9b`，内容为真实生成（见 5.2 鉴别罐头） |
| V5 | 深度档真实回复 | POST 18888，model="reasoning"，短问题 | 回复 `model` = `gemma4:12b`（首次需预热，可能要 1–3 分钟） |
| V6 | 入口门禁 | `curl <ENTRY_URL>/`（不带 key） | 401 |
| V7 | 入口可用 | 浏览器/空间「打开公司」（带 key 换 Cookie 后）请求 `/api/state` | 200，返回真实公司状态 JSON（部门/员工/工单） |
| V8 | 长生成不被掐 | 经 bridge 发起 >130 秒的生成 | 完整返回 JSON，无 524（bridge v2 流式聚合已验证 155 秒级） |
| V9 | 空间状态真实 | 空间 getState | phase 与实际一致；entryUrl 为当班地址 |
| V10 | 员工真实产出 | 经 `POST /api/tasks/dispatch` 派一个小工单（如 写一个 add 函数并附测试），到 `.worktrees/ticket-*` 或合并后的仓库查看 | 产出文件与目标相关（不是固定模板）；工单 resultSummary 含真实总结与 测试: PASS/FAIL/未运行；`DSH_WORKER_MODE` 未设为 template |

---

## 5. 故障排查

### 5.1 经隧道访问 Ollama 返回 403、空 body
- 根因：**Ollama 默认只认回环来源**。经隧道转发的请求带着外部源 IP，被 Ollama 自己拒绝（日志里有 GIN 403 记录）。与 Cloudflare 无关——早期曾误判为 Cloudflare 边缘拦截，实测推翻。
- 处理：Ollama 必须以 `OLLAMA_HOST=0.0.0.0` 启动（笔记本第 3 格已固化）。只改隧道、不改这个变量，换什么隧道都是 403。

### 5.2 Magpie 回了话，但内容像模板（罐头回复）
- 现象：HTTP 200、秒回，`id` 形如 `chatcmpl-magpie-*`，`model` 是云端名（如 codebuddy-claude、codebuddy-deepseek-v3），内容是"已完成请求处理…"式模板句，可能附假的 reasoning_content。
- 根因：Magpie 内置的本地兜底应答器在上游失败/超时/未配置时**静默**顶替。
- 处理：先查 V2/V3（隧道与登记），再查模型是否冷加载超时（预热后重试）。**验收永远以 model 字段 + 内容为准，不以状态码为准。**

### 5.3 首次请求 524 / 超时，第二次就正常
- 根因：冷模型现加载 + 生成超过 Cloudflare 边缘约 100–130 秒无响应上限。
- 已固化对策：① 笔记本第 6 格开工即预热 Qwen；② brain-bridge v2 对 Ollama 用流式请求、桥内聚合（字节持续流动，不触发边缘上限），Magpie 上游超时已放宽到 600 秒（补丁 P2）。深度档 Gemma 首次调用仍建议先用小问题预热一次。

### 5.4 在 Box 上跑 cloudflared / SSH 隧道失败
- 结论：**死路，不要重试**。Box 出站只有 HTTP 代理：cloudflared 需要直连 DNS（UDP 53 到 8.8.8.8/8.8.4.4，network unreachable）且数据面是 QUIC/UDP；SSH 经代理 CONNECT 后，代理检查载荷、非 TLS 即断（22 端口静默挂起、443 端口版本交换阶段被断）。serveo / localhost.run / pinggy 三家 SSH 隧道均实测失败；serveo 即使在 Colab 侧也频繁掉线（约 5–14 分钟），已弃用。
- 正确路线：一切穿 Box 的流量走 TLS/WebSocket（chisel wss 已验证）；cloudflared 只在有直连出口的 Colab 侧运行。

### 5.5 Drive 挂载验证数字没送达手机
- 现象：定时唤醒时 Google 提示不弹到 David 手机，流程卡在挂载。
- 处理：不要在原会话里反复重发。改手动重新唤醒一轮（新数字通常一分钟内送达，David 点完即通）。唤醒任务的指令已写明：卡验证立即停下并报告数字与设备。

### 5.6 Ollama 进程突然消失（本地 11434 连不上）
- 常见根因：有人对笔记本单元格点了"中断执行"，而 Ollama 与内核同进程组被一并杀掉。
- 处理：以 `start_new_session=True` 方式重启 Ollama（第 3 格已固化此写法）；隧道（cloudflared/chisel）一般还活着，Ollama 回来后同一地址自动恢复，不必重开隧道。

### 5.7 入口打开 530 / 502，或空间显示在岗但点不开
- 多为当班 Colab 会话已结束或隧道进程已死。按 V1–V3 自下而上查：Ollama → 隧道 → 登记。会话死了就整班重开（3.1），不要逐条修隧道。
- 空间状态过期：手动 setState 纠正，并检查巡检（agent-company-space-patrol）是否在跑。

### 5.8 Box 唤醒失败（"No room to wake your box right now"）
- 免费池容量饱和时连已有 Box 也唤不醒，无排队号无 ETA，credits 不扣、数据无损。按既定规矩：**不加重试窗口**，直接报告 David，等容量恢复。

### 5.9 Kaggle Wan 导出时内核死亡
- 系统内存瓶颈，非显存问题。降低帧数/步数（33 帧/25 步已验证稳定），不要把缓存放 /kaggle/working（见 2.5）。

---

## 6. 账号与资产索引（只记位置，不记值）

| 资产 | 位置/说明 |
|---|---|
| Google 账号 | <David 的 Google 账号>（Colab、Drive、Kaggle、Simular、Cloady 均用它登录；登录与验证由 David 本人完成，浏览器已保存 Google 登录） |
| GitHub | davidkingggg；仓库 agent-company（公开）、Sales-support-system（私有）等 5 个 |
| Simular Box | box "main"，Free 套餐；个人 API key 名 "muse"（David 自建，key 值不在本文档） |
| Colab | 免费版 T4 为工作路线；账号显示计算单元 0（AI Pro 的 Colab 权益未到账），Pay As You Go 未购买、不要买 |
| Kaggle | davidkinggg，手机与身份均已 Verified，30h/周 |
| Cloady | 工作区 DAVID KING；两个免费 Postgres 应用（USE1 新泽西 / JPN1 东京）作备用数据库，工作区 CPU 已达免费上限。DB 密码在各应用 Settings → Environment 查看 |
| 腾讯云新加坡 | 轻量 <实例ID>，SSH 非默认端口 root 密钥登录（经代理隧道，方法见机主侧 TOOLS 记录）；SecretId/Key 存 Muse 保险库（不可读回、不可用，SSH 公钥是正路） |
| 入口令牌 | Box `~/agent-company/dsh-gate/token.txt` |
| 中继口令 | Google Drive 文件 `agent-company-relay-auth.txt`（Colab 第 7 格读取；Box dsh-tunnel.service 里有同一口令，轮换时两边一起改） |
| 大脑侧令牌（预留） | Box `~/agent-company/brain-bridge/brain-token.txt` |

---

## 7. 已知局限（接受现状，不要当故障修）

1. 入口与大脑同生共死：Colab 会话结束，入口即关闭；这是班次制的固有形态。
2. 每班三条隧道地址全变，登记是必做功课；想彻底免登记需固定域名/命名隧道或 Tailscale（需 David 注册，未做）。
3. T4 显存 15GB：9B 与 Gemma 不能同时常驻，深度档首次调用有加载延迟。
4. Magpie 的罐头兜底无法关闭（仓库设计），只能靠验证纪律（5.2）防误判。
5. DSH 无 Web UI，机主侧体验靠空间「打开公司」呈现状态；派单等操作走 API。
6. Box 免费池容量可能饱和，唤醒偶发失败（5.8）。
7. 两个 Box 本地补丁（P1/P2）未回推 GitHub：在 Box 上重克隆仓库会丢失它们，重部署时按 2.1 补丁清单重打。

---

## 8. 变更记录

- 2026-11-08：架构定案（Box 本体 / Colab 大脑 / Kaggle 媒体，本地优先近零花费）；Qwen3.5-9B 定为主力大脑，Qwen3-14B 备选；Colab 大脑笔记本与 Kaggle 媒体笔记本建成；Simular Box 保活与 Colab 每日唤醒上线。
- 2026-11-09：Gemma 4 12B 与 Qwen3.5-9B 同场对测，9B 保持主力，Gemma 存 Drive 作深度专项。
- 2026-11-10 上午：大脑笔记本清理为开工版（后扩展为 7 格）。
- 2026-11-10 下午：M1 Box 核心部署完成（DSH+Magpie 上线，补丁 P1/P2）；M2 大脑连通完成（cloudflared 隧道 + brain-bridge，403 真因定位为 Ollama 回环限制，serveo 弃用）；brain-bridge 升级 v2 流式聚合（155 秒长生成验证通过）。
- 2026-11-10 傍晚：M3 对外入口完成（dsh-gate + chisel 中继，公网端到端验证通过）；「agent-company」空间按机主要求重建为全栈启动台（状态 + 一键启动 + 打开公司，钥匙只存服务端）；David 选定 A 方案：08:00 唤醒扩展登记与空间更新，新增空间巡检（15 分钟）接一键启动与探活。
- 2026-11-10 晚：本手册首版发布（GitHub 与 Google Drive 各一份）。机主随后指示：今后文档上传到 Drive 就好——本手册改为以 Drive 副本为最新版，更新时直接覆盖 Drive 上的同名文件（链接不变），GitHub 那份留作存档。
- 2026-11-11：内核升级——worker 改为真实 ReAct 工具循环（list_dir/read_file/write_file/run_command/finish，路径锁 + 红绿灯审批），主管拆单结果（JSON assignments）真正决定派给谁、做什么；拆单解析失败会在派发消息里注明并回退默认分派。旧的固定模板行为仅在 DSH_WORKER_MODE=template 时保留（测试用）。新增验证项 V10。
