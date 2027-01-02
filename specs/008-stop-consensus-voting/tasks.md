# Tasks: Consenso de Paradas y Votación Atómica

**Input**: Design documents from `/specs/008-stop-consensus-voting/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [data-model.md](./data-model.md), [research.md](./research.md), [contracts/edge-functions.md](./contracts/edge-functions.md), [quickstart.md](./quickstart.md)

**Tests**: Included per constitution gates (`CONST-QA-001`, `CONST-QA-002`, `CONST-QA-004`) — `Vitest` (schemas and mobile store), `Deno Test` (Edge Functions with TB-3 mocks), and `pgTAP` (RLS, quorum, cooldown, unique pending, waypoint ordering).

**Organization**: Tasks are grouped by user story (P1 → P2) so each story is independently verifiable and deliverable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story mapping (`[US1]`–`[US5]`) — omitted in Setup, Foundational, and Polish phases
- Exact file paths included in every task

---

## Phase 1: Setup (Shared Contracts & Scaffolding)

**Purpose**: Create the shared Zod contract layer in `@packride/shared-types` so backend Edge Functions and mobile client share one source of truth (`CONST-ARCH-001`, `CONST-CTR-001`).

- [X] T001 Create shared consensus Zod schemas, DTOs, and constants (`SAFE_EXPIRY_CATEGORIES`, `ROUTE_RECALC_FAILED_MESSAGE`, `StopProposalDTOSchema`, `CreateStopProposalRequestSchema`, `CreateStopProposalResponseSchema`, `ResolveExpiredProposalRequestSchema`, `RetryProposalRecalcRequestSchema`, `CastStopVoteRequestSchema`, `CastStopVoteResponseSchema`, `StopVoteDTOSchema`, `VoteTallyDTOSchema`) in `packages/shared-types/src/consensus.ts`, enforcing canonical field constraints from `data-model.md` (`StopProposal.id`, `StopProposal.group_id`, `StopProposal.route_id`, `StopProposal.proposed_by_member_id`, `StopProposal.proposed_by_user_id`, `StopProposal.idempotency_key`, `StopProposal.category`, `StopProposal.poi_id`, `StopProposal.label`, `StopProposal.lat`, `StopProposal.lng`, `StopProposal.exit_s_m`, `StopProposal.detour_distance_m`, `StopProposal.detour_duration_sec`, `StopProposal.eligible_voters_count`, `StopProposal.status`, `StopProposal.recalc_status`, `StopProposal.waypoint_inserted`, `StopProposal.created_at`, `StopProposal.expires_at`, `StopProposal.closed_at`, `StopProposal.updated_at`, `StopVote.id`, `StopVote.proposal_id`, `StopVote.group_id`, `StopVote.member_id`, `StopVote.user_id`, `StopVote.vote`, `StopVote.is_leader_vote`, `StopVote.created_at`, `StopVote.updated_at`)
- [X] T002 Export consensus schemas, constants, and TypeScript types from `packages/shared-types/src/index.ts` (depends on T001)
- [X] T003 [P] Add contract unit tests for all consensus Zod schemas (valid payloads, invalid categories, out-of-range coordinates, negative detours, UUID v4/ISO UTC conventions) in `packages/shared-types/src/__tests__/consensus-schemas.test.ts` (depends on T002)

**Checkpoint**: `@packride/shared-types` exports and validates all consensus contracts.

---

## Phase 2: Foundational (Database Schema, RLS, RPCs & Shared Routing Helper)

**Purpose**: Core PostgreSQL schema, RLS isolation, atomic `SECURITY DEFINER` RPCs, rate-limit extension, and decoupled server-side route recalculation helper. **Blocks all user story phases.**

- [X] T004 Create database migration `supabase/migrations/20270102000000_stop_consensus_voting.sql` defining:
  - `public.stop_proposals` with all columns, defaults, FKs, and CHECK constraints per `data-model.md` (`StopProposal.id`, `StopProposal.group_id`, `StopProposal.route_id`, `StopProposal.proposed_by_member_id`, `StopProposal.proposed_by_user_id`, `StopProposal.idempotency_key`, `StopProposal.category`, `StopProposal.poi_id`, `StopProposal.label`, `StopProposal.lat`, `StopProposal.lng`, `StopProposal.exit_s_m`, `StopProposal.detour_distance_m`, `StopProposal.detour_duration_sec`, `StopProposal.eligible_voters_count`, `StopProposal.status`, `StopProposal.recalc_status`, `StopProposal.waypoint_inserted`, `StopProposal.created_at`, `StopProposal.expires_at`, `StopProposal.closed_at`, `StopProposal.updated_at`)
  - `public.stop_votes` with all columns, defaults, FKs, and CHECK constraints per `data-model.md` (`StopVote.id`, `StopVote.proposal_id`, `StopVote.group_id`, `StopVote.member_id`, `StopVote.user_id`, `StopVote.vote`, `StopVote.is_leader_vote`, `StopVote.created_at`, `StopVote.updated_at`) and unique constraint `stop_votes_unique_proposal_member`
  - Indexes `stop_proposals_one_pending_per_route_idx`, `stop_proposals_dedup_lookup_idx`, `stop_proposals_group_id_created_at_idx`, `stop_proposals_pending_expires_idx`, `stop_votes_group_id_idx`
  - Trigger `trg_stop_proposals_before_update` enforcing terminal-state immutability and column immutability (allowing only `recalc_status` and `updated_at` changes on approved terminal states)
  - RLS policies enabling `SELECT` for `public.is_group_member(group_id)` only and closing client `INSERT`/`UPDATE`/`DELETE` on both tables
  - `supabase_realtime` publication additions for `public.stop_proposals` and `public.stop_votes`
  - Extension of `public.proxy_rate_limits` (`proxy_rate_limits_endpoint_check`) and `public.check_and_increment_proxy_rate_limit` to support `'stop_proposals'` (`3 req/min` per `uid`)
  - Atomic `SECURITY DEFINER` RPCs (`service_role` only): `insert_waypoint_into_group_route(...)` (ascending `exit_s_m`, deduplicated by `poi_id`, renumbered `order`), `create_stop_proposal(...)` (`FOR UPDATE` lock on `group_routes`, `Idempotency-Key` replay, lazy expiry, 1 pending per route, `60 s` cooldown, `eligible_voters_count` snapshot excluding `unclaimed` and copilots), `cast_stop_vote(...)` (`FOR UPDATE`, copilot `403`, closed/expired `409` — returning a structured `{ outcome: 'expired_and_closed', error_code: 'PROPOSAL_ALREADY_CLOSED', proposal }` JSONB object on lazy expiry without `RAISE EXCEPTION` so the expiration update commits, idempotent `UPSERT`, exact integer quorum `>= 75%`, non-dictatorial Leader arbitration, atomic waypoint insert on approval), `resolve_expired_stop_proposal(...)` (Q-01 category default), `expire_due_stop_proposals()`, `apply_recalculated_group_route(...)`, and `mark_proposal_recalc_failed(...)`
  - Optional `pg_cron` job (`* * * * *`, guarded by `pg_extension` check) invoking `public.expire_due_stop_proposals()`
- [X] T005 [P] Create shared server-side route recalculation helper in `supabase/functions/_shared/route-recalc.ts` (reuses server-side routing provider configuration from `routing-proxy` without exposing external keys to mobile; updates `group_routes` via `apply_recalculated_group_route` or records failure via `mark_proposal_recalc_failed` and returns `ROUTE_RECALC_FAILED_MESSAGE` from `@packride/shared-types`)
- [X] T006 [P] Update `supabase/functions/_shared/shared-types/` (per the existing import map `"@packride/shared-types": "./_shared/shared-types/index.ts"` in `supabase/functions/deno.json`) by syncing `consensus.ts` and re-exporting it from `index.ts`, verifying parity with `packages/shared-types/src/consensus.ts`

**Checkpoint**: Foundation ready — database schema, RLS, atomic RPCs, and route recalculation helper are in place.

---

## Phase 3: User Story 1 - Proponer una parada al grupo sin duplicados (Priority: P1) 🎯 MVP

**Goal**: Authenticated `claimed` members (including copilots) can propose a stop on the active route with `Idempotency-Key` replay, `60 s` cooldown per `(route_id, poi_id)` even after closure, single `pending` proposal per route, and `3 req/min` rate limiting per `uid`.

**Independent Test**: Send a valid `POST /functions/v1/stop-proposals`, replay the same `Idempotency-Key` (`200 replayed: true`), send same `(route_id, poi_id)` within `60 s` (`409 INVALID_ROUTE_TRANSITION`), send a different stop while `pending` (`409 INVALID_ROUTE_TRANSITION`), send a 4th distinct proposal in `< 60 s` (`429 RATE_LIMITED` + `Retry-After`), and send unauthenticated/non-member requests (`401`/`403`).

### Implementation for User Story 1

- [X] T007 [US1] Implement `POST /functions/v1/stop-proposals` creation handler in `supabase/functions/stop-proposals/index.ts` (JWT auth check, `Idempotency-Key` UUID v4 header validation, Zod validation via `CreateStopProposalRequestSchema`, `check_and_increment_proxy_rate_limit('stop_proposals', ...)` returning `429 RATE_LIMITED` + `Retry-After`, RPC `create_stop_proposal`, structured logging via `createSafeLogger` with zero PII, normalized error mapping per `contracts/edge-functions.md`)
- [X] T008 [US1] Implement `proposeStop(...)` HTTP client method (sends `Authorization` and `Idempotency-Key` UUID v4 header, validates response with `CreateStopProposalResponseSchema`) in `apps/mobile/src/features/stop-consensus/services/stop-consensus-client.ts`

### Tests for User Story 1

- [X] T009 [US1] Add Deno tests in `supabase/functions/stop-proposals/index.test.ts` covering valid proposal (`201`), `Idempotency-Key` replay (`200 replayed: true`), `60 s` cooldown (`409`), single pending per route (`409`), `3 req/min` rate limit (`429` + `Retry-After`), missing/invalid `Idempotency-Key` (`422`), non-member (`403`), and unauthenticated (`401`) using TB-3 mocks

**Checkpoint**: User Story 1 is independently functional and tested — MVP proposal ingestion works with full deduplication and rate limiting.

---

## Phase 4: User Story 2 - Votar paradas respetando roles y quórum real del grupo (Priority: P1)

**Goal**: Only active `claimed` non-copilot drivers can cast `yes`/`no` votes during the `10 s` window; copilot attempts are rejected (`403 FORBIDDEN_COPILOT_VOTE`), `unclaimed` seats are excluded from `eligible_voters_count` snapshot, duplicate votes upsert idempotently, and late votes on closed proposals return `409 PROPOSAL_ALREADY_CLOSED`.

**Independent Test**: On a mixed group (3 `claimed` drivers, 1 `unclaimed`, 1 copilot), verify `eligible_voters_count = 3`, copilot receives `403 FORBIDDEN_COPILOT_VOTE`, resending a vote keeps 1 record per `(proposal_id, member_id)`, updating vote before close refreshes tally, and voting on a closed proposal returns `409 PROPOSAL_ALREADY_CLOSED`.

### Implementation for User Story 2

- [X] T010 [US2] Implement `POST /functions/v1/stop-votes` handler in `supabase/functions/stop-votes/index.ts` (JWT auth check, Zod validation via `CastStopVoteRequestSchema`, invokes `cast_stop_vote` RPC, validates response with `CastStopVoteResponseSchema`, maps `FORBIDDEN_COPILOT_VOTE` (`403`), `FORBIDDEN_NOT_LEADER` (`403`), `PROPOSAL_ALREADY_CLOSED` (`409` — including `outcome === 'expired_and_closed'` after lazy expiry), and `VALIDATION_ERROR` (`422`), safe logging via `createSafeLogger`)
- [X] T011 [US2] Add `castVote(...)` HTTP client method (validates response with `CastStopVoteResponseSchema`) in `apps/mobile/src/features/stop-consensus/services/stop-consensus-client.ts` (depends on T008)

### Tests for User Story 2

- [X] T012 [US2] Add Deno tests in `supabase/functions/stop-votes/index.test.ts` covering valid driver vote (`200`), copilot rejection (`403 FORBIDDEN_COPILOT_VOTE`), non-member rejection (`403`), idempotent re-vote and vote change before close, late vote on closed proposal (`409 PROPOSAL_ALREADY_CLOSED`), and invalid payload (`422`)

**Checkpoint**: User Stories 1 and 2 work independently with strict role enforcement and idempotent voting.

---

## Phase 5: User Story 3 - Resolver con consenso no dictatorial y arbitraje del Líder (Priority: P1)

**Goal**: Consensus `>= 75%` of `eligible_voters_count` always overrides the Leader's vote; Leader's vote arbitrates only when `>= 75%` consensus is absent and no longer mathematically reachable (or at window expiration).

**Independent Test**: Verify 4 active drivers with 3 `yes` + Leader `no` closes `approved`, 3 `no` + Leader `yes` closes `rejected`, 1 active driver closes immediately on vote, and 2 `yes` + 2 `no` with Leader `yes`/`no` resolves in Leader's direction without early close while consensus remains mathematically possible.

### Tests & Verification for User Story 3

- [X] T013 [US3] Extend `supabase/functions/stop-votes/index.test.ts` with quorum and arbitration scenarios: 3-of-4 `yes` overriding Leader `no` (`approved`), 3-of-4 `no` overriding Leader `yes` (`rejected`), Leader early vote while `>= 75%` remains mathematically possible (stays `pending`), split vote resolved by Leader arbiter (`approved`/`rejected`), and single-driver group immediate close
- [X] T014 [P] [US3] Add `pgTAP` assertions for exact integer quorum (`yes * 4 >= N * 3`, `no * 4 >= N * 3`), fixed `eligible_voters_count` snapshot after mid-vote membership changes, zero-eligible-voter rejection, and non-dictatorial Leader override in `supabase/tests/database/006_stop_consensus_rls.test.sql`

**Checkpoint**: Consensus math and non-dictatorial Leader arbitration are verified at both Edge and PostgreSQL RPC layers.

---

## Phase 6: User Story 4 - Cerrar automáticamente por expiración según la categoría de parada (Priority: P2)

**Goal**: Proposals expire automatically after `10 s` on server time without client verdicts: `fuel`/`rest_area` close as `expired_approved` and `restaurant`/`lodging`/`tourism` close as `expired_rejected` when neither consensus nor Leader vote exists.

**Independent Test**: Open `fuel` and `restaurant` proposals with no consensus and no Leader vote; verify `fuel` resolves `expired_approved` (with waypoint inserted) and `restaurant` resolves `expired_rejected` (route unchanged) via `EdgeRuntime.waitUntil` timer, `resolve_expired` nudge, or `expire_due_stop_proposals()`.

### Implementation for User Story 4

- [X] T015 [US4] Add `EdgeRuntime.waitUntil` 10-second expiration timer (aligned to server `expires_at`, invoking `resolve_expired_stop_proposal` and post-commit route recalc if approved) and `{ action: "resolve_expired", proposal_id }` idempotent nudge handler (validating authenticated `claimed` group membership -> `403 FORBIDDEN_NOT_LEADER` for non-members) in `supabase/functions/stop-proposals/index.ts` (depends on T007, T005)
- [X] T016 [US4] Add `resolveExpiredProposal(...)` HTTP client nudge method in `apps/mobile/src/features/stop-consensus/services/stop-consensus-client.ts` (depends on T008)

### Tests for User Story 4

- [X] T017 [US4] Extend `supabase/functions/stop-proposals/index.test.ts` with tests for `EdgeRuntime.waitUntil` scheduling, `resolve_expired` action when `now() < expires_at` (stays `pending`), non-member `403 FORBIDDEN_NOT_LEADER` on `resolve_expired`, `expired_approved` for `fuel`/`rest_area`, and `expired_rejected` for `restaurant`/`lodging`/`tourism`
- [X] T018 [P] [US4] Add `pgTAP` tests for `resolve_expired_stop_proposal` and `expire_due_stop_proposals` (category Q-01 defaults, idempotency on already-closed rows, concurrent vote vs expiration single terminal state) in `supabase/tests/database/006_stop_consensus_rls.test.sql` (depends on T014)

**Checkpoint**: Automated 10 s expiration works deterministically by stop category across all 3 server layers.

---

## Phase 7: User Story 5 - Actualizar la ruta del grupo de forma atómica y notificar errores (Priority: P2)

**Goal**: Approved stops (`approved` or `expired_approved`) insert a single `Waypoint` atomically ordered by `exit_s_m` before the destination, sync in real time via Postgres Changes (`< 2 s`), and decouple route recalculation so failures keep the proposal approved + waypoint persisted + previous polyline intact, display *"No se pudo recalcular la ruta. Manteniendo ruta actual."*, and allow `retry_recalc` without re-voting.

**Independent Test**: Simulate approval with concurrent votes (verify 1 waypoint inserted in ascending `exit_s_m` order), simulate `502` from routing provider (verify `recalc_status = 'failed'`, previous polyline intact, error message returned), and invoke `retry_recalc` (verify polyline updates and `recalc_status = 'ok'` without reopening voting).

### Implementation for User Story 5

- [X] T019 [US5] Wire post-commit `recalculateRouteAfterApproval(...)` invocation into `supabase/functions/stop-votes/index.ts` (when `cast_stop_vote` closes as `approved` or lazily expires into `expired_approved` before returning `409 PROPOSAL_ALREADY_CLOSED`) and add `{ action: "retry_recalc", proposal_id }` handler (validating authenticated `claimed` group membership -> `403 FORBIDDEN_NOT_LEADER`, approved terminal state -> `409 INVALID_ROUTE_TRANSITION`, and `proxy_rate_limits` protection) to `supabase/functions/stop-proposals/index.ts` returning `recalc_status` and optional `route_recalc_message` per `contracts/edge-functions.md` (depends on T005, T007, T010)
- [X] T020 [P] [US5] Create Postgres Changes Realtime subscription helper (`stop_proposals` and `stop_votes` filtered by `group_id=eq.{group_id}`) in `apps/mobile/src/features/stop-consensus/services/stop-consensus-realtime.ts`
- [X] T021 [US5] Add `retryRouteRecalc(...)` HTTP client method in `apps/mobile/src/features/stop-consensus/services/stop-consensus-client.ts` (depends on T008)
- [X] T022 [US5] Create minimal Zustand store (`activeProposal`, `votesByMember`, `tally`, `recalcErrorMessage`, `isSubmitting`, actions for Realtime apply, propose, vote, resolve nudge, and retry recalc — zero client-side quorum calculation per `CONST-ARCH-005`) in `apps/mobile/src/features/stop-consensus/store/use-stop-consensus-store.ts` (depends on T020, T021)

### Tests for User Story 5

- [X] T023 [US5] Extend `supabase/functions/stop-proposals/index.test.ts` and `supabase/functions/stop-votes/index.test.ts` to cover post-commit recalculation success (`recalc_status: 'ok'`), lazy `expired_approved` on a late vote returning `409 PROPOSAL_ALREADY_CLOSED` while triggering `recalculateRouteAfterApproval(...)`, mocked `502` failure (`recalc_status: 'failed'`, `ROUTE_RECALC_FAILED_MESSAGE` returned, proposal stays approved), `retry_recalc` succeeding without reopening voting, non-member `403 FORBIDDEN_NOT_LEADER` on `retry_recalc`, and `409 INVALID_ROUTE_TRANSITION` when `retry_recalc` targets a non-approved proposal
- [X] T024 [P] [US5] Add `pgTAP` assertions for atomic single waypoint insertion, ascending `exit_s_m` ordering with renumbered `order`, `mark_proposal_recalc_failed` preserving previous polyline, `apply_recalculated_group_route` setting `recalc_status = 'ok'`, terminal-state immutability trigger, and RLS IDOR denial in `supabase/tests/database/006_stop_consensus_rls.test.sql` (depends on T018)
- [X] T025 [P] [US5] Add Vitest unit tests (`>= 70%` coverage per `CONST-QA-002`) for `useStopConsensusStore` (Realtime inserts/updates, error banner on `recalc_status = 'failed'`, retry recalc flow, clean reset) in `apps/mobile/src/features/stop-consensus/__tests__/use-stop-consensus-store.test.ts` (depends on T022)

**Checkpoint**: All 5 user stories are implemented, synchronized in real time, and resilient to route recalculation failures.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Final verification against constitution quality gates (`CONST-QA-001`, `CONST-QA-002`, `CONST-SEC-004`) and `quickstart.md`.

- [X] T026 [P] Verify `@packride/shared-types` typecheck and unit tests pass (`pnpm --filter @packride/shared-types typecheck; pnpm --filter @packride/shared-types test`)
- [X] T027 [P] Verify Deno Edge Function tests and coverage (`>= 85%` lines/branches per `CONST-QA-002`) pass (`deno test --allow-env --coverage supabase/functions/stop-proposals/ supabase/functions/stop-votes/`)
- [X] T028 [P] Verify mobile store tests and coverage (`>= 70%` per `CONST-QA-002`) and typecheck pass (`pnpm --filter @packride/mobile test; pnpm --filter @packride/mobile typecheck`)
- [X] T029 Verify clean migration reset and `pgTAP` suite (`supabase db reset; supabase test db`) pass including `supabase/tests/database/006_stop_consensus_rls.test.sql` per `quickstart.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — start immediately.
- **Phase 2 (Foundational)**: Depends on Phase 1 (aligned contract types) — **blocks all user stories**.
- **Phase 3 (US1 — P1 MVP)**: Depends on Phase 2.
- **Phase 4 (US2 — P1)**: Depends on Phase 2 (and shares `stop-consensus-client.ts` sequentially with T008).
- **Phase 5 (US3 — P1)**: Depends on Phase 4 (tests quorum & arbitration logic built into `cast_stop_vote` / `stop-votes`).
- **Phase 6 (US4 — P2)**: Depends on Phase 3 (adds `waitUntil` timer & `resolve_expired` to `stop-proposals`).
- **Phase 7 (US5 — P2)**: Depends on Phases 3, 4, and 6 (wires post-commit recalculation and `retry_recalc` into both Edge Functions + mobile Realtime/Zustand store).
- **Phase 8 (Polish)**: Depends on all implementation and test phases complete.

