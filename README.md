<div align="center">
  <img src="assets/flaglens-logo.jpg" alt="FlagLens Logo" width="140" />
  <h1>FlagLens</h1>
  <p>
    <strong>AST-Powered Flagsmith IDE Extension, 1-Command Self-Hosted &amp; Cloud DevKit, and Token-Optimized Flag-Debt Agent Skill</strong>
  </p>
  <p>
    Built for <strong>Track 03 (Build on Open Source Flagsmith)</strong> &amp; <strong>Track 04 (Flagsmith Agent Skills)</strong> — Flagsmith Toggle Wars Hackathon
  </p>
</div>

---

## The Problem

Feature flags decouple deployments from releases—but in day-to-day engineering, both **developers in the editor** and **AI coding agents in the terminal** still run into five recurring friction points:

1. **Blind Flag Keys in Code:** Reading `flagsmith.hasFeature('ai_smart_search')` inside an editor gives zero visibility into whether the flag is `ON` or `OFF` in `Development` vs `Production`, what remote config value it carries, or how a multivariate experiment splits traffic.
2. **Ghost Flags & Silent Production Bugs:** Referencing a flag key in code before creating it in Flagsmith (or mistyping it) silently evaluates to `false` at runtime without compiler or linter warnings.
3. **Unnoticed Environment Drift:** A feature shipped in `Development` stays `OFF` (or carries outdated copy) in `Production`, causing unexpected behavior on launch day.
4. **Database Pollution During Rule Testing:** Checking whether a user segment like `plan == "pro"` triggers correctly often means creating throwaway test identities inside Flagsmith's database.
5. **High-Risk, High-Token Stale Flag Cleanup:** Once a flag is 100% rolled out everywhere, stripping `if/else`, ternaries (`?:`), and JSX `{flag && ...}` branches manually risks syntax errors—while coding agents waste thousands of tokens dumping raw Flagsmith JSON responses before editing.

---

## Our Approach

Rather than building a disconnected dashboard clone, **FlagLens embeds Flagsmith directly into the exact places engineers and agents already work**:

- **Pure Compiler AST Analysis (Zero Fragile Regex):** Uses the **TypeScript Compiler API** (plus Python detection) to locate exact call sites (`hasFeature`, `getValue`, `useFlags`, `useExperiment`, destructured hooks, `is_feature_enabled`, `get_feature_value`) and compute syntax-safe AST edits.
- **Full Flagsmith v1 & v2 Parity (Local Docker + Cloud):** Ships a 1-command self-hosted **Flagsmith + Postgres 15.5** stack (`scripts/bootstrap.mjs` + `scripts/seed_flagsmith.py`) alongside a Docker-free Cloud connector (`scripts/connect.mjs`) and an In-IDE setup wizard (`FlagLens: Connect to Flagsmith`), supporting both legacy v1 `PATCH` states and Flagsmith Cloud's v2 feature versioning endpoints.
- **Transient Simulation Without DB Writes:** Calls `POST /api/v1/identities/` with `transient: true` inside the sidebar **Identity Simulator**, evaluating live Flagsmith segment and multivariate rules with zero database pollution.
- **Token-Disciplined Agent Automation (`flagsmith-flag-debt`):** Pairs the official Go **`flagsmith` CLI (`v2.0.0`)** (`--json --jq` compact projections, **84.8% token reduction**) with FlagLens's deterministic AST unwrapper (`npm run flag:unwrap`), test gates, `git`, `gh`, and `--archive`.

---

## Real-World Use Case: Shipping & Retiring Storefront Features Safely

Imagine an engineering team building an e-commerce React storefront (`apps/demo-storefront`) backed by Flagsmith:

1. **Catching Ghost Flags Before Merge (`express_apple_pay`):**
   A developer writes `flagsmith.hasFeature('express_apple_pay')` in the checkout component. FlagLens immediately surfaces **`Ghost Flags (1)`** in the sidebar and a warning squiggle inline. One **`Ctrl+.`** Quick-Fix (or sidebar **`+`** click) creates `express_apple_pay` in Flagsmith (`Dev: ON`, `Prod: OFF`), and **` Express Pay`** appears live in the Storefront.
