# Contract: Group Management Edge Function & RPCs

**Endpoint**: `POST /functions/v1/group-manage`  
**Auth**: Required (`Authorization: Bearer <JWT>`)  
**Validation**: Zod discriminated union (`@packride/shared-types`) on `action`.  
**Errors**: Normalized `{ error: { code, message, details } }` (`CONST-CTR-002`).

---

## Actions

### 1. `create_group`

Atomically creates a new group in `planning` status, assigns the caller as `leader` (`claimed`), and initializes `settings` with v1 defaults (`FR-003`).

**Request**:
```json
{
  "action": "create_group",
  "name": "Ruta Pirineos",
  "leader_display_name": "Alex",
  "vehicle_id": null,
  "budget_note": "50 €/día aprox."
}
```

**Response (`201 Created`)**:
```json
{
  "group": { "id": "<uuid>", "name": "Ruta Pirineos", "status": "planning", "created_by": "<uid>", "leader_id": "<uid>", "budget_note": "50 €/día aprox.", "settings": { "...": "..." }, "created_at": "...", "updated_at": "..." },
  "member": { "id": "<uuid>", "group_id": "<uuid>", "user_id": "<uid>", "role": "leader", "claim_status": "claimed", "is_copilot": false, "...": "..." }
}
```

---

### 2. `preview_invitation`

Returns limited, non-sensitive metadata for the explicit join confirmation dialog (`FR-005`, `Q5`).

**Request**:
```json
{
  "action": "preview_invitation",
  "group_id": "<uuid>"
}
```

**Response (`200 OK`)**:
```json
{
  "group_id": "<uuid>",
  "name": "Ruta Pirineos",
  "status": "planning",
  "leader_display_name": "Alex",
  "unclaimed_seats": [
    { "id": "<uuid>", "display_name": "Marcos", "marker_color": "#1E88E5" }
  ],
  "is_already_member": false
}
```

---

### 3. `join_group`

Joins a group as a new `claimed` member or claims an existing `unclaimed` seat (`unclaimed → claimed`). If caller is already a `claimed` member, returns the existing membership without duplicating (`Q5`, `FR-006`).

**Request**:
```json
{
  "action": "join_group",
  "group_id": "<uuid>",
  "display_name": "Marcos",
  "claim_member_id": "<optional-unclaimed-seat-uuid>",
  "vehicle_id": null
}
```

**Response (`200 OK`)**:
```json
{
  "already_member": false,
  "member": { "id": "<uuid>", "group_id": "<uuid>", "user_id": "<uid>", "role": "member", "claim_status": "claimed", "...": "..." }
}
```

**Errors**:
- `422 VALIDATION_ERROR` — Group is `archived` (read-only), seat is already claimed by another user, or `claim_member_id` does not belong to `group_id`.

---

### 4. `transfer_leader`

Transfers leadership to another `claimed` non-copilot member while stopped (`FR-012`, `FR-013`).

**Request**:
```json
{
  "action": "transfer_leader",
  "group_id": "<uuid>",
  "new_leader_member_id": "<uuid>"
}
```

**Response (`200 OK`)**:
```json
{
  "group_id": "<uuid>",
  "previous_leader_id": "<profiles-uuid>",
  "leader_id": "<profiles-uuid>"
}
```

**Errors**:
- `403 FORBIDDEN_NOT_LEADER` — Caller is not the current leader.
- `409 LEADER_CHANGE_BLOCKED_DRIVING` — Group `status = 'driving'`.
- `422 VALIDATION_ERROR` — Target is `unclaimed`, `is_copilot = true`, archived group, or not in group.

---

### 5. `set_member_copilot`

Links or unlinks a Copilot for a `(group_id, vehicle_id)` pair while stopped (`FR-014`, `Q4`).

**Request**:
```json
{
  "action": "set_member_copilot",
  "group_id": "<uuid>",
  "member_id": "<uuid>",
  "vehicle_id": "<uuid>",
  "is_copilot": true
}
```

**Response (`200 OK`)**:
```json
{
  "member": { "id": "<uuid>", "group_id": "<uuid>", "vehicle_id": "<uuid-or-null>", "is_copilot": true, "...": "..." }
}
```

**Errors**:
- `403 FORBIDDEN_NOT_LEADER` — Caller is not the current leader (`Q4`).
- `409 LEADER_CHANGE_BLOCKED_DRIVING` — Group `status = 'driving'`.
- `409 COPILOT_LIMIT_REACHED` — Another member is already `is_copilot = true` for `(group_id, vehicle_id)`.
- `422 VALIDATION_ERROR` — Target is `unclaimed`, is the current `leader`, or `vehicle_id` missing when `is_copilot = true`.

---

### 6. `leave_group`

Voluntary exit from the Lobby while stopped (`FR-016`, `Q3`).
- If caller is `leader` and at least one other `claimed` non-copilot exists → promotes oldest by `joined_at ASC` atomically.
- If caller is `leader` and no other `claimed` non-copilot exists (including only Copilots left) → sets `groups.status = 'archived'`.

**Request**:
```json
{
  "action": "leave_group",
  "group_id": "<uuid>"
}
```

**Response (`200 OK`)**:
```json
{
  "group_status": "planning",
  "new_leader_id": "<profiles-uuid-or-null>",
  "archived": false
}
```
> `new_leader_id` is the promoted member's `profiles.id` (matching `groups.leader_id`), or `null` when the group is archived or a non-leader leaves.

**Errors**:
- `409 LEADER_CHANGE_BLOCKED_DRIVING` — Leaving while `status = 'driving'` is blocked from the Lobby.
- `422 VALIDATION_ERROR` — Group is `archived` or caller is not a `claimed` member.

---

### 7. Direct PostgREST Operations (Guarded by RLS + Triggers)

| Operation | Route | Auth / Guard |
|---|---|---|
| List user's groups | `GET /rest/v1/groups` | RLS `is_group_member(id)` |
| Get lobby members + vehicle summary | `POST /rest/v1/rpc/get_group_lobby_members` | `SECURITY DEFINER`, checks `is_group_member(p_group_id)` |
| Update `settings` or `budget_note` | `PATCH /rest/v1/groups?id=eq.{id}` | RLS `is_group_leader(id)` & `status <> 'archived'` |
| Pre-register `unclaimed` seat | `POST /rest/v1/group_members` | RLS `is_group_leader(group_id)`, `claim_status = 'unclaimed'`, `user_id IS NULL` |
| Delete `unclaimed` seat (`Q6`) | `DELETE /rest/v1/group_members?id=eq.{id}` | RLS `is_group_leader(group_id)` + `claim_status = 'unclaimed'` + trigger blocks if `driving` |

---

## Standard Error Codes

| Code | HTTP | Trigger |
|---|---|---|
| `UNAUTHORIZED` | `401` | Missing/invalid JWT |
| `FORBIDDEN_NOT_LEADER` | `403` | Non-leader attempts leader-only action |
| `LEADER_CHANGE_BLOCKED_DRIVING` | `409` | Role/leader/copilot change while `status = 'driving'` |
| `COPILOT_LIMIT_REACHED` | `409` | Second Copilot assigned to same `(group_id, vehicle_id)` |
| `VALIDATION_ERROR` | `422` | Invalid payload, invalid URL/UUID, `claimed → unclaimed`, budget > 60 chars |
