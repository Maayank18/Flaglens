---
name: flagsmith-flag-debt
description: >-
  End-to-end Flagsmith feature flag debt cleanup workflow using the Flagsmith
  CLI (--json + --jq), code search, tests/CI, git/gh PR creation, and flag
  archiving. Use when asked to remove stale flags, clean up flag debt, or
  archive rolled-out Flagsmith flags.
---

# Flagsmith Flag Debt Cleanup

Remove rolled-out or dead Flagsmith flags safely end-to-end while keeping CLI output minimal via `--json` and `--jq`. Load [references/jq-filters.md](references/jq-filters.md) only if you hit edge cases (overrides, API v2, PR template).

## 1. Verify Auth & Context (Minimal Output)

Check CLI auth and fetch only environment names and SDK keys:

```bash
flagsmith auth status
flagsmith env list --json --jq '[.[] | {name, api_key}]'
```

If unauthenticated, instruct the user to run `flagsmith login` or export `FLAGSMITH_API_KEY` + `FLAGSMITH_PROJECT`, then stop.

## 2. Find Safe Stale-Flag Candidates Across All Environments

For **each** environment key returned in Step 1, list flags without segment or identity overrides using a compact `--jq` projection:

```bash
flagsmith flag list -e <ENV_KEY> --json --jq '[.[] | select(.segment_overrides == 0 and .identity_overrides == 0) | {f:.feature, on:.enabled, val:.value}]'
```

**Safety Gate — a flag is safe to clean ONLY if:**
1. It has `0` segment overrides and `0` identity overrides in **every** environment.
2. `on` and `val` are identical across **all** environments (never remove a flag with Dev/Prod drift).
3. If multiple candidates exist, confirm which flag(s) to remove unless the user already named one.

## 3. Locate & Remove Dead Code Safely

Search the repository for the target flag key:

```bash
rg -n "<FLAG_KEY>" --glob "!node_modules" --glob "!dist*"
```

- **0 code references:** Skip Step 4 and archive the unused flag directly in Step 5 after user confirmation.
- **TypeScript / JavaScript with `npm run flag:unwrap` available:** Run deterministic AST cleanup first in dry-run, then apply:
  ```bash
  npm run flag:unwrap -- --flag <FLAG_KEY> --keep true apps src
  npm run flag:unwrap -- --flag <FLAG_KEY> --keep true --apply apps src
  ```
- **General repos / other languages:** Remove `if/else`, ternary (`?:`), and JSX `&&` guards keeping the active branch (`on: true` -> enabled branch; `on: false` -> disabled branch). Remove now-unused helper components, imports, and type definitions.

## 4. Verify Build & Tests Before Committing

Run the repository's typecheck, test, and build scripts (e.g. `npm run typecheck && npm test && npm run build`). If any check fails, inspect the diff (`git diff`), fix or revert, and re-verify before proceeding.

## 5. Open PR & Archive Flag in Flagsmith

1. Create a clean branch, commit, and open a PR with `gh`:
   ```bash
   git checkout -b chore/remove-flag-<FLAG_KEY>
   git add -A && git commit -m "chore(flags): remove stale Flagsmith flag <FLAG_KEY>"
   gh pr create --title "chore: remove stale flag <FLAG_KEY>" --body "Verified identical state across all Flagsmith environments (0 overrides), unwrapped code guards, and passed local checks."
   ```
   *(If `gh` or a git remote is unavailable, report the verified local commit/diff and pause.)*
2. Archive the flag in Flagsmith **only after** confirming the cleanup PR/change is approved or merged (to protect any running production instances still reading it):
   ```bash
   flagsmith feature update <FLAG_KEY> --archive --yes --json --jq '{id, name, is_archived}'
   ```
