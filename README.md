<p align="center">
  <img 
    src="https://helios.sdd.cash/HG.svg" 
    alt="HeliosGen Banner" 
    width="64"
  />
</p>

<p align="center">
  <strong>Build AI image & video pipelines visually.</strong><br/>
  Chain prompts, models, reference images, and automations on an infinite canvas.
</p>

---

# Demo

you can create an account and use it here : https://helios.sdd.cash/

---

# 📸 Screenshots
## ✨ Simple Image & Video Generation

<p align="center">
  <img width="2912" height="2292" alt="Image generation example" src="https://github.com/user-attachments/assets/8263b83d-addb-4af8-99d1-d8406c52be2c" />
</p>

---

## 🔄 Workflow Generation

<p align="center">
  <img width="1459" height="1146" alt="Workflow generation example" src="https://github.com/user-attachments/assets/fc7f1109-76d1-4af0-b91d-0e915bcf5461" />
</p>

---

## 🧠 Native JSON Prompt Preview

<p align="center">
  <img width="886" alt="JSON prompt preview" src="https://github.com/user-attachments/assets/dedbdf4f-9d52-4e29-ad6e-a2e67e341a73" />
</p>

---

## 💬 AI Prompt Improvement Assistant

<p align="center">
  <img width="872" height="502" alt="Prompt assistant interface" src="https://github.com/user-attachments/assets/17ba972c-bd8a-49a7-b367-4ef906fe3e17" />
</p>

# ✨ HeliosGen

HeliosGen is a free & open source visual AI workflow builder for image and video generation.

Build reusable AI pipelines with:
- infinite node-based workflows,
- multi-model generation,
- reference images,
- automation chains,
- and self-hosted infrastructure.

No subscriptions.  
No disappearing credits.  
No vendor lock-in.

---

# 💳 Credits

HeliosGen now works with <a href="https://kie.ai?ref=25abb3f2236cbff9780ab9c2f84479ec" target="_blank">kie.ai</a>.

All credits are purchased directly on your own account and never expire.

That means:
- no monthly reset,
- no lost credits,
- no subscription lock-in,
- and full ownership of your usage.

You only pay for what you generate.

---

# 🚀 Features

- Infinite node-based canvas
- AI image & video generation
- Drag-and-connect workflow system
- Multi-model pipelines
- Reference image support
- Parallel & sequential pipeline execution
- Shareable public workflows
- Per-user API keys
- Real-time generation history
- Self-hostable architecture
- Modern responsive UI

---

# ⚡ Supported Models

## Images
- GPT Image 2, 2.5 Flare / Sunburst, 2.6 Flare / Sunburst / Economy (OpenAI)
- Nano Banana / 2 / 2 Lite / 2.1 / 3 / Pro (Google)
- Seedream 5.0 Lite / Pro, 5.5 (Seedream)
- Z-Image (Z-AI)
- Grok Imagine, Grok Imagine Image 2.0 (X)

### Keeping models current
Models live in `lib/modelConfig.ts`. To see what Kie.ai has published that the app does not use yet:

```bash
pnpm kie:models                    # image models in the docs but not configured
pnpm kie:models -- --video         # same for video
pnpm kie:models -- --text          # same for text (chat) models
pnpm kie:models -- --all           # image, video and text
pnpm kie:models show <apiId>       # input fields, ratios and limits for one model
```

Text models live in `lib/models.ts`. Each declares its wire format (`claude`, `chat` or `responses`), and `/api/assistant` routes on it.

### Switching models on and off
**Settings → Image / Video / Text Models** has a switch on every model. Switched-off models disappear from the pickers (gallery, nodes, chat) but keep working in existing nodes and saved workflows. Everything is on by default, and the choice is stored on the server so every browser sees the same list.

It reads the public docs index (no API key), never edits the repo, and flags configured models that disappeared from the docs. Add an entry to `lib/modelConfig.ts`, then run `pnpm test`.

## Videos
- Veo 3.1 Lite / Fast / Quality, Gemini Omni Video (Google)
- Kling 3.0, Kling 3.0 Turbo, Motion Control 2.6 / 3.0 (Kling)
- Seedance 2.0 / Fast / Mini (Bytedance)
- Grok Imagine, Grok Imagine 1.5 preview (X)
- HappyHorse (Alibaba)

More models are coming.

---

# 🏗️ Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js + React + TypeScript |
| Backend | Next.js API Routes |
| Database | Supabase / JSON |
| Storage | Cloudflare R2 / Local disk |
| AI Backend | Kie.ai |
| Deployment | Vercel / Railway / Render |

---

# 🚀 Getting Started

## 1. Clone the repository

```bash
git clone https://github.com/SegFault42/HeliosGen
cd HeliosGen
pnpm install
```

---

## 2. Local single-user mode (quick setup)

This mode runs with `next dev` or `next build && next start` and does not need
Supabase or Cloudflare R2. The mode is selected at build time, so rebuild after
changing `HELIOS_MODE`.

Requirements:
- Kie.ai API key
- A public callback URL such as ngrok when using Kie.ai webhooks

```bash
cp .env.guest .env.local
```

Fill your `.env.local`:

```env
HELIOS_MODE=local
KIE_API_KEY=your_key
# Origin only: no path, query string, or fragment.
CALLBACK_BASE_URL=https://xxxx.ngrok-free.app
HELIOS_ADMIN_PASSWORD_HASH=generated_scrypt_hash
HELIOS_SESSION_SECRET=generated_random_secret
KIE_CALLBACK_SECRET=another_generated_random_secret
HELIOS_TRUST_PROXY=false
```

