# Contratos de Datos y API — PackRide (v1)

**Versión:** 1.1  
**Estado:** Aprobado para implementación (Contrato Cliente ↔ Backend)  
**Fuentes de verdad y precedencia:** `ADR` (decisiones técnicas/transporte) > `PRD v1.0` (alcance v1 y reglas de negocio) > `Documento de Diseño v1.7` (detalles complementarios).  
**Paquete compartido de referencia:** `@packride/shared-types` (TypeScript + esquemas Zod).

---

## 1. Entidades, Relaciones y Máquina de Estados

### 1.1. Entidades Principales y Claves

| Entidad | Almacenamiento | Clave Primaria (PK) | Claves Foráneas (FK) | Descripción / Alcance v1 |
| :--- | :--- | :--- | :--- | :--- |
| **`profiles`** | Supabase Postgres (+ caché SQLite) | `id` (`uuid`, ref `auth.users.id`) | — | Perfil de usuario (anónimo o vinculado a email/password). |
| **`vehicles`** | SQLite local *(fuente de verdad)* + Supabase Postgres *(respaldo opcional si registrado)* | `id` (`uuid`) | `owner_id` → `profiles.id` | Ficha técnica del vehículo (catálogo JSON embebido o manual). |
| **`groups`** | Supabase Postgres (+ caché SQLite) | `id` (`uuid`) | `created_by` → `profiles.id`, `leader_id` → `profiles.id` | Sala/Lobby del grupo, configuración de consenso y umbrales. |
| **`group_members`** | Supabase Postgres (+ caché SQLite) | `id` (`uuid`) | `group_id` → `groups.id`, `user_id` → `profiles.id` *(nullable si `unclaimed`)* | Integrantes de la sala (reclamados o pre-registrados), rol y visibilidad. |
| **`group_routes`** | Supabase Postgres (+ caché SQLite) | `id` (`uuid`) | `group_id` → `groups.id`, `updated_by` → `profiles.id` | Ruta activa/planificada, opciones de vía, polilínea y *waypoints*. |
| **`stop_proposals`** | Supabase Postgres | `id` (`uuid`) | `group_id` → `groups.id`, `route_id` → `group_routes.id`, `proposed_by` → `group_members.id` | Propuestas de parada sometidas a votación/consenso ($10\text{ s}$). |
| **`stop_votes`** | Supabase Postgres | `(proposal_id, member_id)` *(PK compuesta)* | `proposal_id` → `stop_proposals.id`, `member_id` → `group_members.id` | Votos individuales emitidos por conductores `claimed` activos. |
| **`trip_logs`** | SQLite local *(bitácora personal)* + Supabase Postgres *(histórico de grupo / respaldo)* | `id` (`uuid`) | `group_id` → `groups.id`, `user_id` → `profiles.id` *(nullable en log estrictamente local)* | Registro histórico de viaje completado. |
| **`telemetry_frame`** | Efímero — Supabase Realtime *Broadcast* *(sin persistencia en Postgres)* | `(group_id, member_id, seq)` | — | Paquete de telemetría GPS/progreso $s$ en vivo con secuencia monotónica (`GAP-07`). |

> **Fuera de v1:** Entidades para chat/mensajería, pagos/reservas de alojamiento, feeds sociales, rutas *Curvy Roads*/GPX avanzado y telemetría hardware OBD-II/CAN-Bus/TPMS.

---

### 1.2. Relaciones y Cardinalidades

