# Quickstart Validation Guide: FEAT-002

**Feature**: `002-anonymous-auth-local-sync`  
**References**: [data-model.md](./data-model.md) · [contracts/auth-and-account-delete.md](./contracts/auth-and-account-delete.md) · [contracts/local-storage-and-sync.md](./contracts/local-storage-and-sync.md)

---

## Prerrequisitos

- Node.js `>= 20.19` y `pnpm@10.11.0`
- Deno `2.x`
- Supabase CLI `2.x` + Docker (para pruebas locales de migración, `pgTAP` y Edge Function)
- Opcional para smoke en dispositivo: Expo dev client / Maestro

## 1. Validación estática y pruebas unitarias (sin Docker)

```bash
pnpm lint
pnpm typecheck
pnpm test:coverage
```

**Resultado esperado**:
- `ESLint` y `tsc --noEmit` en verde en todo el monorepo.
- `Vitest` (`retry: 0`) en verde en `@packride/shared-types` (cobertura `>= 85%`) y en utilidades/stores de `apps/mobile` (`useAuthStore`, `SyncEngine`, `resolveLoginConflict`, `secureStorageAdapter`, `safeLogger`) con cobertura `>= 70%`.

## 2. Validación de migraciones SQL y RLS (`pgTAP`)

```bash
supabase start
supabase db reset
supabase test db
```

**Resultado esperado**:
- Migración `20261230010000_auth_profiles_local_sync.sql` aplicada limpiamente desde cero.
- `pgTAP` verifica:
  - RLS activa en `profiles`, `vehicles`, `trip_logs` y `account_deletion_requests`.
  - Denegación de acceso cruzado entre dos usuarios sintéticos (IDOR).
  - Índice único parcial que impide 2 vehículos `is_active = true` para el mismo `owner_id`.
  - `ON DELETE CASCADE` en `profiles`/`vehicles` y `ON DELETE SET NULL` en `trip_logs.user_id`.

## 3. Validación de Edge Function `account-delete` (`Deno Test`)

```bash
deno test --config supabase/deno.json --allow-none supabase/functions/_shared/
deno test --config supabase/deno.json --allow-env supabase/functions/account-delete/
```

**Resultado esperado**:
- Validación Zod de `AccountDeleteResponseSchema` y `ErrorResponseSchema` en verde.
- Respuesta `401 UNAUTHORIZED` sin JWT o con JWT inválido.
- Respuesta `422 VALIDATION_ERROR` ante `Idempotency-Key` malformada.
- Borrado idempotente (`200 OK`, `already_deleted: false` en el primer envío y `already_deleted: true` en el segundo envío con la misma `Idempotency-Key`).
- `trip_logs` compartidos quedan con `user_id = NULL` y `display_name = 'Usuario eliminado'`.
- `safeLogger` redacta `authorization`, `access_token`, `refresh_token`, `password` y `email` (`0` ocurrencias de secretos/PII).

## 4. Validación manual / E2E (`Maestro`) en iOS y Android

1. **Primer arranque online**: instalar limpio con red → verificar llegada directa a `P-01` sin login bloqueante; verificar sesión en `expo-secure-store` y ausencia de tokens en `MMKV`.
2. **Primer arranque offline (`LocalOnly`)**: instalar limpio en modo avión → verificar acceso a `P-01` y `P-02`, guardar vehículo (`owner_id = NULL`) → quitar modo avión → verificar `signInAnonymously()` y backfill de `owner_id` sin duplicación.
3. **Vinculación opcional**: desde `P-02` pulsar *"Crear cuenta"* → verificar mismo `uid` antes y después y encolado de respaldo `Local -> Nube`. Probar correo duplicado → sesión anónima intacta y error inline.
4. **Log In con conflicto**: tener vehículo/bitácora local → iniciar sesión en cuenta existente → verificar aparición obligatoria de `ConflictResolutionModal` con *Restaurar nube*, *Fusionar*, *Mantener local* y *Cancelar*. Probar credenciales erróneas → mensaje exacto de FR-011 y datos intactos.
5. **Cerrar sesión**: verificar limpieza local, preservación en nube y nueva sesión anónima limpia.
6. **Eliminar cuenta**:
   - En `LocalOnly`: limpieza directa sin llamar al servidor.
   - En remoto con fallo de red: sesión y datos locales intactos.
   - En remoto con `200 OK`: limpieza local confirmada y vuelta a sesión anónima limpia.
