# Architecture Decision Records (ADR) — PackRide (v1.0)

**Proyecto:** PackRide — La App para Viajeros  
**Plataforma:** iOS y Android (Multiplataforma) + Backend BaaS  
**Ámbito Geográfico v1:** España  
**Fuente de Verdad:** Documento de Diseño de Producto y Arquitectura (PRD / SDD) v1.7 + PRD Alcance MVP (v1.0) y resoluciones de arquitectura cerradas.  
**Principio Rector:** Soluciones pragmáticas, coste €0 en MVP, *Local-First* y trazabilidad estricta a v1.

---

## Índice de Decisiones

| ID | Título | Estado | Alcance |
| :--- | :--- | :--- | :--- |
| **ADR-001** | Estructura Monorepo (`pnpm` + `Turborepo`) y Fronteras de Módulo | `Aceptado` | `v1` |
| **ADR-002** | Cliente Móvil Multiplataforma: React Native (Expo + Prebuild) | `Aceptado` | `v1` |
| **ADR-003** | Arquitectura Móvil Modular por Capas (Feature-First + Zustand + Refs GeoJSON) | `Aceptado` | `v1` |
| **ADR-004** | Persistencia *Local-First* (SQLite + MMKV) y Respaldo Opcional LWW | `Aceptado` | `v1` |
| **ADR-005** | Identidad *Anonymous-First* con Supabase Auth y Vinculación Sin Pérdida de `uid` | `Aceptado` | `v1` |
| **ADR-006** | Backend Monolítico Serverless sobre Supabase (Postgres + PostGIS + RLS) | `Aceptado` | `v1` |
| **ADR-007** | Sincronización Dual en Tiempo Real (Broadcast Efímero vs. Postgres Changes) | `Aceptado` | `v1` |
| **ADR-008** | Motor de Consenso de Paradas Atómico en Servidor y Reglas de Timeout por Categoría | `Aceptado` | `v1` |
| **ADR-009** | Motor de Mapa y Caché Offline: MapLibre GL Native + OpenFreeMap (Fallback MapTiler) | `Aceptado` | `v1` |
| **ADR-010** | Agregación de Routing, Geocoding y POIs vía Edge Functions (Coste €0, España) | `Aceptado` | `v1` |
| **ADR-011** | Resiliencia Offline, GPS Adaptativo, *Dead Reckoning* y Fin de Viaje en Lobby | `Aceptado` | `v1` |
| **ADR-012** | Motor de Voz Offline Determinista (STT/TTS Nativo + Bluetooth HFP + Vosk) | `Aceptado` | `v1` |

---

## Registro Detallado de Decisiones

### ADR-001: Estructura Monorepo (`pnpm` + `Turborepo`) y Fronteras de Módulo
* **Estado:** `Aceptado` (v1 — 2026-12-30)
* **Contexto y trazabilidad:** El sistema combina una aplicación móvil (`apps/mobile`), un backend en Supabase (`supabase/`) y lógica de dominio crítica que debe ser coherente entre cliente y servidor (tipos de DB/Realtime, proyección lineal $s$ en polilínea, *culling*, *dead reckoning*, parser de voz y catálogo de motos). Trazable al SDD v1.7 (Sección 8 y 10).
* **Decisión:** Adoptar un monorepo gestionado con `pnpm` workspaces y `Turborepo` dividido en `apps/mobile`, `supabase/` y paquetes compartidos (`packages/shared-types`, `packages/geo-core`, `packages/voice-intents`, `packages/vehicle-catalog`).
* **Alternativas descartadas:**
  * *Repositorios separados (polyrepo):* Descartado por overhead de sincronización de contratos DTO/Zod y riesgo de divergencia en la matemática de proyección lineal $s$ entre app y Edge Functions.
  * *Código monolítico dentro de `apps/mobile`:* Descartado porque impide reutilizar tipos y validaciones puras desde `supabase/functions` (Deno/TS).
* **Consecuencias:**
  * *Positivas:* Una sola fuente de verdad para tipos TypeScript, esquemas Zod y lógica pura (`@packride/geo-core`, `@packride/voice-intents`); builds incrementales rápidos.
  * *Trade-offs / Riesgos:* Requiere configuración inicial de resolución de módulos entre Metro (React Native) y Deno (Supabase Edge Functions).

---

