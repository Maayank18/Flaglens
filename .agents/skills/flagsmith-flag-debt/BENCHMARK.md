# Flagsmith Flag Debt Skill — Live Demo Token Benchmark

Recorded against **Flagsmith Cloud Project `#56004`** using **`flagsmith` CLI `v2.0.0`** (`Development` + `Production` environments, 6 features) and FlagLens's AST CLI (`npm run flag:unwrap`).

*(Estimated tokens calculated using the standard `ceil(chars / 4)` approximation.)*

## 1. Skill Footprint

| Artifact | Size (chars) | Est. Tokens | Notes |
| :--- | ---: | ---: | :--- |
| `SKILL.md` | 3,502 | 876 | Always loaded when skill activates |
| `references/jq-filters.md` | — | — | Progressive disclosure (loaded only on edge cases) |

## 2. CLI Output: Unfiltered `--json` vs `--json --jq`

| Command | Raw `--json` (chars) | Filtered `--jq` (chars) | Reduction |
| :--- | ---: | ---: | ---: |
| `flagsmith environment list` | 1,266 | 116 | **90.8%** |
| `flagsmith flag list -e <DEV>` | 1,907 | 262 | **86.3%** |
| `flagsmith flag list -e <PROD>` | 1,908 | 263 | **86.2%** |
| `flagsmith feature list` | 1,549 | 364 | **76.5%** |
| **Total Flagsmith CLI Output** | **6,630 (~1,658 est. tokens)** | **1,005 (~252 est. tokens)** | **84.8%** |

## 3. AST Unwrap Verification (`legacy_holiday_banner`)

```text
npm run flag:unwrap -- --flag legacy_holiday_banner --keep true apps
-> {"flag":"legacy_holiday_banner","mode":"dry-run","keepEnabled":true,"filesScanned":5,"editsMatched":1,"changed":[{"file":"apps/demo-storefront/src/App.tsx","edits":["Unwrap JSX guard for \"legacy_holiday_banner\""]}]}
```

- **AST CLI output:** `196 chars` (~49 est. tokens) across 5 scanned files.
- **Total combined tool + skill prompt footprint for a full audit & dry-run:** ~**1,177 est. tokens** (`876 + 252 + 49`), leaving nearly the entire context window clean for code verification and PR creation.
