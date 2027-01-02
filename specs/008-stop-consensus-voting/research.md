# Research & Technical Decisions: Consenso de Paradas y Votación Atómica

**Feature**: `008-stop-consensus-voting`  
**Date**: 2027-01-02  
**Status**: Complete (all `[TBD]` and `NEEDS CLARIFICATION` resolved)

---

## 1. Mecanismo de expiración de 10 segundos en servidor (`[TBD]` de `FEAT-008`)

- **Decision**: Estrategia híbrida de **3 capas autoritativas en servidor**:
  1. **RPC atómica `resolve_expired_stop_proposal(p_proposal_id)`**: bajo `FOR UPDATE` sobre la fila de `stop_proposals`, comprueba `status = 'pending' AND now() >= expires_at`, reevalúa consenso/voto del Líder y si no aplica cierra en `expired_approved` (`fuel`, `rest_area`) o `expired_rejected` (`restaurant`, `lodging`, `tourism`), insertando atómicamente el *waypoint* en `group_routes` si se aprueba.
  2. **Disparo activo en Edge Function (`EdgeRuntime.waitUntil`)**: tras crear una propuesta en `POST /functions/v1/stop-proposals`, la función programa un `setTimeout` no bloqueante de `10 000 ms` (ajustado al `expires_at` real devuelto por PostgreSQL) dentro de `EdgeRuntime.waitUntil(...)` que invoca `resolve_expired_stop_proposal(proposal_id)` con `service_role`. En el caso nominal esto cierra la propuesta en ~10.0–10.3 s sin *polling* ni intervención del cliente.
  3. **Evaluación perezosa (*lazy*) + red de seguridad**:
     - Las RPC `create_stop_proposal` y `cast_stop_vote` resuelven primero cualquier propuesta vencida de esa ruta antes de operar.
     - Un job `pg_cron` (`* * * * *`, solo si `pg_cron` está habilitado) ejecuta `expire_due_stop_proposals()` como red de seguridad ante reinicios de *isolate* de Edge Functions.
     - Además, `POST /functions/v1/stop-proposals` admite una petición idempotente `{ action: "resolve_expired", proposal_id }` que los clientes pueden disparar como *nudge* seguro si aún ven `pending` pasado `expires_at` — el servidor **siempre** valida `now() >= expires_at` con reloj PostgreSQL.
- **Rationale**: Garantiza precisión sub-segundo en la ventana de `10 s` (SC-005 / SC-006 `< 2 s` de propagación), resiste reinicios efímeros de Deno isolates y cumple estrictamente `CONST-ARCH-005` (el cliente nunca calcula ni decide el cierre ni el quórum).
- **Alternatives considered**:
  - *Solo `pg_cron`*: Descartado porque la granularidad mínima estándar de `pg_cron` es 1 minuto, incumpliendo la ventana de `10 s`.
  - *Worker externo / cola Redis*: Descartado por introducir infraestructura adicional innecesaria para MVP v1 y violar la simplicidad serverless de Supabase.
  - *Cierre iniciado con veredicto desde el cliente*: Prohibido explícitamente por `CONST-ARCH-005`.

---

## 2. Alineación de clave de idempotencia (`[TBD]` de `FEAT-008`)

- **Decision**: La cabecera HTTP **`Idempotency-Key` (UUID v4)** es obligatoria en `POST /functions/v1/stop-proposals` y se persiste en la columna SQL `public.stop_proposals.idempotency_key uuid not null unique`. El índice único garantiza idempotencia a nivel de motor PostgreSQL; si el mismo usuario reenvía la misma clave para la misma ruta, la RPC devuelve `200 OK` con la propuesta existente y `replayed: true`. Si otro usuario o ruta intenta reutilizar una clave ajena, se devuelve `422` (`VALIDATION_ERROR` / conflicto de clave de idempotencia).
- **Rationale**: Cumple la precedencia constitucional (`Contrato v1.1 §3.1 / GAP-03` y `CONST-CTR-003` prevalecen sobre la mención a `client_proposal_id` en `Matriz v1.1`). Reutilizar el nombre `idempotency_key` en SQL evita mapeos confusos.
- **Alternatives considered**:
  - *Usar `client_proposal_id` en JSON body*: Descartado por contradecir `CONST-CTR-003` y el contrato HTTP estándar con cabecera `Idempotency-Key`.

---

## 3. Deduplicación de 60 s y única votación pendiente por ruta

- **Decision**: Se serializan las creaciones de propuesta por ruta mediante `SELECT ... FROM public.group_routes WHERE id = p_route_id FOR UPDATE` dentro de `create_stop_proposal`. Sobre ese lock:
  1. Se comprueba *replay* por `idempotency_key`.
  2. Se resuelve perezosamente cualquier propuesta `pending` cuyo `expires_at <= now()`.
  3. Se verifica que no exista otra propuesta `pending` en esa ruta (respaldado por el índice único parcial `stop_proposals_one_pending_per_route_idx ON public.stop_proposals (route_id) WHERE status = 'pending'`).
  4. Se verifica la ventana de enfriamiento de `60 s` desde `created_at` para `(route_id, poi_id)` — **independientemente de si la propuesta anterior ya se cerró**.
- **Rationale**: PostgreSQL prohíbe predicados no inmutables (`now()`) en índices únicos parciales. Combinar el lock de fila en `group_routes` + el índice único parcial para `pending` + el índice compuesto `(route_id, poi_id, created_at desc)` para la consulta de `60 s` garantiza integridad 100% atómica ante concurrencia sin bloqueos de tabla completa.
- **Alternatives considered**:
  - *Trigger sin lock sobre `group_routes`*: Vulnerable a condiciones de carrera cuando dos transacciones insertan simultáneamente `pending` para paradas distintas o la misma parada en <60 s.
  - *Bucket de tiempo redondeado en índice único (`floor(epoch/60)`)*: Descartado porque permite dos propuestas separadas por 1 s cuando cruzan un límite de minuto (ej. `:59` y `:00`).

