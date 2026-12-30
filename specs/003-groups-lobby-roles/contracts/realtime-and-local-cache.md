# Contract: Realtime Synchronization & Offline Local Cache

**Feature Branch**: `003-groups-lobby-roles` | **Date**: 2026-12-30

---

## Supabase Realtime (Postgres Changes — `CONST-ARCH-004`, `FR-018`)

Persistent group and role mutations synchronize via **Postgres Changes** (never ephemeral Broadcast, which is reserved for high-frequency GPS telemetry in `FEAT-005`):

- Channel name: `group:{group_id}:state`
- Subscriptions:
  1. `table: 'groups'`, `event: '*'`, `filter: 'id=eq.{group_id}'`
  2. `table: 'group_members'`, `event: '*'`, `filter: 'group_id=eq.{group_id}'`
- On any received change:
  - Updates `useGroupStore` state for the active group.
  - Persists the updated snapshot to SQLite (`groups_cache` / `group_members_cache`).
  - RLS ensures only authorized members of `group_id` receive events.
- Cleanup: unsubscribe channel immediately when leaving the Lobby or switching groups.

---

## Offline Home Screen (`FR-001`, `FR-002`, `SC-007`)

- On mount, `HomeGroupsScreen` loads `groups_cache` from SQLite **immediately** (non-blocking).
- When `NetInfo` reports offline (or network fetch fails):
  - Displays cached active (`planning`, `driving`) and historical (`archived`) groups.
  - Renders the discrete badge: **"Sin conexión — Mostrando datos locales"**.
- When online:
  - Fetches latest groups from Supabase and replaces/updates `groups_cache` atomically in SQLite.
- Navigation constraint (`FR-001`, `SC-002`):
  - **Zero** direct Map button or shortcut on `HomeGroupsScreen`.
  - Users can only reach the Map through `GroupLobbyScreen` → **Abrir Mapa**.
