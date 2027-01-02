# CraftStudio

[![CI](https://github.com/ohlao/CraftStudio/actions/workflows/ci.yml/badge.svg)](https://github.com/ohlao/CraftStudio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Go 1.26](https://img.shields.io/badge/Go-1.26-00ADD8.svg)](./apps/server-go/go.mod)
[![Node 22+](https://img.shields.io/badge/Node-22%2B-339933.svg)](./package.json)
[![Release](https://img.shields.io/github/v/release/ohlao/CraftStudio)](https://github.com/ohlao/CraftStudio/releases)

**[English](./README.md)** · **[简体中文](./README.zh-CN.md)** · **[Live Demo](https://studio.ohlao.cfd)** · **[3-Minute Quick Start](./docs/QUICKSTART.md)** · **[Documentation Index](./docs/README.md)**

**A self-hosted AI image & video creation workstation for API relays and official model APIs — zero Electron, no local GPU required, built-in infinite canvas lineage.**

Most AI image tools force a trade-off: node-graph tools like ComfyUI require local GPUs and complex model weights, while general chat UIs scatter your prompts, reference images, masks, and iterations across linear chat logs. **CraftStudio** gives creators, solo operators, and API relay teams a single visual workstation powered by a **pure-Go server (`apps/server-go` + SQLite WAL)** and a **zero-Electron Edge WebView2 desktop app (`apps/desktop-go`)**.

> **Native Multi-Provider Support**: One-click onboarding presets and protocol-aware adapters for **OpenAI** (`gpt-image-2`, `/v1/images/edits`, `/v1/responses`), **Google Gemini** (native `/v1beta` image dispatch), **xAI Grok** (`grok-imagine-image` & async `xai-compatible` video polling), **OpenRouter**, **NewAPI**, **Sub2API**, and any OpenAI-compatible relay.

![CraftStudio 30-Second Workflow Demo](docs/screenshots/demo-workflow.gif)

<details>
<summary>High-resolution screenshots: Ink Dark / Ink Light / Paper Washi, Infinite Canvas, Inspiration Gallery &amp; 390px Mobile (click to expand)</summary>

<p align="center">
  <img src="docs/screenshots/workstation-en.png" alt="CraftStudio Ink Dark Workspace (EN)" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/workstation-paper-en.png" alt="CraftStudio Paper Warm Washi &amp; Vermilion Workspace (EN)" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/workstation-light-en.png" alt="CraftStudio Ink Light Workspace (EN)" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/canvas-workflow-en.png" alt="CraftStudio Infinite Canvas Lineage &amp; Branching Workflow (EN)" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/gallery-en.png" alt="CraftStudio Inspiration Gallery &amp; Curated Prompt Presets (EN)" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/mobile-en.png" alt="CraftStudio 390px Mobile Workspace (EN)" width="390" />
</p>

</details>

---

## Run in 3 Steps

Choose the fastest path for your machine — no external database or GPU setup needed:

### Path A: Windows Desktop (Zero Docker / Zero CLI)
1. Download `image-agent-studio-desktop-go-v*-windows-amd64.zip` from **[Releases](https://github.com/ohlao/CraftStudio/releases)** and extract it.
2. Double-click `Image-Agent-Studio-Desktop.exe` (Edge WebView2 + embedded Go server starts locally on `127.0.0.1`).
3. Pick one of the **7 provider presets**, paste your API key (stays in `sessionStorage` for your tab), and generate your first image.

### Path B: Single-Container Docker (Linux / macOS / VPS)
1. Start the prebuilt multi-arch Go container (`linux/amd64` + `linux/arm64`):
   ```bash
   docker run -d --name craftstudio \
     --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m \
     --cap-drop ALL --security-opt no-new-privileges:true \
     -p 127.0.0.1:8080:8080 -v studio-go-data:/data \
     ghcr.io/ohlao/craftstudio:latest
   ```
2. Open `http://localhost:8080/studio/` in your browser.
3. Choose a provider preset in the onboarding dialog (or click **Skip for now** to explore the Inspiration Gallery first).

> Want to try it before installing? Visit the public demo at **[studio.ohlao.cfd](https://studio.ohlao.cfd)** — click **Load demo project** on the stage to explore a 3-round AI Auto-Tune critique timeline & Infinite Canvas lineage offline, browse curated presets, or test directly with your own API key (BYOK, never stored on the server).

---

## Autonomous Self-Healing Loop (Auto-Tune v2)

Enable **AI Auto-Tune** to let CraftStudio inspect every generated image with an independent Vision LLM and automatically repair errors until it meets your quality bar:

- **Hard Defect Gate**: Fatal visual defects (garbled text, extra/deformed hands, missing subjects, unwanted watermarks) force `passed = false` and cap scores at `70`, preventing score inflation from passing broken outputs.
- **Smart Reroll vs. Targeted Image-Edit**: When composition and lighting are strong and only local defects remain, Auto-Tune automatically attaches the best round's image and dispatches `/v1/images/edits` with a targeted `editInstruction` instead of starting over.
- **Best-of-N, Plateau Stop & Server Background Runs**: Tracks prior round history to stop oscillating, picks the strongest round via interactive `R1 → R2 → R3★` pills, supports Round-1 multi-candidate screening (`1 / 2 / 4`), warns explicitly when a critique model lacks vision input, and runs persistently on the Go server (`/studio-api/auto-tune/runs`) so refreshing your browser never interrupts a loop.

---

## 3 Real-World Use Cases

1. **Front-End Image & Video Studio for Sub2API / NewAPI Relays**
   Site operators already managing accounts and quotas in **Sub2API**, **NewAPI**, or OpenAI-compatible gateways can mount CraftStudio in `gateway` mode (or deploy the zero-admin `image-agent-studio-lite-*.tar.gz` bundle). Users get mask inpainting, reference continuity, infinite canvas branching, and durable history without maintaining a second billing system.
2. **Zero-Electron Local Workstation for Solo Creators**
   Creators calling OpenAI, Gemini, xAI Grok, or OpenRouter APIs can run the single-file Go + Edge WebView2 portable `.exe` on Windows (or `npm run dev:local` on macOS/Linux). Every output keeps prompt/parameter lineage, PNG `tEXt` metadata, A/B slider comparison, and one-click client-side ZIP export — stored cleanly in local SQLite WAL.
3. **Self-Hosted Multi-User Team & Credit Workspace**
   Small studios and design teams can switch one flag (`STUDIO_AUTH_MODE=standalone`) to unlock PBKDF2-SHA256 user accounts, AES-256-GCM encrypted upstream provider keys, credit/CDK ledgers, and `/studio/admin.html` — all inside one non-root Go container.

---

## How CraftStudio Compares

| Dimension | **CraftStudio** | **ComfyUI** | **Open WebUI** |
| :--- | :--- | :--- | :--- |
| **Core focus** | Dedicated AI image & video creation workstation | Local node-graph diffusion & custom pipeline authoring | General-purpose LLM chat interface (with image add-ons) |
| **Hardware required** | **Zero GPU** — calls cloud & self-hosted APIs | Dedicated NVIDIA/Apple GPU + multi-GB model weights | Lightweight server (optional local Ollama GPU) |
| **Visual iteration** | **Single-shot + Infinite Canvas parent/child lineage**, A/B compare, mask editor | Low-level node wiring (maximum control, steep learning curve) | Linear chat threads (harder to branch/compare visual variants) |
| **Relay & multi-provider** | Native presets for **OpenAI, Gemini `/v1beta`, xAI Grok video, OpenRouter, NewAPI, Sub2API** | Local checkpoints + custom API nodes | Strong LLM adapters; limited multi-protocol image/video editing |
| **Desktop & footprint** | **Pure-Go single binary** + zero-Electron WebView2 desktop | Python runtime + heavy CUDA/PyTorch environment | Python/Docker web stack (no native lightweight desktop) |
| **Best fit** | API creators, relay operators, teams wanting fast visual iteration | Local model fine-tuning, ControlNet/LoRA graph power users | Daily text/code chat with occasional image generation |

---

## Deployment Options & Runtime Modes

<details>
<summary>All 4 deployment paths, runtime modes (local / gateway / standalone) &amp; multi-user quickstart (click to expand)</summary>

### 2-Question Picker

1. **Do you use Docker?**
   - **No (Windows local)** → Download the **Windows Pure-Go Desktop** `.zip` (Option 1).
   - **No (macOS / Linux local)** → Start directly from source with **Option 3** (`npm ci && npm run dev:local`) or run the single Linux `server-go` binary from Releases.
   - **Yes** → Go to Question 2.
2. **Do you need built-in multi-user accounts & credits?**
   - **No (Solo / existing Sub2API or NewAPI relay)** → Run **Single-Container Go Docker (`local`)** (Option 2) or **Gateway Compose** (Option 4).
   - **Yes (Team accounts, encrypted upstream keys & credits)** → Run the **Standalone Multi-User Quickstart** below and initialize the first admin at `/studio/admin.html`.

| Option | Best For | Command / Download | Guide |
| :--- | :--- | :--- | :--- |
| **1. Windows Pure-Go Desktop** | Creators & personal local use (zero Docker/Node setup) | Download `image-agent-studio-desktop-go-v*-windows-amd64.zip` from [Releases](https://github.com/ohlao/CraftStudio/releases) and launch the `.exe` | [Windows Desktop](./docs/WINDOWS-DESKTOP.md) |
| **2. Single-Container Go Docker** | Instant self-hosting (UI + Go server + SQLite WAL) | `docker run -d --name craftstudio --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cap-drop ALL --security-opt no-new-privileges:true -p 127.0.0.1:8080:8080 -v studio-go-data:/data ghcr.io/ohlao/craftstudio:latest` → `http://localhost:8080/studio/` | [Docker Guide](./docs/DOCKER.md) |
| **3. Local Dev from Source** | Contributors, macOS/Linux local use & customization | `npm ci && npm run dev:local` → `http://127.0.0.1:5173/studio.html` | [Contributing](./CONTRIBUTING.md) |
| **4. Gateway Production Compose** | Existing **Sub2API / NewAPI** API-relay teams | `cp .env.example .env` (set `AI_GATEWAY_BASE_URL` & `STUDIO_ALLOWED_ORIGINS`), `docker compose up --build -d` → `http://localhost:8080/studio/` | [Providers & Adapters](./docs/PROVIDERS.md) |

### Runtime Modes (`local` / `gateway` / `standalone`)

| Mode (`STUDIO_AUTH_MODE`) | Best For | Identity & Key Ownership | Persistence |
| :--- | :--- | :--- | :--- |
| **`local`** (Desktop / Quickstart) | Solo creators & private self-hosting | Loopback zero-config workspace (persists `.local-workspace-token` for non-loopback origins; explicit `STUDIO_LOCAL_WORKSPACE_TOKEN` optional) | Local `data/` & SQLite WAL |
| **`gateway`** (Default Compose) | Existing Sub2API / NewAPI sites | Managed by upstream gateway; personal API key stays in `sessionStorage` | Gateway token + Studio workspace store |
| **`standalone`** (Multi-User Site) | Teams & hosted credit workspaces | PBKDF2-SHA256 user accounts, AES-256-GCM supplier secrets & credits/CDK ledger | Pure-Go SQLite WAL (`auth.sqlite`) |

### Prebuilt GHCR Standalone Multi-User Quick Start (Zero Build · Bash & PowerShell)

**Linux / macOS / Git Bash (`bash`)**:

```bash
docker run -d --name craftstudio-standalone \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -p 127.0.0.1:8080:8080 -v studio-standalone-data:/data \
  -e STUDIO_AUTH_MODE=standalone -e STUDIO_CREDITS_ENABLED=true \
  -e STUDIO_MASTER_KEY="$(openssl rand -hex 32)" \
  ghcr.io/ohlao/craftstudio:latest
```

**Windows (`PowerShell`)**:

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

Then open `http://localhost:8080/studio/admin.html` to create the initial administrator account (on public hosts set `STUDIO_BOOTSTRAP_TOKEN`, or run `docker exec -i craftstudio-standalone studio-server -create-admin -admin-email admin@example.com -admin-username admin`). Default request cap is **120 MiB**, per-image limit is **32 MiB**, and Inspiration raw video share limit is **88 MiB**.

**Standalone Multi-User Compose Quick Start** (see [Docker Guide](./docs/DOCKER.md) for Windows PowerShell steps):

```bash
cp deploy/quickstart/.env.quickstart.example deploy/quickstart/.env.quickstart && sed -i.bak '/^STUDIO_AUTH_MODE=/d;/^STUDIO_CREDITS_ENABLED=/d;/^STUDIO_MASTER_KEY=/d' deploy/quickstart/.env.quickstart && rm -f deploy/quickstart/.env.quickstart.bak
printf "STUDIO_AUTH_MODE=standalone\nSTUDIO_CREDITS_ENABLED=true\nSTUDIO_MASTER_KEY=%s\n" "$(openssl rand -hex 32)" >> deploy/quickstart/.env.quickstart
docker compose --env-file deploy/quickstart/.env.quickstart -f deploy/quickstart/docker-compose.go.yml up --build -d --force-recreate
```

</details>

---

## First-Run Experience & Key Capabilities

- **1-Minute Onboarding**: 7 one-click provider presets (**Official OpenAI**, **Google Gemini**, **xAI Grok**, **OpenRouter**, **NewAPI**, **Sub2API**, **Custom OpenAI**), smart URL normalization (auto-fixes pasted `/v1/images/generations` or missing `https://`), live connection test, and tab-scoped `sessionStorage` secret safety.
- **Protocol-Aware Multi-Model Routing**: Text-to-image (`/v1/images/generations`), reference & Mask inpainting (`/v1/images/edits`), async video polling (`xai-compatible` / `video-compatible`), prompt optimization & reverse-prompting (`/v1/chat/completions`), explicit `/v1/responses` support, and native **Google Gemini** `/v1beta` image dispatch.
- **Creative Workspace**: Single-shot darkroom stage with bottom filmstrip switcher and AI Auto-Tune critique loop + Infinite Canvas branching with automatic viewport framing and parent/child lineage, A/B slider `CompareOverlay`, `Ctrl/Cmd + K` Command Palette, **CraftUI (`@ai-design-system/tokens`) Ink Monochrome & Paper Warm Washi** appearance languages, PNG `tEXt` metadata embedding, client-side ZIP batch export, full **English / 简体中文** UI, and secret-free **Read-Only Agent Bridge** ([docs/AGENT-BRIDGE.md](./docs/AGENT-BRIDGE.md)).
- **Pure-Go Security & Durability (`apps/server-go`)**: Single `CGO_ENABLED=0` binary + embedded `modernc.org/sqlite` (WAL), outbound SSRF guard (`netguard` IPv4/IPv6 + CGNAT/metadata blocking, DNS pinning, redirect refusal), `TrustedProxies` IP rate limiting, recursive secret redaction, SVG CSP sandbox, and `0700`/`0600` atomic writes.
- **Pure-Go Windows Desktop (`apps/desktop-go`)**: Embedded UI (`//go:embed all:dist`) in Edge WebView2 (`go-webview2`), portable mode (`portable.flag` or adjacent `data/`), loopback port probing (`18787..18799`), and `Ctrl + Shift + D` local/remote server switching.

![CraftStudio onboarding quickstart dialog](docs/screenshots/onboarding-quickstart-en.png)

---

## Project Boundaries & Deployer Responsibilities

CraftStudio focuses strictly on the **creation workstation** layer. It is **not** a model host, billing gateway, or account-pool router.

| CraftStudio Owns | Connected Provider / Gateway Owns |
| :--- | :--- |
| Creation UI, infinite canvas & visual lineage | Model inference & availability |
| Projects, prompt/reference/mask continuity | Accounts, API keys & quota billing |
| Protocol adapter routing & SSE job tracking | Upstream routing, retries & content moderation |
| Local/server session, history & asset durability | Upstream SLA & pricing policies |

> **Deployer Responsibility Notice**: CraftStudio intentionally leaves model-level content moderation to the connected upstream provider or gateway. If you run a **public or multi-user CraftStudio deployment**, you as the site operator are solely responsible for: (1) compliance and acceptable-use moderation of generated content under applicable laws and upstream provider terms; (2) user data retention, backup lifecycle, privacy notice, and deletion policies for locally stored sessions, prompts, and media; and (3) ensuring users have lawful rights and authorization for any uploaded reference images, masks, or video assets. See [SECURITY.md](./SECURITY.md) for deployment hardening guidance.

Note: **Image Agent Canvas** is a separate Codex plugin repository and is not bundled into this workstation.

---

## Naming Compatibility, Releases & Versioning

- **Naming & Compatibility Note**: The project was formerly named **Image Agent Studio**. All user-facing UI branding, documentation, repository URL (`ohlao/CraftStudio`), and official GHCR container images (`ghcr.io/ohlao/craftstudio:latest`) now use **CraftStudio**. To avoid breaking existing deployments, upgrade scripts, and Go imports, internal identifiers intentionally retain `image-agent-studio` for backward compatibility — including the npm package name, Go module path (`github.com/margetrp-hub/image-agent-studio/...`), release archive filenames (`image-agent-studio-desktop-go-*`, `image-agent-studio-server-go-*`, `image-agent-studio-core-update-*.zip`, `image-agent-studio-service-update-*.zip`, `image-agent-studio-lite-*.tar.gz`), and default Linux VPS paths (`/opt/image-agent-studio`, `/var/lib/image-agent-studio`, `image-agent-studio-history`). See [docs/NAMING-LINES.md](./docs/NAMING-LINES.md).
- **Release Cadence & Versioning**: Starting with `v27.1.1`, CraftStudio uses SemVer-compatible Calendar Versioning (`vYY.M.N`). **[GitHub Releases](https://github.com/ohlao/CraftStudio/releases)** ship verified stable binaries and multi-arch GHCR images (`latest` tracks the newest stable release), while `main` contains ongoing development and fixes between releases.
- **Deployment & Release Guides**: [Docker Guide](./docs/DOCKER.md) · [Full Deployment Guide](./docs/DEPLOY.md) · [VPS Git Sync](./docs/VPS-GIT-SYNC.md) · [Lite Release Guide](./docs/LITE-RELEASE.md) · [Deploy Presets](./deploy/README.md) · [Operations Guide](./docs/OPERATIONS.md).

---

## Documentation, Verification & Community

Browse all guides in the **[Documentation Index](./docs/README.md)**, or run local verification:

```bash
# Print quick command cheat sheet
npm run help

# Run fast headless verification (build, AST, i18n, CSS, contracts, unit tests)
npm run check:fast

# Run Go server & desktop tests (Bash / Zsh)
cd apps/server-go && go test -count=1 ./... && go vet ./... && cd ../desktop-go && go test -count=1 ./... && go vet ./... && cd ../..
# PowerShell (Windows):
# Push-Location apps/server-go; go test -count=1 ./...; go vet ./...; Pop-Location; npm run check:desktop:go

# Run full pre-release Playwright browser & persistence suite
npm run check:local
```

Contributions, bug reports, and provider adapter suggestions are welcome!

- Share ideas, showcase creations, or ask questions in **[GitHub Discussions](https://github.com/ohlao/CraftStudio/discussions)**.
- Read [CONTRIBUTING.md](./CONTRIBUTING.md) ([简体中文](./CONTRIBUTING.zh-CN.md)), our [3-Step Provider Adapter Guide](./docs/adapters/README.md#how-to-add-a-new-provider-adapter-3-step-developer-guide), [CSS Architecture](./docs/CSS-ARCHITECTURE.md), and [Code of Conduct](./CODE_OF_CONDUCT.md).
- Report security issues privately via [GitHub Security Advisories](https://github.com/ohlao/CraftStudio/security/advisories/new) ([SECURITY.md](./SECURITY.md)).
- Licensed under the [MIT License](./LICENSE).
