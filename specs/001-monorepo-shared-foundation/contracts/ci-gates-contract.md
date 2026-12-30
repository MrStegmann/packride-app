# Contract: CI Gates & Branch Protection (FEAT-001)

**Workflow File**: `.github/workflows/ci.yml`  
**Trigger**: `pull_request` (all PRs targeting `main`) and `push` to `main`.  
**Cost Target**: €0 (GitHub Actions + ephemeral local Supabase CLI + open-source `Gitleaks`).

---

## 1. Required Blocking Jobs

| Job ID | Purpose | Commands / Actions | Blocking Condition |
| :--- | :--- | :--- | :--- |
| `quality` | Workspace install, lint, typecheck, unit/contract tests & coverage | `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test:coverage` | Any lint error, type error, test failure (`retry: 0`), or coverage `< 85%` (lines/branches) in `@packride/shared-types`. |
| `deno-shared` | Verify Deno dual-resolution of `@packride/shared-types` | `denoland/setup-deno@v2`, `deno test --allow-none --config supabase/deno.json supabase/functions/_shared/` | Any import resolution error or failed smoke contract test in Deno. |
| `supabase-db` | Verify clean migrations from scratch + `pgTAP` smoke test | `supabase/setup-cli@v1`, `supabase start`, `supabase db reset`, `supabase test db` | Any SQL migration failure or failed `pgTAP` assertion. |
| `secret-scan` | Automated secret leak detection (`GOV-04`) | `gitleaks/gitleaks-action@v2` | Any detected secret or credential in repository/PR commits. |

## 2. Coverage Policy (FEAT-001)

- Coverage report is generated across all workspace packages using `@vitest/coverage-v8`.
- **Hard threshold enforced in `FEAT-001`**: `@packride/shared-types` requires `lines >= 85%` and `branches >= 85%`.
- **Report-only in `FEAT-001`**: `@packride/geo-core`, `@packride/voice-intents`, `@packride/vehicle-catalog` (skeletons; thresholds activate when real logic lands in `FEAT-002+` per `CONST-QA-002`).

## 3. Peer Review Policy (`FR-016` / `CONST-QA-003`)

- `.github/CODEOWNERS` documents ownership paths:
  - Default (`*`): minimum **1 approval** required.
  - High-risk paths (`supabase/migrations/**`, `supabase/functions/**`): **additional security/backend review** required.
- Branch protection rules on `main` must require all 4 CI jobs (`quality`, `deno-shared`, `supabase-db`, `secret-scan`) to pass before merge.
