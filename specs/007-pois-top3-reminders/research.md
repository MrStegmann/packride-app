# Phase 0 Research: POIs, Próxima Parada Más Cercana Anti-Desvío y Recordatorios

**Feature**: `007-pois-top3-reminders` | **Date**: 2027-01-02 | **Spec**: [spec.md](./spec.md)

## Research Decisions

### 1. Polígono / Bbox de Cobertura Geográfica de España (`GEO_OUT_OF_COVERAGE`)

- **Decision**: Validar cobertura de precios de combustible de España mediante **unión de bounding boxes** (Península Ibérica española, Baleares y Canarias) en `@packride/geo-core` (`isWithinSpainFuelCoverage(lat, lng)`), excluyendo explícitamente la franja costera portuguesa mediante sub-polígono simplificado de frontera/rectángulos de exclusión para Portugal (e.g., `lng < -7.5` en latitudes peninsulares `37.0..41.9` solo si no es Galicia `lat >= 41.9`).
  - Península (aprox.): `lat ∈ [35.95, 43.85]`, `lng ∈ [-9.35, 3.40]`, excluyendo rectángulo principal de Portugal (`lat ∈ [36.95, 42.15]`, `lng ∈ [-9.55, -6.20]` refinado por segmentos simples de frontera).
  - Islas Baleares: `lat ∈ [38.60, 40.15]`, `lng ∈ [1.15, 4.40]`.
  - Islas Canarias: `lat ∈ [27.60, 29.45]`, `lng ∈ [-18.25, -13.30]`.
  - Ceuta / Melilla: `lat ∈ [35.25, 35.95]`, `lng ∈ [-5.40, -2.90]`.
- **Rationale**: Cero dependencias externas, evaluación determinista en `< 0.01 ms`, reutilizable en `@packride/geo-core` tanto en `pois-proxy` (Deno) como en tests (`Vitest`/`Deno Test`) y UI móvil. Evita falsos positivos en Portugal occidental manteniendo simplicidad y cobertura real de todo el territorio español.
- **Alternatives considered**:
  - *Bbox único continental*: demasiado impreciso (incluye todo Portugal, Andorra y sur de Francia; no incluye Canarias).
  - *Polígono GeoJSON oficial completo de alta resolución*: añade cientos de KB al bundle Edge y complejidad innecesaria para un check de cobertura de API oficial.

### 2. Tamaño de Celda Geográfica para Caché de `7 días` (POIs Estáticos OSM)

- **Decision**: Usar **cuadrícula fija de `0.1° × 0.1°`** (~`11.1 km × 8.5 km` en latitudes de España) como clave espacial de caché para POIs estáticos OSM (`TTL = 604800 s` = `7 días`).
  - La clave de caché para `pois_osm` será `pois_osm:{category}:{cellLat}_{cellLng}` (con `cellLat = floor(lat * 10) / 10`, `cellLng = floor(lng * 10) / 10`).
  - La consulta de precios oficiales de España usa caché global nacional o por provincia/celda de `0.5° × 0.5°` con `TTL = 43200 s` (`12 horas`): el endpoint oficial del Ministerio (`EstacionesTerrestres/`) devuelve en un único payload JSON todas las estaciones de España, por lo que cachear el snapshot normalizado completo de España durante `12 h` bajo una sola clave `pois_fuel_es:national` minimiza llamadas upstream a `2 req/día` totales.
- **Rationale**: Una celda de `0.1°` (~10 km) maximiza la tasa de aciertos en caché (*cache hit ratio*) cuando varios motociclistas comparten carreteras nacionales o comarcales, mantiene el tamaño de respuesta JSON acotado para Overpass/OSM y es determinista. Cachear el snapshot nacional del Ministerio en `proxy_cache` (`12 h`) elimina el riesgo de agotar la API pública.
- **Alternatives considered**:
  - *Caché por bbox exacto de cada usuario*: tasa de acierto casi nula al variar en metros.
  - *Celda de `0.01°` (~1 km)*: genera excesivas peticiones upstream a Overpass en rutas largas.

### 3. Reutilización de Infraestructura `proxy_cache` y `proxy_rate_limits`

- **Decision**: Extender las restricciones `CHECK` existentes en `public.proxy_cache`, `public.proxy_rate_limits` y las RPCs `check_and_increment_proxy_rate_limit` / `set_proxy_cache` (definidas en `20261230030000_route_planning_proxies.sql`) mediante una nueva migración SQL aditiva para admitir los endpoints `'pois_osm'` y `'pois_fuel_es'` (o `'pois'`).
  - Rate limit: **`15 req/min`** por `user_id` autenticado para el endpoint `'pois'`, reutilizando `check_and_increment_proxy_rate_limit(uid, 'pois', 15)`.
  - En fallo temporal del proveedor oficial de precios (`EstacionesTerrestres`), leer la última entrada disponible en `proxy_cache` aunque esté próxima a expirar o devolver los POIs estáticos OSM con `fuel_prices: null` y flag `prices_degraded: true` sin fallar la respuesta completa.
