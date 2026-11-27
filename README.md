# FlagLens — VS Code Extension & 1-Command Self-Hosted Flagsmith DevKit

**FlagLens** brings **live Flagsmith feature flag intelligence, transient identity simulation, type generation, and AST-powered stale-flag unwrapping** directly inside VS Code—backed by a zero-flakiness, 1-command self-hosted Flagsmith + Postgres stack.

Built for **Track 03 ("Build on Open Source Flagsmith")** of the Flagsmith Toggle Wars Hackathon.

---

## Why FlagLens?

Developers using self-hosted Flagsmith constantly context-switch between their IDE, Flagsmith Dashboard tabs, and database-polluting test users:
1. **Invisible flag states in code:** Reading `flagsmith.hasFeature('ai_smart_search')` doesn't tell you whether it's ON in `Development` vs `Production`, or what remote config string / multivariate split is live.
2. **Ghost flags & string-literal typos:** Misspelling a flag key or referencing an uncreated flag ships silent `false` bugs to production.
3. **Environment drift:** `Dev` vs `Prod` discrepancies go unnoticed until release day.
4. **Testing segment rules pollutes the DB:** Creating throwaway identities just to check `plan=pro` clutters Flagsmith Postgres tables.
5. **Stale flag cleanup is tedious:** Manually deleting `if/else`, ternaries, and JSX `&&` guards after 100% rollout risks syntax regressions.

**FlagLens solves all 5 inside VS Code in real time.**

---

## Architecture

```mermaid
flowchart LR
    subgraph LocalStack["1-Command Self-Hosted Flagsmith Stack (Docker)"]
        PG[(Postgres 15.5)]
        API["Flagsmith Django API\nhttp://localhost:8000/api/v1"]
        PG <--> API
    end

    subgraph Boot["Cross-Platform Bootstrap"]
        BM["scripts/bootstrap.mjs"] -->|"Wait /health + Seed"| SP["scripts/seed_flagsmith.py"]
        BM -->|"Writes"| CFG[".flaglens.json & .env"]
    end

    subgraph Ext["FlagLens VS Code Extension (Pure TS AST + esbuild)"]
        AST["TypeScript Compiler API\n& Python Scanner"]
        CL["CodeLens & Hover Cards"]
        GL["Ghost Flag Linter\n& Ctrl+. Quick-Fix"]
        TG["TypeGen\n(flagsmith-types.d.ts)"]
        UW["AST Stale Flag Unwrapper\n(if/else, ?:, &&)"]
        TV["Sidebar TreeView\n(Env Drift & Unused Flags)"]
        SIM["Identity Simulator\n(POST /identities transient:true)"]
    end

    subgraph Demo["Live Demo Storefront (React + Vite)"]
        APP["apps/demo-storefront\n(2s Live Flag Sync)"]
    end

    CFG --> Ext
    CFG --> Demo
    Ext <-->|"Management API (Api-Key)"| API
    SIM -->|"SDK API (X-Environment-Key)"| API
    Demo <-->|"SDK API (X-Environment-Key)"| API
```

---

## Quickstart (Self-Hosted Docker OR Zero-Docker Cloud)

> **Prerequisites:** Node.js `>= 20` (and Docker Desktop if using the local self-hosted stack).

### 1. Install Dependencies & IDE Extension (VS Code or Antigravity IDE)

```bash
npm install
npm run package:vsix

# VS Code:
code --install-extension packages/flaglens-vscode/flaglens-vscode-0.1.0.vsix

# Antigravity IDE:
antigravity-ide --install-extension packages/flaglens-vscode/flaglens-vscode-0.1.0.vsix
```

### 2. Connect Flagsmith (Choose Option A or Option B)

**Option A — 1-Command Self-Hosted Docker Stack (Recommended with Docker):**
```bash
npm run dev
```
Boots Flagsmith (`http://localhost:8000`) + Postgres, seeds all 5 flags & segments, writes `.flaglens.json` and `apps/demo-storefront/.env`, and starts the Demo Storefront (`http://localhost:5173`).

**Option B — Zero-Docker / Flagsmith Cloud or Existing Instance:**
```bash
node scripts/connect.mjs --url https://api.flagsmith.com/api/v1 --key <MASTER_API_KEY> --project <PROJECT_ID>
npm run dev:demo
```
Or run **`FlagLens: Connect to Flagsmith`** directly from the IDE Command Palette (`Ctrl+Shift+P`) to connect any workspace without touching a terminal!

---

## FlagLens Features & Commands

| Feature | How It Works | Command / Shortcut |
| :--- | :--- | :--- |
| **AST CodeLens & Hover Cards** | Scans `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.py` via TypeScript Compiler API (`hasFeature`, `getValue`, `useFlags`, `useExperiment`, destructured flags, `is_feature_enabled`, `get_feature_value`). Shows `● Dev: ON \| ○ Prod: OFF`, MV splits, segment overrides, and remote config values inline. | Click `Toggle Dev` / `Simulate` / `Unwrap` CodeLens |
| **Ghost Flag Linter + Quick-Fix** | Flags any key in code not present in Flagsmith with a Warning squiggle (`flaglens.ghostFlag`). | `Ctrl+.` -> `FlagLens: Create '<flag>' in Flagsmith` |
| **Automatic TypeScript TypeGen** | Generates `FlagName` union, `FlagValueMap`, and `TypedFlagsmithClient` from live Flagsmith features, remote config types, and multivariate option literals. | `FlagLens: Generate Types` (or Sidebar toolbar icon) |
| **Sidebar Control Plane (Env Drift + Unused Flags)** | Highlights `Dev ≠ Prod` drift, jumps to workspace code references, copies keys, toggles flags, and surfaces server flags with 0 code references. | Activity Bar -> **FlagLens** -> `Flags & Env Drift` |
| **Transient Identity Simulator** | Evaluates `POST /api/v1/identities/` with `transient: true` (zero DB writes), comparing evaluated results vs environment defaults to highlight segment overrides & MV bucketing. | Activity Bar -> **FlagLens** -> `Identity Simulator` |
| **Safe AST Stale Flag Unwrapper** | Cleanly rewrites `if/else`, ternaries (`?:`), and JSX `{flag && <JSX />}` via `WorkspaceEdit` with refactor preview and native `Ctrl+Z` undo. | `FlagLens: Unwrap Stale Flag` / CodeLens `Unwrap` |
| **Flagsmith Agent Skill (`flagsmith-flag-debt`)** | Portable coding-agent workflow (`.agents/skills/flagsmith-flag-debt/`) chaining `flagsmith` CLI (`--json --jq`), `rg`, deterministic AST unwrap (`npm run flag:unwrap`), tests/CI, `git`, `gh` PR creation, and `--archive`. Cuts Flagsmith CLI output tokens by **84.8%**. | Trigger `"clean up flag debt"` in Antigravity / Claude / Cursor |

