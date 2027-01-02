# Implementation Plan: Consenso de Paradas y Votación Atómica

**Branch**: `008-stop-consensus-voting` | **Date**: 2027-01-02 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/008-stop-consensus-voting/spec.md`

## Summary

Implementar el motor transaccional de consenso grupal de paradas en servidor (`FEAT-008`):
- Nuevas tablas `public.stop_proposals` y `public.stop_votes` con RLS estricta y publicación en **Postgres Changes**.
- RPCs atómicas `SECURITY DEFINER` para creación deduplicada (`Idempotency-Key` + enfriamiento de `60 s` + una sola votación `pending` por ruta + instantánea de `eligible_voters_count`), emisión idempotente de votos (`UPSERT (proposal_id, member_id)`), evaluación entera exacta de quórum (`>= 75%`) con arbitraje no dictatorial del Líder, expiración de `10 s` por categoría (`Q-01`), inserción atómica única de *waypoints* ordenados por `exit_s_m` y recálculo desacoplado de la polilínea.
- Dos Edge Functions Deno (`stop-proposals` y `stop-votes`) reutilizando `proxy_rate_limits` (`3 req/min`), validación Zod desde `@packride/shared-types`, `EdgeRuntime.waitUntil` para cierre activo a los `10 s` (respaldado por resolución perezosa + `pg_cron`), y manejo explícito de fallo de recálculo con mensaje y reintento sin reabrir la votación.
- Capa cliente mínima (`useStopConsensusStore` y `stop-consensus-client.ts` en `apps/mobile`) suscrita a Postgres Changes para consumir eventos, proponer, votar y reintentar recálculos (la UI del widget/voz queda en `FEAT-009`).

## Technical Context

**Language/Version**: TypeScript 5.x (monorepo `pnpm` + Deno Edge Functions), SQL (PostgreSQL / Supabase)

**Primary Dependencies**: Zod (`@packride/shared-types`), `@supabase/supabase-js`, Zustand (`apps/mobile`), utilidades existentes de `_shared/proxy-utils.ts` y `_shared/safe-logger.ts`

**Storage**: PostgreSQL (Supabase) — tablas `public.stop_proposals`, `public.stop_votes`, actualización atómica de `public.group_routes.waypoints`, reutilización de `public.proxy_rate_limits`

**Testing**: `Vitest` (`@packride/shared-types`, `@packride/mobile`), `Deno Test` (Edge Functions con mocks TB-3), `pgTAP` (`supabase/tests/database/`)

**Target Platform**: Supabase Edge Functions (Deno) + PostgreSQL EU (`eu-west-1`/`eu-central-1`), consumido desde iOS / Android (`apps/mobile`)

**Project Type**: Monorepo móvil (React Native / Expo) + backend serverless (Supabase Edge Functions + PostgreSQL)

**Performance Goals**: Propagación Realtime Postgres Changes `< 2 s` (SC-006); cierre de expiración nominal ~`10 s` sin *polling*; recálculo de ruta desacoplado fuera de locks SQL

**Constraints**: Cero cálculo o cierre de quórum en cliente (`CONST-ARCH-005`); reloj PostgreSQL única fuente de verdad; cobertura `>= 85%` líneas/ramas en lógica transaccional de `stop-proposals`/`stop-votes` y `>= 70%` en store móvil (`CONST-QA-002`); cero PII/secretos en logs (`CONST-SEC-004`)

**Scale/Scope**: Grupos típicos de moto (1–20 pilotos activos); 1 votación `pending` por ruta; `3 req/min` propuestas por `uid`

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Rule | Status | Verification / Design Alignment |
| :--- | :---: | :--- |
| `CONST-ARCH-001` (Monorepo / fuente única) | PASS | Nuevos DTOs y esquemas Zod únicamente en `packages/shared-types/src/consensus.ts`, reexportados e importados por `apps/mobile` y `supabase/functions`. |
| `CONST-ARCH-004` (Separación dual Realtime) | PASS | `stop_proposals`, `stop_votes` y `group_routes` usan exclusivamente **Postgres Changes**; cero telemetría GPS en disco. |
| `CONST-ARCH-005` (Consenso atómico en servidor) | PASS | Quórum `>= 75%`, arbitraje Líder, timeout `10 s` e inserción de *waypoints* ocurren en RPCs PostgreSQL / Edge Functions. Cliente solo muestra estado y envía acciones. |
| `CONST-CTR-001` (Validación Zod en frontera) | PASS | Todos los payloads HTTP/DTO se validan con Zod en `@packride/shared-types`. |
| `CONST-CTR-002` (Errores normalizados, UUID v4, ISO UTC) | PASS | Usa `{ error: { code, message, details } }` y códigos registrados (`401`, `403`, `409`, `422`, `429`). |
| `CONST-CTR-003` (Idempotencia mutaciones críticas) | PASS | `Idempotency-Key` + enfriamiento `60 s` en `stop-proposals`; `UPSERT (proposal_id, member_id)` en `stop-votes`. |
| `CONST-CTR-004` (Invariantes dominio y seguridad vial) | PASS | Copiloto puede proponer pero no votar (`403 FORBIDDEN_COPILOT_VOTE`); `unclaimed` excluidos del denominador; consenso `>= 75%` prevalece sobre Líder. |
| `CONST-CTR-005` (Aislamiento proveedores externos) | PASS | Recálculo de ruta al aprobar parada ocurre exclusivamente en servidor Edge (`routing-proxy`/helper interno), nunca desde móvil. |
| `CONST-SEC-002` (RLS estricta) | PASS | `stop_proposals` y `stop_votes`: `SELECT` solo para `is_group_member(group_id)`; escrituras cerradas a clientes (solo `SECURITY DEFINER` vía `service_role`). |
| `CONST-SEC-004` (Cero PII en logs) | PASS | Logs estructurados vía `createSafeLogger` sin JWT, coordenadas vinculadas a `uid` ni texto libre sensible. |
| `CONST-QA-001` / `CONST-QA-002` / `CONST-QA-004` | PASS | Migración SQL limpia, tests `Vitest` + `Deno Test` (mocks TB-3) + `pgTAP`, cobertura `>= 85%` en lógica transaccional. |

**Post-Design Re-Check**: Sin violaciones constitucionales. La tabla de *Complexity Tracking* no aplica.

## Project Structure

### Documentation (this feature)

```text
specs/008-stop-consensus-voting/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    └── edge-functions.md
```

### Source Code (repository root)

```text
packages/shared-types/
└── src/
    ├── consensus.ts                                       # NEW: Zod schemas, DTOs, constants
    ├── index.ts                                           # UPDATE: export consensus schemas/types
    └── __tests__/
        └── consensus-schemas.test.ts                      # NEW: contract unit tests

