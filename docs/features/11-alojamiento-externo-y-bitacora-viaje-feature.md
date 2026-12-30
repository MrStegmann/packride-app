# FEAT-011: Alojamiento Externo y Bitácora de Viaje

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-011`
- **Slug:** `alojamiento-externo-y-bitacora-viaje`
- **Destino:** `docs/features/11-alojamiento-externo-y-bitacora-viaje-feature.md`
- **Ámbito:** MVP v1 — Exploración de alojamientos vía `In-App Browser` aislado (`P-08`), modal de fijación en mapa, finalización manual de viaje (`POST /functions/v1/trip-complete`) y bitácora (`trip_logs`)
- **Prioridad:** P1 (cierre del ciclo completo de viaje y cumplimiento de seguridad vial)

### Propósito

Permitir consultar alojamientos cercanos al destino en plataformas externas de forma segura (bloqueado en marcha para conductores, libre para Copiloto), fijar el alojamiento elegido al regresar y cerrar explícitamente el viaje desde el Lobby guardando la bitácora sin disolver el grupo.

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - Exploración de alojamientos por proximidad al destino (capa OSM de `FEAT-007`) y apertura en `P-08` ***In-App Browser*** usando **`expo-web-browser`** (Custom Tabs / `SFSafariViewController`), totalmente aislado de tokens y almacenamiento local de PackRide.
  - Bloqueo de apertura de `P-08` para conductores cuando `IS_DRIVING = true`; **libre en marcha para Copiloto** (`is_copilot = true`).
  - Modal `PinLodgingModal` al cerrar `P-08` preguntando si desea fijar el alojamiento en el mapa (y, si es `leader`, establecerlo opcionalmente como destino final del grupo).
  - Botón explícito *"Finalizar viaje"* en `P-04` (Lobby), ejecutable únicamente por `leader`, que invoca `POST /functions/v1/trip-complete` con `Idempotency-Key`.
  - Escritura de `trip_logs` en SQLite local (bitácora personal) y Supabase Postgres (histórico de grupo / respaldo), manteniendo el grupo unido para encadenar una nueva ruta (`completed -> planning`).
  - Encolado en `outbox` SQLite si no hay red al finalizar el viaje (`OPEN-02`).
- **Excluido de esta *feature* / No-Scope v1:**
  - Filtrado automático de alojamientos por valoración (`> 4.3 estrellas`) o tarifas en tiempo real (excluido explícitamente de v1 en PRD §3.2 #5 y §6, prevaleciendo sobre `SDD §7.5`).
  - Motor de reservas o pagos in-app (No-Scope v1).
  - Finalización automática del viaje al llegar a destino (`ADR-011` / `Q-02`).

### Contexto de negocio y técnico

PackRide no compite con plataformas de reserva ni asume riesgos de pagos en v1. El `In-App Browser` nativo del SO garantiza aislamiento frente a phishing o lectura de JWT. Finalizar el viaje manualmente desde el Lobby permite a los grupos hacer paradas en destino y encadenar nuevas rutas sin desintegrar la sala.

### Constitución y ADRs aplicables

- **Constitución:** `CONST-CTR-003`, `CONST-CTR-004`, `CONST-SEC-006`.
- **ADRs:** `ADR-011` (`Q-02`: fin de viaje manual en Lobby).

## Flujos, reglas de negocio y user stories

### Recorrido principal

1. En parado (o en marcha siendo Copiloto), el usuario toca un alojamiento OSM y abre la plataforma externa en `P-08` (`expo-web-browser`).
2. Al cerrar `P-08` y regresar a PackRide, aparece `PinLodgingModal` para fijar el alojamiento en el mapa (y como destino final si el usuario es `leader`).
3. Cuando el grupo concluye la ruta, el `leader` entra a `P-04` (Lobby) y pulsa *"Finalizar viaje"*.
4. La app ejecuta `POST /functions/v1/trip-complete` con `Idempotency-Key`, pasa `group_routes.status` de `driving` a `completed`, guarda `trip_logs` en SQLite/Postgres y mantiene el grupo unido para planificar otra ruta.

### Estados, transiciones y concurrencia

- **Alojamiento (`P-08`):** `InAppBrowserOpen` -> cierre -> `PinLodgingModal`. Bloqueado si conductor y `IS_DRIVING = true`.
- **Fin de viaje:** `TripActive` (`driving`) -> `CompletingTrip` -> `TripFinished (Lobby)` (`completed`).
- **Idempotencia:** `Idempotency-Key` (UUID v4) obligatorio en `POST /functions/v1/trip-complete` para evitar entradas duplicadas en `trip_logs` ante reintentos de red (`OPEN-01`).
- **Sin red al finalizar:** Guarda la bitácora en SQLite local y encola evento en `outbox` (`SyncEngine`) para sincronizar al reconectar.

### Reglas de negocio e invariantes

- El viaje finaliza únicamente de forma explícita por el `leader` desde el Lobby vía `trip-complete`, sin desintegrar el grupo (`CONST-CTR-004`).
- `expo-web-browser` (Custom Tabs / `SFSafariViewController`) no debe tener acceso a JWT, `expo-secure-store`, SQLite ni `MMKV` (`CONST-SEC-006`).
- `trip_logs` compartidos deben admitir anonimización (`user_id = NULL`, `display_name = 'Usuario eliminado'`) al ejecutar `account-delete` (`FEAT-002`).

### User stories trazables

- **US-13:** Exploración de alojamiento, reserva externa y registro en bitácora (`AC-13.1`, `AC-13.2`, `AC-13.3`).
- **US-04:** `AC-04.3` (Copiloto exento del bloqueo de `P-08` en marcha).

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

| Operación | Transporte / Ruta | Auth / Rol | Idempotencia | Notas |
| :--- | :--- | :--- | :--- | :--- |
| Finalizar Viaje | Edge Fn `POST /functions/v1/trip-complete` | JWT (`leader`) | Sí (`Idempotency-Key` UUID v4) | `driving -> completed`; escribe `trip_logs`; no disuelve el grupo. |

### DTOs, schemas y errores

- **Entidad `trip_logs`:** PK `id` (`uuid`), FK `group_id -> groups.id`, FK `user_id -> profiles.id` *(nullable en log estrictamente local o tras anonimización de `account-delete`)*. Almacenada en SQLite local + Supabase Postgres.
- **Errores:** `UNAUTHORIZED` (`401`), `FORBIDDEN_NOT_LEADER` (`403`), `INVALID_ROUTE_TRANSITION` (`409`), `VALIDATION_ERROR` (`422`).

### Dependencias upstream y downstream

- **Upstream:** `FEAT-002` (`SyncEngine`/`outbox`, anonimización `account-delete`), `FEAT-003` (Lobby `P-04`, rol `leader`/`is_copilot`), `FEAT-004` (`group_routes` en estado `driving`), `FEAT-005` (`IS_DRIVING`, km y estadísticas), `FEAT-007` (POIs `lodging`).
- **Downstream:** `FEAT-012` (purga `pg_cron` de salas `> 30 días` tras `completed`).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Bloqueo de `P-08` por rol y estado):**
  - **Dado** un viaje con `IS_DRIVING = true`,
  - **Cuando** un conductor intenta abrir `P-08` (*In-App Browser*),
  - **Entonces** la acción se bloquea (solo respuesta auditiva); si el usuario tiene `is_copilot = true`, `P-08` abre normalmente.
- **AC-02 (Aislamiento de `In-App Browser` y modal de fijación):**
  - **Dado** que el usuario abre un alojamiento externo en `expo-web-browser`,
  - **Cuando** cierra el navegador y vuelve a PackRide,
  - **Entonces** el navegador no tuvo acceso a tokens ni almacenamiento local, y aparece `PinLodgingModal` para fijar el punto en el mapa (y como destino final si es `leader`).
- **AC-03 (Finalización manual e idempotente del viaje):**
  - **Dado** un grupo con `group_routes.status = 'driving'`,
  - **Cuando** el `leader` pulsa *"Finalizar viaje"* en `P-04` (incluso con doble envío o reintento de red con el mismo `Idempotency-Key`),
  - **Entonces** se genera **1 única** entrada en `trip_logs`, `group_routes` pasa a `completed`, el grupo permanece unido y permite iniciar una nueva ruta.
- **AC-04 (Rechazo a no-líder):**
  - **Dado** un `member` o `copilot`,
  - **Cuando** invoca `POST /functions/v1/trip-complete`,
  - **Entonces** recibe `403 FORBIDDEN_NOT_LEADER`.

### Casos borde

- Fin de viaje sin cobertura móvil: bitácora persistida en SQLite local y evento encolado en `outbox` para sincronizar al reconectar.
- Llamada a `trip-complete` sobre una ruta que no está en `driving`: devuelve `409 INVALID_ROUTE_TRANSITION`.

### Definition of Done (DoD)

- [ ] Test de integración de `trip-complete` (`Deno Test` + `pgTAP`): idempotencia, `403 FORBIDDEN_NOT_LEADER`, `409 INVALID_ROUTE_TRANSITION` y persistencia sin disolver el grupo.
- [ ] Prueba manual/E2E de aislamiento de `expo-web-browser` y retorno a `PinLodgingModal`.
- [ ] `ESLint`, `tsc --noEmit` y revisión adicional de seguridad/backend por `supabase/functions/trip-complete`.

## Trazabilidad y preguntas abiertas

### Trazabilidad con fuentes de verdad

- `constitution.md` (`CONST-CTR-003`, `CONST-CTR-004`, `CONST-SEC-006`).
- `docs/contratos_de_datos_y_api_packride_v1.md` (`§1.1`, `§1.4.A`, `§3.1`–`§3.2`).
- `docs/matriz_de_flujos_y_estados_packride_v1_0.md` (`P-04`, `P-08`, `§2`, `OPEN-01`, `OPEN-02`).
- `docs/architecture_decision_records_adr_packride_v1.md` (`ADR-011`, `Q-02`).
- `docs/prd_y_alcance_mvp_packride.md` (`US-13`, `§3.2 #5`, `§6`).
- `docs/threat_model_y_requisitos_de_seguridad_y_privacidad_packride_v1.md` (`T-09`, `T-12`).

### Preguntas abiertas y supuestos bloqueantes

- `[TBD]` **Esquema DTO exacto de `trip_logs` y payload de request/response de `POST /functions/v1/trip-complete`**: las fuentes no detallan la lista completa de estadísticas guardadas (ej. `distance_m`, `duration_sec`, `avg_speed_kmh`, `fuel_used_l`, `started_at`, `ended_at`); definir en `/speckit-plan`.
- `[TBD]` **Lista de URLs/plataformas externas soportadas en `P-08`** para consulta de alojamientos y cómo se captura la coordenada/dirección exacta al regresar si la plataforma externa no expone metadatos de vuelta (selección manual en mapa vs deep link). Definir en `/speckit-plan`.