* **`profiles` 1 : 0..N `vehicles`** — El esquema soporta múltiples vehículos para evolución futura, pero en v1 se opera con **1 único vehículo activo por usuario** (`is_active = true`, resuelto en `GAP-05`).
* **`groups` 1 : 1..N `group_members`** — Todo grupo tiene al menos 1 miembro (el creador, inicialmente `leader`).
* **`profiles` 1 : 0..N `group_members`** — Un usuario puede pertenecer a múltiples grupos (activos o históricos).
* **`groups` 1 : 0..1 `group_routes`** — Un grupo tiene una única ruta activa/planificada a la vez (encadenable tras finalizar viaje según Q-02).
* **`group_routes` 1 : 0..N `stop_proposals`** — Una ruta recibe cero o más propuestas de parada.
* **`stop_proposals` 1 : 0..N `stop_votes`** — Una propuesta recibe como máximo 1 voto por cada `group_member` elegible.
* **`groups` 1 : 0..N `trip_logs`** — Un grupo genera un registro histórico por cada viaje finalizado manualmente por el Líder.

---

### 1.3. Invariantes de Dominio (v1)

1. **Unicidad de Líder:** Todo grupo en estado `planning` o `driving` tiene exactamente **1** `group_member` con `role = 'leader'`.
2. **Bloqueo de Cambio de Líder en Movimiento:** Prohibido modificar `groups.leader_id` o `group_members.role` mientras `IS_DRIVING = true` (velocidad GPS $> 15\text{ km/h}$ durante $> 5\text{ s}$; se libera al permanecer $< 5\text{ km/h}$ durante $> 10\text{ s}$).
3. **Sucesión Segura ante Abandono del Líder (`GAP-04`):** Si el Líder abandona voluntariamente el grupo (`Salir del grupo`) desde el Lobby (en parado), el liderazgo se transfiere atómicamente al **miembro `claimed` no-copiloto más antiguo** (`joined_at ASC`); si es el último miembro `claimed`, el grupo se archiva. Si el Líder pierde señal/batería en `driving`, la ruta sigue sincronizada sin reasignación automática (la reasignación solo se habilita en parado desde el Lobby).
4. **Límite de Copiloto:** Máximo **1** copiloto por vehículo (`is_copilot = true`). El Copiloto está exento de los bloqueos de `IS_DRIVING` para proponer paradas y explorar alojamientos, pero **no** puede editar/aprobar unilateralmente `group_routes` ni votar en el quórum.
5. **Denominador de Quórum ($\ge 75\%$):** Incluye exclusivamente a `group_members` con `claim_status = 'claimed'`, `is_copilot = false` y activos en la ruta. Excluye `unclaimed` y copilotos.
6. **Regla de Juez/Árbitro (No dictatorial):** Si el quórum alcanza $\ge 75\%$ en el mismo sentido (`yes` o `no`), **prevalece el consenso** y el Líder no puede vetarlo. Solo cuando **no** existe consenso, el voto del Líder resuelve la votación.
7. **Cero Expulsión por Desvío:** Ninguna transición ni acción del Líder puede eliminar un `group_member` por desvío (*off-route*); solo puede mutar `is_hidden_on_map = true` (reactivable desde el Lobby).
8. **Paleta y Simbología Cerrada (v1):** `vehicle_icon` fijo a `'moto'` y `marker_color` restringido a la paleta cerrada de 9 colores de alto contraste (`GAP-01`).
9. **Primer Arranque Offline:** `vehicles` y preferencias en SQLite/MMKV deben ser creables y legibles sin `uid` remoto de Supabase; al recuperar red, se vincula el `uid` mediante `signInAnonymously()`.
10. **Limpieza de Anónimos:** Usuarios con `is_anonymous = true` e inactividad $> 90\text{ días}$ son purgados por `pg_cron`.
11. **Cobertura de Precios de Combustible (Q-06):** Precios reales solo disponibles dentro de España (API oficial del Ministerio).

---

### 1.4. Máquinas de Estado

