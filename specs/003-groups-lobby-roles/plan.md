# Implementation Plan: Grupos, Lobby, Roles e Invitaciones

**Branch**: `003-groups-lobby-roles` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-groups-lobby-roles/spec.md`

---

## Summary

Implement the full group lifecycle, Lobby management, role invariants, invitations (QR + deep links/Universal Links), offline Home cache, and real-time member/settings synchronization for PackRide v1.

- **Shared contracts (`@packride/shared-types`)**: Extend `ErrorCodeSchema` with `COPILOT_LIMIT_REACHED` (`409`), add `GroupStatusSchema` (`planning | driving | archived`), `GroupSettingsDTOSchema` with v1 defaults (`FR-003`), `GroupDTO`, `GroupMemberDTO`, `GroupLobbyMemberDTO`, `GroupInvitationPreviewDTO`, and pure `parseGroupInviteUrl` validator for `packride://join/{uuid}` and `https://packride.app/join/{uuid}`.
- **Supabase PostgreSQL (`20261230020000_groups_lobby_roles.sql`)**: Add `public.groups` (with optional `budget_note` max 60 chars) and `public.group_members` with non-recursive `SECURITY DEFINER` RLS helpers, partial unique indexes (`1 leader/group`, `1 copilot/(group,vehicle)`, `1 claimed user/group`), `BEFORE UPDATE/DELETE` safety triggers (`claimed → unclaimed` blocked, driving role lock, unclaimed-only delete), and atomic RPCs (`create_group`, `get_group_invitation_preview`, `get_group_lobby_members`, `join_group`, `transfer_leader`, `set_member_copilot`, `leave_group`).
- **Supabase Edge Function (`group-manage`)**: Thin Zod-validated boundary mapping PostgreSQL RPC errors to normalized `{ error: { code, message, details } }` HTTP responses (`401`, `403`, `409`, `422`).
- **Mobile (`apps/mobile`)**: Local SQLite `groups_cache` & `group_members_cache`, feature-first `src/features/groups/` with `useGroupStore` (Zustand), Supabase Realtime Postgres Changes subscription, `HomeGroupsScreen` (no Map shortcut, offline badge), `GroupLobbyScreen` (telemetry panel with *"No configurado"* fallback, QR/share/copy, rules & optional budget, pre-registered seat management, leader/copilot/leave controls), `QrScannerScreen` (`expo-camera` + permission fallback), and `JoinConfirmationModal` (explicit consent before join/telemetry, direct Lobby bypass for existing members).

---

## Technical Context

**Language/Version**: TypeScript 5.8 (monorepo), SQL (PostgreSQL 15+ via Supabase), Deno (Edge Functions)

**Primary Dependencies**:
- `@packride/shared-types` (Zod `^3.25.76`)
- Mobile: Expo `~53.0.0`, React Native `0.79.2`, React `19.0.0`, Zustand `^5.1.1`, `@supabase/supabase-js` `^2.121.0`, `expo-sqlite`, `@react-native-community/netinfo`, `expo-camera`, `expo-linking`, `expo-clipboard`, `react-native-svg`, `react-native-qrcode-svg`
- Backend: Supabase Postgres (RLS + `SECURITY DEFINER` RPCs + triggers), Supabase Realtime Postgres Changes, Supabase Edge Functions (Deno)

**Storage**: Supabase PostgreSQL (`public.groups`, `public.group_members`) + local SQLite (`groups_cache`, `group_members_cache`)

**Testing**: Vitest (unit/contract/store tests with `>= 70%` coverage on stores/utils), `pgTAP` (RLS, concurrency/uniqueness, triggers & RPC invariants), Deno Test (`group-manage` contract & error mapping)

**Target Platform**: iOS / Android (Expo 53) + Supabase Cloud (EU region)

**Project Type**: Monorepo (Turborepo + `pnpm 10.11.0`) — shared package + mobile app + Supabase backend

**Performance Goals**: Instant offline render of Home from SQLite; real-time lobby updates via Postgres Changes without polling; idempotent double-tap-safe group creation

**Constraints**: Offline-capable Home (`FR-002`); strict road-safety locks while `status = 'driving'` (`FR-013`, `FR-014`, `FR-017`); zero third-party secrets in mobile bundle; no PII in logs; zero direct Map access from Home (`FR-001`)

**Scale/Scope**: v1 MVP group coordination — typically 1–20 riders per group, 1–50 groups cached locally per device

---

## Constitution Check

*GATE: Evaluated before Phase 0 research and re-checked after Phase 1 design.*