supabase/
├── migrations/
│   └── 20270102000000_stop_consensus_voting.sql           # NEW: tables, indexes, triggers, RLS, RPCs, rate-limit check, pg_cron
├── functions/
│   ├── _shared/
│   │   └── route-recalc.ts                                # NEW: shared server-side route recalculation helper (reuses routing provider logic)
│   ├── stop-proposals/
│   │   ├── index.ts                                       # NEW: POST handler (create, resolve_expired, retry_recalc) + waitUntil timer
│   │   └── index.test.ts                                  # NEW: Deno tests (idempotency, rate-limit, dedup, timer, recalc failure)
│   └── stop-votes/
│       ├── index.ts                                       # NEW: POST handler (cast vote + trigger post-commit recalc)
│       └── index.test.ts                                  # NEW: Deno tests (copilot 403, consensus 75%, leader arbiter, closed 409, concurrency)
└── tests/
    └── database/
        └── 006_stop_consensus_rls.test.sql                # NEW: pgTAP RLS, quorum, cooldown, unique pending & waypoint ordering tests

apps/mobile/src/features/
└── stop-consensus/                                        # NEW: minimal feature-first client layer (UI/voice in FEAT-009)
    ├── services/
    │   ├── stop-consensus-client.ts                       # Edge Function client (propose, vote, resolve_expired, retry_recalc)
    │   └── stop-consensus-realtime.ts                     # Postgres Changes subscription (stop_proposals, stop_votes)
    ├── store/
    │   └── use-stop-consensus-store.ts                    # Zustand store (active proposal, tally, recalc error banner/retry)
    └── __tests__/
        └── use-stop-consensus-store.test.ts               # Unit tests (>= 70% coverage)
```

**Structure Decision**: Sigue exactamente el layout del monorepo y el patrón *feature-first* existente (`packages/shared-types`, `supabase/migrations`, `supabase/functions`, `supabase/tests/database`, `apps/mobile/src/features/*`).

## Complexity Tracking

> No hay violaciones de la constitución que justifiquen excepciones.
