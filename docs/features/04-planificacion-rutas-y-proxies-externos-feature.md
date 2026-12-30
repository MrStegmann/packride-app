# FEAT-004: Planificación de Rutas y Proxies Externos

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-004`
- **Slug:** `planificacion-rutas-y-proxies-externos`
- **Destino:** `docs/features/04-planificacion-rutas-y-proxies-externos-feature.md`
- **Ámbito:** MVP v1 — Vista de Mapa en Modo Planificación (`P-05`), `group_routes`, proxies Edge (`routing-proxy`, `geocoding-proxy`), MapLibre GL Native (OpenFreeMap / fallback MapTiler) y descarga offline del corredor (`± 2 km`)
- **Prioridad:** P0 (habilita la ruta sincronizada y el inicio del viaje)

### Propósito

Permitir únicamente al Líder planificar el destino, las exclusiones de vía y los *waypoints* antes de arrancar, aislando todo el tráfico externo de routing/geocoding detrás de Edge Functions con caché TTL, validación Zod y *rate limiting*, y preparando la caché offline de teselas vectoriales al iniciar la marcha.

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - `P-05` Vista de Mapa en Modo Planificación con buscador de autocompletado (`geocoding-proxy` -> Photon) y pulsación larga en mapa.
  - Opciones de vía (desactivadas por defecto): `avoid_tolls`, `avoid_highways`, `avoid_expressways`.
  - Gestión de *waypoints* intermedios y previsualización de polilínea, distancia total (`distance_m`) y ETA (`eta_sec`).
  - Edge Function `POST /functions/v1/routing-proxy` hacia **Valhalla** con *fallback* automático a **OSRM** ante timeout (`> 4 s`) o `5xx`, caché TTL **`15 min`** y *rate limit* **`10 req/min`** por `uid`.
  - Edge Function `GET /functions/v1/geocoding-proxy?q=...` hacia **Photon**, caché TTL **`15 min`**, *debounce* `300 ms` en cliente, `limit <= 10` y *rate limit* **`20 req/min`** por `uid`.
  - Renderizado base con **MapLibre GL Native** y teselas vectoriales **OpenFreeMap** (*fallback* MapTiler *free tier* sin exponer secretos en `apps/mobile`).
  - Transición `planning -> driving` al pulsar *"Iniciar viaje"*: sincroniza `group_routes` vía Postgres Changes y descarga teselas offline del corredor (`± 2 km`).
- **Excluido de esta *feature* / No-Scope v1:**
  - Rutas *"Curvy Roads"* e importación/exportación GPX avanzada (v2).
  - Llamadas directas desde `apps/mobile` a Valhalla, OSRM o Photon (prohibido por `CONST-CTR-005`).
  - Empaquetar `EXPO_PUBLIC_MAPTILER_API_KEY` u otra clave secreta de terceros en `apps/mobile` (prohibido por `CONST-SEC-003` / `GOV-01`).
  - Self-hosting de Valhalla/Photon/PMTiles (v2).

### Contexto de negocio y técnico

La app mantiene coste €0 en v1 usando APIs públicas y OpenFreeMap. Los proxies Edge protegen las cuotas gratuitas mediante caché compartida por grupo y saneamiento Zod, evitando además exponer la IP del usuario móvil a terceros. La edición de `group_routes` está reservada estrictamente al `leader` por RLS.

### Constitución y ADRs aplicables

- **Constitución:** `CONST-ARCH-004`, `CONST-CTR-001`, `CONST-CTR-002`, `CONST-CTR-004`, `CONST-CTR-005`, `CONST-SEC-002`, `CONST-SEC-003`, `CONST-SEC-004`, `CONST-QA-004`.
- **ADRs:** `ADR-006` (RLS en `group_routes`), `ADR-009` (MapLibre + OpenFreeMap / fallback MapTiler), `ADR-010` (Proxies Edge Valhalla/OSRM/Photon con caché TTL).

## Flujos, reglas de negocio y user stories

### Recorrido principal

1. El usuario abre el mapa (`P-05`) desde el Lobby (`P-04`).
2. Si es el Líder, busca destino por autocompletado (`geocoding-proxy`) o pulsación larga, ajusta exclusiones (`avoid_*`) y añade/reordena *waypoints*.
3. `routing-proxy` calcula la ruta con Valhalla (o fallback OSRM), la cachea `15 min` y devuelve polilínea (`polyline6`), distancia y ETA.
4. El Líder guarda/actualiza `group_routes` en estado `planning`. El resto de miembros ve la ruta sincronizada en solo lectura.
5. Cuando el Líder pulsa *"Iniciar viaje"*, `group_routes` pasa a `driving`, se sincroniza vía Postgres Changes, arranca `LocationService` (`FEAT-005`) y MapLibre descarga en segundo plano las teselas vectoriales del corredor (`± 2 km`).

### Estados, transiciones y concurrencia

- **Máquina de estados `trip_status` (`group_routes`):**
  - `∅ -> planning`: El Líder crea/selecciona destino y opciones de vía.
  - `planning -> driving`: El Líder pulsa *"Iniciar viaje"*.
  - `driving -> completed`: Gestionado exclusivamente por `trip-complete` desde el Lobby (`FEAT-011`).
  - `completed -> planning`: Nueva instancia de `group_routes` dentro del mismo grupo.
- **Transiciones inválidas:** `driving -> planning`, `completed -> driving` o cualquier transición iniciada por un rol distinto a `leader` (`409 INVALID_ROUTE_TRANSITION` / `403 FORBIDDEN_NOT_LEADER`).

### Reglas de negocio e invariantes

- Solo `leader` puede ejecutar `UPDATE` en `group_routes` (reforzado por RLS). Ni `member` ni `copilot` pueden editar ni aprobar unilateralmente la ruta.
- Las 3 exclusiones (`avoid_tolls`, `avoid_highways`, `avoid_expressways`) inician siempre en `false`.
- Prohibido registrar el texto libre `q` de `geocoding-proxy` en logs (`CONST-SEC-004`).
- En cumplimiento de `CONST-SEC-003` / `GOV-01`, cualquier clave de *fallback* de MapTiler reside exclusivamente en Secrets de Supabase y nunca en el bundle móvil.
- Ante fallo simultáneo de Valhalla y OSRM, devolver `502 UPSTREAM_ROUTING_ERROR`.

### User stories trazables

- **US-05:** Planificación pre-viaje sincronizada e inicio de ruta (`AC-05.1`, `AC-05.2`).

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

| Operación | Transporte / Ruta | Auth / Rol | Idempotencia | Notas |
| :--- | :--- | :--- | :--- | :--- |
| Planificar / Iniciar Ruta | PostgREST `/rest/v1/group_routes` + RLS | JWT (`leader`) | Sí | `UPDATE` exclusivo `leader`. |
| Calcular Ruta / Detour Check | Edge Fn `POST /functions/v1/routing-proxy` | JWT | Sí (cacheable) | Valhalla + fallback OSRM; caché `15 min`; `10 req/min`. |
| Autocompletar / Geocoding | Edge Fn `GET /functions/v1/geocoding-proxy?q=...` | JWT | Sí (cacheable) | Photon; `q`, `lat`, `lng`, `limit <= 10`; caché `15 min`; `20 req/min`. |
| Sincronización de ruta | Realtime Postgres Changes (`group_routes`) | JWT miembro (RLS) | — | Filtro `group_id=eq.{id}`. |

### DTOs, schemas y errores

- **`GroupRouteDTO` (`@packride/shared-types`):**

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "group_id": "660e8400-e29b-41d4-a716-446655440001",
  "status": "planning",
  "options": {
    "avoid_tolls": false,
    "avoid_highways": false,
    "avoid_expressways": false
  },
  "origin": { "lat": 36.5417, "lng": -4.6247, "label": "Fuengirola" },
  "destination": { "lat": 36.7213, "lng": -4.4214, "label": "Málaga" },
  "waypoints": [
    {
      "id": "wp-1",
      "order": 1,
      "lat": 36.6201,
      "lng": -4.5022,
      "label": "Área de Servicio",
      "category": "rest_area",
      "exit_s_m": 18450
    }
  ],
  "polyline": "encoded_polyline6_string",
  "distance_m": 32400,
  "eta_sec": 1920,
  "updated_by": "770e8400-e29b-41d4-a716-446655440002",
  "updated_at": "2026-12-30T12:00:00Z"
}
```

