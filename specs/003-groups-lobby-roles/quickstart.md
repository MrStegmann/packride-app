# Quickstart Validation Guide: Grupos, Lobby, Roles e Invitaciones

**Feature Branch**: `003-groups-lobby-roles` | **Date**: 2026-12-30

This guide validates end-to-end compliance with [spec.md](./spec.md), [data-model.md](./data-model.md), and the contracts in [contracts/](./contracts/).

---

## Prerequisites

- Node.js `>= 20.19`, `pnpm 10.11.0`
- Deno (for Edge Function tests)
- Supabase CLI + Docker (for clean local migrations & `pgTAP` RLS/invariant tests)
- Expo dev client / iOS or Android simulator/device (optional for manual camera/deep-link checks)

---

## 1. Static Checks & Unit / Contract Tests

From repository root:

```powershell
pnpm lint
pnpm typecheck
pnpm test:coverage
```

**Expected outcomes**:
- `packages/shared-types`: passes Zod contract tests for `GroupDTO`, `GroupSettingsDTO` defaults, `COPILOT_LIMIT_REACHED`, `GroupStatusSchema`, `budget_note` max 60 chars, and `parseGroupInviteUrl`.
- `apps/mobile`: passes `useGroupStore` tests (double-tap guard on create, offline cache load, explicit join confirmation state, already-member bypass, `No configurado` fallback), achieving `>= 70%` coverage on stores/utilities (`CONST-QA-002`).
- Zero retries, zero ESLint/TypeScript errors.

---

## 2. Database Migration & `pgTAP` Security / Invariant Tests

From repository root (with local Supabase running):

```powershell
supabase db reset
supabase test db
```

**Expected outcomes**:
- Migration `20261230020000_groups_lobby_roles.sql` applies cleanly from scratch.
- `pgTAP` suite validates:
  - Cross-group IDOR denial (`groups` and `group_members` RLS isolation).
  - Exactly 1 `leader` per active group.
  - `claimed → unclaimed` transition rejected.
  - `transfer_leader` and `set_member_copilot` blocked with `LEADER_CHANGE_BLOCKED_DRIVING` when `status = 'driving'`.
  - Non-leader attempting `set_member_copilot` or `transfer_leader` rejected with `FORBIDDEN_NOT_LEADER`.
  - Second Copilot on same `(group_id, vehicle_id)` rejected with `COPILOT_LIMIT_REACHED` (unique partial index).
  - Leader exit in `planning`: promotes oldest `claimed` non-copilot (`joined_at ASC`), or archives group when only Copilots or nobody remains.
  - Leader cannot delete `claimed` members (`unclaimed` only while stopped).

---

## 3. Edge Function Tests (`group-manage`)

From repository root:

```powershell
deno test supabase/functions/group-manage/
```

**Expected outcomes**:
- All actions validate payloads with Zod (`@packride/shared-types`).
- Unauthenticated calls return `401 UNAUTHORIZED`.
- Error payloads match `{ error: { code, message, details } }` with HTTP `401`, `403`, `409`, `422`.

---

## 4. Manual End-to-End Scenarios

1. **Home & Offline Cache (`US1`, `SC-001`, `SC-002`, `SC-007`)**:
   - Open app on empty user: confirm **no Map shortcut** exists on Home, only *Crear nuevo grupo*, *Escanear QR*, and discreet *Perfil/Configuración*.
   - Rapidly double-tap *Crear nuevo grupo*: confirm button disables after first tap and only 1 group is created with default rules and creator as `leader`/`claimed`.
   - Disable network and relaunch Home: confirm cached groups appear with *"Sin conexión — Mostrando datos locales"*.
2. **Invite, Deep Link & QR (`US2`, `SC-003`)**:
   - From Lobby, copy/share `https://packride.app/join/{group_id}` and show QR.
   - Open invite as a second user: confirm dialog shows group name & Leader name before claiming seat or emitting telemetry; cancel produces zero writes.
   - Re-open invite as an already-`claimed` member: confirms direct navigation to Lobby with no dialog or duplicate row.
   - Deny camera permission in QR scanner: confirms banner with Settings shortcut and link fallback.
3. **Lobby, Pre-registration & Telemetry (`US3`)**:
   - Pre-register an `unclaimed` seat, edit `budget_note` (max 60 chars) and group rules; verify real-time sync on second device.
   - Member without vehicle shows *"No configurado"* in Lobby telemetry panel.
   - Tap *Abrir Mapa* from Lobby to navigate to map view.
4. **Roles, Copilot & Leader Exit (`US4`, `US5`, `SC-004`, `SC-005`, `SC-006`)**:
   - Assign 1 Copilot to a vehicle (Leader while stopped); verify second Copilot for same vehicle is rejected (`409 COPILOT_LIMIT_REACHED`).
   - Simulate `status = 'driving'`; verify leader/role/copilot controls are disabled and server returns `409 LEADER_CHANGE_BLOCKED_DRIVING`.
   - Leader leaves in stopped state: verify oldest non-copilot `claimed` member is promoted, or group archives when no non-copilot remains.