#### A. Estado de `group_routes` / Ciclo del Viaje (`trip_status`)
* **Estados:** `planning` | `driving` | `completed` *(terminal para ese registro de ruta; permite crear nueva ruta en el mismo grupo según Q-02)*.
* **Transiciones válidas:**
  * `∅` → `planning`: El Líder crea/selecciona destino y opciones de vía en el Mapa.
  * `planning` → `driving`: El Líder pulsa *"Iniciar viaje"* (sincroniza polilínea, activa GPS Foreground y descarga caché offline del corredor $\pm 2\text{ km}$).
  * `driving` → `completed`: El Líder finaliza el viaje **manualmente desde el Lobby** (Q-02 / ADR-011), generando entrada en `trip_logs` sin disolver el grupo.
  * `completed` → `planning` *(nueva instancia de `group_routes`)*: El Líder planifica una nueva ruta dentro del mismo Lobby.
* **Transiciones inválidas:**
  * `driving` → `planning` (no contemplado en v1).
  * Cualquier transición iniciada por un rol distinto a `leader` (excepto inserción automática de *waypoint* por consenso en `stop_proposals`).

#### B. Estado de `group_members` (`claim_status`)
* **Estados:** `unclaimed` (pre-registrado manualmente en Lobby) | `claimed` (vinculado a un `user_id` real).
* **Transiciones válidas:**
  * `∅` → `claimed`: Usuario crea grupo o se une por QR / Deep Link.
  * `∅` → `unclaimed`: Líder pre-registra un compañero manualmente desde el Lobby.
  * `unclaimed` → `claimed`: Un usuario reclama esa plaza al unirse a la sala.
* **Transiciones inválidas:** `claimed` → `unclaimed`.

#### C. Estado de `stop_proposals` (`status`)
* **Estados:** `pending` | `approved` *(terminal)* | `rejected` *(terminal)* | `expired_approved` *(terminal)* | `expired_rejected` *(terminal)*.
* **Transiciones válidas:**
  * `∅` → `pending`: Cualquier miembro `claimed` (incluyendo Copiloto) propone una parada (voz o toque en POI). Arranca temporizador de **$10\text{ s}$**.
  * `pending` → `approved`: Quórum $\ge 75\%$ de votos `yes` **o** (sin consenso) voto `yes` del Líder. Dispara inserción atómica del *waypoint* en `group_routes`.
  * `pending` → `rejected`: Quórum $\ge 75\%$ de votos `no` **o** (sin consenso) voto `no` del Líder.
  * `pending` → `expired_approved`: Transcurren $10\text{ s}$ sin consenso ni voto del Líder en categorías seguras (`fuel`, `rest_area`) — **Q-01**.
  * `pending` → `expired_rejected`: Transcurren $10\text{ s}$ sin consenso ni voto del Líder en cualquier otra categoría (`restaurant`, `lodging`, `tourism`) — **Q-01**.
* **Transiciones inválidas:** Cualquier transición saliente desde `approved`, `rejected`, `expired_approved` o `expired_rejected`.

---

## 2. Contratos de Payload y Esquema de Datos

### 2.1. Tipos Compartidos y Enums (`@packride/shared-types`)

```typescript
// Categorías de POI (SDD §6.3)
export type PoiCategory = 'fuel' | 'rest_area' | 'lodging' | 'restaurant' | 'tourism';

// Roles y estados de miembro
export type MemberRole = 'leader' | 'member';
export type ClaimStatus = 'unclaimed' | 'claimed';

// Tipos de combustible cerrados v1 (GAP-02 — alineado con API Ministerio ES)
export type FuelType = 'gasolina_95' | 'gasolina_98' | 'diesel' | 'electrico';

// Paleta cerrada de 9 colores de alto contraste (GAP-01)
export const MARKER_COLOR_PALETTE = {
  color_1: '#E53935', // Rojo señal
  color_2: '#1E88E5', // Azul vial
  color_3: '#43A047', // Verde ruta
  color_4: '#FB8C00', // Naranja ámbar
  color_5: '#8E24AA', // Púrpura
  color_6: '#00ACC1', // Cian
  color_7: '#FDD835', // Amarillo alerta
  color_8: '#D81B60', // Magenta
  color_9: '#546E7A', // Gris pizarra
} as const;
export type MarkerColorId = keyof typeof MARKER_COLOR_PALETTE;

// [DEPRECADO — sustituido por Próxima Parada Más Cercana por tipo + 2.ª gasolinera a <= 5 km]
export type Top3Layout = 'separated' | 'unified';

// Estado del viaje y propuestas
export type TripStatus = 'planning' | 'driving' | 'completed';
export type ProposalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'expired_approved'
  | 'expired_rejected';
export type VoteValue = 'yes' | 'no';

// Intenciones de voz deterministas (@packride/voice-intents)
export type VoiceIntent =
  | 'PROPOSE_FUEL'
  | 'PROPOSE_REST'
  | 'PROPOSE_RESTAURANT'
  | 'VOTE_YES'
  | 'VOTE_NO'
  | 'SNOOZE_REMINDER'
  | 'QUERY_FUEL_AUTONOMY'
  | 'QUERY_LEADER_DISTANCE'
  | 'QUERY_ETA';
```

