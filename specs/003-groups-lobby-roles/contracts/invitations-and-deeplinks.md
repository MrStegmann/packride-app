# Contract: Invitations, QR Codes & Deep Links

**Feature Branch**: `003-groups-lobby-roles` | **Date**: 2026-12-30

---

## Official Invitation URL Formats (`Q1`, `FR-005`)

1. **Custom Scheme**: `packride://join/{group_id}`
2. **Universal / App Link**: `https://packride.app/join/{group_id}`

Where `{group_id}` MUST be a valid **UUID v4** (`UuidV4Schema`).

---

## Strict Validation Rules (`parseGroupInviteUrl` in `@packride/shared-types`)

Accepted:
- Exact scheme `packride:` with host `join` and pathname `/{uuid-v4}` (no extra path segments).
- Exact scheme `https:` with host `packride.app` and pathname `/join/{uuid-v4}` (case-insensitive hostname, exact path).

Rejected (returns `{ ok: false, code: 'VALIDATION_ERROR' }`):
- Any other scheme (`http:`, `javascript:`, `exp:`, etc.).
- Any other host (`evil.com`, `packride.app.evil.com`, subdomains).
- Missing or non-UUID-v4 `group_id`.
- Extra path segments (`/join/{uuid}/extra`).

---

## Flow Guarantees (`CONST-SEC-006`, `FR-005`, `FR-006`, `FR-008`)

1. Opening a QR code or deep link **never** writes to `group_members` or starts GPS/telemetry automatically.
2. Client calls `parseGroupInviteUrl(rawUrl)`; if invalid, displays an understandable error message and aborts.
3. If the app cold-starts before the anonymous session (`FEAT-002`) is ready, the client buffers the parsed `group_id` until `useAuthStore` holds a valid JWT, avoiding a premature `401 UNAUTHORIZED`.
4. Client calls `preview_invitation` for `group_id`.
5. If `is_already_member === true`, client navigates **directly to the Lobby** without showing the join confirmation modal (`Q5`).
6. Otherwise, client displays the **explicit confirmation dialog** showing:
   - Group name (`name`)
   - Leader display name (`leader_display_name`)
   - Choice to enter an alias as a new member **or** claim an existing `unclaimed` seat.
7. Canceling closes the dialog with zero mutations and zero telemetry.
8. If camera permission is denied in `QrScannerScreen`, the user sees a banner with a button calling `Linking.openSettings()` and retains full access to join via deep link / shared invitation (`FR-008`).
