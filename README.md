# PackRide

Monorepo foundation (`FEAT-001`) built with **pnpm** workspaces, **Turborepo**, **React Native (Expo Prebuild)**, **TypeScript**, **Zod**, **Vitest**, and **Supabase (Deno + PostgreSQL/PostGIS)**.

## Layout

```text
.
├── apps/
│   └── mobile/              # Expo SDK 53+ app (New Architecture) with ios/ and android/
├── packages/
│   ├── shared-types/        # Global conventions, 10-code error catalog, 10 enums & palette (Zod)
│   ├── geo-core/            # Skeleton package (FEAT-002+)
│   ├── voice-intents/       # Skeleton package (FEAT-002+)
│   └── vehicle-catalog/     # Skeleton package (FEAT-002+)
├── supabase/
│   ├── config.toml          # Local ephemeral Supabase configuration
│   ├── deno.json            # Dual-resolution import map (../packages/*/src/index.ts + npm:zod)
│   ├── migrations/          # Base migration (postgis & pgcrypto extensions only)
│   ├── tests/database/      # pgTAP smoke tests
│   └── functions/_shared/   # Deno dual-resolution smoke test
└── .github/
    ├── CODEOWNERS           # Risk-based peer review rules
    └── workflows/ci.yml     # 4 blocking CI gates
```

## Requirements

- **Node.js**: `>= 20.19` (CI pins `22` LTS via `.nvmrc`)
- **pnpm**: `10.11.0` (pinned via `packageManager` in `package.json`)
- **Optional local tools** (automatically executed in CI):
  - `Deno 2.x` for `supabase/functions/_shared/`
  - `Supabase CLI 2.x` + Docker for local ephemeral Postgres/PostGIS and `pgTAP`
  - `Gitleaks` for local secret scanning

## Workspace Commands

```powershell
# Reproducible install
pnpm install --frozen-lockfile

# Static checks
pnpm lint
pnpm typecheck

# Unit & contract tests with coverage (retry: 0; >= 85% lines/branches in @packride/shared-types)
pnpm test:coverage

# Incremental workspace build validation (Turborepo cache)
pnpm build
```

## Dual-Runtime Validation (Local Optional / CI Blocking)

```powershell
# Deno dual-resolution smoke test (zero network permissions)
deno test --allow-none --config supabase/deno.json supabase/functions/_shared/

# Ephemeral local Supabase migrations + pgTAP smoke test
supabase start
supabase db reset
supabase test db
supabase stop

# Secret scanning
gitleaks detect --source . --no-git
```

## CI Gates & Branch Protection

`.github/workflows/ci.yml` defines 4 required blocking jobs on Pull Requests and pushes to `main`:

1. **`quality`**: `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test:coverage`.
2. **`deno-shared`**: `deno test --allow-none --config supabase/deno.json supabase/functions/_shared/`.
3. **`supabase-db`**: `supabase start`, `supabase db reset`, `supabase test db`.
4. **`secret-scan`**: `gitleaks/gitleaks-action@v2` using `.gitleaks.toml`.

### Recommended GitHub Branch Protection (`main`)
- Require a Pull Request before merging:
  - Minimum **1 approval** (`.github/CODEOWNERS` default `*`).
  - Additional backend/security review for `supabase/migrations/**` and `supabase/functions/**`.
- Require all 4 status checks to pass: `quality`, `deno-shared`, `supabase-db`, `secret-scan`.
