# Runbook / Plan de Despliegue y Observabilidad — PackRide (v1.1)

**Proyecto:** PackRide — La App para Viajeros  
**Rol:** Senior SRE / DevOps Engineer  
**Plataforma:** iOS & Android (`apps/mobile` — React Native + Expo Prebuild) + Backend Serverless (`supabase/` — Postgres, PostGIS, RLS, Edge Functions, `pg_cron`)  
**Región Backend:** UE (`eu-west-1` Irlanda o `eu-central-1` Fráncfort)  
**Ámbito Geográfico v1:** España  
**Precedencia de Fuentes de Verdad:** ADR > Contrato de Datos y API > Matriz de Flujos y Estados > PRD (v1.0) > Documento de Diseño (v1.7)  
**Principio Rector:** Automatización y observabilidad proporcionales a un MVP de coste €0, sin arquitecturas *enterprise* innecesarias.  
**Estado:** Aprobado para implementación (preguntas abiertas, `[TBD]` y `[SUPUESTO]` resueltos en v1.1)

---

## Configuración y variables de entorno

A continuación se documentan únicamente los nombres de variables, su alcance, obligatoriedad y reglas de validación al arranque. **Prohibido incluir credenciales o secretos reales en código fuente, repositorios o documentación.**

| Variable | Servicio / Módulo | Descripción | Obligatoria | Secreto (Sí/No) | Valor por defecto / Ejemplo seguro | Validación al arranque |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `EXPO_PUBLIC_SUPABASE_URL` | `apps/mobile` | URL pública del proyecto Supabase (Auth, PostgREST, Realtime, Edge Functions). | Sí | No | `https://<project-ref>.supabase.co` | Debe iniciar con `https://` y ser una URL válida; fallo inmediato en *bootstrap* si falta. |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | `apps/mobile` | Clave pública *anon* de Supabase para clientes móviles (el acceso real se restringe vía RLS). | Sí | No | `eyJhbGciOi...` (placeholder no válido) | Cadena JWT no vacía; si falla `signInAnonymously()` por clave inválida o falta de red, la app opera en modo *Local-First* (ADR-004/005) y registra error local. |
| `EXPO_PUBLIC_MAP_STYLE_PRIMARY_URL` | `apps/mobile` | URL del estilo de teselas vectoriales principal (**OpenFreeMap**). | Sí | No | `https://tiles.openfreemap.org/styles/liberty` | URL `https://` válida. Si no responde en runtime, activa *fallback* a MapTiler. |
| `EXPO_PUBLIC_MAP_STYLE_FALLBACK_URL` | `apps/mobile` | URL del estilo de teselas vectoriales de respaldo (**MapTiler** *free tier*). | Sí | No | `https://api.maptiler.com/maps/streets-v2/style.json?key=<KEY>` | URL `https://` válida verificada al inicializar `MapLibre`. |
| `EXPO_PUBLIC_MAPTILER_API_KEY` | `apps/mobile` | Clave de *free tier* de MapTiler para el proveedor de mapas *fallback* (ADR-009). | Condicional (solo si se activa *fallback*) | Sí (restringida por *bundle ID*/dominio) | `<MAPTILER_FREE_TIER_KEY>` | No vacía si se invoca *fallback*; si falta o falla, no bloquea el arranque del mapa mientras OpenFreeMap responda y registra `warn` en log estructurado. |
| `EXPO_PUBLIC_APP_ENV` | `apps/mobile` | Identificador de entorno de ejecución. | Sí | No | `development` \| `production` | Enum estricto; por defecto `production` en *release builds*. |
| `SUPABASE_URL` | `supabase/functions` (Edge Functions) | URL interna de la instancia Supabase para ejecutar llamadas desde Edge Functions. | Sí | No | `https://<project-ref>.supabase.co` | Inyectada por plataforma; aborta ejecución de la función si es `undefined`. |
| `SUPABASE_ANON_KEY` | `supabase/functions` | Clave pública usada para validar contexto de usuario cuando aplica RLS. | Sí | No | `<SUPABASE_ANON_KEY>` | Cadena no vacía; HTTP `500` si falta al inicializar el *handler*. |
| `SUPABASE_SERVICE_ROLE_KEY` | `supabase/functions` | Clave privilegiada para operaciones atómicas de servidor (`stop_proposals`, `account-delete`). | Sí | **Sí** | `<SERVICE_ROLE_KEY>` (solo en Secrets de Supabase) | Nunca debe exponerse al cliente móvil. Aborta si no existe en entorno Edge. |
| `VALHALLA_BASE_URL` | `supabase/functions/routing-proxy` | URL del servidor **Valhalla** para cálculo de rutas y *Detour Check*. | Sí | No | `https://valhalla1.openstreetmap.de` | URL `https://` válida; ante *timeout* (`> 4 s`) o `5xx`, conmuta a `OSRM_BASE_URL`. |
| `OSRM_BASE_URL` | `supabase/functions/routing-proxy` | URL del servidor **OSRM** como respaldo de *routing* (ADR-010). | Sí | No | `https://router.project-osrm.org` | URL `https://` válida. |
| `PHOTON_BASE_URL` | `supabase/functions/geocoding-proxy` | URL del servidor **Photon** para autocompletado de direcciones OSM (ADR-010). | Sí | No | `https://photon.komoot.io` | URL `https://` válida. |
| `FUEL_MINISTRY_API_URL` | `supabase/functions/pois-proxy` | Endpoint de la API oficial de precios de combustible del Ministerio (España, ADR-010). | Sí | No | `https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/` | URL `https://` válida; caché obligatoria de `12 h` en Postgres/Edge. |
| `RATE_LIMIT_GEOCODING_MIN` | `supabase/functions/geocoding-proxy` | Límite de peticiones por minuto por `uid` en geocoding (alineado con *Threat Model v1.1*). | Sí | No | `20` | Entero positivo; HTTP `429` al superar el límite. |
| `RATE_LIMIT_ROUTING_MIN` | `supabase/functions/routing-proxy` | Límite de peticiones por minuto por `uid` en cálculo de rutas (*Threat Model v1.1*). | Sí | No | `10` | Entero positivo; HTTP `429` al superar el límite. |
| `RATE_LIMIT_POIS_MIN` | `supabase/functions/pois-proxy` | Límite de peticiones por minuto por `uid` en POIs y gasolineras (*Threat Model v1.1*). | Sí | No | `15` | Entero positivo; HTTP `429` al superar el límite. |
| `RATE_LIMIT_PROPOSALS_MIN` | `supabase/functions/stop-proposals` | Límite de propuestas por minuto por `uid`, además de deduplicación de `60 s` (*Threat Model v1.1*). | Sí | No | `3` | Entero positivo; HTTP `429` al superar el límite. |