Supabase and R2 environment variables are not required in this mode. Metadata is
stored in `data/heliosgen.db`, and generated media remains under
`public/generated/`. Both directories must be writable and persisted across
builds, deployments, and container restarts. Chats, workflow canvases, and ordinary non-secret app
settings are also stored in this SQLite database, so they are shared by
`localhost`, ngrok, and other URLs that reach the same server. Existing
installations using `GUEST_MODE=true` remain supported as a compatibility alias. On first database access, an existing
`data/guest-db.json` is imported into SQLite once and left unchanged as a backup.

Generate the password hash and two independent secrets before starting:

```bash
pnpm local-auth:hash 'use-a-long-unique-password'
openssl rand -base64 48 # HELIOS_SESSION_SECRET
openssl rand -base64 48 # KIE_CALLBACK_SECRET
```

The local app login fails closed until the password hash and session secret are configured; Kie generation also requires the separate callback secret.
The owner session lasts 12 hours; rotating `HELIOS_SESSION_SECRET` invalidates
all existing sessions. Every page and browser-facing API requires the owner login. Local reference assets sent to Kie receive a separate signed URL that expires after 24 hours. Kie.ai receives a
secret-bearing callback URL automatically; `/api/callback` rejects missing,
invalid, unknown, or already-settled callbacks. Previously shared local workflow
links now require the owner login too.

Start ngrok:

```bash
ngrok http 3000
```

Run the app in development:

```bash
pnpm dev
```

Or build and run the self-hosted production server:

```bash
pnpm build
pnpm start
```

This is a Node.js server deployment, not a static export. Generated media and
local persistence require a writable, persistent filesystem. Local mode uses a signed, 12-hour, HTTP-only owner session. Keep Next.js bound
behind a TLS reverse proxy, do not expose its internal port directly, and add
reverse-proxy rate limits for `/api/auth/local-login` and `/api/callback`.
HeliosGen also applies a conservative in-process login limit (five failures,
then a 15-minute cooldown). Set `HELIOS_TRUST_PROXY=true` only when the trusted
proxy overwrites `X-Real-IP`; otherwise the safer global login bucket is used.

AI Agent responses stream through `/api/assistant`. If Nginx fronts the app,
disable proxy buffering and allow enough idle time for slower reasoning models:

```nginx
location /api/assistant {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_buffering off;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
}
```

A browser `504` while the provider later reports success usually means this
reverse-proxy timeout expired before or during the streamed response. The app
sends SSE keepalives after the upstream stream begins, but the proxy timeout
must still cover reference preparation and the provider's time-to-first-byte.

---

## 3. Cloud Mode (production)

Requirements:
- Supabase
- Cloudflare R2
- Kie.ai API key
- A separate 32+ character Kie callback secret

### 3a. Database setup

Open the **SQL Editor** in your Supabase project and run the two migration files in order:

1. **`supabase-setup.sql`** — core tables (generations, uploads, spaces, settings)
2. **`supabase-folders.sql`** — gallery folders & folder items

### 3b. Environment variables

Create `.env.local`:

```env
HELIOS_MODE=cloud
CALLBACK_BASE_URL=https://your-domain.com
KIE_CALLBACK_SECRET=another_generated_random_secret

NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=
R2_PUBLIC_URL=
```

### 3c. Run

```bash
pnpm dev
```

---

# 🤖 Codex CLI (optional — alternate GPT Image 2 backend)

Instead of routing GPT Image 2 through Kie.ai credits, HeliosGen can generate through your own ChatGPT Codex subscription via [`codex-imagegen-cli`](https://github.com/jdmnk/codex-imagegen-cli). This is a single shared login on the server — not a per-user API key — so it's best suited to self-hosted / single-user setups.

Requirements:
- A ChatGPT Plus/Pro/Team/Enterprise account with Codex access
- [`codex`](https://github.com/openai/codex) CLI installed on the machine running the server
- [`uv`](https://docs.astral.sh/uv/) (Python package manager)

### 1. Install the Codex CLI

```bash
# macOS
brew install codex

# or, cross-platform
npm install -g @openai/codex
```

### 2. Install codex-imagegen-cli

```bash
git clone https://github.com/jdmnk/codex-imagegen-cli.git
cd codex-imagegen-cli
uv sync --dev
uv tool install -e .
```

This installs the `codex-imagegen` binary — make sure it's on the server's `PATH`.

### 3. Log in

Either:
- run `codex login` in a terminal on the server (opens a browser to sign in), **or**
- open the app → **Settings → API Keys → Codex CLI → Connect Codex**, which walks you through a device-code login — visit the printed URL and enter the code, no terminal needed.

> ⚠️ Starting a new login (either way) immediately invalidates any existing session on that machine — the CLI clears old credentials the moment a login attempt begins, whether or not it's ever completed. Only start one when the status badge below shows **NOT CONFIGURED**.

### 4. Enable it for GPT Image 2

In **Settings → Image Models**, set GPT Image 2's provider toggle to **Codex CLI**. The status badge in **Settings → API Keys** shows **READY** once both the CLI and login are in place.

---

# 🌍 Deployment

Recommended platforms:
- Vercel
- Railway
- Render
- Fly.io

```bash
pnpm build && pnpm start
```

---

# 🤝 Contributions

Contributions are welcome.

If you find a bug, have an idea, or want to improve HeliosGen:
- Open an issue
- Submit a pull request
- Share feedback or feature requests

All contributions are appreciated.

---

# 📄 License

MIT License

---

<p align="center">
  Built for creators building the future of AI workflows.
</p>