### ADR-002: Cliente Móvil Multiplataforma: React Native (Expo + Prebuild)
* **Estado:** `Aceptado` (v1 — 2026-12-30)
* **Contexto y trazabilidad:** La app requiere soporte iOS y Android con acceso nativo de bajo nivel: *Foreground Service* de GPS continuo, foco de audio Bluetooth HFP, *Wake Word* local, cámara QR, MapLibre GL Native y *In-App Browser* (SDD v1.7 Secciones 5, 6, 7.4, 9.1 y 10; PRD US-01 a US-13).
* **Decisión:** Utilizar **React Native con Expo + Prebuild (*Development Builds*)**, generando los proyectos nativos `ios/` y `android/` bajo control del repositorio.
* **Alternativas descartadas:**
  * *Expo Go (managed workflow puro):* Rechazado porque no permite módulos nativos personalizados (MapLibre GL Native, *Foreground Service* avanzado, Bluetooth HFP, Vosk).
  * *Desarrollo nativo separado (Swift + Kotlin):* Rechazado para v1 por duplicar coste y tiempo de desarrollo y romper el principio de equipo/MVP ágil.
  * *Flutter:* Rechazado frente a React Native para mantener un único lenguaje (TypeScript) compartido con Supabase Edge Functions y paquetes del monorepo.
* **Consecuencias:**
  * *Positivas:* Un solo código base en TypeScript con acceso total a APIs nativas críticas en conducción.
  * *Trade-offs / Deuda técnica:* Mayor complejidad en CI/CD y mantenimiento de dependencias nativas al actualizar versiones de Expo SDK.

---

### ADR-003: Arquitectura Móvil Modular por Capas (Feature-First + Zustand + Refs GeoJSON)
* **Estado:** `Aceptado` (v1 — 2026-12-30)
* **Contexto y trazabilidad:** En Modo Conducción el mapa renderiza telemetría GPS de alta frecuencia, cámara 3D *heading-up* y *culling* trasero (`US-06`, `US-08`, SDD v1.7 Sección 9.1). Re-renderizar el árbol React en cada paquete GPS degradaría fluidez y batería.
* **Decisión:** Estructurar `apps/mobile` en módulos *feature-first* (`features/`, `services/`, `ui/`) con stores ligeros y segmentados en **Zustand** (`useAuthStore`, `useGroupStore`, `useDrivingStore`), actualizando las fuentes GeoJSON de **MapLibre GL Native** mediante referencias directas desacopladas del ciclo de render de React.
* **Alternativas descartadas:**
  * *Redux Toolkit global:* Rechazado por *boilerplate* innecesario para el alcance MVP.
  * *React Context / estado en componente de mapa:* Rechazado por provocar re-renders masivos en cada actualización GNSS de $2\text{ s}$–$5\text{ s}$.
* **Consecuencias:**
  * *Positivas:* Aislamiento limpio entre servicios nativos en segundo plano (GPS/Voz) y HUD táctil; rendimiento estable de 60 FPS en el mapa.
  * *Trade-offs:* Mantener sincronizado el estado del mapa por refs exige disciplina para evitar fugas de memoria o desincronización visual al volver del Lobby al Mapa.

---

### ADR-004: Persistencia *Local-First* (SQLite + MMKV) y Respaldo Opcional LWW
* **Estado:** `Aceptado` (v1 — 2026-12-30)
* **Contexto y trazabilidad:** Los datos individuales (ficha técnica de moto, preferencias, bitácora) deben funcionar 100% offline desde el primer arranque incluso sin `uid` remoto (`US-01` / `AC-01.4`, SDD v1.7 Sección 3.2). Los usuarios registrados necesitan respaldo en nube sin sobrescrituras silenciosas (`US-02` / `AC-02.3`).
* **Decisión:** Usar **SQLite** como fuente de verdad local para entidades relacionales (moto, bitácoras, caché de grupo activo, catálogo local y cola *outbox* offline) y **MMKV** para preferencias síncronas ligeras (opacidad, layout Top 3, estado de sesión). La sincronización de respaldo de usuarios registrados es asíncrona con estrategia *Last-Write-Wins* basada en `updated_at`, salvo en *Login con datos locales previos*, donde se exige resolución explícita (*Restaurar nube* / *Fusionar* / *Mantener local*).
* **Alternativas descartadas:**
  * *Backend-First (solo nube):* Rechazado porque rompe el uso offline en carretera y el primer arranque sin cobertura.
  * *Motor CRDT completo (p. ej., Yjs/Automerge/PowerSync):* Rechazado en v1 por sobreingeniería; el alcance individual es de un único usuario por cuenta y no requiere resolución multi-cursor compleja.
