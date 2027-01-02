# Data Model: Consenso de Paradas y Votación Atómica

**Feature**: `008-stop-consensus-voting`  
**Date**: 2027-01-02  
**Source of truth**: `spec.md`, `research.md`, `packages/shared-types/src/enums.ts`, `packages/shared-types/src/route.ts`

---

## 1. Entities & Relationships

```mermaid
erDiagram
  groups ||--o{ group_members : "has"
  groups ||--o{ group_routes : "has"
  groups ||--o{ stop_proposals : "scopes"
  group_routes ||--o{ stop_proposals : "targets"
  group_members ||--o{ stop_proposals : "proposed_by"
  stop_proposals ||--o{ stop_votes : "collects"
  group_members ||--o{ stop_votes : "cast_by"
```

---

## 2. Tables (PostgreSQL / Supabase)

### 2.1 `public.stop_proposals`

Representa una votación grupal de parada vinculada a una ruta activa.

| Column | Type | Null | Default | Constraints / Notes |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `uuid` | NO | `gen_random_uuid()` | `PRIMARY KEY` |
| `group_id` | `uuid` | NO | — | `REFERENCES public.groups(id) ON DELETE CASCADE` |
| `route_id` | `uuid` | NO | — | `REFERENCES public.group_routes(id) ON DELETE CASCADE` |
| `proposed_by_member_id` | `uuid` | NO | — | `REFERENCES public.group_members(id) ON DELETE RESTRICT` |
| `proposed_by_user_id` | `uuid` | NO | — | `REFERENCES public.profiles(id) ON DELETE RESTRICT` |
| `idempotency_key` | `uuid` | NO | — | `UNIQUE` (cabecera HTTP `Idempotency-Key`) |
| `category` | `text` | NO | — | `CHECK (category IN ('fuel','rest_area','lodging','restaurant','tourism'))` |
| `poi_id` | `text` | NO | — | `CHECK (char_length(btrim(poi_id)) BETWEEN 1 AND 160)` |
| `label` | `text` | NO | — | `CHECK (char_length(btrim(label)) BETWEEN 1 AND 160)` |
| `lat` | `double precision` | NO | — | `CHECK (lat BETWEEN -90 AND 90)` |
| `lng` | `double precision` | NO | — | `CHECK (lng BETWEEN -180 AND 180)` |
| `exit_s_m` | `double precision` | NO | — | `CHECK (exit_s_m >= 0)` (distancia desde inicio de ruta en metros) |
| `detour_distance_m` | `integer` | NO | — | `CHECK (detour_distance_m >= 0)` |
| `detour_duration_sec` | `integer` | NO | — | `CHECK (detour_duration_sec >= 0)` |
| `eligible_voters_count` | `integer` | NO | — | `CHECK (eligible_voters_count >= 1)` (instantánea fijada al crear) |
| `status` | `text` | NO | `'pending'` | `CHECK (status IN ('pending','approved','rejected','expired_approved','expired_rejected'))` |
| `recalc_status` | `text` | NO | `'not_applicable'` | `CHECK (recalc_status IN ('not_applicable','pending','ok','failed'))` |
| `waypoint_inserted` | `boolean` | NO | `false` | Garantiza inserción única del *waypoint* |
| `created_at` | `timestamptz` | NO | `now()` | Reloj del servidor |
| `expires_at` | `timestamptz` | NO | `now() + interval '10 seconds'` | `CHECK (expires_at > created_at)` |
| `closed_at` | `timestamptz` | YES | `NULL` | Se rellena al pasar a estado terminal |
| `updated_at` | `timestamptz` | NO | `now()` | Actualizado por trigger / RPC |

**Indexes**:
- `stop_proposals_one_pending_per_route_idx`: `UNIQUE (route_id) WHERE status = 'pending'` (una única votación pendiente a la vez por ruta).
- `stop_proposals_dedup_lookup_idx`: `(route_id, poi_id, created_at DESC)` (consulta de enfriamiento de `60 s` incluso si ya cerró).
- `stop_proposals_group_id_created_at_idx`: `(group_id, created_at DESC)` (filtros Realtime y listado del grupo).
- `stop_proposals_pending_expires_idx`: `(expires_at) WHERE status = 'pending'` (barrido `pg_cron` y resolución perezosa).

**Trigger**:
- `trg_stop_proposals_before_update`: prohíbe salir de cualquier estado terminal (`approved`, `rejected`, `expired_approved`, `expired_rejected`). Solo permite actualizar `recalc_status` y `updated_at` cuando ya está en estado terminal aprobado (`approved`, `expired_approved`). Impide mutar `group_id`, `route_id`, `poi_id`, `idempotency_key`, `eligible_voters_count` o `created_at`.