### 2.2. DTOs de Persistencia y Configuración

#### `VehicleProfileDTO` (SQLite local + respaldo opcional en Supabase)
| Campo | Tipo | Obligatorio | Restricciones / Formato | Notas |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `uuid` | Sí | UUID v4 | Generado en cliente (offline-safe). |
| `owner_id` | `uuid \| null` | No | UUID v4 | `null` antes de obtener `uid` anónimo. |
| `is_active` | `boolean` | Sí | Default `true` | En v1 solo 1 vehículo activo por usuario (`GAP-05`). |
| `source` | `'catalog' \| 'manual'` | Sí | Enum | Origen de la ficha. |
| `model_name` | `string` | Sí | Min 1 char | Ej. `"Yamaha MT-07"`. |
| `fuel_type` | `FuelType` | Sí | Enum cerrado (`GAP-02`) | `gasolina_95 \| gasolina_98 \| diesel \| electrico`. |
| `tank_capacity_l` | `number` | Sí | $> 0$ | Capacidad en litros ($\text{L}$). |
| `avg_consumption_l_100km` | `number` | Sí | $> 0$ | Consumo medio ($\text{L}/100\text{ km}$). |
| `initial_fuel_pct` | `number` | Sí | $0 \le x \le 100$ | Nivel inicial en porcentaje. |
| `updated_at` | `string` | Sí | ISO-8601 UTC | Usado para *Last-Write-Wins* en sincronización. |

#### `GroupSettingsDTO` (Lobby / Configuración de Consenso — Defaults v1 cerrados `GAP-06`)
| Campo | Tipo | Obligatorio | Valor por defecto | Origen |
| :--- | :--- | :---: | :--- | :--- |
| `stop_frequency_km` | `number` | Sí | `100` | PRD §7.2 / `GAP-06` |
| `auto_suggest_fuel_on_limit` | `boolean` | Sí | `true` | SDD §5.3 / `GAP-06` |
| `snooze_interval_km` | `number` | Sí | `15` | SDD §7.2 / `GAP-06` |
| `snooze_interval_min` | `number` | Sí | `15` | SDD §7.2 / `GAP-06` |
| `max_snoozes` | `number` | Sí | `3` | PRD §7.2 / `GAP-06` |
| `lagging_threshold_km` | `number` | Sí | `2` | PRD §7.2 / `GAP-06` |
| `lagging_threshold_min` | `number` | Sí | `2` | Q-07 (ADR-011) |
| `off_route_leader_alert_km` | `number` | Sí | `3` | Q-07 (ADR-011) |
| `vote_timeout_sec` | `number` | Sí | `10` | PRD §3.2 / Q-01 |
| `default_poi_categories` | `PoiCategory[]` | Sí | `['fuel','rest_area']` | SDD §6.3 / `GAP-06` |

> **Nota No-Scope v1:** No se incluye `lodging_min_rating` ni `lodging_price_range` activo para filtrado automático en API (excluido de v1 en PRD §3.2 y §6).

