# CraftStudio

[![CI](https://github.com/ohlao/CraftStudio/actions/workflows/ci.yml/badge.svg)](https://github.com/ohlao/CraftStudio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Go 1.26](https://img.shields.io/badge/Go-1.26-00ADD8.svg)](./apps/server-go/go.mod)
[![Node 22+](https://img.shields.io/badge/Node-22%2B-339933.svg)](./package.json)
[![Release](https://img.shields.io/github/v/release/ohlao/CraftStudio)](https://github.com/ohlao/CraftStudio/releases)

**[简体中文](./README.zh-CN.md)** · **[English](./README.md)** · **[在线演示](https://studio.ohlao.cfd)** · **[3 分钟快速上手](./docs/QUICKSTART.zh-CN.md)** · **[文档总目录](./docs/README.md)**

**面向 API 中转站与官方模型接口的开源自托管 AI 图像 / 视频创作工作站 —— 零 Electron、无需本地显卡、内置无限画布分支迭代。**

传统 AI 生图工具往往两头为难：ComfyUI 功能强但依赖本地 GPU 与繁琐模型权重；通用聊天界面则把提示词、参考图、Mask 局部重绘和多轮改图散落在扁平对话流里。**CraftStudio** 把单图精修、参考图/Mask 重绘、无限画布父子派生、AI 自动审片调优与持久化资产库收进同一个工作区，由 **纯 Go 服务端（`apps/server-go` + 内置 SQLite WAL）** 和 **零 Electron Edge WebView2 桌面端（`apps/desktop-go`）** 驱动。

> **原生多协议模型支持**：一键内置 **OpenAI**（`gpt-image-2`、`/v1/images/edits`、`/v1/responses`）、**Google Gemini**（原生 `/v1beta` 生图分发）、**xAI Grok**（`grok-imagine-image` 与 `xai-compatible` 异步视频轮询）、**OpenRouter**、**NewAPI**、**Sub2API** 及任意 OpenAI 兼容中转站。

![CraftStudio 30 秒完整工作流演示](docs/screenshots/demo-workflow.gif)

<details>
<summary>高清实景截图：Ink 墨界暗/亮、Paper 素构纸墨、无限画布、灵感广场与 390px 移动端（点击展开）</summary>

<p align="center">
  <img src="docs/screenshots/workstation-zh.png" alt="CraftStudio Ink 墨界暗色工作台（中文）" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/workstation-paper-zh.png" alt="CraftStudio Paper 素构纸墨工作台（中文）" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/workstation-light-zh.png" alt="CraftStudio Ink 极简纯白工作台（中文）" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/canvas-workflow-zh.png" alt="CraftStudio 无限画布分支派生工作流（中文）" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/gallery-zh.png" alt="CraftStudio 灵感广场与预设筛选（中文）" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/mobile-zh.png" alt="CraftStudio 390px 移动端工作台（中文）" width="390" />
</p>

</details>

---

## 3 步跑起来

无需外接数据库，无需本地显卡，按你的环境选一条最快路径：

### 路径 A：Windows 绿色桌面版（免 Docker / 免命令行）
1. 前往 **[Releases](https://github.com/ohlao/CraftStudio/releases)** 下载 `image-agent-studio-desktop-go-v*-windows-amd64.zip` 并解压。
2. 双击运行 `Image-Agent-Studio-Desktop.exe`（自动拉起内嵌 Go 引擎与 Edge WebView2 窗口）。
3. 在新手向导点选 **7 个一键服务商预设** 之一，粘贴你的 API Key（仅存当前标签页 `sessionStorage`），即可直接出图。

### 路径 B：Docker 单容器自托管（Linux / macOS / VPS）
1. 一条命令拉起官方多架构纯 Go 镜像（`linux/amd64` + `linux/arm64`）：
   ```bash
   docker run -d --name craftstudio \
     --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m \
     --cap-drop ALL --security-opt no-new-privileges:true \
     -p 127.0.0.1:8080:8080 -v studio-go-data:/data \
     ghcr.io/ohlao/craftstudio:latest
   ```
2. 浏览器打开 `http://localhost:8080/studio/`。
3. 在弹窗中选择你的服务商预设并测试连通性（也可以先点「先跳过，随便看看」体验灵感广场）。

> 想先体验再部署？直接访问公开演示站 **[studio.ohlao.cfd](https://studio.ohlao.cfd)** —— 无需 API Key 即可一键 **加载示例工程** 体验 3 轮 AI 审片调优与无限画布派生链路，也可浏览灵感广场或自带个人 API Key（BYOK，密钥不落盘服务端）直接生图测试。

---

## 自主审片与自愈重做闭环（Auto-Tune v2）

开启 **AI 达标调优** 后，CraftStudio 会自动调用独立的视觉审片模型检查每轮成片，并在未达标时自动选择最合适的修复策略持续迭代：

- **硬伤拦截闸门（Hard Defect Gate）**：把错字乱码、多指畸手、肢体错位、缺失核心主体、意外水印等硬伤与主观美感分离；只要命中硬伤即强制禁止达标且分数上限锁死 `70`，彻底避免 VLM 虚高打分误放残次图。
- **原图局部精修 vs. 整图重绘智能分流**：当构图与光影已到位、仅存在局部细节错误时，自动基于历史最佳成片走 `/v1/images/edits` 局部修图（附带精准 `editInstruction`），不再每次推倒重来；仅当构图或主体方向有偏差时才整图重绘。
- **最佳成片锁定、止损与服务端后台运行**：自动携带历史轮次上下文避免来回震荡，支持 `R1 → R2 → R3★` 时间轴一键采用最佳成片、连续无提升自动止损、首轮 `1 / 2 / 4` 张初筛、非视觉模型降级显式告警；在 Go 服务端模式下可通过 `/studio-api/auto-tune/runs` 后台持久执行，刷新或关闭页面也不中断（零密钥落盘）。

---

## 3 个真实落地场景

1. **Sub2API / NewAPI 中转站的专属前端图像与视频工作台**
   站长已有成熟的中转网关管理用户与余额，只需以 `gateway` 模式（或使用零后台轻量包 `image-agent-studio-lite-*.tar.gz`）挂载 CraftStudio，就能让用户获得 Mask 重绘、多参考图连续创作、无限画布改图与云端历史记录，无需另建第二套计费体系。
2. **个人创作者的零 Electron 本地便携工作站**
   习惯调用 OpenAI、Gemini、xAI Grok 或国内中转站 API 的创作者，在 Windows 上直接运行纯 Go 绿色单文件桌面端（macOS/Linux 用 `npm run dev:local`）。每次生成的提示词、派生关系、PNG `tEXt` 元数据、A/B 滑块对比和批量 ZIP 导出都沉淀在本地 SQLite WAL 中，不占内存、不绑云盘。
3. **团队与工作室的一体化独立多用户积分站**
   开启 `STUDIO_AUTH_MODE=standalone` 即可在单个非 root Go 容器内获得 PBKDF2-SHA256 独立账号体系、AES-256-GCM 加密上游渠道密钥、积分/CDK 账本与 `/studio/admin.html` 运营后台，开箱即用。

---

## 与 ComfyUI / Open WebUI 的定位对比

| 对比维度 | **CraftStudio** | **ComfyUI** | **Open WebUI** |
| :--- | :--- | :--- | :--- |
| **核心定位** | 面向 API 的专业 AI 图像 / 视频创作工作站 | 本地节点流生图与模型工作流编排工具 | 通用大语言模型聊天界面（附带生图插件） |
| **硬件门槛** | **零本地 GPU**，全走官方 API 或自建中转站 | 依赖本地独立显卡与数十 GB 模型权重 | 轻量服务端（本地跑模型时需配合 Ollama GPU） |
| **创作与迭代体验** | **单图精修 + 无限画布父子派生链路**、A/B 对比、Mask 涂抹重绘 | 底层节点连线（自由度极高，但上手与维护成本重） | 线性聊天流（参考图、多版对比与分支改图较零散） |
| **中转站与多协议适配** | 原生内置 **OpenAI、Gemini `/v1beta`、xAI Grok 视频、OpenRouter、NewAPI、Sub2API** | 侧重本地权重，API 需靠第三方节点插件 | 对话协议强，但多协议图像编辑与异步视频支持有限 |
| **桌面端与部署体积** | **纯 Go 单二进制** + 零 Electron WebView2 绿包 | Python 生态 + 庞大 PyTorch/CUDA 环境 | Python/Docker Web 架构（无原生轻量桌面端） |
| **最适合谁** | API 创作者、国内中转站站长、追求即开即用的设计团队 | 本地炼丹、ControlNet / LoRA 深度节点流玩家 | 以日常文字问答为主、偶尔顺手画一张图的用户 |

---

## 完整部署方式与运行模式

<details>
<summary>查看 4 种启动方式、3 种运行模式（local / gateway / standalone）与多用户一键启动命令（点击展开）</summary>

### 2 问极简决策树

1. **平时使用 Docker 吗？**
   - **不用（Windows 本机直接画图）** → 下载 **Windows 纯 Go 桌面绿包 `.zip`**（方式 1，双击即用）。
   - **不用（macOS / Linux 本机）** → 使用 **方式 3** 直接从源码拉起（`npm ci && npm run dev:local`），或在 Releases 下载 Linux 单二进制包。
   - **用 Docker** → 看第 2 问。
2. **需要内置多用户账号与积分后台吗？**
   - **不需要（个人使用或已挂载 Sub2API / NewAPI 网关）** → 运行 **Go 单容器极简版**（方式 2）或 **网关模式 Compose**（方式 4）。
   - **需要（团队多用户账号、加密上游渠道密钥与积分/CDK 账本）** → 启动下方 **免编译 GHCR 独立多用户容器**，访问 `/studio/admin.html` 初始化管理员。

| 使用方式 | 适用人群 | 启动命令 / 下载 | 文档 |
| :--- | :--- | :--- | :--- |
| **1. Windows 纯 Go 桌面版（推荐）** | 个人创作者，零命令行/Docker 门槛 | 从 [Releases](https://github.com/ohlao/CraftStudio/releases) 下载 `image-agent-studio-desktop-go-v*-windows-amd64.zip` 解压运行 | [桌面端说明](./docs/WINDOWS-DESKTOP.zh-CN.md) |
| **2. Go 单容器极简版** | 个人或团队 1 条命令自托管（内置前端 + Go + SQLite） | `docker run -d --name craftstudio --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cap-drop ALL --security-opt no-new-privileges:true -p 127.0.0.1:8080:8080 -v studio-go-data:/data ghcr.io/ohlao/craftstudio:latest` → `http://localhost:8080/studio/` | [Docker 部署](./docs/DOCKER.zh-CN.md) |
| **3. 本地源码一键开发** | 开发者、macOS/Linux 本地运行与贡献者 | `npm ci && npm run dev:local` → `http://127.0.0.1:5173/studio.html` | [贡献指南](./CONTRIBUTING.zh-CN.md) |
| **4. 网关模式 Docker Compose** | 已有 **Sub2API / NewAPI** 的多用户站点 | `cp .env.example .env`（填 `AI_GATEWAY_BASE_URL` 与 `STUDIO_ALLOWED_ORIGINS`），执行 `docker compose up --build -d` → `http://localhost:8080/studio/` | [供应商与适配](./docs/PROVIDERS.md) |

### 三种运行模式对比（`local` / `gateway` / `standalone`）

| 运行模式（`STUDIO_AUTH_MODE`） | 适用场景 | 账号与密钥归属 | 持久化存储 |
| :--- | :--- | :--- | :--- |
| **`local`**（桌面端 / 单容器快速版） | 个人创作与私密自托管 | 本机回环零配置直通（非回环 Origin 自动持久化 `.local-workspace-token`，也可手动指定 `STUDIO_LOCAL_WORKSPACE_TOKEN`） | 本地 `data/` 与 SQLite WAL |
| **`gateway`**（标准 Compose 默认） | 已有 Sub2API / NewAPI 团队站 | 账号与额度归属上游网关；手动 API Key 仅存 `sessionStorage` | 网关凭据 + Studio 工作区 |
| **`standalone`**（独立多用户站点） | 团队/商业积分与平台模型分发 | PBKDF2-SHA256 独立账号、AES-256-GCM 渠道密钥与积分/CDK 账本 | 纯 Go SQLite WAL（`auth.sqlite`） |

### 免编译 GHCR 独立多用户积分站一键启动（Bash & Windows PowerShell）

**Linux / macOS / Git Bash (`bash`)**：

```bash
docker run -d --name craftstudio-standalone \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -p 127.0.0.1:8080:8080 -v studio-standalone-data:/data \
  -e STUDIO_AUTH_MODE=standalone -e STUDIO_CREDITS_ENABLED=true \
  -e STUDIO_MASTER_KEY="$(openssl rand -hex 32)" \
  ghcr.io/ohlao/craftstudio:latest
```

**Windows (`PowerShell`)**：

```powershell
$rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $b = New-Object byte[] 32; $rng.GetBytes($b); $MasterKey = ($b | ForEach-Object { '{0:x2}' -f $_ }) -join ''
docker run -d --name craftstudio-standalone `
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m `
  --cap-drop ALL --security-opt no-new-privileges:true `
  -p 127.0.0.1:8080:8080 -v studio-standalone-data:/data `
  -e STUDIO_AUTH_MODE=standalone -e STUDIO_CREDITS_ENABLED=true `
  -e STUDIO_MASTER_KEY="$MasterKey" `
  ghcr.io/ohlao/craftstudio:latest
```

启动后访问 `http://localhost:8080/studio/admin.html` 即可完成首个管理员初始化（公网部署请设置 `STUDIO_BOOTSTRAP_TOKEN`，或通过容器 CLI `docker exec -i craftstudio-standalone studio-server -create-admin -admin-email admin@example.com -admin-username admin` 创建）。默认单次请求体上限为 **120 MiB**，单张图片上限为 **32 MiB**，灵感分享单视频原始文件上限为 **88 MiB**。

**独立多用户积分站（`standalone`）Compose 快速启动**（Windows PowerShell 命令见 [Docker 部署手册](./docs/DOCKER.zh-CN.md)）：

```bash
cp deploy/quickstart/.env.quickstart.example deploy/quickstart/.env.quickstart && sed -i.bak '/^STUDIO_AUTH_MODE=/d;/^STUDIO_CREDITS_ENABLED=/d;/^STUDIO_MASTER_KEY=/d' deploy/quickstart/.env.quickstart && rm -f deploy/quickstart/.env.quickstart.bak
printf "STUDIO_AUTH_MODE=standalone\nSTUDIO_CREDITS_ENABLED=true\nSTUDIO_MASTER_KEY=%s\n" "$(openssl rand -hex 32)" >> deploy/quickstart/.env.quickstart
docker compose --env-file deploy/quickstart/.env.quickstart -f deploy/quickstart/docker-compose.go.yml up --build -d --force-recreate
```

</details>

---

## 新手引导与核心能力

- **1 分钟新手向导**：内置 7 大服务商一键预设（**OpenAI 官方**、**Google Gemini**、**xAI Grok**、**OpenRouter**、**NewAPI**、**Sub2API**、**自定义兼容接口**）、URL 智能纠偏（自动整理多贴的 `/v1/images/generations` 或漏掉的 `https://`）、实时连通测试与 `sessionStorage` 标签页级密钥隔离。
- **多协议智能路由**：文生图（`/v1/images/generations`）、参考图与 Mask 局部重绘（`/v1/images/edits`）、异步视频轮询（`xai-compatible` / `video-compatible`）、提示词优化与以图反推（`/v1/chat/completions`）、显式 `/v1/responses` 兼容以及 Google Gemini 原生 `/v1beta` 生图分发。
- **专业创作工作链**：无外框暗房舞台与底部胶片条切换（含 AI 自动审片调优闭环）+ 无限画布自动居中取景与父子派生连线、A/B 滑块对比（`CompareOverlay`）、`Ctrl/Cmd + K` 命令面板、内置 **CraftUI（`@ai-design-system/tokens`）Ink 墨界深空与 Paper 素构纸墨** 外观语言、PNG `tEXt` 元数据读写、纯前端批量 ZIP 导出、完整 **简体中文 / English** 双语切换与无密钥泄露风险的 **只读 Agent Bridge**（[docs/AGENT-BRIDGE.md](./docs/AGENT-BRIDGE.md)）。
- **纯 Go 安全与持久化底座（`apps/server-go`）**：`CGO_ENABLED=0` 单二进制 + 纯 Go `modernc.org/sqlite` WAL，默认开启全栈出站 SSRF 防护（`netguard` 拦截私网/IPv4-mapped IPv6/CGNAT/云元数据 + DNS Pinning + 禁止重定向）、`TrustedProxies` 限流、响应脱敏、SVG CSP 沙盒与 `0700/0600` 原子落盘。
- **纯 Go Windows 桌面端（`apps/desktop-go`）**：`//go:embed all:dist` 内嵌前端 + Edge WebView2（`go-webview2`）渲染，支持 `portable.flag` / 同级 `data/` 绿色便携模式、稳定端口探测（`18787..18799`）与 `Ctrl + Shift + D` 本地/远端一键切换。

![CraftStudio 首次启动一键预设引导](docs/screenshots/onboarding-quickstart-zh.png)

---

## 项目边界与部署者责任

CraftStudio 专注做好**创作工作台**这一层，不是模型网关、账号池或计费系统：

| CraftStudio 负责 | 接入的服务商 / 网关负责 |
| :--- | :--- |
| 创作界面、无限画布与派生链路 | 模型推理与模型可用性 |
| 项目、提示词、参考图与 Mask 连续性 | 账号体系、API Key 与额度计费 |
| 协议路由规划与 SSE 队列状态跟踪 | 上游通道调度、重试与内容策略 |
| 本地/服务端会话、历史图库与资产持久化 | 上游 SLA 与价格政策 |

> **部署者责任说明**：CraftStudio 将模型层面的内容审核（moderation）交由所接入的上游服务商或网关处理。如果你将 CraftStudio 用于**公开站点或多用户运营部署**，部署方须自行承担以下责任：（1）依据所在地法律法规与上游服务商服务条款，对生成内容履行合规审查与使用规范约束；（2）明确并落实本地存储的提示词、会话、用户数据与生成媒体文件的留存周期、备份安全与删除机制；（3）确保用户上传的参考图、Mask 及视频素材具备合法版权与处理授权。安全加固清单见 [SECURITY.md](./SECURITY.md)。

说明：**Image Agent Canvas** 是独立的 Codex 插件仓库，不打包进本工作站。

---

## 命名兼容、版本节奏与发布资产

- **命名与兼容说明**：本项目原名为 **Image Agent Studio**。目前所有对外品牌、界面文案、仓库地址（`ohlao/CraftStudio`）与官方容器镜像（`ghcr.io/ohlao/craftstudio:latest`）已统一为 **CraftStudio**；为确保既有站点升级脚本、Go 依赖与系统服务零破坏兼容，以下内部标识符**刻意保留 `image-agent-studio` 旧名**：npm 包名、Go module 路径（`github.com/margetrp-hub/image-agent-studio/...`）、Release 归档文件前缀（`image-agent-studio-desktop-go-*`、`image-agent-studio-server-go-*`、`image-agent-studio-core-update-*.zip`、`image-agent-studio-service-update-*.zip`、`image-agent-studio-lite-*.tar.gz`）以及 Linux VPS 默认安装目录与 systemd 服务名（`/opt/image-agent-studio`、`/var/lib/image-agent-studio`、`image-agent-studio-history`）。详见 [docs/NAMING-LINES.md](./docs/NAMING-LINES.md)。
- **版本节奏与分支说明**：自 `v27.1.1` 起采用 SemVer 兼容日期版本号（`vYY.M.N`）。**[GitHub Releases](https://github.com/ohlao/CraftStudio/releases)** 发布经 CI 全量验证的稳定版二进制与多架构 GHCR 镜像（`latest` 始终指向最新稳定 Release），`main` 分支则包含两次稳定版之间的日常功能演进与修复。
- **部署与运维手册**：[Docker 部署指南](./docs/DOCKER.zh-CN.md) · [完整部署指南](./docs/DEPLOY.zh-CN.md) · [VPS Git 同步部署](./docs/VPS-GIT-SYNC.zh-CN.md) · [Lite 轻量版说明](./docs/LITE-RELEASE.md) · [部署预设索引](./deploy/README.md) · [运维与管理后台手册](./docs/OPERATIONS.zh-CN.md)。

---

## 文档、验证与社区协作

完整文档请查看 **[文档总目录](./docs/README.md)**。常用回归校验命令：

```bash
# 查看命令速查表
npm run help

# 一键运行纯静态契约、构建与快速单元测试（无需 Chromium）
npm run check:fast

# 运行 Go 服务端与桌面端单元测试及静态检查（Bash / Zsh）
cd apps/server-go && go test -count=1 ./... && go vet ./... && cd ../desktop-go && go test -count=1 ./... && go vet ./... && cd ../..
# PowerShell (Windows):
# Push-Location apps/server-go; go test -count=1 ./...; go vet ./...; Pop-Location; npm run check:desktop:go

# 运行完整 Playwright 浏览器冒烟与持久化回归
npm run check:local
```

- 欢迎前往 **[GitHub Discussions](https://github.com/ohlao/CraftStudio/discussions)** 交流提问、展示作品或提议新服务商适配。
- 欢迎提 Issue 或 Pull Request：请先阅读 [CONTRIBUTING.zh-CN.md](./CONTRIBUTING.zh-CN.md)（[English](./CONTRIBUTING.md)）、[3 步新增服务商适配器指南](./docs/adapters/README.md#how-to-add-a-new-provider-adapter-3-step-developer-guide)、[CSS 样式层治理规范](./docs/CSS-ARCHITECTURE.md) 与 [行为准则](./CODE_OF_CONDUCT.md)。
- 安全漏洞请勿在公开 Issue 披露，请通过 [GitHub Security Advisories](https://github.com/ohlao/CraftStudio/security/advisories/new) 私密提交（详见 [SECURITY.md](./SECURITY.md)）。
- 欢迎加入社区交流 QQ 群：`260789529`。采用 [MIT License](./LICENSE) 开源。
