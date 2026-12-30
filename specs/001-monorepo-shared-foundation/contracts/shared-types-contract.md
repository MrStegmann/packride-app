# Contract: `@packride/shared-types` Public Interface (FEAT-001)

**Package**: `@packride/shared-types`  
**Source of Truth**: `packages/shared-types/src/index.ts`  
**Consumers**: `apps/mobile` (via Metro + pnpm workspace), `supabase/functions` (via `supabase/deno.json` import map), test suites (`Vitest` & `Deno Test`).

---

## 1. Exported Conventions & Helpers

- `UuidV4Schema: z.ZodString` — Validates strict RFC 4122 UUID v4 strings.
- `type UuidV4 = z.infer<typeof UuidV4Schema>`
- `IsoUtcTimestampSchema: z.ZodString` — Validates ISO-8601 UTC timestamps (`Z` or `+00:00`).
- `type IsoUtcTimestamp = z.infer<typeof IsoUtcTimestampSchema>`

## 2. Exported Error Contract

- `ERROR_HTTP_STATUS: Readonly<Record<ErrorCode, ErrorHttpStatus>>`
  - `UNAUTHORIZED: 401`
  - `FORBIDDEN_NOT_LEADER: 403`
  - `FORBIDDEN_COPILOT_VOTE: 403`
  - `LEADER_CHANGE_BLOCKED_DRIVING: 409`
  - `PROPOSAL_ALREADY_CLOSED: 409`
  - `INVALID_ROUTE_TRANSITION: 409`
  - `VALIDATION_ERROR: 422`
  - `GEO_OUT_OF_COVERAGE: 422`
  - `UPSTREAM_ROUTING_ERROR: 502`
  - `UPSTREAM_TIMEOUT: 504`
- `ErrorCodeSchema` — `z.enum([...10 codes...])`
- `type ErrorCode`
- `type ErrorHttpStatus = 401 | 403 | 409 | 422 | 502 | 504`
- `ErrorResponseSchema` — Validates `{ error: { code: ErrorCode, message: string (min 1), details: Record<string, unknown> } }`
- `type ErrorResponse`
- `createErrorResponse(code: ErrorCode, message: string, details?: Record<string, unknown>): ErrorResponse`
- `getErrorHttpStatus(code: ErrorCode): ErrorHttpStatus`

## 3. Exported Domain Enums & Palette

- `PoiCategorySchema` / `type PoiCategory`
- `MemberRoleSchema` / `type MemberRole`
- `ClaimStatusSchema` / `type ClaimStatus`
- `FuelTypeSchema` / `type FuelType`
- `MARKER_COLOR_PALETTE` (readonly map `color_1`..`color_9` → hex strings)
- `MarkerColorIdSchema` / `type MarkerColorId`
- `MarkerColorHexSchema` / `type MarkerColorHex`
- `Top3LayoutSchema` / `type Top3Layout`
- `TripStatusSchema` / `type TripStatus`
- `ProposalStatusSchema` / `type ProposalStatus`
- `VoteValueSchema` / `type VoteValue`
- `VoiceIntentSchema` / `type VoiceIntent`

## 4. Compatibility Guarantees

- **Zero platform dependencies**: No imports from `react-native`, `expo-*`, `node:*`, `@supabase/supabase-js`, or `Deno` globals.
- **Dual runtime compatibility**: All internal relative imports inside `packages/shared-types/src/` use explicit `.ts` extensions so Deno can load source files directly without transpilation, while Metro, Vitest, and `tsc --noEmit` (`moduleResolution: "bundler"`, `allowImportingTsExtensions: true`) consume the exact same source files.
- **Breaking-change rule**: Any breaking change to exported schemas or enums MUST update all associated test fixtures and mocks in the same PR (`CONST-CTR-001`, `FR-010`).

## 5. Skeleton Package Contracts (`packages/*`)

Each skeleton package exposes a minimal root export (e.g. `PACKAGE_NAME` constant or empty typed marker) and a smoke test:
- `@packride/geo-core` (`packages/geo-core/src/index.ts`)
- `@packride/voice-intents` (`packages/voice-intents/src/index.ts`)
- `@packride/vehicle-catalog` (`packages/vehicle-catalog/src/index.ts`)