---

## 4. Aritmética exacta del quórum (`>= 75%`) y regla arbitral del Líder

- **Decision**: El denominador `eligible_voters_count` se fija como instantánea al crear la propuesta:
  ```sql
  SELECT count(*)::integer
  FROM public.group_members
  WHERE group_id = p_group_id
    AND claim_status = 'claimed'
    AND is_copilot = false
  ```
  Toda comparación de quórum usa **aritmética entera exacta** para evitar errores de punto flotante:
  - Consenso `yes`: `yes_count * 4 >= eligible_voters_count * 3`
  - Consenso `no`: `no_count * 4 >= eligible_voters_count * 3`
  - Si `eligible_voters_count = 0`, se rechaza la creación con `422 VALIDATION_ERROR`.
  - Si el Líder ya votó y **no** hay consenso `>= 75%`:
    - Si aún es matemáticamente posible que alguno de los dos sentidos alcance `>= 75%` con los votos pendientes (`(yes_count + remaining) * 4 >= N * 3` o `(no_count + remaining) * 4 >= N * 3`), la votación permanece `pending` hasta que se alcance consenso, deje de ser posible o expire `expires_at`.
    - En caso contrario (o si `remaining = 0`), la propuesta se cierra de inmediato en el sentido del voto del Líder (`approved` / `rejected`).
- **Rationale**: Garantiza `SC-004` (el consenso `>= 75%` siempre prevalece sobre el Líder), evita divisiones por cero y evita redondeos imprecisos.

---

## 5. Inserción atómica del *waypoint* y recálculo desacoplado de la ruta

- **Decision**:
  - En la **misma transacción PostgreSQL** que cierra `stop_proposals` en `approved` o `expired_approved`, la RPC inserta el nuevo `RouteWaypointDTO` en `public.group_routes.waypoints` (solo si no existe ya un *waypoint* con el mismo `id = poi_id`), ordenado de forma ascendente por `exit_s_m` y renumerando `order` de `1..N`. Como `group_routes.destination` vive en una columna separada, todo *waypoint* queda siempre antes del destino final.
  - El recálculo de `polyline`, `distance_m` y `eta_sec` **nunca** se ejecuta dentro de la transacción de base de datos (para no mantener locks mientras hay I/O HTTP externo). Se ejecuta inmediatamente después del commit desde la Edge Function invocando un módulo interno de *routing* (`service_role` + RPC `apply_recalculated_group_route` que solo actualiza trazado si el grupo no está `completed`).
  - Si el recálculo falla (`502`/`504`/error temporal), la propuesta permanece cerrada (`approved` / `expired_approved`), el *waypoint* permanece persistido en `group_routes.waypoints`, el trazado vigente (`polyline`, `distance_m`, `eta_sec`) queda intacto y `recalc_status` pasa a `'failed'`. El cliente muestra exactamente *"No se pudo recalcular la ruta. Manteniendo ruta actual."* y permite reintentar únicamente el recálculo vía `POST /functions/v1/stop-proposals` con `{ action: "retry_recalc", proposal_id }` (sin volver a votar ni requerir que el Líder esté conectado).
- **Rationale**: Cumple `FR-013`, `FR-014`, `CONST-ARCH-005`, `CONST-CTR-005` y `CONST-SEC-002` (mantiene RLS estricta en `group_routes` sin abrir `UPDATE` a miembros no-líder).
- **Alternatives considered**:
  - *Recálculo en cliente móvil usando `routing-proxy` + `UPDATE group_routes`*: Fallaría por RLS (`group_routes_update_leader`) cuando quien aprueba o dispara el reintento no es el Líder.

---

## 6. Reutilización de infraestructura de *rate limiting* (`3 req/min` por `uid`)

- **Decision**: Extender el `CHECK constraint` de `public.proxy_rate_limits.endpoint` y la RPC `public.check_and_increment_proxy_rate_limit` con el valor `'stop_proposals'`, reutilizando la misma tabla y job `pg_cron` de limpieza ya existentes desde `FEAT-004` / `FEAT-007`.
- **Rationale**: Cero duplicación de tablas o lógica de ventana deslizante por minuto; consistencia de respuesta `429 RATE_LIMITED` con cabecera `Retry-After`.

---

## 7. Mapeo de errores y códigos HTTP

- Reutiliza los códigos existentes en `@packride/shared-types/src/errors.ts`:
  - `401 UNAUTHORIZED` — sin JWT válido
  - `403 FORBIDDEN_COPILOT_VOTE` — intento de voto por miembro `is_copilot = true`
  - `403 FORBIDDEN_NOT_LEADER` — reservado para falta de membresía/autorización en grupo (o mensaje específico de no-miembro)
  - `409 PROPOSAL_ALREADY_CLOSED` — voto tardío sobre propuesta en estado terminal
  - `409 INVALID_ROUTE_TRANSITION` — ya existe votación `pending` para otra parada en la misma ruta, o ruta no activa (`completed`), o enfriamiento de `60 s` activo para `(route_id, poi_id)`
  - `422 VALIDATION_ERROR` — payload Zod inválido, cabecera `Idempotency-Key` ausente o no UUID v4, grupo sin votantes elegibles
  - `429 RATE_LIMITED` — más de `3` propuestas por minuto por `uid`
- **Rationale**: No introduce códigos de error incompatibles con el catálogo constitucional (`CONST-CTR-002`).
