# FEAT-007: POIs, Top 3 Anti-Desvío y Recordatorios

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-007`
- **Slug:** `pois-top3-anti-desvio-y-recordatorios`
- **Destino:** `docs/features/07-pois-top3-anti-desvio-y-recordatorios-feature.md`
- **Ámbito:** MVP v1 — Proxy `pois-proxy` (OSM + API Ministerio España), 5 categorías de POIs, destacado de gasolineras, Widget *Top 3* anti-desvío y recordatorios de distancia/combustible con *snooze*
- **Prioridad:** P1 (valor diferencial para rutas en moto en España)

### Propósito

Mostrar de forma limpia las 3 próximas gasolineras o áreas de interés realmente accesibles en el sentido de marcha (sin rodeos ni sentido contrario), con precios reales en España, y lanzar recordatorios configurables de parada/repostaje con aprobación obligatoria previa y opción de posponer (*snooze*).

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - Edge Function `GET /functions/v1/pois-proxy` con caché TTL **`7 días`** para POIs estáticos OSM y **`12 h`** para precios de combustible de la **API oficial del Ministerio (España)**, y *rate limit* **`15 req/min`** por `uid`.
  - Validación de cobertura geográfica España (`Q-06`): fuera de España, `pois-proxy` devuelve `422 GEO_OUT_OF_COVERAGE` para consultas de precios de combustible.
  - 5 categorías de POIs (`fuel`, `rest_area`, `lodging`, `restaurant`, `tourism`) con herencia desde `GroupSettingsDTO.default_poi_categories` y *override* individual por usuario.
  - Destacado visual en conducción: gasolineras a escala **`1.25x`** con mayor contraste; resto de POIs a **`0.85x`** y **`65%`** opacidad.
  - Widget *Top 3* configurable (`separated` | `unified`) con formato de distancia (`4.2 km` si `>= 1 km`; redondeo a `50 m` si `< 1 km`, ej. `650 m`).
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
3. En conducción (`P-06`), el mapa escala gasolineras a `1.25x` y el Widget *Top 3* muestra los 3 próximos candidatos válidos.
4. Al cruzar `s_usuario > s_salida + 30 m`, el POI se expulsa del *Top 3* y asciende el siguiente.
5. Cuando se alcanza `stop_frequency_km` (o el umbral de autonomía si `auto_suggest_fuel_on_limit = true`), aparece alerta visual + TTS pidiendo aprobación (**Sí** / **No** / **Posponer**). Solo tras **Sí** se añade el *waypoint* (vía flujo de propuesta/líder).

### Estados, transiciones y concurrencia

- **Widget *Top 3*:** `DrivingActive` -> evento `s_usuario > s_salida + 30 m` -> `Top3Updated`.
- **Recordatorios (`P-07`):** `AlertShown` -> `Posponer` (si `snoozes < 3`) -> `Snoozed` (`+15 km` o `+15 min`). Si `snoozes == 3`, deshabilita **Posponer** y deja solo **Sí** / **No**.

### Reglas de negocio e invariantes

- Prohibido modificar la ruta automáticamente al saltar un recordatorio sin recibir **"Sí"** explícito.
- Límite máximo de *snooze* fijado en **`3` posposiciones** (`OPEN-05` / `GAP-06`).
- Cobertura de precios de combustible acotada exclusivamente a España (`422 GEO_OUT_OF_COVERAGE` fuera de cobertura).
- Cero llamadas directas a terceros desde `apps/mobile` (`CONST-CTR-005`).

### User stories trazables

- **US-07:** Capas de POIs, destacado de gasolineras y Widget *"Top 3"* anti-desvío (`AC-07.1`, `AC-07.2`, `AC-07.3`).
- **US-11:** Recordatorios con aprobación obligatoria y *snooze* (`AC-11.2`, `AC-11.3`).

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

| Operación | Transporte / Ruta | Auth | Idempotencia | Filtros / Notas |
| :--- | :--- | :--- | :--- | :--- |
| POIs y precios combustible | Edge Fn `GET /functions/v1/pois-proxy` | JWT | Sí (cacheable) | `category`, `bbox`/corredor; caché `7 d` OSM / `12 h` Ministerio ES; `15 req/min`. |

### DTOs, schemas y errores

- **Enums y tipos (`@packride/shared-types`):**
  - `PoiCategory = 'fuel' | 'rest_area' | 'lodging' | 'restaurant' | 'tourism'`
  - `Top3Layout = 'separated' | 'unified'`
- **Errores:** `UNAUTHORIZED` (`401`), `VALIDATION_ERROR` (`422`), `GEO_OUT_OF_COVERAGE` (`422`), `UPSTREAM_TIMEOUT` (`504`), HTTP `429` (*rate limit*).

### Dependencias upstream y downstream

- **Upstream:** `FEAT-001` (`@packride/geo-core`), `FEAT-006` (autonomía y `fuel_type`), `FEAT-003` (`default_poi_categories` y config *snooze* en `GroupSettingsDTO`), `FEAT-004` (`routing-proxy` para *Detour Check*), `FEAT-005` (progreso `s`).
- **Downstream:** `FEAT-008` (toque en POI / *Top 3* dispara `stop-proposals`), `FEAT-009` (paridad voz/widget en `Sí`/`No`/`Posponer` y `SNOOZE_REMINDER`), `FEAT-011` (POIs de categoría `lodging` por proximidad).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Destacado de gasolineras y herencia):**
  - **Dado** un mapa en Modo Conducción con categorías heredadas del Lobby,
  - **Cuando** el usuario realiza un *override* local y visualiza el mapa,
  - **Entonces** respeta su selección individual y renderiza gasolineras a `1.25x` frente a `0.85x` / `65%` del resto de POIs.
- **AC-02 (Filtro anti-desvío y expulsión tras salida):**
  - **Dado** candidatos de gasolinera en ruta,
  - **Cuando** `@packride/geo-core` y `pois-proxy` evalúan el *Top 3*,
  - **Entonces** descartan `oneway=yes` contrario, `Δd > 1.5 km` o `Δt > 3 min`, formatean `< 1 km` redondeado a `50 m` y `>= 1 km` con 1 decimal, y expulsan el POI cuando `s_usuario > s_salida + 30 m`.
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
- `[SUPUESTO]` **Tamaño de celda geográfica** para la caché de `7 días` de POIs OSM: no está especificado en `docs/`; definir en `/speckit-plan`.