### 2.2 `public.stop_votes`

Representa el voto único (`yes` | `no`) de un conductor elegible sobre una propuesta.

| Column | Type | Null | Default | Constraints / Notes |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `uuid` | NO | `gen_random_uuid()` | `PRIMARY KEY` |
| `proposal_id` | `uuid` | NO | — | `REFERENCES public.stop_proposals(id) ON DELETE CASCADE` |
| `group_id` | `uuid` | NO | — | `REFERENCES public.groups(id) ON DELETE CASCADE` (para filtro Realtime `group_id=eq.{id}`) |
| `member_id` | `uuid` | NO | — | `REFERENCES public.group_members(id) ON DELETE CASCADE` |
| `user_id` | `uuid` | NO | — | `REFERENCES public.profiles(id) ON DELETE CASCADE` |
| `vote` | `text` | NO | — | `CHECK (vote IN ('yes','no'))` |
| `is_leader_vote` | `boolean` | NO | `false` | Instantánea de si el votante era `leader` al votar |
| `created_at` | `timestamptz` | NO | `now()` | Reloj del servidor |
| `updated_at` | `timestamptz` | NO | `now()` | Actualizado en `UPSERT` cuando el conductor cambia su voto |

**Constraints / Indexes**:
- `stop_votes_unique_proposal_member`: `UNIQUE (proposal_id, member_id)` (idempotencia y cambio de voto único).
- `stop_votes_group_id_idx`: `(group_id, proposal_id)`.

### 2.3 Extensión de `public.proxy_rate_limits`

- Ampliar `proxy_rate_limits_endpoint_check` para incluir `'stop_proposals'`.
- Ampliar `public.check_and_increment_proxy_rate_limit` para aceptar `'stop_proposals'` (límite: `3 req/min` por `uid`).

### 2.4 Publicación Realtime

- Añadir `public.stop_proposals` y `public.stop_votes` a `supabase_realtime` (Postgres Changes). `public.group_routes` ya está publicada desde `FEAT-004`.

---

## 3. State Transitions (`stop_proposals.status`)

```mermaid
stateDiagram-v2
  [*] --> pending : create_stop_proposal (T = 0s)
  pending --> approved : consensus yes >= 75% OR leader yes without possible consensus
  pending --> rejected : consensus no >= 75% OR leader no without possible consensus
  pending --> expired_approved : now() >= expires_at, no consensus, no leader vote, category in (fuel, rest_area)
  pending --> expired_rejected : now() >= expires_at, no consensus, no leader vote, category in (restaurant, lodging, tourism)
  approved --> [*]
  rejected --> [*]
  expired_approved --> [*]
  expired_rejected --> [*]
```

**Terminal states** (inmutables): `approved`, `rejected`, `expired_approved`, `expired_rejected`.

---

## 4. Row Level Security (RLS)

| Table | `SELECT` | `INSERT` / `UPDATE` / `DELETE` |
| :--- | :--- | :--- |
| `public.stop_proposals` | `authenticated` si `public.is_group_member(group_id)` | Cerrado (0 políticas para `anon`/`authenticated`; solo vía RPCs `SECURITY DEFINER` invocadas por Edge Functions con `service_role`) |
| `public.stop_votes` | `authenticated` si `public.is_group_member(group_id)` | Cerrado (0 políticas para `anon`/`authenticated`; solo vía RPC `cast_stop_vote` invocada por `stop-votes` con `service_role`) |

---

## 5. Atomic RPCs (`SECURITY DEFINER`, `service_role` only)

1. `public.create_stop_proposal(...)`
   - Bloquea `public.group_routes FOR UPDATE`.
   - Verifica *replay* por `idempotency_key` (mismo usuario y ruta -> devuelve propuesta existente con `replayed: true`).
   - Resuelve perezosamente cualquier propuesta vencida en la misma ruta.
   - Verifica membresía `claimed` del usuario en el grupo (copilotos permitidos).
   - Verifica `group_routes.status IN ('planning', 'driving')`.
   - Verifica que no haya otra propuesta `pending` en la ruta (`409 INVALID_ROUTE_TRANSITION`).
   - Verifica enfriamiento de `60 s` en `(route_id, poi_id)` desde `created_at` (`409 INVALID_ROUTE_TRANSITION`).
   - Calcula instantánea `eligible_voters_count` (`claim_status = 'claimed' AND is_copilot = false`); si `0`, lanza `VALIDATION_ERROR`.
   - Inserta propuesta `pending` con `expires_at = now() + interval '10 seconds'` (o `coalesce((groups.settings->>'vote_timeout_sec')::int, 10)`).