---

## Procedimiento de despliegue y migraciones

El despliegue se divide en el backend serverless (**Supabase en región UE**) y el cliente móvil (**React Native / Expo Prebuild**). Para preservar el objetivo de **coste €0 en v1**, no existe un entorno de *staging* permanente en la nube: la CI (GitHub Actions) levanta una instancia **Supabase CLI local efímera** en cada PR para validar migraciones, RLS y tests `Deno` antes de desplegar a producción.

### Precondiciones (*pre-flight checks*)
1. **Validación de monorepo (ADR-001):** Ejecutar `pnpm install --frozen-lockfile` y verificar compilación de paquetes compartidos (`packages/shared-types`, `packages/geo-core`, `packages/voice-intents`, `packages/vehicle-catalog`), *typecheck* (`tsc --noEmit`) y tests unitarios/contrato (`Vitest`).
2. **Validación de secretos:** Confirmar que `SUPABASE_SERVICE_ROLE_KEY`, `EXPO_PUBLIC_MAPTILER_API_KEY` (si aplica) y las URLs de proveedores externos están cargadas en el gestor de secretos de Supabase (*Dashboard / CLI*), **nunca** en archivos `.env` versionados.
3. **Estado de base de datos:** Confirmar acceso con `supabase CLI`, verificar que las extensiones requeridas (`postgis`, `pg_cron`) están habilitadas en el proyecto destino y comprobar que no existen bloqueos largos activos.
4. **Respaldo previo:** Confirmar disponibilidad del último *snapshot* / *backup* diario automático de Supabase antes de ejecutar migraciones DDL.