### Parallel Opportunities

- Phase 1: `T003` can run after `T002` in parallel with starting Phase 2 (`T004`).
- Phase 2: `T004`, `T005`, and `T006` touch separate files and can run in parallel.
- Phases 3 & 4: `T007` (`stop-proposals/index.ts`) and `T010` (`stop-votes/index.ts`) can run in parallel once Phase 2 finishes.
- Tests: `T014` (`pgTAP`) can run in parallel with `T013` (`Deno Test`); `T020` (Realtime service) can run in parallel with `T019` (Edge Functions); `T024` and `T025` can run in parallel with `T023`.
- Phase 8: `T026`, `T027`, and `T028` can run in parallel.

### Parallel Example: User Story 5

```text
# Backend wiring + Realtime subscription can proceed in parallel:
- T019 [US5] Post-commit recalc & retry_recalc in supabase/functions/stop-votes/index.ts & stop-proposals/index.ts
- T020 [P] [US5] Postgres Changes helper in apps/mobile/src/features/stop-consensus/services/stop-consensus-realtime.ts

# Test suites after implementation can run in parallel:
- T023 [US5] Deno tests in supabase/functions/stop-proposals/index.test.ts & stop-votes/index.test.ts
- T024 [P] [US5] pgTAP tests in supabase/tests/database/006_stop_consensus_rls.test.sql
- T025 [P] [US5] Vitest store tests in apps/mobile/src/features/stop-consensus/__tests__/use-stop-consensus-store.test.ts
```