* **Consecuencias:**
  * *Positivas:* Respuesta instantánea, resiliencia total sin red y cumplimiento estricto de `US-01` y `US-02`.
  * *Trade-offs / Riesgos:* Si el usuario edita desde dos dispositivos sin conexión simultáneamente, *Last-Write-Wins* por `updated_at` puede descartar cambios intermedios (riesgo aceptado para v1).

---

### ADR-005: Identidad *Anonymous-First* con Supabase Auth y Vinculación Sin Pérdida de `uid`
* **Estado:** `Aceptado` (v1 — 2026-12-30)
* **Contexto y trazabilidad:** PackRide exige eliminar cualquier barrera de registro antes de rodar ("la prueba de la gasolinera"), sin introducir proveedores OAuth (p. ej., *Sign in with Apple*) en v1 (`US-01`, `US-02`, SDD v1.7 Sección 3.1).
* **Decisión:** Ejecutar `signInAnonymously()` en segundo plano con **Supabase Auth** para obtener un `uid` y JWT válidos para *Row Level Security* (RLS). Si no hay red en el primer arranque, la app opera en local (`AC-01.4`) y vincula la identidad anónima al recuperar cobertura. El registro opcional usa **Email + Contraseña** preservando el mismo `uid`, e incluye flujo de borrado de cuenta y respaldos (`AC-02.4`).
* **Alternativas descartadas:**
  * *Login obligatorio previo al uso:* Rechazado por fricción directa contraria al objetivo principal del MVP.
  * *OAuth social (Google / Apple Sign-In):* Descartado en v1 para evitar dependencias y bloqueantes de revisión de tiendas (*Sign in with Apple* obligatorio si se incluye otro OAuth).
  * *Identificadores locales UUID sin JWT remoto:* Rechazado porque no permite aplicar RLS segura en Supabase para salas compartidas.
* **Consecuencias:**
  * *Positivas:* Acceso inmediato sin fricción, seguridad RLS desde el primer día y transición limpia de anónimo a registrado.
  * *Deuda técnica / Mitigación:* Se acumulan usuarios anónimos inactivos en Auth; se mitiga con una tarea `pg_cron` que purga anónimos inactivos $> 90\text{ días}$ y salas expiradas (SDD v1.7 Sección 9.2).

---

### ADR-006: Backend Monolítico Serverless sobre Supabase (Postgres + PostGIS + RLS)
* **Estado:** `Aceptado` (v1 — 2026-12-30)
* **Contexto y trazabilidad:** El MVP exige coste €0, seguridad por grupo/rol (solo el Líder edita `group_routes`, solo miembros leen/escriben en su sala) y soporte geoespacial para rutas y POIs (SDD v1.7 Secciones 4.1, 9.2 y 10).
* **Decisión:** Centralizar el backend en **Supabase** (PostgreSQL + PostGIS + RLS + Edge Functions + `pg_cron`), con tablas `profiles`, `vehicles`, `groups`, `group_members` (`unclaimed`/`claimed`, `leader`/`member`, `is_copilot`), `group_routes`, `stop_proposals`, `stop_votes` y `trip_logs`.
* **Alternativas descartadas:**
  * *Arquitectura de microservicios en nube (AWS/GCP):* Rechazada por violar el alcance MVP, elevar costes fijos y añadir complejidad operativa innecesaria.
  * *Firebase Firestore:* Rechazado por menor idoneidad para consultas geoespaciales (PostGIS), ausencia de SQL relacional para quórum transaccional y menor control tipo RLS declarativo.
* **Consecuencias:**
  * *Positivas:* Cero servidores que mantener en v1, capa gratuita viable y seguridad enforced en base de datos mediante RLS.
  * *Trade-offs / Riesgos:* Dependencia del ecosistema Supabase (vendor lock-in moderado, mitigado por usar PostgreSQL estándar); límites de la capa gratuita a monitorizar si crece la concurrencia.

---