### Orden secuencial de despliegue
1. **Base de datos y migraciones SQL (`supabase/migrations/`):**
   - Aplicar migraciones de esquema en orden cronológico (`supabase db push`):
     1. Extensiones (`postgis`, `pg_cron`).
     2. Tablas base: `profiles`, `vehicles`, `groups`, `group_members`, `group_routes`, `stop_proposals`, `stop_votes`, `trip_logs`, y tablas de caché de *proxies* (`12 h` combustible, `7 días` POIs OSM, `15 min` rutas/geocoding).
     3. Índices (incluido el índice único parcial de **1 Copiloto por vehículo** `(group_id, vehicle_id) WHERE is_copilot = true`, índices geoespaciales PostGIS e índices de `updated_at` para sincronización LWW).
     4. *Triggers* y funciones transaccionales (evaluación atómica de consenso de paradas ADR-008, bloqueo de cambio de `leader_id` si `IS_DRIVING = true`).
     5. Políticas **RLS** estrictas (solo el Líder edita `group_routes`; solo miembros leen/escriben en su sala; canal privado `group:{id}:telemetry` en `realtime.messages`).
     6. Trabajos `pg_cron` (purga de usuarios anónimos inactivos $> 90\text{ días}$ y salas expiradas $> 30\text{ días}$ según ADR-005 y *Threat Model v1.1*).
2. **Compatibilidad hacia atrás (estrategia *Expand-and-Contract*):**
   - Dado que los clientes móviles actualizan de forma asíncrona (tiendas iOS/Android), las migraciones en v1 deben ser aditivas siempre que sea posible: añadir columnas como *nullable* o con valor `DEFAULT` (ej. valores por defecto de `GroupSettingsDTO`: `stop_frequency_km = 100`, `vote_timeout_sec = 10`, `lagging_threshold_min = 2`, `off_route_leader_alert_km = 3`).
3. **Despliegue de Supabase Edge Functions:**
   - Desplegar las funciones (`routing-proxy`, `geocoding-proxy`, `pois-proxy`, `stop-proposals`, `stop-votes`, `trip-complete`, `account-delete`) con `supabase functions deploy`.
   - Verificar que `SUPABASE_SERVICE_ROLE_KEY` solo se usa dentro del entorno seguro del servidor.
4. **Publicación de Cliente Móvil (`apps/mobile`):**
   - Generar *Development/Production Builds* nativos (`ios/` y `android/`) vía Expo Prebuild (ADR-002), asegurando permisos nativos de GPS en segundo plano (*Foreground Service*), Bluetooth HFP, cámara (QR) y modelo **Vosk** en español empaquetado localmente (ADR-012).
   - Distribuir primero en pista interna (TestFlight / Google Play Internal Testing) antes de liberar a producción.

### *Smoke tests* mínimos de validación
Ejecutar tras cada despliegue antes de dar por cerrada la ventana:
1. **Identidad anónima (ADR-005):** Arrancar cliente limpio con red -> confirmar obtención de `uid` y JWT válido vía `signInAnonymously()` almacenado en `expo-secure-store`.
2. **Modo *Local-First* offline (ADR-004):** Activar modo avión -> crear/editar `VehicleProfileDTO` en SQLite -> confirmar persistencia local tras reiniciar la app.
3. **Proxy de rutas y POIs (ADR-010):** Solicitar autocompletado en `geocoding-proxy` (Photon) y ruta de prueba en España (`routing-proxy` / Valhalla) -> verificar HTTP `200`, exclusiones aplicadas y *Detour Check* ($\Delta d \le 1.5\text{ km}$, $\Delta t \le 3\text{ min}$).
4. **Sala y Realtime dual (ADR-007):** Crear grupo, generar QR, unir segundo dispositivo -> comprobar recepción de `telemetry_frame` vía **Broadcast** privado (sin escritura en Postgres) y sincronización de `group_routes` / `stop_proposals` vía **Postgres Changes**.
5. **Consenso atómico (ADR-008):** Lanzar propuesta de parada de tipo repostaje con 2 conductores *claimed* activos -> verificar ventana de `10 s` y resolución automática a `expired_approved` tras *timeout* sin voto.
6. **Voz offline (ADR-012):** En modo avión, validar activación por botón Bluetooth HFP / Widget espejo y ejecución local con latencia $< 100\text{ ms}$.