---

## Implementation Strategy

### MVP First (User Stories 1–3)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (US1: propose without duplicates) → validate independently.
3. Complete Phase 4 (US2: role-safe idempotent voting) + Phase 5 (US3: 75% quorum & non-dictatorial Leader arbitration) → validate independently.

### Incremental Delivery

4. Add Phase 6 (US4: 10 s category-based expiration across `waitUntil`, lazy resolution, and `pg_cron`).
5. Add Phase 7 (US5: atomic waypoint ordering, Realtime Postgres Changes store, decoupled route recalculation + `retry_recalc`).
6. Run Phase 8 (Polish & Constitution CI Gates).

---

## Notes

- `[P]` marks tasks operating on different files with no incomplete dependencies.
- `[USx]` maps tasks to user stories from `spec.md` for traceability.
- UI widgets, 8 s voice listening, and `VOTE_YES`/`VOTE_NO` voice intents remain explicitly out of scope (`FEAT-009`).
- Every constrained field from `data-model.md` is cited explicitly in `T001` and `T004`.


---

## Phase 9: Convergence

- [X] T030 Raise Deno test coverage to >= 85% lines and branches across `supabase/functions/stop-proposals/index.ts`, `supabase/functions/stop-votes/index.ts`, and `supabase/functions/_shared/route-recalc.ts` (covering `defaultComputeRoute` Valhalla/OSRM paths, `defaultScheduleExpiration`, and error-mapping branches) per Constitution `CONST-QA-002` (partial) — **CRITICAL**
- [X] T031 Add Vitest unit tests covering `apps/mobile/src/features/stop-consensus/services/stop-consensus-client.ts`, `apps/mobile/src/features/stop-consensus/services/stop-consensus-realtime.ts`, and uncovered branches of `apps/mobile/src/features/stop-consensus/store/use-stop-consensus-store.ts` so `src/features/stop-consensus/**` meets the >= 70% line and branch threshold per Constitution `CONST-QA-002` (partial) — **CRITICAL**
- [X] T032 Extend `supabase/functions/stop-votes/index.test.ts` with missing quorum and arbitration scenarios: 3-of-4 `no` overriding Leader `yes` (`rejected`), Leader early vote keeping status `pending` while >= 75% remains mathematically reachable, split vote resolved by Leader arbiter (`approved`/`rejected`), and single-driver immediate close per `T013` / `US3/AC2` / `US3/AC3` (partial)
- [X] T033 Extend `supabase/tests/database/006_stop_consensus_rls.test.sql` with `pgTAP` assertions for fixed `eligible_voters_count` snapshot after mid-vote membership changes, zero-eligible-voter rejection (`VALIDATION_ERROR`), and 3-of-4 `no` overriding Leader `yes` (`rejected`) per `T014` / `FR-006` / `SC-004` (partial)
- [X] T034 Extend `supabase/tests/database/006_stop_consensus_rls.test.sql` with `pgTAP` assertions verifying `restaurant`/`lodging`/`tourism` timeout to `expired_rejected` without waypoint insertion and `expire_due_stop_proposals()` batch resolution per `T018` / `FR-011` / `SC-005` (partial)
- [X] T035 Add a Deno unit test in `supabase/functions/stop-proposals/index.test.ts` exercising `defaultScheduleExpiration` with a stubbed `EdgeRuntime.waitUntil` to confirm the expiration timer invokes `resolveExpiredProposal` per `T017` / `plan: waitUntil timer` (partial)
