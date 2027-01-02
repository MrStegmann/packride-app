# FEAT-007: POIs, Próxima Parada Más Cercana Anti-Desvío y Recordatorios

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-007`
- **Slug:** `pois-top3-anti-desvio-y-recordatorios`
- **Destino:** `docs/features/07-pois-top3-anti-desvio-y-recordatorios-feature.md`
- **Ámbito:** MVP v1 — Proxy `pois-proxy` (OSM + API Ministerio España), 5 categorías de POIs, destacado de gasolineras, Widget de *Próxima Parada Más Cercana* por tipo (sin Top 3; con 2.ª gasolinera al umbral de `5 km`) anti-desvío y recordatorios de distancia/combustible con *snooze*
- **Prioridad:** P1 (valor diferencial para rutas en moto en España)

### Propósito

Mostrar de forma limpia y eficiente únicamente la próxima parada más cercana accesible en el sentido de marcha por cada tipo activo (sin listas *Top 3*, ahorrando recursos y mejorando el rendimiento), con KM restantes y botón de añadir parada, además de precios reales en España y recordatorios configurables de parada/repostaje con aprobación obligatoria previa y opción de posponer (*snooze*). Para gasolineras, al acercarse a un umbral de distancia (`5 km`), se muestra un segundo botón con la siguiente gasolinera más cercana para permitir decidir si repostar en la próxima o continuar.

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - Edge Function `GET /functions/v1/pois-proxy` con caché TTL **`7 días`** para POIs estáticos OSM y **`12 h`** para precios de combustible de la **API oficial del Ministerio (España)**, y *rate limit* **`15 req/min`** por `uid`.
  - Validación de cobertura geográfica España (`Q-06`): fuera de España, `pois-proxy` devuelve `422 GEO_OUT_OF_COVERAGE` para consultas de precios de combustible.
  - 5 categorías de POIs (`fuel`, `rest_area`, `lodging`, `restaurant`, `tourism`) con herencia desde `GroupSettingsDTO.default_poi_categories` y *override* individual por usuario.
  - Destacado visual en conducción: gasolineras a escala **`1.25x`** con mayor contraste; resto de POIs a **`0.85x`** y **`65%`** opacidad.
  - Widget de **Próxima Parada Más Cercana** por tipo (sustituye al antiguo *Top 3* y elimina el selector `separated` | `unified`), mostrando **solo 1 parada más cercana** por tipo con distancia determinista desde el conductor (KM/m restantes) y botón de añadir parada:
    - Próxima **gasolinera** más cercana (`fuel`). Al estar a **`<= 5.0 km`** (o **`<= 4 min`** de ETA) de dicha gasolinera, se añade un **segundo botón** con la **siguiente gasolinera más cercana** mostrando siempre su **distancia absoluta desde el conductor** (sin métricas comparativas como `+X km más allá`). Histéresis: se oculta solo si `dist > 5.5 km` (y `ETA > 4.5 min`) o tras rebasar la 1.ª gasolinera. Se pre-calienta en la matriz de routing desde `<= 6.0 km`. Si `next_fuel` supera la autonomía restante del vehículo (`remainingRangeKm`), puede destacarse en ámbar.
    - Próximo **restaurante** más cercano (`restaurant`).
    - Próxima **zona de descanso** más cercana (puede ser cualquier zona donde se pueda parar, sin prioridad sobre paradas específicas; el botón específico de **zona de descanso** se activa únicamente cuando la parada es **puramente de descanso**).
    - **Unificación de iconos en paradas coincidentes o cercanas:** cuando una parada combina servicios o hay POIs distintos físicamente cercanos entre sí, se unifican en **un solo botón** mostrando juntos los iconos aplicables (ej. `rest_area` + `fuel`, `fuel` + `restaurant`).
    - Formato de distancia determinista desde el conductor: `4.2 km` si `>= 1 km`; redondeo a `50 m` si `< 1 km` (ej. `650 m`).
  - Algoritmo anti-desvío en `@packride/geo-core` / `pois-proxy`: descarta `oneway=yes` en sentido contrario, `Δd > 1.5 km` o `Δt > 3 min`. Expulsa automáticamente el POI al superar `s_usuario > s_salida + 30 m`.
  - Recordatorios automáticos de parada/combustible (`stop_frequency_km`, default `100 km`, y `auto_suggest_fuel_on_limit`, default `true`) con aprobación obligatoria previa y *snooze* (`+15 km` o `+15 min`, **máx. `3` posposiciones**).
- **Excluido de esta *feature* / No-Scope v1:**
  - Precios de combustible en tiempo real fuera de España (`Q-06`).
  - Filtrado automático de alojamientos por rating (`> 4.3`) o rango de precios en `pois-proxy` (No-Scope v1).
  - Llamadas directas desde `apps/mobile` a OSM o API del Ministerio (`CONST-CTR-005`).

### Contexto de negocio y técnico

Las apps de navegación convencionales suelen sugerir gasolineras en el sentido contrario de autovías o con desvíos largos. Al combinar datos OSM + API Ministerio de España (coste €0) con un *Detour Check* determinista y caché de largo TTL (`12 h` / `7 d`), se protegen cuotas y se mejora la seguridad vial.

### Constitución y ADRs aplicables

- **Constitución:** `CONST-ARCH-001`, `CONST-CTR-001`, `CONST-CTR-005`, `CONST-QA-002`, `CONST-QA-004`.
- **ADRs:** `ADR-010` (Proxy OSM/Ministerio ES, caché TTL, cobertura España `Q-03`/`Q-06`).

## Flujos, reglas de negocio y user stories

### Recorrido principal

1. El cliente solicita POIs por categoría y corredor/bbox a `GET /functions/v1/pois-proxy` (en caída de red usa caché local del corredor `± 2 km`).
2. `pois-proxy` responde con caché TTL (`7 d` OSM / `12 h` combustible ES) y valida `oneway=yes` + desvío (`Δd <= 1.5 km`, `Δt <= 3 min`).
3. En conducción (`P-06`), el mapa escala gasolineras a `1.25x` y el Widget de Próxima Parada muestra únicamente la parada más cercana válida por cada tipo (gasolinera, restaurante y zona de descanso únicamente si es puramente de descanso). Si una zona de descanso coincide o está próxima a otra parada (ej. gasolinera o restaurante), o si gasolinera y restaurante están juntos, se unifican en un solo botón con ambos iconos. Cuando el conductor está a `<= 5.0 km` (o `<= 4 min` de ETA) de la gasolinera mostrada, aparece un segundo botón con la siguiente gasolinera más cercana y su **distancia absoluta desde el conductor** (con histéresis de ocultación en `> 5.5 km` y pre-calentamiento de matriz en `<= 6.0 km`).
4. Al cruzar `s_usuario > s_salida + 30 m`, la parada se expulsa del widget y asciende la siguiente candidata válida (y se recalcula el umbral e histéresis de la 2.ª gasolinera).
5. Cuando se alcanza `stop_frequency_km` (o el umbral de autonomía si `auto_suggest_fuel_on_limit = true`), aparece alerta visual + TTS pidiendo aprobación (**Sí** / **No** / **Posponer**). Solo tras **Sí** se añade el *waypoint* (vía flujo de propuesta/líder), proponiendo siempre la **gasolinera principal** (nunca la 2.ª automáticamente).

### Estados, transiciones y concurrencia

- **Widget de Próxima Parada:** `DrivingActive` -> evento `s_usuario > s_salida + 30 m` -> `NearestStopUpdated` (reemplaza la parada superada por la siguiente válida). Si la gasolinera principal alcanza `dist <= 5.0 km` (o `ETA <= 4 min`), se expone la 2.ª gasolinera más cercana como segundo botón (siempre con distancia absoluta desde el conductor; se oculta solo si `dist > 5.5 km` y `ETA > 4.5 min`).
- **Recordatorios (`P-07`):** `AlertShown` -> `Posponer` (si `snoozes < 3`) -> `Snoozed` (`+15 km` o `+15 min`). Si `snoozes == 3`, deshabilita **Posponer** y deja solo **Sí** / **No**.

### Reglas de negocio e invariantes

- Prohibido modificar la ruta automáticamente al saltar un recordatorio sin recibir **"Sí"** explícito.
- Límite máximo de *snooze* fijado en **`3` posposiciones** (`OPEN-05` / `GAP-06`).
- Cobertura de precios de combustible acotada exclusivamente a España (`422 GEO_OUT_OF_COVERAGE` fuera de cobertura).
- Cero llamadas directas a terceros desde `apps/mobile` (`CONST-CTR-005`).

### User stories trazables

- **US-07:** Capas de POIs, destacado de gasolineras y Widget de *"Próxima Parada Más Cercana"* anti-desvío (`AC-07.1`, `AC-07.2`, `AC-07.3`).
- **US-11:** Recordatorios con aprobación obligatoria y *snooze* (`AC-11.2`, `AC-11.3`).

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

| Operación | Transporte / Ruta | Auth | Idempotencia | Filtros / Notas |
| :--- | :--- | :--- | :--- | :--- |
| POIs y precios combustible | Edge Fn `GET /functions/v1/pois-proxy` | JWT | Sí (cacheable) | `category`, `bbox`/corredor; caché `7 d` OSM / `12 h` Ministerio ES; `15 req/min`. |

### DTOs, schemas y errores

- **Enums y tipos (`@packride/shared-types`):**
  - `PoiCategory = 'fuel' | 'rest_area' | 'lodging' | 'restaurant' | 'tourism'`
  - *Deprecado / a retirar en código:* `Top3Layout = 'separated' | 'unified'` (sustituido por vista única de próxima parada más cercana por tipo con umbral de `5 km` para 2.ª gasolinera).
- **Errores:** `UNAUTHORIZED` (`401`), `VALIDATION_ERROR` (`422`), `GEO_OUT_OF_COVERAGE` (`422`), `UPSTREAM_TIMEOUT` (`504`), HTTP `429` (*rate limit*).

### Dependencias upstream y downstream

- **Upstream:** `FEAT-001` (`@packride/geo-core`), `FEAT-006` (autonomía y `fuel_type`), `FEAT-003` (`default_poi_categories` y config *snooze* en `GroupSettingsDTO`), `FEAT-004` (`routing-proxy` para *Detour Check*), `FEAT-005` (progreso `s`).
- **Downstream:** `FEAT-008` (toque en botón de añadir parada del POI / Widget de Próxima Parada dispara `stop-proposals`), `FEAT-009` (paridad voz/widget en `Sí`/`No`/`Posponer` y `SNOOZE_REMINDER`), `FEAT-011` (POIs de categoría `lodging` por proximidad).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Destacado de gasolineras y herencia):**
  - **Dado** un mapa en Modo Conducción con categorías heredadas del Lobby,
  - **Cuando** el usuario realiza un *override* local y visualiza el mapa,
  - **Entonces** respeta su selección individual y renderiza gasolineras a `1.25x` frente a `0.85x` / `65%` del resto de POIs.
- **AC-02 (Filtro anti-desvío, parada más cercana, unificación de iconos, umbral `5 km` con histéresis y expulsión tras salida):**
  - **Dado** candidatos de POIs en ruta,
  - **Cuando** `@packride/geo-core` y `pois-proxy` evalúan las próximas paradas,
  - **Entonces** descartan `oneway=yes` contrario, `Δd > 1.5 km` o `Δt > 3 min`, muestran **únicamente 1 parada más cercana por tipo** con distancia determinista desde el conductor y botón de añadir parada, activan la **zona de descanso** por separado solo cuando es puramente de descanso (sin prioridad sobre paradas específicas), unifican en **un solo botón con iconos combinados** las paradas coincidentes o cercanas (ej. `rest_area` + `fuel`, `fuel` + `restaurant`), muestran una **2.ª gasolinera más cercana** (distancia absoluta desde el conductor, sin métricas comparativas) al llegar a `<= 5.0 km` o `<= 4 min` de ETA (histéresis `> 5.5 km`, pre-calentamiento `<= 6.0 km`, resaltado ámbar opcional si excede autonomía restante), formatean `< 1 km` redondeado a `50 m` y `>= 1 km` con 1 decimal, y expulsan el POI cuando `s_usuario > s_salida + 30 m`.
- **AC-03 (Cobertura España y caché TTL):**
  - **Dado** una petición de precios de combustible a `pois-proxy`,
  - **Cuando** las coordenadas están fuera de España,
  - **Entonces** responde `422 GEO_OUT_OF_COVERAGE`; dentro de España cachea precios `12 h`, POIs OSM `7 d` y aplica `15 req/min`.
- **AC-04 (Recordatorios y límite de *snooze*):**
  - **Dado** un recordatorio activo por umbral de distancia/combustible,
  - **Cuando** el usuario pulsa **Posponer** 3 veces consecutivas,
  - **Entonces** cada posposición aplaza `+15 km` o `+15 min` y en el aviso posterior **Posponer** queda deshabilitado dejando solo **Sí** / **No**.

### Casos borde

- Fallo de `pois-proxy` o pérdida de red en marcha: usa caché local de POIs del corredor (`± 2 km`).
- Fallo temporal de la API del Ministerio de España: mantiene últimos precios cacheados (`TTL 12 h`) y no bloquea la visualización de gasolineras OSM.

### Definition of Done (DoD)

- [ ] Cobertura `>= 85%` en `@packride/geo-core` (anti-desvío, formateo de distancias, expulsión `+30 m`).
- [ ] Tests `Deno Test` de `pois-proxy` con *mocks* TB-3 (caché `12 h` / `7 d`, `422 GEO_OUT_OF_COVERAGE`, `504 UPSTREAM_TIMEOUT`, `429`).
- [ ] Verificación de cero llamadas directas a OSM o API Ministerio desde `apps/mobile`.
- [ ] `ESLint`, `tsc --noEmit` y revisión adicional de seguridad/backend por `supabase/functions/pois-proxy`.

## Trazabilidad y preguntas abiertas

### Trazabilidad con fuentes de verdad

- `constitution.md` (`CONST-CTR-005`, `CONST-QA-002`, `CONST-QA-004`).
- `docs/contratos_de_datos_y_api_packride_v1.md` (`§2.1`–`§2.2`, `§3.1`–`§3.2`, `GAP-02`, `GAP-06`).
- `docs/matriz_de_flujos_y_estados_packride_v1_0.md` (`P-06`, `P-07`, `§2`, `OPEN-05`).
- `docs/architecture_decision_records_adr_packride_v1.md` (`ADR-010`, `Q-03`, `Q-06`).
- `docs/prd_y_alcance_mvp_packride.md` (`US-07`, `US-11`).

### Preguntas abiertas y supuestos bloqueantes

- `[TBD]` **Esquema JSON exacto de respuesta de `pois-proxy`** (campos de precio por `FuelType`, `exit_s_m`, `detour_distance_m`, `detour_duration_sec`, `oneway`) y polígono/bbox exacto de España para `GEO_OUT_OF_COVERAGE`: definir en `/speckit-plan`.
- `[SUPUESTO]` **Tamaño de celda geográfica** para la caché de `7 días` de POIs OSM y **radio de proximidad** para unificar iconos de paradas cercanas (ej. `rest_area` + `fuel` o `fuel` + `restaurant`): no están especificados en `docs/`; definir en `/speckit-plan`.
