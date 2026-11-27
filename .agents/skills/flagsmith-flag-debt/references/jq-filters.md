# Compact Flagsmith CLI `--jq` Reference

Verified against `flagsmith` CLI `v2.0.0`.

## Project Features (ID + Name + Type only)

```bash
flagsmith feature list --json --jq '[.[] | {id, name, type}]'
```

## Check Flag Overrides Before Declaring Stale

```bash
flagsmith flag list --feature <FLAG_KEY> --json --jq '[.[] | {seg:.segment_name, on:.enabled}]'
flagsmith flag list --feature <FLAG_KEY> --identities --json --jq '[.[] | {id:.identifier, on:.enabled}]'
```

## Dry-Run Candidate Diff Across 2 Environments (`jq` optional)

Compare compact projections side by side (`Development` vs `Production`) to confirm:
- `on` matches across every environment
- `val` matches across every environment
- No segment/identity overrides exist

## Headless / CI Environment Variables

```bash
export FLAGSMITH_API_KEY="<MASTER_API_KEY>"
export FLAGSMITH_PROJECT="<PROJECT_ID>"
export FLAGSMITH_API_URL="https://api.flagsmith.com" # or http://localhost:8000 for self-hosted
```

## Direct API Fallback (When Archiving Needs Explicit PATCH)

```bash
flagsmith api "api/v1/projects/<PROJECT_ID>/features/<FEATURE_ID>/" -X PATCH -F is_archived=true --jq '{id, name, is_archived}'
```