### ADR-007: Sincronización Dual en Tiempo Real (Broadcast Efímero vs. Postgres Changes)
* **Estado:** `Aceptado` (v1 — 2026-12-30)
* **Contexto y trazabilidad:** Un grupo en marcha emite paquetes GPS frecuentes (cada $2\text{ s}$–$5\text{ s}$), mientras que eventos críticos (cambios de ruta, propuestas de parada, votos, alertas de desvío y altas en Lobby) requieren persistencia y consistencia (SDD v1.7 Secciones 9.2 y 11).
* **Decisión:** Separar el tráfico en **Supabase Realtime** en dos canales:
  1. **Broadcast (efímero, sin escritura en disco):** para telemetría GPS en vivo (coordenadas, velocidad, progreso $s$).
  2. **Postgres Changes (persistente):** para cambios de `group_routes`, `stop_proposals`, `stop_votes`, `group_members` y alertas críticas.
* **Alternativas descartadas:**
  * *Persistir cada coordenada GPS en Postgres:* Rechazado porque saturaría IOPS/almacenamiento y dispararía latencia y costes en capa gratuita.
  * *Todo por Broadcast efímero:* Rechazado porque los eventos de ruta, votaciones y altas en Lobby deben sobrevivir a microcortes y reconexiones.
* **Consecuencias:**
  * *Positivas:* Latencia mínima en el mapa y cero sobrecarga de escritura en base de datos.
  * *Trade-offs:* El histórico completo del recorrido (*bitácora*) vive en SQLite local (`trip_logs`), no en un stream remoto de puntos GPS en tiempo real (coherente con v1).

---

### ADR-008: Motor de Consenso de Paradas Atómico en Servidor y Reglas de Timeout por Categoría
* **Estado:** `Aceptado` (v1 — 2026-12-30)
* **Contexto y trazabilidad:** Según las decisiones cerradas en el PRD (`US-09` / `AC-09.1`–`AC-09.4` y resolución **Q-01**), una propuesta de parada abre una ventana de $10\text{ s}$ sobre el denominador de **conductores `claimed` activos** (excluyendo `unclaimed` y copilotos). El consenso $\ge 75\%$ prevalece siempre; solo si no hay consenso, el voto del Líder actúa como juez/árbitro.
* **Decisión:** Implementar la evaluación y cierre de votaciones de forma **atómica en una Supabase Edge Function** (transacción/verificación en Postgres) que aplica la precedencia:
  1. Consenso $\ge 75\%$ (prevalece incluso sobre el Líder).
  2. Si no hay consenso, el voto del Líder actúa como juez/árbitro.
  3. **Expiración ($10\text{ s}$) sin consenso ni voto del Líder** (configurable en ajustes del grupo): por defecto resuelve a **positivo (`"Sí"`)** para categorías seguras del grupo (**paradas, descansos y repostaje**) y a **negativo (`"No"`)** para cualquier otra votación fuera de ese ámbito (p. ej., **restaurantes**), por no afectar a la seguridad/salud.
* **Alternativas descartadas:**
  * *Cálculo del quórum en el cliente del Líder o del proponente:* Rechazado por condiciones de carrera (votos simultáneos), riesgo de pérdida de cobertura y divergencia entre dispositivos.
  * *Resolución positiva por defecto para todas las votaciones:* Rechazado para no forzar paradas no esenciales (p. ej., restaurantes) sin acuerdo explícito.
* **Consecuencias:**
  * *Positivas:* Consistencia fuerte en la ruta compartida, eliminación de condiciones de carrera en votaciones cortas ($10\text{ s}$) y comportamiento seguro ante ausencia de respuesta.
  * *Trade-offs:* Añade un campo booleano/enum de configuración en `groups` para permitir ajustar la respuesta automática tras timeout.

---

### ADR-009: Motor de Mapa y Caché Offline: MapLibre GL Native + OpenFreeMap (Fallback MapTiler)
* **Estado:** `Aceptado` (v1 — 2026-12-30)
* **Contexto y trazabilidad:** La app necesita cámara 3D *heading-up* ($45^\circ$–$55^\circ$), auto-zoom, jerarquía z-index estricta (`US-06`), descarga offline del corredor de ruta ($\pm 2\text{ km}$, `US-08`) y coste €0 en v1 (SDD v1.7 Secciones 6.4 y 10; resolución **Q-04**).
* **Decisión:** Usar **MapLibre GL Native** con **OpenFreeMap** como proveedor principal de teselas vectoriales (sin límites de *billing* en v1) y **capa gratuita de MapTiler** como *fallback* configurable mediante variable de entorno/configuración remota. Al pulsar *"Iniciar viaje"*, se descargan en segundo plano las teselas vectoriales del corredor ($\pm 2\text{ km}$).
* **Alternativas descartadas:**
  * *Google Maps SDK:* Rechazado por coste variable de facturación, restricciones de caché offline y menor flexibilidad para estilado personalizado/z-index.
  * *Mapbox GL:* Rechazado en v1 por límites de facturación comercial frente a una opción *open source* de coste €0.