- **Errores:** `UNAUTHORIZED` (`401`), `FORBIDDEN_NOT_LEADER` (`403`), `INVALID_ROUTE_TRANSITION` (`409`), `VALIDATION_ERROR` (`422`), `UPSTREAM_ROUTING_ERROR` (`502`), `UPSTREAM_TIMEOUT` (`504`), HTTP `429` (*rate limit*).

### Dependencias upstream y downstream

- **Upstream:** `FEAT-001` (contratos/Zod), `FEAT-002` (JWT), `FEAT-003` (grupo activo y rol `leader`).
- **Downstream:** `FEAT-005` (polilínea activa y caché offline en conducción), `FEAT-007` (corredor de POIs y `Detour Check`), `FEAT-008` (inserción atómica de *waypoints*), `FEAT-011` (transición `driving -> completed`).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Autoridad exclusiva de edición):**
  - **Dado** un grupo en `P-05` con un `member` o `copilot` y un `leader`,
  - **Cuando** un `member` o `copilot` intenta ejecutar `UPDATE` sobre `group_routes`,
  - **Entonces** la UI no habilita edición y el backend rechaza la petición con `403 FORBIDDEN_NOT_LEADER`.
- **AC-02 (Fallback Valhalla -> OSRM y error dual):**
  - **Dado** una petición válida a `POST /functions/v1/routing-proxy`,
  - **Cuando** Valhalla responde `5xx` o supera `4 s`,
  - **Entonces** conmuta automáticamente a OSRM; si ambos fallan, devuelve `502 UPSTREAM_ROUTING_ERROR`.
