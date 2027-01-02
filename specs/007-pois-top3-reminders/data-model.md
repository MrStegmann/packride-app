# Phase 1 Data Model: POIs, Próxima Parada Más Cercana Anti-Desvío y Recordatorios

**Feature**: `007-pois-top3-reminders` | **Date**: 2027-01-02 | **Spec**: [spec.md](./spec.md)

## 1. Shared Domain Entities (`@packride/shared-types`)

### `FuelPrices` (`src/pois.ts`)

Precios oficiales vigentes por tipo de combustible (solo España, € / litro).

| Field | Type | Validation / Notes |
| :--- | :--- | :--- |
| `gasolina_95` | `number \| null` | Positivo o `null` si no disponible |
| `gasolina_98` | `number \| null` | Positivo o `null` si no disponible |
| `diesel` | `number \| null` | Positivo o `null` si no disponible |
| `updated_at` | `string` (ISO-8601 UTC) | Timestamp del snapshot del Ministerio |

### `PoiDTO` (`src/pois.ts`)

| Field | Type | Validation / Notes |
| :--- | :--- | :--- |
| `id` | `string` | Identificador estable del POI (ej. `osm:node:12345`) |
| `category` | `PoiCategory` | `'fuel' \| 'rest_area' \| 'lodging' \| 'restaurant' \| 'tourism'` |
| `name` | `string` | Nombre visible (non-empty) |
| `lat` | `number` | `[-90, 90]` |
| `lng` | `number` | `[-180, 180]` |
| `exit_s_m` | `number \| null` | Progreso longitudinal de salida sobre la ruta (m), `>= 0` |
| `detour_distance_m` | `number \| null` | Desvío adicional `Δd` (m), `>= 0` |
| `detour_duration_sec` | `number \| null` | Tiempo adicional `Δt` (s), `>= 0` |
| `oneway_opposite` | `boolean` | `true` si la vía es `oneway=yes` en sentido contrario |
| `fuel_prices` | `FuelPrices \| null` | Solo para `category === 'fuel'` dentro de España |

### `NearestStopCandidateDTO` *(sustituye a `Top3CandidateDTO`)* (`src/pois.ts`)

Proyección de un `PoiDTO` válido (o grupo unificado de POIs coincidentes/cercanos) tras aplicar el filtro anti-desvío para la parada más cercana o la 2.ª gasolinera.

| Field | Type | Validation / Notes |
| :--- | :--- | :--- |
| `poi` | `PoiDTO` | Entidad POI principal (destino al pulsar añadir parada; en botones unificados `<= 250 m` o misma salida, mayor prioridad: `fuel` > `restaurant` > `rest_area`) |
| `combined_categories` | `PoiCategory[]` | Iconos a mostrar juntos en el botón (1 categoría o varias cuando coinciden/están próximas, ej. `['rest_area', 'fuel']`, `['fuel', 'restaurant']`) |
| `distance_to_exit_m` | `number` | Distancia determinista **siempre desde el conductor**: `max(0, exit_s_m - user_s_m)` o `route_distance_m` (sin métricas comparativas) |
| `formatted_distance` | `string` | `< 975 m`: múltiplo de `50 m` (ej. `"650 m"`); `>= 975 m`: 1 decimal km (ej. `"1.0 km"`, `"4.2 km"`) |
| `exceeds_remaining_range` | `boolean` | Requerido (`true` si `remainingRangeKm` es conocida y `distance_to_exit_m > remainingRangeKm * 1000`; `false` en caso contrario, para resaltado ámbar en `next_fuel`) |

### `NearestStopsResult` *(sustituye a `Top3Result` y elimina `Top3Layout`)* (`@packride/geo-core`)

| Field | Type | Rule |
| :--- | :--- | :--- |
| `fuel` | `NearestStopCandidateDTO \| null` | Gasolinera más cercana válida (`fuel`); incluye iconos combinados si coincide/está cerca de `rest_area` o `restaurant` |
| `next_fuel` | `NearestStopCandidateDTO \| null` | 2.ª gasolinera más cercana válida, **siempre con distancia absoluta desde el conductor**. Visible cuando `fuel.dist <= 5000 m` o `ETA <= 4 min` (histéresis de ocultación: `> 5500 m` y `ETA > 4.5 min`). Se pre-calienta en matriz desde `<= 6000 m` |
| `restaurant` | `NearestStopCandidateDTO \| null` | Restaurante más cercano válido (`restaurant`); se unifica si coincide/está cerca de otra parada |
| `rest_area` | `NearestStopCandidateDTO \| null` | Solo se activa cuando la parada más cercana es **puramente de descanso** (sin prioridad sobre paradas específicas). Si coincide/está cerca de `fuel` o `restaurant`, se unifican sus iconos en un único botón |

### `PoiProxyResponseDTO` (`src/pois.ts`)

| Field | Type | Notes |
| :--- | :--- | :--- |
| `pois` | `PoiDTO[]` | POIs devueltos para la celda/corredor |
| `source_cache` | `'hit' \| 'miss' \| 'stale_fallback'` | Origen de los datos OSM |
| `prices_status` | `'ok' \| 'stale_fallback' \| 'out_of_coverage' \| 'not_requested'` | Estado de precios oficiales |
| `cell_key` | `string` | Identificador de celda `0.1° × 0.1°` |
| `fetched_at` | `string` (ISO-8601 UTC) | Fecha de generación de la respuesta |