---

## Plan de rollback y recuperación

### Criterios de disparo del *rollback*
Se activa el procedimiento de reversión si tras el despliegue ocurre cualquiera de las siguientes condiciones:
- Fallo de `signInAnonymously()` o errores `5xx` sostenidos en Edge Functions críticas (`routing-proxy`, `geocoding-proxy`, `pois-proxy`, `stop-proposals`, `stop-votes`, `account-delete`).
- Violación detectada en políticas RLS (un usuario puede leer/modificar datos de un grupo ajeno o editar `group_routes` sin ser Líder).
- Degradación crítica de la app móvil en *smoke tests* (crashes al abrir MapLibre, fallo de *Foreground Service* GPS o bloqueo de UI en Modo Conducción).
- Corrupción o inconsistencia en el cálculo atómico de votaciones (`stop_proposals` / `stop_votes`).

### Pasos para revertir aplicación y migraciones
1. **Edge Functions:**
   - Hacer *checkout* del commit/tag previo estable en el monorepo y re-desplegar las funciones afectadas con `supabase functions deploy <nombre-funcion>`.
   - Si el fallo proviene de un proveedor externo (`OpenFreeMap` o `Valhalla`), conmutar las variables de entorno hacia el *fallback* configurado (`EXPO_PUBLIC_MAP_STYLE_FALLBACK_URL` / `OSRM_BASE_URL`) sin necesidad de recompilar la app en servidor.
2. **Base de datos y migraciones (PostgreSQL / Supabase):**
   - **Si la migración es reversible (ej. nueva tabla/índice/trigger defectuoso):** Ejecutar el script `down` correspondiente validado previamente en Supabase CLI local efímero para restaurar triggers, funciones o políticas RLS anteriores.
   - **Si la migración NO es reversible (ej. borrado/transformación destructiva de columna o datos):** Aplicar estrategia ***roll-forward*** (publicar una nueva migración correctiva que restaure la compatibilidad hacia atrás con los clientes activos en calle). Como último recurso ante pérdida de integridad grave, restaurar desde el último *snapshot* / *backup* diario de Supabase (**RPO $\le 24\text{ h}$**, sin PITR en *free tier*).
3. **Cliente móvil (`apps/mobile`):**
   - Pausar el despliegue gradual (*staged rollout*) en App Store Connect / Google Play Console.
   - **Cambios JS/TS sin impacto nativo:** Revertir en minutos al último *bundle* estable mediante **EAS Update (OTA, *free tier*)**.
   - **Cambios nativos (MapLibre, Vosk, permisos):** Promover el *build* anterior como *rollback* a través de App Store / Google Play.

### Verificación posterior al restablecimiento
1. Re-ejecutar los 6 *smoke tests* mínimos de validación.
2. Verificar en los logs de Supabase que los errores `5xx` y `401/403` anómalos han vuelto a su línea base.
3. Confirmar en SQLite local (dispositivo de prueba) que la cola *outbox* sincroniza cambios pendientes sin duplicar ni sobrescribir datos de usuarios con `updated_at` más reciente.

---

## Healthchecks, logs, trazas y alertas básicas

En coherencia con el principio de coste €0 y backend serverless sobre Supabase (ADR-006), la observabilidad v1 se apoya en los mecanismos nativos de Supabase y métricas ligeras de cliente, evitando *stacks* enterprise (ej. Prometheus/Grafana/Datadog auto-alojados) fuera de alcance.

### *Healthchecks* (*liveness* y *readiness*)
| Comprobación | Tipo | Endpoint / Método | Dependencias críticas validadas | Criterio OK |
| :--- | :--- | :--- | :--- | :--- |
| **API / Auth Supabase** | Liveness | `GET <SUPABASE_URL>/auth/v1/health` | Servicio Supabase Auth y conectividad PostgREST. | HTTP `200`. |
| **Proxies Edge (`routing-proxy`, `pois-proxy`)** | Readiness | `GET /functions/v1/<fn>/health` (comprobación sintética ligera) | Conectividad saliente hacia Valhalla/OSRM, Photon y API Ministerio (España); acceso de lectura a caché Postgres. | HTTP `200` con JSON `{ "status": "ok", "provider": "primary|fallback" }`. |
| **Realtime (Broadcast / Postgres Changes)** | Readiness | Suscripción de prueba en canal efímero durante validación | Disponibilidad del broker WebSocket de Supabase Realtime. | Confirmación `SUBSCRIBED` en `< 5 s`. |
| **MapLibre Tiles (Cliente)** | Readiness local | Carga de estilo `OpenFreeMap` al iniciar mapa | Disponibilidad de teselas vectoriales; activa *fallback* a `MapTiler` si falla. | Render inicial correcto o conmutación transparente a *fallback*. |