---

## Seeded Demo Data & 3-Minute Demo Script

`npm run stack:up` runs the idempotent seeder (`scripts/seed_flagsmith.py`), provisioning `admin@flaglens.local` / `FlagLens2026!`, Organisation `FlagLens Demo Org`, Project `FlagLens Storefront` (`Development` & `Production`), Segment `beta_pro_users` (`plan == "pro"`), and 5 flags:

### 3-Minute Hackathon Demo Storyboard

1. **0:00–0:35 — 1-Command Self-Hosted Stack (`npm run stack:up`)**
   - Show Postgres + Flagsmith booting cleanly on `http://localhost:8000`, `.flaglens.json` and `apps/demo-storefront/.env` generated automatically, and `apps/demo-storefront/src/App.tsx` lighting up with green/amber CodeLens badges.
2. **0:35–1:05 — Env Drift & One-Click Toggle (`ai_smart_search`)**
   - Open the **FlagLens** sidebar: `ai_smart_search` shows under **Environment Drift** (`Dev: ON | Prod: OFF`).
   - Click **Toggle Dev** on the CodeLens above `flagsmith.hasFeature('ai_smart_search')` -> watch the Demo Storefront's AI Search bar flip off within 2 seconds, then toggle back on.
3. **1:05–1:35 — Remote Config Hover & TypeGen (`checkout_cta_copy` & `pricing_layout_exp`)**
   - Hover over `checkout_cta_copy` to show the Markdown table (`"Instant 1-Click Buy"` in Dev vs `"Proceed to Checkout"` in Prod) and over `pricing_layout_exp` to inspect the `50% annual_first / 50% monthly_first` multivariate split.
   - Run **`FlagLens: Generate Types`** and open `apps/demo-storefront/src/flagsmith-types.d.ts` showing inferred union & literal types.
4. **1:35–2:10 — Transient Identity Simulator (`vip_early_access`)**
   - Click `Simulate` on `vip_early_access` (globally `OFF` in Dev, with a Segment Override `ON` for `beta_pro_users`).
   - Click **Free User (`plan=free`)** -> `OFF`. Click **Pro User (`plan=pro`)** -> `⚡ Segment Override: ON` with `Transient Mode: ON (no DB pollution)`. Switch the Storefront header to `Pro (plan=pro)` to verify live UI parity.
5. **2:10–2:40 — Ghost Flag Linter + Quick-Fix (`express_apple_pay`)**
   - Point at the yellow warning squiggle on `flagsmith.hasFeature('express_apple_pay')` in `App.tsx`.
   - Press **`Ctrl+.`** -> select **`FlagLens: Create 'express_apple_pay' in Flagsmith`**. The warning disappears in <1 second and the ` Express Pay` button appears in the live Storefront!
6. **2:40–3:00 — AST Stale Flag Unwrapper (`legacy_holiday_banner`)**
   - Click **`Unwrap Stale Flag`** above `{flagsmith.hasFeature('legacy_holiday_banner') && <HolidayBanner />}` -> inspect the Refactor Preview diff -> apply cleanly (`{<HolidayBanner />}`), then press `Ctrl+Z` to prove native undo!

---

## Monorepo Scripts

| Script | Description |
| :--- | :--- |
| `npm run dev` | Start **both** self-hosted Flagsmith backend (`localhost:8000`) and Demo Storefront frontend (`localhost:5173`) |
| `npm run stack:up` | Start Docker stack, wait for `/health`, run idempotent Python seeder, write `.flaglens.json` & `.env`, run live API smoke checks |
| `npm run stack:connect` | Connect to Flagsmith Cloud or any existing Flagsmith instance, seed demo flags/segments, and write `.flaglens.json` & `.env` |
| `npm run stack:down` | Stop Flagsmith + Postgres containers |
| `npm run stack:reset` | Tear down containers & Postgres volumes (`down -v`) for clean fresh-clone reset |
| `npm run test:ext` | Compile & run AST parser + unwrapper unit tests (`node --test`) |
| `npm run build:ext` | Bundle VS Code extension host to `packages/flaglens-vscode/dist/extension.js` |
| `npm run package:vsix` | Build & package `packages/flaglens-vscode/flaglens-vscode-0.1.0.vsix` |
| `npm run flag:unwrap` | Dry-run or `--apply` FlagLens AST stale-flag unwrapper from the terminal (`--flag <KEY> --keep true`) |
| `npm run dev:demo` | Start Vite Demo Storefront on `http://localhost:5173` |
| `npm run build:demo` | Type-check and production-build `apps/demo-storefront` |
