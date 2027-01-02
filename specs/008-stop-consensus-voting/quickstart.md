# Quickstart Validation Guide: Consenso de Paradas y Votación Atómica

**Feature**: `008-stop-consensus-voting`  
**References**: [data-model.md](./data-model.md) · [contracts/edge-functions.md](./contracts/edge-functions.md) · [research.md](./research.md)

---

## 1. Prerequisites

- Node.js / `pnpm` según `.nvmrc` y workspace instalado (`pnpm install`).
- Deno instalado para pruebas de Edge Functions (`deno test`).
- Supabase CLI disponible (para aplicar migraciones locales y ejecutar `pgTAP`).

---

## 2. Static & Unit Verification Commands

```powershell
# Typecheck + tests de contratos Zod en @packride/shared-types
pnpm --filter @packride/shared-types test
pnpm --filter @packride/shared-types typecheck

# Tests de Deno para las Edge Functions stop-proposals y stop-votes (con mocks TB-3)
deno test --allow-env supabase/functions/stop-proposals/ supabase/functions/stop-votes/

# Tests unitarios del store/cliente móvil de consenso
pnpm --filter @packride/mobile test
```

---

## 3. Database / RLS Verification (Supabase Local)

```powershell
# Levantar instancia local efímera y aplicar migraciones desde cero
supabase db reset

# Ejecutar tests pgTAP (incluye 006_stop_consensus_rls.test.sql)
supabase test db
```

---

## 4. End-to-End Validation Scenarios

| # | Scenario | Action | Expected Outcome |
| :---: | :--- | :--- | :--- |
| 1 | **Propuesta idempotente (SC-001)** | Enviar dos `POST /functions/v1/stop-proposals` con la misma `Idempotency-Key` (y otro caso con mismo `(route_id, poi_id)` en `< 60 s`, incluso tras cerrar la primera). | 1ª: `201`. Replay de misma clave: `200 replayed: true`. Mismo `(route_id, poi_id)` en `< 60 s`: `409 INVALID_ROUTE_TRANSITION`. |
| 2 | **Una sola votación pendiente por ruta** | Con propuesta A `pending`, proponer parada B en la misma ruta. | `409 INVALID_ROUTE_TRANSITION` sin alterar A. |
| 3 | **Rate limit 3 req/min** | Enviar 4 propuestas válidas distintas en `< 60 s` con el mismo `uid`. | La 4ª devuelve `429 RATE_LIMITED` con cabecera `Retry-After`. |
| 4 | **Exclusión de Copiloto y `unclaimed` (SC-002)** | Grupo con 3 conductores `claimed`, 1 `unclaimed` y 1 Copiloto. Copiloto invoca `POST /functions/v1/stop-votes`. | `403 FORBIDDEN_COPILOT_VOTE`; `eligible_voters_count = 3`. |
| 5 | **Consenso `>= 75%` prevalece sobre el Líder (SC-004)** | Grupo de 4 conductores `claimed`: 3 votan `yes` y Líder vota `no`. | Estado final `approved`; *waypoint* insertado 1 sola vez en orden ascendente por `exit_s_m`. |
| 6 | **Expiración por categoría (`Q-01`, SC-005)** | Crear propuesta `fuel` y dejar vencer `10 s` sin consenso ni voto del Líder; repetir con `restaurant`. | `fuel` -> `expired_approved` con *waypoint*; `restaurant` -> `expired_rejected` sin cambios en ruta. |
| 7 | **Voto tardío y concurrencia al segundo 9.9 (SC-002, SC-003)** | Enviar voto tras cierre o múltiples votos simultáneos al expirar. | Un único estado terminal coherente; *waypoint* insertado máx. 1 vez; votos tardíos reciben `409 PROPOSAL_ALREADY_CLOSED`. |
| 8 | **Fallo de recálculo de ruta (SC-007)** | Mockear `502` del proveedor de routing al aprobarse una propuesta. | Propuesta permanece `approved`, *waypoint* persistido, `polyline` previa intacta, `recalc_status = 'failed'`, mensaje *"No se pudo recalcular la ruta. Manteniendo ruta actual."*; `retry_recalc` solo recalcula la ruta sin reabrir votación. |