#### `GroupRouteDTO`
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

#### `TelemetryFrameDTO` (Supabase Realtime Broadcast — Efímero)
*Canal:* `group:{group_id}:telemetry`  
*Frecuencia adaptativa:* `2 s` ciudad, `5 s` autopista ($> 80\text{ km/h}$), `30 s` detenido.  
*Control de orden (`GAP-07`):* Entero monotónico `seq` por sesión de miembro; el cliente descarta cualquier paquete con `seq <= last_seq[member_id]`.

```json
{
  "member_id": "880e8400-e29b-41d4-a716-446655440003",
  "seq": 1042,
  "lat": 36.5512,
  "lng": -4.6110,
  "heading_deg": 42.5,
  "speed_kmh": 78.4,
  "progress_s_m": 1420.5,
  "is_driving": true,
  "is_off_route": false,
  "is_estimated_dead_reckoning": false,
  "estimated_range_km": 185.0,
  "ts": "2026-12-30T12:05:10.250Z"
}
```

#### `StopProposalDTO` y `VoteInputDTO`
```json
// Entrada: crear propuesta (incluir header Idempotency-Key: <uuid>)
{
  "group_id": "660e8400-e29b-41d4-a716-446655440001",
  "route_id": "550e8400-e29b-41d4-a716-446655440000",
  "category": "fuel",
  "poi_id": "osm:node/123456789",
  "lat": 36.6012,
  "lng": -4.5311,
  "label": "Repsol KM 18",
  "exit_s_m": 14500,
  "detour_distance_m": 420,
  "detour_duration_sec": 65
}

// Entrada: emitir voto
{
  "proposal_id": "990e8400-e29b-41d4-a716-446655440004",
  "vote": "yes"
}
```

---

## 3. Endpoints, Errores y Semántica de Transporte

### 3.1. Superficie de Operaciones (Supabase + Edge Functions)

| Operación | Transporte / Método / Ruta | Auth / Rol | Idempotencia | Paginación / Filtros | Notas / ADR |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Crear sesión anónima** | Supabase Auth `signInAnonymously()` | Pública | No | — | Transparente (ADR-005, PRD US-01). |
| **Vincular Email/Password** | Supabase Auth `updateUser({ email, password })` | JWT anónimo | No | — | Conserva el mismo `uid`. |
| **Eliminar cuenta y datos** | Edge Fn `POST /functions/v1/account-delete` | JWT registrado/anónimo | Sí | — | Cumplimiento App Store / Google Play. |
| **CRUD Grupos y Lobby** | Supabase PostgREST `/rest/v1/groups`, `/group_members` + RLS | JWT miembro | `PATCH` sí | Filtro por `group_id` | Cambio de `leader_id` bloqueado si `IS_DRIVING = true`. |
| **Planificar / Iniciar Ruta** | Supabase PostgREST `/rest/v1/group_routes` + RLS | JWT (`leader`) | Sí | — | Solo `leader` puede ejecutar `UPDATE`. |
| **Finalizar Viaje** | Edge Fn `POST /functions/v1/trip-complete` | JWT (`leader`) | Sí | — | Q-02: manual desde Lobby; escribe `trip_logs`. |
| **Calcular Ruta y Detour Check** | Edge Fn `POST /functions/v1/routing-proxy` | JWT | Sí (cacheable) | Opciones `avoid_*` | Proxy a **Valhalla** (+ fallback OSRM). Caché **15 min** (Q-03). |
| **Autocompletar / Geocoding** | Edge Fn `GET /functions/v1/geocoding-proxy?q=...` | JWT | Sí (cacheable) | `q`, `lat`, `lng`, `limit` | Proxy a **Photon**. Caché **15 min** (Q-03). |
| **POIs y Precios Combustible** | Edge Fn `GET /functions/v1/pois-proxy` | JWT | Sí (cacheable) | `category`, `bbox` / corredor | Proxy OSM (**7 días**) + API Ministerio ES (**12 h**) (Q-03, Q-06). |
| **Proponer Parada** | Edge Fn `POST /functions/v1/stop-proposals` | JWT (`claimed`, incl. Copiloto) | Sí (`Idempotency-Key` + índice único `GAP-03`) | — | Deduplica reintentos en ventana de `60 s`; abre votación `10 s`. |
| **Votar / Resolver Propuesta** | Edge Fn `POST /functions/v1/stop-votes` | JWT (`claimed`, no Copiloto) | Sí (`UPSERT (proposal_id, member_id)`) | — | Atómico: evalúa quórum $\ge 75\%$, rol juez del Líder y timeout Q-01. |
| **Telemetría GPS en vivo** | Realtime Broadcast `group:{id}:telemetry` | JWT miembro | Efímero (`seq` monotónico) | — | Cero escritura en Postgres. |
| **Eventos críticos de grupo** | Realtime Postgres Changes (`group_routes`, `stop_proposals`, `group_members`) | JWT miembro (RLS) | — | `filter: group_id=eq.{id}` | Sincronización de estado persistente. |