- **Rationale**: Mantiene consistencia arquitectónica con `routing-proxy` y `geocoding-proxy`, cero tablas nuevas innecesarias y misma política RLS cerrada (solo `service_role`).
- **Alternatives considered**:
  - *Caché en memoria de Deno*: efímera entre cold starts y no compartida entre instancias Edge.
  - *Tabla separada `pois_cache`*: duplica lógica existente y jobs `pg_cron` de purga.

### 4. Algoritmo Anti-Desvío, Formateo, Unificación y Expulsión de Próxima Parada Más Cercana

- **Decision**: Implementar funciones puras deterministas en `@packride/geo-core` (`src/pois.ts`) y sincronizarlas hacia `supabase/functions/_shared/geo-core` con `pnpm sync:edge-shared`, **eliminando el modelo *Top 3* y las disposiciones `separated` | `unified`**:
  - `isWithinSpainFuelCoverage(lat, lng): boolean`
  - `formatPoiDistance(distanceM: number): string`:
    - Si `< 975 m`: redondear al múltiplo de `50 m` más cercano (`Math.round(d / 50) * 50`, mínimo `0 m`) → ej. `650 m`.
    - Si `>= 975 m`: `((d / 1000).toFixed(1)) + " km"` → ej. `1.0 km`, `4.2 km`.
  - `evaluateNearestStops(candidates, userProgressM, activeCategories, options)`:
    1. Filtra únicamente categorías de widget: `fuel`, `restaurant`, `rest_area` (`lodging` y `tourism` son exclusivas del mapa).
    2. Descarta `oneway_opposite === true`, `detour_distance_m > 1500` (`Δd > 1.5 km`) y `detour_duration_sec > 180` (`Δt > 3 min`).
    3. Expulsa automáticamente si `userProgressM > exit_s_m + 30`.
    4. Ordena ascendente por `exit_s_m` (desempate por `detour_distance_m`).
    5. **Unificación por proximidad**: agrupa POIs de distinto tipo si su distancia mutua (haversine o diferencia en ruta) es **`<= 250 m`** o comparten la misma salida (`exit_s_m` coincidente), mostrando todos sus iconos juntos (`combined_categories`) y eligiendo como destino la parada de mayor prioridad (`fuel` > `restaurant` > `rest_area`).
    6. **Selección por tipo**:
       - `fuel`: 1.ª gasolinera válida más cercana.
       - `next_fuel`: 2.ª gasolinera válida más cercana (mismo filtro anti-desvío), siempre con distancia absoluta desde el conductor. Visible si `fuel.distance_to_exit_m <= 5000` o `ETA <= 240 s`; histéresis de ocultación (`wasNextFuelVisible = true`) hasta `> 5500 m` y `ETA > 270 s` (o al rebasar la 1.ª gasolinera); pre-calentamiento de matriz desde `<= 6000 m`. Marca `exceeds_remaining_range = true` (resaltado ámbar obligatorio) cuando `remainingRangeKm != null && distance_to_exit_m > remainingRangeKm * 1000`.
       - `restaurant`: restaurante válido más cercano.
       - `rest_area`: solo se activa cuando la parada más cercana es **puramente de descanso** (no tiene prioridad sobre paradas específicas).
- **Rationale**: Reduce coste de renderizado y llamadas de matriz frente al antiguo *Top 3*, evita botones duplicados en áreas de servicio mixtas y cumple `CONST-ARCH-001` con cobertura `≥ 85%` en `Vitest` (`CONST-QA-002`).
- **Alternatives considered**:
  - *Mantener Top 3 con layouts `separated` | `unified`*: mayor consumo visual/CPU y redundancia en conducción (descartado en sesión `2027-01-02`).
  - *Filtrar exclusivamente en `pois-proxy`*: no permite expulsión instantánea en marcha cuando `s_usuario > s_salida + 30 m` sin red o con latencia.

### 5. Máquina de Estados de Recordatorios, Consolidación y *Snooze*

- **Decision**: Implementar una máquina de estados pura `reminders` en `apps/mobile/src/features/pois/services/reminder-engine.ts` integrada en `usePoisStore`:
  - Disparadores:
    - Parada fija: `distanceSinceLastStopKm >= stop_frequency_km` (default `100 km`) o tras `snooze` (`distanceSinceLastStopKm >= snoozeTargetKm`).
    - Autonomía de combustible (solo si `auto_suggest_fuel_on_limit === true`, no es copiloto y hay vehículo configurado): `remainingFuelPct <= 20 || remainingRangeKm <= 50`.
  - Prioridad / Consolidación: si coinciden ambos umbrales, emitir un **único** aviso con `reason = 'consolidated'` (priorizando `fuel` sobre `stop_interval`), contador unificado `snoozes` (`0..3`).
  - Timeout: `30 s` sin respuesta oculta el aviso (`status = 'idle'`) sin modificar ruta ni incrementar `snoozes`.
  - Acción **Posponer**: si `snoozes < 3`, incrementa `snoozes` y aplaza `+15 km` (disparo por distancia o autonomía en km) o `+15 min` (disparo temporal o criterio temporal activo). Cuando `snoozes === 3`, la acción queda deshabilitada.
  - Acción **No**: descarta aviso, reinicia ciclo completo (`lastStopDistanceKm = currentDistanceKm`, o marca umbral de autonomía como descartado hasta el siguiente cruce) y `snoozes = 0`.
  - Acción **Sí**: reinicia `snoozes = 0` y enruta la propuesta de la parada principal válida (`fuel` si `reason` es `'fuel_limit'` o `'consolidated'`; **nunca** `next_fuel` automáticamente) hacia el flujo de propuesta de parada del grupo (sin editar `group_routes` directamente). Si no hay candidatos válidos, muestra aviso informativo sin crear propuesta.
  - **Copiloto** (`is_copilot === true`): recibe POIs y el widget de Próxima Parada y puede proponer paradas, pero NO dispara avisos personales de autonomía ni «¿Has repostado?».