* **Consecuencias:**
  * *Positivas:* Control total sobre capas, z-index, estilos de conducción, soporte offline nativo y resiliencia ante caídas de OpenFreeMap mediante *fallback* a MapTiler.
  * *Trade-offs / Evolución futura:* Si el volumen concurrente supera los límites gratuitos de ambos proveedores en v2, se evaluará *self-hosting* de *PMTiles* sobre object storage.

---

### ADR-010: Agregación de Routing, Geocoding y POIs vía Edge Functions (Coste €0, España)
* **Estado:** `Aceptado` (v1 — 2026-12-30)
* **Contexto y trazabilidad:** PackRide v1 se lanza exclusivamente a nivel **España** (resolución **Q-06**). Requiere geocoding con autocompletado (**Photon**), cálculo de rutas con exclusiones (**Valhalla**), POIs (**OpenStreetMap**), precios de combustible (**API oficial del Ministerio de España**) y validación anti-desvío ($\Delta d \le 1.5\text{ km}$, $\Delta t \le 3\text{ min}$, `oneway=yes`, `US-07`). En v1 se excluyen valoraciones y tarifas de hoteles en tiempo real (`US-13`).
* **Decisión:** Exponer un proxy ligero en **Supabase Edge Functions** que normaliza respuestas, ejecuta el *Detour Check* anti-desvío y aplica **caché en Postgres/Edge** (resolución **Q-03**):
  * **Routing:** **Valhalla** (soporte nativo de exclusiones de peajes/autopistas/autovías y matriz de desvío) con **OSRM** como respaldo.
  * **Geocoding:** **Photon** (autocompletado OSM).
  * **TTL de caché recomendado:** **12 h** para precios de combustible del Ministerio (España), **7 días** para POIs estáticos OSM por celda geográfica y **15 min** para rutas/geocoding repetidos dentro del mismo grupo.
* **Alternativas descartadas:**
  * *Llamadas directas desde la app móvil a cada API externa:* Rechazado por mayor consumo de datos/batería en móvil, exposición de credenciales y ausencia de caché compartida entre miembros del grupo.
* **Consecuencias:**
  * *Positivas:* Desacopla la app móvil de proveedores externos, protege los *rate limits* de instancias públicas gratuitas y ahorra ancho de banda en carretera.
  * *Trade-offs / Evolución futura:* Al estar acotado v1 a España, la API del Ministerio cubre el 100% del mercado objetivo. Una eventual expansión internacional o alto tráfico requerirá una instancia auto-alojada de Valhalla/Photon en Europa.

---

### ADR-011: Resiliencia Offline, GPS Adaptativo, *Dead Reckoning* y Fin de Viaje en Lobby
* **Estado:** `Aceptado` (v1 — 2026-12-30)
* **Contexto y trazabilidad:** La conducción en moto implica tramos sin cobertura y uso intensivo de batería. El PRD exige continuidad local, detección `IS_DRIVING` ($> 15\text{ km/h}$ por $> 5\text{ s}$; liberación $< 5\text{ km/h}$ por $> 10\text{ s}$), proyección *Dead Reckoning* (`US-08`) y un ciclo de vida claro de fin de viaje (**Q-02**, **Q-07**).
* **Decisión:**
  * **GPS Adaptativo (`LocationService`):** Muestreo de **$2\text{ s}$** en ciudad/cruces, **$5\text{ s}$** en autopista ($> 80\text{ km/h}$) y **$30\text{ s}$** detenido.
  * **Umbrales por defecto (configurables en Lobby/Ajustes — Q-07):** Aviso de rezagado a **$> 2\text{ min}$** y escalado de desvío prolongado al Líder a **$> 3\text{ km}$** (sin expulsión jamás).
  * ***Dead Reckoning*:** Proyección sobre la polilínea con $\bar{v}_{\text{grupo}}$ o $v_{\text{ref}}$ y etiqueta *"Posición estimada (Sin señal)"* hasta recuperar cobertura.
  * **Fin de viaje explícito (Q-02):** El viaje **finaliza únicamente cuando el Líder lo da por finalizado desde la ventana del Lobby del grupo**. Esto permite guardar la bitácora del trayecto e iniciar una nueva ruta sin desintegrar el grupo, manteniendo la sincronización continua si deciden continuar hacia otra ubicación.