2. **Debugging Drift & Remote Config Without Tab-Switching (`ai_smart_search`, `checkout_cta_copy`, `pricing_layout_exp`):**
   Before release, the developer sees **`Environment Drift (3)`** in the sidebar (`ON ≠ OFF` on search & pricing; `ON (val drift)` on CTA copy `"Instant 1-Click Buy"` vs `"Proceed to Checkout"`), toggles `Development` or `Production` straight from CodeLens or sidebar rows, hovers to inspect the `50/50` multivariate split, and regenerates [flagsmith-types.d.ts](apps/demo-storefront/src/flagsmith-types.d.ts) via **`FlagLens: Generate Types`**.
3. **Verifying Pro-Tier Gating Safely (`vip_early_access`):**
   VIP drops are gated to segment `beta_pro_users` (`plan == "pro"`). Instead of creating mock users in Postgres, the developer clicks **`Pro (plan=pro)`** inside the **Identity Simulator**—confirming `vip_early_access` flips to **`ON (⚡ Segment)`** transiently while seeing the exact same behavior in the live Storefront.
4. **Retiring Rolled-Out Flags Zero-Pain (`legacy_holiday_banner`):**
   The seasonal banner is `ON` in both `Dev` and `Prod` with 0 overrides.
   - **In the IDE (Track 03):** Click **`Unwrap`** on the CodeLens above `{flagsmith.hasFeature('legacy_holiday_banner') && <HolidayBanner />}` -> AST cleanly leaves `{<HolidayBanner />}` with native `Ctrl+Z` undo.
   - **Autonomous Agent / CI Cleanup (Track 04):** Ask a coding agent to *"clean up stale flag debt"*. Using **`flagsmith-flag-debt`**, the agent verifies cross-environment parity via `flagsmith flag list --json --jq`, runs `npm run flag:unwrap`, runs build/tests, opens a PR via `gh`, and archives the retired flag cleanly.

---

## Architecture

```mermaid
flowchart LR
    subgraph Flagsmith["Flagsmith Backend (Local Docker OR Flagsmith Cloud)"]
        PG[(Postgres 15.5)]
        API["Flagsmith API (v1 & v2 Feature Versioning)\nhttp://localhost:8000 | api.flagsmith.com"]
        PG <--> API
    end

    subgraph Setup["Cross-Platform Bootstrap & Connect"]
        BM["scripts/bootstrap.mjs\n+ scripts/seed_flagsmith.py"] -->|"Docker stack:up"| CFG[".flaglens.json & .env"]
        CM["scripts/connect.mjs\n+ In-IDE Connect Wizard"] -->|"Zero-Docker Cloud"| CFG
    end

    subgraph Ext["Track 03: FlagLens IDE Extension (VS Code & Antigravity IDE)"]
        AST["TS Compiler API + Python Scanner"]
        CL["CodeLens, Hover & Ghost Flag Linter"]
        TV["Sidebar: Ghost, Drift, All & Unused Flags"]
        SIM["Transient Identity Simulator\n(POST /identities transient:true)"]
        UW["AST Unwrapper + TypeGen"]
    end

    subgraph Agent["Track 04: flagsmith-flag-debt Agent Skill"]
        SK[".agents/skills/flagsmith-flag-debt/SKILL.md"]
        CLI["flagsmith CLI v2.0.0 (--json --jq)"]
        UWC["npm run flag:unwrap (AST CLI)"]
        GH["Build/Tests -> git -> gh pr create -> --archive"]
        SK --> CLI --> UWC --> GH
    end

    subgraph Demo["Live Companion Storefront (React + Vite)"]
        APP["apps/demo-storefront (http://localhost:5173)\nDev/Prod Switcher + Persona Switcher + 2s Live Sync"]
    end

    CFG --> Ext
    CFG --> Demo
    Ext <-->|"Management API v1/v2"| API
    SIM -->|"SDK API (transient: true)"| API
    CLI -->|"Admin & SDK API"| API
    Demo <-->|"SDK API (X-Environment-Key)"| API
```

---

## Quickstart (Local Docker, Flagsmith Cloud, or In-IDE Setup)

> **Prerequisites:** Node.js `>= 20` (and Docker Desktop if running the local self-hosted stack).