- **AC-03 (Caché TTL y *rate limit*):**
  - **Dado** llamadas repetidas a `geocoding-proxy` o `routing-proxy` dentro de `15 min`,
  - **Cuando** se supera `20 req/min` (geocoding) o `10 req/min` (routing) por `uid`,
  - **Entonces** las peticiones previas usan caché TTL y el exceso devuelve HTTP `429`.
- **AC-04 (Inicio de viaje y descarga offline del corredor):**
  - **Dado** una ruta en `planning`,
  - **Cuando** el Líder pulsa *"Iniciar viaje"*,
  - **Entonces** el estado pasa a `driving`, se propaga a todos los clientes y se inicia la descarga en segundo plano de las teselas vectoriales (`± 2 km`).

### Casos borde

- Intento de transición `driving -> planning` o `completed -> driving`: rechazado con `409 INVALID_ROUTE_TRANSITION`.
- Timeout en Photon (`geocoding-proxy`): devuelve `504 UPSTREAM_TIMEOUT` sin bloquear la pantalla.
- Caída de `OpenFreeMap`: el cliente conmuta al *fallback* de MapTiler sin bloquear el arranque del mapa mientras el principal responda.
- `q` vacío o `limit > 10` en `geocoding-proxy`: rechazado con `422 VALIDATION_ERROR`.

### Definition of Done (DoD)

- [ ] Tests `Deno Test` de `routing-proxy` y `geocoding-proxy` con *mocks* deterministas TB-3 (caché `15 min`, fallback OSRM, `429`, `422`, `502`, `504`) y cero logs de `q`.
- [ ] Suite `pgTAP`/RLS verificando `UPDATE` exclusivo de `leader` en `group_routes` y transiciones inválidas (`409`).
- [ ] Validación de conformidad Zod para `GroupRouteDTO` en `Vitest`.
- [ ] Revisión estática verificando cero llamadas directas a Valhalla/OSRM/Photon y cero claves secretas de MapTiler en `apps/mobile`.
- [ ] `ESLint`, `tsc --noEmit` y revisión adicional de seguridad/backend por `supabase/functions/` y migraciones.

## Trazabilidad y preguntas abiertas

### Trazabilidad con fuentes de verdad

- `constitution.md` (`CONST-CTR-005`, `CONST-SEC-002`, `CONST-SEC-003`, `CONST-SEC-004`, `GOV-01`).
- `docs/contratos_de_datos_y_api_packride_v1.md` (`§1.4.A`, `§2.2`, `§3.1`–`§3.2`).
- `docs/matriz_de_flujos_y_estados_packride_v1_0.md` (`P-05`, `§2`).
- `docs/architecture_decision_records_adr_packride_v1.md` (`ADR-009`, `ADR-010`, `Q-03`).
- `docs/prd_y_alcance_mvp_packride.md` (`US-05`).
- `docs/runbook_plan_de_despliegue_y_observabilidad_packride_v1_1.md` (`§Configuración` — conflicto con `GOV-01` anotado).

### Preguntas abiertas y supuestos bloqueantes

- `[TBD]` **Alineación del *fallback* de MapTiler con `GOV-01` / `CONST-SEC-003`**: el `Runbook v1.1` todavía referencia `EXPO_PUBLIC_MAPTILER_API_KEY` en `apps/mobile`, pero `constitution.md` (`GOV-01`) prohíbe claves de terceros en el bundle móvil y ordena resolver el *fallback* vía Secrets de Supabase / proxy Edge. Bloqueante para `/speckit-plan`: diseñar cómo sirve el proxy Edge las teselas/estilo *fallback* de MapTiler (y actualizar el Runbook).
- `[TBD]` **Esquema exacto de entrada/salida JSON de `routing-proxy` y `geocoding-proxy`**: el contrato no publica ejemplos completos de request/response para estos endpoints; definir en `/speckit-plan`.
- `[TBD]` **Rango de niveles de zoom (`minZoom` / `maxZoom`)** para la descarga offline del corredor `± 2 km` en MapLibre: no está especificado en `docs/`.
- `[SUPUESTO]` **Mecanismo de almacenamiento de *rate limiting*** (`20/10 req/min`): tabla ligera en Postgres vs memoria de isolate Edge; confirmar en `/speckit-plan` sin introducir Redis (coste €0).