> **Filtro Anti-Desvío (`Próxima Parada Más Cercana`):** El proxy de POIs + routing valida `oneway=yes` y descarta cualquier candidato con $\Delta d > 1.5\text{ km}$ o $\Delta t > 3\text{ min}$. El cliente muestra **únicamente 1 parada más cercana por tipo** con distancia determinista **siempre desde el conductor** (sin métricas comparativas): `fuel`, `restaurant` y `rest_area` (esta última solo si es puramente de descanso, sin prioridad sobre paradas específicas). Las paradas coincidentes o físicamente cercanas se unifican en **un único botón con sus iconos juntos** (ej. `rest_area` + `fuel`, `fuel` + `restaurant`). Para gasolineras añade un 2.º botón con la siguiente más cercana cuando la principal está a $\le 5.0\text{ km}$ o $\le 4\text{ min}$ de ETA (histéresis $> 5.5\text{ km}$ / $> 4.5\text{ min}$, pre-calentamiento desde $\le 6.0\text{ km}$ y resaltado ámbar opcional si excede autonomía restante). El cliente expulsa el POI al cruzar $s_{\text{usuario}} > s_{\text{salida}} + 30\text{ m}$.

---

### 3.2. Catálogo de Errores Normalizado

Formato de error estándar para todas las Edge Functions:
```json
{
  "error": {
    "code": "LEADER_CHANGE_BLOCKED_DRIVING",
    "message": "No es posible cambiar de líder mientras el grupo está en movimiento.",
    "details": {}
  }
}
```

| Código Interno | HTTP | Mensaje | Causa / Regla |
| :--- | :---: | :--- | :--- |
| `UNAUTHORIZED` | `401` | Sesión no válida o expirada. | Falta JWT o token inválido. |
| `FORBIDDEN_NOT_LEADER` | `403` | Solo el líder puede realizar esta acción. | `member` o `copilot` intenta editar ruta o finalizar viaje. |
| `FORBIDDEN_COPILOT_VOTE` | `403` | El copiloto no tiene derecho a voto en el quórum. | Copiloto envía petición a `stop-votes`. |
| `LEADER_CHANGE_BLOCKED_DRIVING` | `409` | Cambio de líder bloqueado en movimiento. | Intento de reasignar `leader_id` con `IS_DRIVING = true`. |
| `PROPOSAL_ALREADY_CLOSED` | `409` | La votación ya ha finalizado. | Voto recibido tras cierre por quórum, árbitro o timeout ($10\text{ s}$). |
| `INVALID_ROUTE_TRANSITION` | `409` | Transición de estado de viaje no permitida. | Ej. intentar pasar de `completed` a `driving` directamente. |
| `VALIDATION_ERROR` | `422` | Payload inválido. | Fallo de validación Zod en campos/rangos. |
| `GEO_OUT_OF_COVERAGE` | `422` | Precios de combustible no disponibles fuera de España. | Consulta de precios fuera de cobertura v1 (Q-06). |
| `UPSTREAM_ROUTING_ERROR` | `502` | Error al calcular ruta con proveedores externos. | Fallo simultáneo de Valhalla y fallback OSRM. |
| `UPSTREAM_TIMEOUT` | `504` | Tiempo de espera agotado en proveedor externo. | Timeout en Photon / OSM / API Ministerio. |