| Principle | Status | Verification / Design Alignment |
|---|---|---|
| `CONST-ARCH-001` — Monorepo single source of truth | PASS | All DTOs, enums, error codes, default settings, and `parseGroupInviteUrl` live in `packages/shared-types`. No duplicated validation logic. |
| `CONST-ARCH-002` — Feature-first + segmented Zustand stores | PASS | New `apps/mobile/src/features/groups/` module with dedicated `useGroupStore`; no coupling to map telemetry refs. |
| `CONST-ARCH-003` — Local-First persistence | PASS | `groups_cache` and `group_members_cache` in SQLite power offline Home (`FR-001`, `FR-002`) with discrete offline badge. |
| `CONST-ARCH-004` — Dual Realtime separation | PASS | Group & member changes use **Postgres Changes** (`group:{id}:state`). No GPS written to Postgres. |
| `CONST-ARCH-005` — Atomic server transitions | PASS | Creation, join/claim, leader transfer, copilot assignment, and leader succession run in PostgreSQL `SECURITY DEFINER` transactions with `FOR UPDATE`. |
| `CONST-CTR-001` — Strict Zod boundary validation | PASS | `group-manage` Edge Function and mobile services validate payloads with `@packride/shared-types` Zod schemas. |
| `CONST-CTR-002` — Normalized errors & conventions | PASS | Extended `ErrorCodeSchema` with `COPILOT_LIMIT_REACHED` (`409`); all responses use `{ error: { code, message, details } }`, UUID v4, ISO-8601 UTC. |
| `CONST-CTR-003` — Idempotency | PASS | `join_group` returns existing membership if already `claimed` (`Q5`); client disables create button on first tap (`FR-003`). |
| `CONST-CTR-004` — Domain & road safety invariants | PASS | 1 leader/active group, driving lock (`409 LEADER_CHANGE_BLOCKED_DRIVING`), max 1 copilot per `(group_id, vehicle_id)` partial unique index (`409 COPILOT_LIMIT_REACHED`), `claimed → unclaimed` blocked. |
| `CONST-SEC-002` — Strict RLS isolation | PASS | Non-recursive `SECURITY DEFINER` helpers (`is_group_member`, `is_group_leader`); narrow read RPCs for invite preview and lobby telemetry keep `groups`/`vehicles` RLS closed. |
| `CONST-SEC-003` / `004` — No secrets/PII in client or logs | PASS | Uses `safe-logger.ts` with no JWT/email/GPS logging; synthetic fixtures in all tests. |
| `CONST-SEC-006` — Deep link isolation & consent | PASS | Strict allowlist `parseGroupInviteUrl` (`packride://join/{uuid}`, `https://packride.app/join/{uuid}`) + explicit Lobby confirmation before join or telemetry. |
| `CONST-QA-001`..`004` — CI gates & coverage | PASS | `eslint`, `tsc --noEmit`, clean `supabase db reset`, `pgTAP`, `Deno Test`, and `Vitest` coverage (`>= 70%` stores/utils) with zero retries and zero external API calls. |

**Gate Result**: PASS (0 violations; no Complexity Tracking exceptions needed).

---

## Project Structure

### Documentation (this feature)

```text
specs/003-groups-lobby-roles/
├── plan.md                                  # This file
├── research.md                              # Phase 0 architectural decisions
├── data-model.md                            # Phase 1 entities, SQL schema, RLS & SQLite cache
├── quickstart.md                            # Phase 1 validation guide
├── contracts/
│   ├── group-manage-api.md                  # Edge Function & RPC contracts
│   ├── invitations-and-deeplinks.md         # QR/Deep Link validation & consent flow
│   └── realtime-and-local-cache.md          # Postgres Changes & offline Home contract
├── checklists/
│   └── requirements.md                      # Existing spec quality checklist
└── tasks.md                                 # Created later by /speckit-tasks
```

### Source Code (repository root)

```text
packages/shared-types/src/
├── errors.ts                                # + COPILOT_LIMIT_REACHED: 409
├── enums.ts                                 # + GroupStatusSchema
├── group.ts                                 # NEW: GroupSettingsDTO, GroupDTO, GroupMemberDTO, GroupLobbyMemberDTO, GroupInvitationPreviewDTO, parseGroupInviteUrl, group-manage request/response schemas
├── index.ts                                 # Export new group types & helpers
└── __tests__/group-schemas.test.ts          # NEW: Zod contract & invite URL tests

supabase/
├── migrations/
│   └── 20261230020000_groups_lobby_roles.sql # NEW: tables, indexes, triggers, RLS helpers/policies, RPCs
├── functions/
│   └── group-manage/
│       ├── index.ts                         # NEW: thin Zod-validated Edge Function
│       └── group-manage.test.ts             # NEW: Deno contract & error mapping tests
└── tests/database/
    └── 002_groups_lobby_roles_rls.test.sql  # NEW: pgTAP RLS, trigger, concurrency & RPC tests

apps/mobile/
├── app.json                                 # + associatedDomains & intentFilters for https://packride.app/join/*
├── package.json                             # + expo-camera, expo-linking, expo-clipboard, react-native-svg, react-native-qrcode-svg
└── src/
    ├── App.tsx                              # Wire HomeGroupsScreen, deep link listener, Lobby & QR Scanner navigation
    └── features/
        ├── sync/db/
        │   ├── sqlite-schema.ts             # + groups_cache & group_members_cache tables
        │   └── local-repository.ts          # + group cache read/write methods
        └── groups/
            ├── services/
            │   ├── group-service.ts         # Supabase RPC / group-manage / PostgREST client wrapper
            │   └── group-realtime.ts        # Postgres Changes subscription manager
            ├── store/
            │   └── use-group-store.ts       # Segmented Zustand store (groups, lobby, roles, invite state)
            ├── components/
            │   ├── HomeGroupsScreen.tsx     # Active/historical groups, offline badge, Create/Scan/Profile (no Map shortcut)
            │   ├── GroupLobbyScreen.tsx     # Telemetry panel, invite QR/share/copy, pre-registered seats, rules, budget_note, roles, Leave, Abrir Mapa
            │   ├── JoinConfirmationModal.tsx# Explicit confirmation with group name & leader name
            │   ├── QrScannerScreen.tsx      # expo-camera QR scanner + denied-permission Settings fallback
            │   └── GroupSettingsSheet.tsx   # Edit GroupSettingsDTO + optional budget_note (max 60 chars)
            └── __tests__/
                ├── use-group-store.test.ts  # Store unit tests (double-tap, offline, roles, bypass)
                └── group-service.test.ts    # Error normalization & invite preview tests
```

**Structure Decision**: Extends the existing PackRide monorepo (`packages/shared-types`, `supabase/`, `apps/mobile/src/features/*`) following `FEAT-002` conventions with zero new workspace packages.

---

## Complexity Tracking

No Constitution violations or justified exceptions required.