* **Alternativas descartadas:**
  * *Finalización automática al llegar al destino:* Rechazada porque los grupos pueden hacer paradas intermedias en el destino y querer encadenar una nueva ruta manteniendo la sala y sincronización activa.
  * *Muestreo GPS fijo de alta frecuencia ($1\text{ s}$):* Rechazado por impacto severo en batería y temperatura.
* **Consecuencias:**
  * *Positivas:* Continuidad de grupo en rutas encadenadas, equilibrio batería/precisión y umbrales por defecto claros y calibrables.
  * *Trade-offs:* La posición *Dead Reckoning* es aproximada si un compañero se detuvo sin red (mitigado visualmente con marcador semitransparente).

---

### ADR-012: Motor de Voz Offline Determinista (STT/TTS Nativo + Bluetooth HFP + Vosk)
* **Estado:** `Aceptado` (v1 — 2026-12-30)
* **Contexto y trazabilidad:** La seguridad en marcha exige interacción manos libres compatible con intercomunicadores Bluetooth (HFP), latencia $< 100\text{ ms}$, funcionamiento 100% offline, coste €0 y cero sobrecalentamiento térmico, con paridad exacta con el Widget táctil espejo (`US-10`, SDD v1.7 Secciones 7.4 y 10; resolución **Q-05**).
* **Decisión:** Combinar **STT/TTS nativo del SO** con un **parser determinista de intenciones** (`@packride/voice-intents`) y **Vosk** (modelo compacto *open source* en español, 100% offline y coste €0 sin claves ni cuotas por usuario) para la detección local de *Wake Word* (`"Oye PackRide"`). Mantiene triple activación: botón Bluetooth HFP, *Wake Word* o ventana automática de $8\text{ s}$ tras un TTS.
* **Alternativas descartadas:**
  * *Porcupine (Picovoice):* Descartado como primera opción en v1 por requerir *AccessKey* y cuotas/licenciamiento por dispositivo/MAU que contradicen el principio de coste €0 sin fricción de facturación.
  * *Modelos LLM / STT en la nube:* Rechazados por latencia $> 100\text{ ms}$, dependencia de cobertura y coste por petición.
* **Consecuencias:**
  * *Positivas:* Coste €0 real, operación 100% offline sin claves externas, respuesta determinista y sin sobrecalentamiento.
  * *Riesgos / Mitigación:* El ruido aerodinámico en casco puede degradar la precisión de Vosk/STT nativo a alta velocidad; se mitiga con el **botón Bluetooth HFP** y el **Widget táctil espejo** con paridad funcional completa.

---

## Registro de Decisiones Cerradas (Trazabilidad de Q-01 a Q-07)

| ID | Área | Resolución Aplicada | ADR Impactado |
| :--- | :--- | :--- | :--- |
| **Q-01** | Timeout de votaciones | Configurable en grupo. Por defecto **positivo (`"Sí"`)** en categorías seguras (paradas, descansos, repostaje) y **negativo (`"No"`)** en cualquier otra votación (p. ej., restaurantes). | `ADR-008` |
| **Q-02** | Fin de viaje | El viaje finaliza **manualmente por el Líder desde el Lobby del grupo**, permitiendo encadenar nuevas rutas sin desintegrar la sala ni perder sincronización. | `ADR-011` |
| **Q-03** | Infraestructura OSM/Routing | **Valhalla** (+ OSRM fallback) y **Photon** proxied en Edge Functions con caché recomendada (**12 h** precios combustible, **7 días** POIs OSM, **15 min** rutas/geocoding). | `ADR-010` |
| **Q-04** | Mapa / Tiles | **OpenFreeMap** como proveedor principal gratuito con **MapTiler (free tier)** como *fallback* configurable. | `ADR-009` |
| **Q-05** | Voz / Wake Word | **Vosk** (modelo compacto offline en español, coste €0 sin licencias/claves) + respaldo por botón Bluetooth HFP y Widget espejo. | `ADR-012` |
| **Q-06** | Cobertura Geográfica | **v1 acotado a España** (cobertura completa de precios en tiempo real vía API oficial del Ministerio). | `ADR-010` |
| **Q-07** | Umbrales por defecto | Rezagados **$> 2\text{ min}$** y escalado de desvío al Líder **$> 3\text{ km}$** (configurables en Lobby/Ajustes). | `ADR-011` |