- **Rationale**: Satisface íntegramente `FR-012`, `FR-013`, `FR-014`, `FR-015` y todas las aclaraciones de la sesión `2027-01-01`.

### 6. Detección de Gasolinera y Confirmación «¿Has repostado?» (Local-First)

- **Decision**: Monitor de permanencia en gasolinera (`refuel-detector.ts`) en `apps/mobile/src/features/pois/services/`:
  - Activo cuando el usuario (no copiloto) ha aceptado una parada (independientemente de si la categoría era `fuel` o no).
  - Condición: distancia haversine a cualquier POI `fuel` conocido `<= 100 m` **y** velocidad `< 10 km/h` mantenida durante `>= 15 s` continuos.
  - Al cumplirse, presenta «¿Has repostado?» en un aviso y también en el Lobby (`GroupLobbyScreen`), con:
    - Botón **Tanque lleno** (establece `initial_fuel_pct = 100`, resetea `distanceRiddenKm` para el ciclo de combustible).
    - Campo numérico de **Litros** (si el vehículo tiene capacidad y consumo configurados, suma `(liters / tank_capacity_l) * 100`, acotado a `[0, 100]`; si no están configurados, guarda litros y precio opcional en `refuel_logs` sin modificar `remainingRangeKm`).
    - Campo opcional **Precio total (€)**.
  - Persistencia *local-first* en SQLite (`refuel_logs` table local, `CONST-ARCH-003`), sin depender de red ni sobrescribir datos en nube de forma silenciosa.
- **Rationale**: Reutiliza `haversineDistanceMeters` de `@packride/geo-core` y la infraestructura SQLite existente de `apps/mobile/src/features/sync/db/`.

### 7. Paridad de Voz Offline (`@packride/voice-intents`) y TTS

- **Decision**: Implementar matchers deterministas offline en `@packride/voice-intents` con normalización de tildes y latencia `< 10 ms` (muy por debajo del límite constitucional `< 100 ms` de `CONST-AI-001`), garantizando paridad exacta 1:1 con todos los botones críticos en conducción:
  - Recordatorios (`matchReminderIntent`): `VOTE_YES` ("sí"), `VOTE_NO` ("no"), `SNOOZE_REMINDER` ("posponer" / "más tarde").
  - Widget de Próxima Parada (`matchNearestStopIntent`): `PROPOSE_FUEL` (gasolinera principal), `PROPOSE_NEXT_FUEL` (siguiente gasolinera), `PROPOSE_RESTAURANT` (restaurante), `PROPOSE_REST_AREA` (área de descanso).
  El feedback hablado (TTS) en móvil usará un puerto `ReminderSpeaker` (`speak(text: string): void`) desacoplado, listo para conectar `expo-speech` sin bloquear tests ni simulación.
- **Rationale**: Satisface `CONST-AI-001` y `FR-013`/`FR-015` con paridad 1:1 táctil/voz sin adelantarse a todo `FEAT-009` (pipeline de audio/BT HFP completo).

### 8. Renderizado de POIs en MapLibre GL Native

- **Decision**: Usar capas declarativas de estilo MapLibre (`ShapeSource` + `SymbolLayer`/`CircleLayer`) alimentadas por un GeoJSON memoizado/actualizado por ref (`CONST-ARCH-002`):
  - `fuel`: `iconSize`/`scale = 1.25`, `opacity = 1.0`, `symbolSortKey` prioritario (mayor contraste).
  - `rest_area`, `lodging`, `restaurant`, `tourism`: `iconSize`/`scale = 0.85`, `opacity = 0.65`.
- **Rationale**: Cumple `CONST-ARCH-002` (evita re-renders React por cada paquete GPS) y `FR-003`.

## Open Questions Resolved

- Polígono/bbox exacto de España para `GEO_OUT_OF_COVERAGE` → **Resuelto** (unión de bboxes + exclusión de Portugal).
- Tamaño de celda geográfica para caché de `7 días` de POIs OSM → **Resuelto** (`0.1° × 0.1°`, ~10 km).
- Esquema JSON exacto de `pois-proxy` → **Resuelto** (ver [contracts/pois-proxy.md](./contracts/pois-proxy.md)).