### Formato de logs estructurados
Todas las Edge Functions (`supabase/functions`) y los logs de diagnóstico locales de `apps/mobile` deben emitir eventos en formato **JSON estructurado**:
- **Campos mínimos obligatorios:** `timestamp` (ISO-8601 UTC), `level` (`debug` \| `info` \| `warn` \| `error`), `service` (ej. `routing-proxy`, `stop-consensus`, `sync-engine`), `event` (identificador corto, ej. `route_fallback_triggered`), `correlation_id` / `request_id` (UUID v4 propagado desde el cliente en cabecera HTTP `x-request-id` si aplica), `duration_ms` (en operaciones de red/transacciones), `status_code` y `error_code` (según catálogo de errores del Contrato de Datos y API).
- **Exclusión estricta de PII y secretos:** Prohibido registrar en logs contraseñas, correos electrónicos, tokens JWT, `SUPABASE_SERVICE_ROLE_KEY`, claves de APIs, coordenadas GPS exactas vinculadas a un `uid`, texto libre de búsquedas de geocoding (`q`) o contenido crudo de transcripciones de voz.

### Trazas básicas en flujos críticos
Sin introducir un colector distribuido (OpenTelemetry externo) en v1, el `correlation_id` (`request_id`) se propaga de extremo a extremo en los siguientes flujos críticos:
1. **Propuesta y cierre de parada (ADR-008):** desde la acción del usuario en `apps/mobile` -> Edge Function de consenso -> transacción en Postgres (`stop_proposals`/`stop_votes`) -> emisión de *Postgres Change*.
2. **Cálculo de ruta y *Detour Check* (ADR-010):** desde `routing-proxy` -> llamada a Valhalla (o *fallback* OSRM) -> registro de acierto/fallo de caché (`cache_hit: true|false`).
3. **Eliminación de cuenta (`account-delete`, ADR-005 / US-02):** traza de auditoría mínima (sin PII) confirmando borrado en Auth y anonimización de históricos compartidos.

### Catálogo de alertas v1
| Señal | Condición / Umbral | Severidad | Acción inmediata |
| :--- | :--- | :--- | :--- |
| **Tasa de errores en Edge Functions** | Errores `5xx` $> 2\%$ durante $5\text{ min}$ (con mínimo $20\text{ req}$) | Crítica (P1) | Revisar logs de Edge Functions en Supabase; comprobar cuota/caída de proveedor externo y ejecutar *rollback* si coincide con un despliegue reciente. |
| **Fallos de *routing* / Conmutación a OSRM** | Activación sostenida de *fallback* OSRM $> 10\text{ min}$ | Alta (P2) | Verificar disponibilidad de `VALHALLA_BASE_URL` y vigencia de caché de rutas (`15 min`). |
| **Fallo de API Ministerio (Combustible España)** | HTTP `!= 200` en 2 refrescos consecutivos | Media (P3) | Mantener últimos precios cacheados (`TTL 12 h`) y registrar incidente; verificar cambios en el endpoint oficial. |
| **Fallo en purga automática `pg_cron`** | Última ejecución fallida en `cron.job_run_details` | Media (P3) | Revisar permisos SQL del job de purga de anónimos inactivos ($> 90\text{ días}$) y salas expiradas ($> 30\text{ días}$); re-ejecutar manualmente si procede. |
| **Límites de capa gratuita Supabase** | Uso de DB / Bandwidth / Realtime $> 80\%$ del límite del plan | Alta (P2) | Auditar tráfico de Realtime (confirmar que GPS va solo por Broadcast y no por Postgres Changes) y revisar TTL de caché. |
| **Anomalías de Auth / RLS** | Pico $> 25$ errores `401`/`403` en $5\text{ min}$ desde una misma IP/`uid` | Alta (P2) | Inspeccionar logs buscando intentos de abuso/IDOR o desincronización de políticas RLS tras migración. |