---

## 4. Trazabilidad y Registro de Resoluciones (`GAP-01` a `GAP-07`)

### 4.1. Matriz de Trazabilidad

| Contrato / Entidad | User Stories / Decisiones |
| :--- | :--- |
| `profiles`, `account-delete`, vinculación email | PRD US-01, ADR-005, SDD §3.1 |
| `vehicles` + `updated_at` LWW + `is_active` | PRD US-01 (AC-01.4 offline), SDD §3.2, §7.1 |
| `group_routes`, `routing-proxy`, `trip-complete` | PRD US-05, Q-02 (ADR-011), Q-03 (ADR-010) |
| `pois-proxy`, filtro anti-desvío, `Próxima Parada Más Cercana` (2.ª gasolinera a `<= 5 km`) | PRD US-07, Q-03 (ADR-010), Q-06 (ADR-010) |
| `telemetry_frame` (Broadcast) + *Dead Reckoning* | PRD US-08, SDD §9.2 |
| `stop_proposals`, `stop_votes`, consenso + juez | PRD US-09, Q-01 (ADR-008) |
| `VoiceIntent` (`@packride/voice-intents`) | PRD US-10, Q-05 (ADR-012) |
| `off_route_leader_alert_km`, `is_hidden_on_map` | PRD US-12, Q-07 (ADR-011) |

### 4.2. Resoluciones Aplicadas (v1.1 — Cerradas)

| ID | Resolución Aplicada | Motivo / Impacto |
| :--- | :--- | :--- |
| **GAP-01** | Paleta cerrada de 9 colores hex de alto contraste (`MARKER_COLOR_PALETTE` en §2.1). | Permite validar `group_members.marker_color` con Zod y renderizar en MapLibre desde día 1. |
| **GAP-02** | Enum cerrado `FuelType = 'gasolina_95' \| 'gasolina_98' \| 'diesel' \| 'electrico'`. | Alineado directamente con los productos de la API oficial de gasolineras del Ministerio (ES). |
| **GAP-03** | Header opcional `Idempotency-Key` (UUID v4) + índice único en `(route_id, poi_id)` para propuestas `pending` en ventana de `60 s`. | Evita votaciones duplicadas ante reintentos por cobertura intermitente. |
| **GAP-04** | Abandono voluntario del Líder en Lobby transfiere rol al `claimed` no-copiloto más antiguo (`joined_at ASC`); si es el último, archiva el grupo. En `driving` no hay reasignación automática. | Respeta la invariante de seguridad vial (no cambiar líder en marcha) sin dejar grupos huérfanos. |
| **GAP-05** | Se añade `is_active: boolean` a `vehicles`; v1 opera con 1 único vehículo activo por usuario. | Mantiene la UX simple en v1 y deja el esquema listo para multi-moto en v2 sin migraciones disruptivas. |
| **GAP-06** | Se aprueban los defaults conservadores de `GroupSettingsDTO` (`100 km`, `snooze 15 km / 15 min`, `max_snoozes = 3`, `lagging 2 km / 2 min`, `off_route 3 km`). | Permite generar el *seed* inicial de `groups.settings` y calibrar posteriormente en pruebas de campo. |
| **GAP-07** | Se fija `seq` entero monotónico obligatorio en `TelemetryFrameDTO`. | Descarta paquetes Broadcast fuera de orden en cliente sin añadir latencia ni estado en servidor. |