2. `public.cast_stop_vote(p_proposal_id, p_user_id, p_vote)`
   - Bloquea `stop_proposals FOR UPDATE`.
   - Verifica membresía `claimed` en `group_id`. Si `is_copilot = true`, lanza `FORBIDDEN_COPILOT_VOTE` (`403`).
   - Si `status = 'pending' AND now() >= expires_at`, resuelve primero por expiración y **retorna** un objeto estructurado `{ outcome: 'expired_and_closed', error_code: 'PROPOSAL_ALREADY_CLOSED', proposal: <row> }` (sin `RAISE EXCEPTION`, para que el `UPDATE` de expiración **confirme** en PostgreSQL). La Edge Function `stop-votes` dispara recálculo post-commit si `proposal.status = 'expired_approved'` y responde HTTP `409 PROPOSAL_ALREADY_CLOSED`.
   - Si `status <> 'pending'`, lanza `PROPOSAL_ALREADY_CLOSED` (`409`).
   - Ejecuta `INSERT ... ON CONFLICT (proposal_id, member_id) DO UPDATE SET vote = excluded.vote, is_leader_vote = excluded.is_leader_vote, updated_at = now()`.
   - Evalúa quórum entero exacto (`yes * 4 >= N * 3`, `no * 4 >= N * 3`) y arbitraje del Líder.
   - Si cierra como `approved`, invoca el helper interno `insert_waypoint_into_group_route(...)` en la misma transacción y marca `waypoint_inserted = true`, `recalc_status = 'pending'`.
3. `public.resolve_expired_stop_proposal(p_proposal_id)`
   - Bloquea `stop_proposals FOR UPDATE`.
   - Si ya no está `pending`, devuelve estado actual sin cambios (idempotente).
   - Si `now() < expires_at`, devuelve estado actual sin cerrar.
   - Reevalúa consenso/voto del Líder; si ninguno aplica, usa `Q-01` por categoría (`fuel`/`rest_area` -> `expired_approved`, resto -> `expired_rejected`).
   - Si termina aprobado (`approved`/`expired_approved`), inserta *waypoint* atómicamente (`waypoint_inserted = true`, `recalc_status = 'pending'`).
4. `public.expire_due_stop_proposals()`
   - Recorre `SELECT id FROM public.stop_proposals WHERE status = 'pending' AND expires_at <= now() LIMIT 100` e invoca `resolve_expired_stop_proposal(id)` para cada una. Usada por `pg_cron` como red de seguridad.
5. `public.apply_recalculated_group_route(p_proposal_id, p_polyline, p_distance_m, p_eta_sec, p_provider, p_degraded, p_unapplied_exclusions)`
   - Actualiza el trazado en `group_routes` (si no está `completed`) y pone `stop_proposals.recalc_status = 'ok'`.
6. `public.mark_proposal_recalc_failed(p_proposal_id)`
   - Marca `stop_proposals.recalc_status = 'failed'` manteniendo intactos `polyline`, `distance_m`, `eta_sec` y el *waypoint* ya insertado.

---

## 6. Shared Zod Schemas (`@packride/shared-types/src/consensus.ts`)

- `StopProposalDTOSchema` / `StopProposalDTO` — fila completa serializada (UUID v4, timestamps ISO-8601 UTC).
- `CreateStopProposalRequestSchema` / `CreateStopProposalRequest` — payload de creación (campos de `docs/features/08-...`: `group_id`, `route_id`, `category`, `poi_id`, `lat`, `lng`, `label`, `exit_s_m`, `detour_distance_m`, `detour_duration_sec`).
- `CreateStopProposalResponseSchema` — `{ proposal: StopProposalDTO, replayed: boolean }`.
- `ResolveExpiredProposalRequestSchema` — `{ action: "resolve_expired", proposal_id }`.
- `RetryProposalRecalcRequestSchema` — `{ action: "retry_recalc", proposal_id }`.
- `CastStopVoteRequestSchema` / `VoteInputDTO` — `{ proposal_id, vote: "yes" | "no" }`.
- `CastStopVoteResponseSchema` — `{ vote: StopVoteDTO, proposal: StopProposalDTO, tally: VoteTallyDTO, route_recalc_message?: string }`.
- `StopVoteDTOSchema` / `StopVoteDTO`.
- `VoteTallyDTOSchema` — `{ yes_count, no_count, eligible_voters_count, required_for_consensus, leader_vote }`.
- `SAFE_EXPIRY_CATEGORIES = ["fuel", "rest_area"] as const`.
- `ROUTE_RECALC_FAILED_MESSAGE = "No se pudo recalcular la ruta. Manteniendo ruta actual."`.