---

## Trazabilidad y registro de resoluciones v1.1

### Trazabilidad con ADRs, Contratos y Flujos Críticos
| Elemento del Runbook | Referencia ADR / Contrato / PRD |
| :--- | :--- |
| Monorepo y compilación previa | **ADR-001** (pnpm + Turborepo, paquetes compartidos) |
| Build móvil nativo (GPS, Bluetooth HFP, MapLibre, Vosk) | **ADR-002** (Expo + Prebuild), **ADR-012** (Vosk offline) |
| Resiliencia offline y *smoke test* SQLite | **ADR-004** (SQLite + MMKV + LWW), PRD **US-01** / **AC-01.4** |
| Variables Supabase, `signInAnonymously()` y purga `pg_cron` | **ADR-005** (Auth anónima), **ADR-006** (Postgres + PostGIS + RLS), PRD **US-02** / **AC-02.4** |
| Separación Broadcast vs Postgres Changes en validación y alertas | **ADR-007** (Sincronización dual), PRD **US-08**, *Threat Model v1.1* |
| Despliegue transaccional de votación y *smoke test* de `10 s` | **ADR-008** (Consenso atómico y reglas Q-01), PRD **US-09** |
| Variables y *fallback* OpenFreeMap / MapTiler | **ADR-009** (Q-04), PRD **US-06** / **US-08** |
| Proxies `routing-proxy`, `geocoding-proxy`, `pois-proxy`, cachés (`12 h`, `7 d`, `15 min`) y *rate limits* | **ADR-010** (Q-03, Q-06), PRD **US-07**, *Threat Model v1.1* |
| Fin de viaje manual en Lobby y umbrales por defecto (`> 2 min`, `> 3 km`) | **ADR-011** (Q-02, Q-07), `GroupSettingsDTO` |

### Resoluciones aplicadas (cierre de `OPS-01` a `OPS-07`)
| ID | Tipo anterior | Resolución adoptada en v1.1 |
| :--- | :--- | :--- |
| **OPS-01** | `[TBD]` | Fijadas URLs públicas estándar sin coste: `OpenFreeMap` (`tiles.openfreemap.org`), `Valhalla` (`valhalla1.openstreetmap.de`), `OSRM` (`router.project-osrm.org`), `Photon` (`photon.komoot.io`) y API oficial del Ministerio de España. |
| **OPS-02** | `[TBD]` | Fijados umbrales de alerta v1: `5xx > 2%` durante `5 min` (P1), fallback OSRM `> 10 min` (P2), fallo Ministerio en 2 ciclos (P3), cuota Supabase `> 80%` (P2), pico `401/403 > 25` en `5 min` (P2). |
| **OPS-03** | `[TBD]` | Adoptados los límites exactos del *Threat Model v1.1*: `20 req/min` geocoding, `10 req/min` routing, `15 req/min` POIs y `3 req/min` propuestas de parada por `uid`. |
| **OPS-04** | `[TBD]` | Adoptada ruta ligera `GET /functions/v1/<fn>/health` en los proxies Edge (`routing-proxy`, `pois-proxy`) para comprobar conectividad con proveedores y caché Postgres. |
| **OPS-05** | `[SUPUESTO]` | Confirmado uso de capa gratuita Supabase (región UE) con *snapshots* diarios automáticos (**RPO $\le 24\text{ h}$**, sin PITR) y CI con Supabase CLI local efímero (sin *staging* permanente en nube para mantener coste €0). |
| **OPS-06** | `[SUPUESTO]` | Confirmado: la ausencia o fallo de `EXPO_PUBLIC_MAPTILER_API_KEY` no bloquea el arranque del mapa mientras OpenFreeMap esté operativo; únicamente degrada el *fallback* y emite un log `warn`. |
| **OPS-07** | `[SUPUESTO]` | Habilitado **EAS Update (OTA, *free tier*)** para *rollbacks* inmediatos de JS/TS sin pasar por revisión de tienda; cambios nativos se revierten promoviendo el *build* previo en App Store / Google Play. |