### 1. Install Dependencies & IDE Extension (VS Code or Antigravity IDE)

```bash
npm install
npm run package:vsix

# VS Code:
code --install-extension packages/flaglens-vscode/flaglens-vscode-0.1.0.vsix

# Antigravity IDE:
antigravity-ide --install-extension packages/flaglens-vscode/flaglens-vscode-0.1.0.vsix
```

### 2. Connect Flagsmith (Pick Any Option)

- **Option A — 1-Command Self-Hosted Docker Stack:**
  ```bash
  npm run dev
  ```
  When Docker is running, boots Postgres 15.5 + Flagsmith (`http://localhost:8000`), runs `scripts/seed_flagsmith.py` (`admin@flaglens.local` / `FlagLens2026!`), writes `.flaglens.json` & `apps/demo-storefront/.env`, and launches the Storefront (`http://localhost:5173`). If Docker isn't running and `.flaglens.json` already exists, it skips the local backend and starts the Storefront directly.

- **Option B — Zero-Docker Flagsmith Cloud or Remote Instance:**
  ```bash
  node scripts/connect.mjs --url https://api.flagsmith.com/api/v1 --key <MASTER_API_KEY> --project <PROJECT_ID>
  npm run dev:demo
  ```

- **Option C — Zero-Terminal In-IDE Setup Wizard (Any Repo):**
  Open the Command Palette (`Ctrl+Shift+P`), run **`FlagLens: Connect to Flagsmith`**, select Cloud / Local Docker / Custom URL, paste your Organisation Master API Key, pick your project, and FlagLens writes `.flaglens.json` automatically.

---

## Track 03: FlagLens Features & Live Storefront Reference

Open [apps/demo-storefront/src/App.tsx](apps/demo-storefront/src/App.tsx) side-by-side with `http://localhost:5173`:

| Feature | How It Works | Command / Location |
| :--- | :--- | :--- |
| **AST CodeLens & Hover Cards** | Scans `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.py` via TypeScript Compiler AST. Displays `● Dev ON \| ○ Prod OFF`, remote config strings, MV splits, and segment badges inline. | Click `Toggle Dev` / `Simulate` / `Unwrap` CodeLens |
| **Ghost Flag Linter + Quick-Fix** | Flags workspace references missing from Flagsmith with diagnostics and sidebar alerts; creates flags safely (`Dev: ON`, `Prod: OFF`). | `Ctrl+.` -> `FlagLens: Create Flag` or sidebar `+` |
| **Sidebar Control Plane** | Groups **Ghost Flags**, **Environment Drift** (`ON ≠ OFF` and `val drift`), **All Project Flags** (with per-env toggle & code jump), and **Unused Server Flags**. | Activity Bar -> **FlagLens** -> `Flags & Env Drift` |
| **Transient Identity Simulator** | Evaluates `POST /api/v1/identities/` with `transient: true` (zero DB writes) with one-click `Anon`, `Free`, `Pro` presets and live diff highlights. | Activity Bar -> **FlagLens** -> `Identity Simulator` |
| **TypeScript TypeGen** | Emits `FlagName`, `FlagValueMap`, and `TypedFlagsmithClient` inferred from Flagsmith features, values, and MV options. | `FlagLens: Generate Types` |
| **AST Stale Flag Unwrapper** | Safely unwraps `if/else`, `?:`, and JSX `{flag && <JSX />}` guards keeping the active branch (`Ctrl+Z` undoable). | `FlagLens: Unwrap Stale Flag` / `npm run flag:unwrap` |

---

## Track 04: `flagsmith-flag-debt` Agent Skill & Token Benchmark

Built to be portable and merge-ready for Flagsmith's skills ecosystem:

- **Skill entry point:** [.agents/skills/flagsmith-flag-debt/SKILL.md](.agents/skills/flagsmith-flag-debt/SKILL.md)
- **Progressive-disclosure edge-case filters:** [.agents/skills/flagsmith-flag-debt/references/jq-filters.md](.agents/skills/flagsmith-flag-debt/references/jq-filters.md)
- **Token benchmark log:** [.agents/skills/flagsmith-flag-debt/BENCHMARK.md](.agents/skills/flagsmith-flag-debt/BENCHMARK.md)