### `ReminderState` (`apps/mobile/src/features/pois/`)

| Field | Type | Default / Rules |
| :--- | :--- | :--- |
| `status` | `'idle' \| 'alert_shown' \| 'snoozed'` | `'idle'` |
| `reason` | `'stop_interval' \| 'fuel_limit' \| 'consolidated' \| null` | Si coinciden ambos, `'consolidated'` (prioriza `fuel`) |
| `snoozes` | `number` (`0..3`) | Máximo estricto `3`; al llegar a `3`, **Posponer** deshabilitado |
| `snooze_unit` | `'km' \| 'min' \| null` | `'km'` para distancia/autonomía en km; `'min'` para criterio temporal |
| `next_trigger_km` | `number \| null` | Próximo hito de km (tras inicio, **No** o **Posponer** `+15 km`) |
| `next_trigger_at_ms` | `number \| null` | Próximo hito temporal (tras **Posponer** `+15 min`) |
| `shown_at_ms` | `number \| null` | Usado para auto-ocultar a los `30 s` sin consumir snooze |
| `fuel_limit_dismissed` | `boolean` | `true` tras pulsar **No** en aviso de combustible hasta repostar/cruzar de nuevo |

### `RefuelLogLocal` (SQLite *local-first* en `apps/mobile`)

| Column | Type | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | UUID v4 |
| `vehicle_id` | `TEXT` | Nullable si no hay vehículo seleccionado |
| `group_id` | `TEXT` | Nullable |
| `is_full_tank` | `INTEGER NOT NULL` | `0` o `1` |
| `liters` | `REAL` | Nullable si `is_full_tank = 1`; `> 0` si manual (parsear `,` y `.`) |
| `total_price_eur` | `REAL` | Opcional; `>= 0` (parsear `,` y `.`) |
| `station_poi_id` | `TEXT` | Nullable |
| `station_name` | `TEXT` | Nullable |
| `created_at` | `TEXT NOT NULL` | ISO-8601 UTC |

## 2. Database Changes (Supabase PostgreSQL)

Migración aditiva `supabase/migrations/20270101010000_pois_proxy_cache_endpoints.sql`:

- Amplía el `CHECK` de `endpoint` en `public.proxy_cache` y `public.proxy_rate_limits` para aceptar:
  - `'routing'`
  - `'geocoding'`
  - `'pois'` (para rate limit `15 req/min`)
  - `'pois_osm'` (para caché TTL `7 días` = `604800 s`)
  - `'pois_fuel_es'` (para caché TTL `12 horas` = `43200 s`)
- Actualiza las RPCs `public.check_and_increment_proxy_rate_limit` y `public.set_proxy_cache` para aceptar los nuevos valores de `endpoint`.
- Añade `public.get_proxy_cache_allow_stale(p_cache_key text)` (solo `service_role`) para permitir *fallback* a los últimos precios cacheados cuando la API del Ministerio falle temporalmente.
- Mantiene RLS estrictamente cerrada (`0` policies para `anon`/`authenticated`; acceso solo desde Edge Function con `service_role`).

## 3. Local Storage (MMKV + SQLite)

- **MMKV (`apps/mobile/src/shared/mmkv-prefs.ts`)**:
  - Override local de categorías POIs por grupo: `pois.category_override.{groupId}` (JSON `PoiCategory[] | null`). Si es `null`, hereda `GroupSettingsDTO.default_poi_categories`.
  - Caché local de POIs del corredor (`± 2 km`): `pois.corridor_cache.{groupId}` (JSON `{ pois: PoiDTO[]; saved_at: string }`).
- **SQLite (`apps/mobile/src/features/sync/db/sqlite-schema.ts`)**:
  - Nueva tabla `refuel_logs` para la bitácora personal *local-first* de repostajes (`CONST-ARCH-003`).

## 4. State Transitions

### Recordatorio de Parada / Combustible

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> alert_shown: stop_frequency_km reached OR fuel <= 20% / <= 50 km
    alert_shown --> idle: Timeout 30s (no snooze consumed)
    alert_shown --> idle: NO (reset cycle, snoozes = 0)
    alert_shown --> idle: YES (snoozes = 0, propose nearest valid POI — never next_fuel automatically)
    alert_shown --> snoozed: SNOOZE (only if snoozes < 3; +15 km or +15 min, snoozes++)
    snoozed --> alert_shown: Next snoozed threshold reached
```

### Detección de Repostaje

```mermaid
stateDiagram-v2
    [*] --> monitoring
    monitoring --> dwelling: stop accepted AND dist(fuel_poi) <= 100 m AND speed < 10 km/h
    dwelling --> monitoring: moves > 100 m OR speed >= 10 km/h
    dwelling --> prompt_shown: dwell >= 15 s
    prompt_shown --> confirmed: Full tank OR manual liters (+ optional price)
    confirmed --> monitoring: save refuel_logs locally; update vehicle fuel/range if configured; reset fuel cycle
```