### End-to-End Safe Workflow
1. **Verify Auth & Env Keys:** `flagsmith auth status` + `flagsmith env list --json --jq '[.[] | {name, api_key}]'`
2. **Cross-Env Safety Gate:** `flagsmith flag list -e <ENV_KEY> --json --jq '[.[] | select(.segment_overrides == 0 and .identity_overrides == 0) | {f:.feature, on:.enabled, val:.value}]'` — **blocks removal** if any flag has segment/identity overrides or differs across environments (`Dev ≠ Prod` drift).
3. **Trace & Clean Dead Code:** `rg -n "<FLAG_KEY>"` + dry-run/apply via `npm run flag:unwrap` (or language-native cleanup when used outside this repo).
4. **CI Gate Before Git:** Runs typecheck, tests, and build; aborts/reverts on failure.
5. **PR & Safe Archive:** Commits on `chore/remove-flag-<KEY>`, opens PR via `gh pr create`, and runs `flagsmith feature update <FLAG_KEY> --archive --yes` **only after** PR approval/merge confirmation.

### Measured Demo Run Token Benchmark (Project `#56004`, `flagsmith v2.0.0`)

*(Tokens estimated via `ceil(chars / 4)`)*

| Step / Artifact | Unfiltered `--json` | Optimized `--json --jq` | Reduction |
| :--- | ---: | ---: | ---: |
| `flagsmith environment list` | 1,266 chars | 116 chars | **90.8%** |
| `flagsmith flag list -e <DEV>` | 1,907 chars | 262 chars | **86.3%** |
| `flagsmith flag list -e <PROD>` | 1,908 chars | 263 chars | **86.2%** |
| `flagsmith feature list` | 1,549 chars | 364 chars | **76.5%** |
| **Total Flagsmith CLI Output** | **6,630 chars (~1,658 est. tokens)** | **1,005 chars (~252 est. tokens)** | **84.8%** |
| `SKILL.md` prompt + `flag:unwrap` dry-run | — | 3,502 + 196 chars (~925 est. tokens) | **~1,177 total est. tokens** |

---

## Project Structure & Scripts

```text
Flaglens/
├── .agents/skills/flagsmith-flag-debt/   # Track 04 portable Agent Skill + --jq refs + benchmark
├── apps/demo-storefront/                 # Live Vite + React companion storefront (Dev/Prod + Identity UI)
├── assets/flaglens-logo.jpg              # Project emblem
├── packages/flaglens-vscode/             # Track 03 VS Code / Antigravity extension (.vsix) & TS AST engine
├── scripts/                              # Cross-platform bootstrap, Cloud connect, dev runner, Python seeder & AST CLI
└── docker-compose.yml                    # 1-command Postgres 15.5 + Flagsmith self-hosted stack
```

| Script | Description |
| :--- | :--- |
| `npm run dev` | Boot self-hosted Docker Flagsmith (`localhost:8000`) when Docker is available + launch Storefront (`localhost:5173`) |
| `npm run stack:up` | Start Docker stack, wait for `/health`, seed demo data, write `.flaglens.json` & `.env`, run smoke checks |
| `npm run stack:connect` | Connect to Flagsmith Cloud or remote instance, seed flags/segments (v1 & v2), write `.flaglens.json` & `.env` |
| `npm run stack:down` | Stop Flagsmith + Postgres containers |
| `npm run stack:reset` | Tear down containers & Postgres volumes (`down -v`) for clean reset |
| `npm run test:ext` | Compile & run AST parser + unwrapper unit tests (`node --test`, 6/6 specs) |
| `npm run build:ext` | Bundle extension (`dist/extension.js`) & AST CLI helper (`dist/unwrap.cjs`) via esbuild |
| `npm run package:vsix` | Build & package `packages/flaglens-vscode/flaglens-vscode-0.1.0.vsix` |
| `npm run flag:unwrap` | Dry-run or `--apply` FlagLens AST stale-flag unwrapper CLI (`--flag <KEY> --keep true`) |
| `npm run dev:demo` | Start Vite Demo Storefront on `http://localhost:5173` |
| `npm run build:demo` | Type-check and production-build `apps/demo-storefront` |
