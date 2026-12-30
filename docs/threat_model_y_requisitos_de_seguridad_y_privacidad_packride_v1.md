# Threat Model y Requisitos de Seguridad y Privacidad — PackRide (v1)

**Producto:** PackRide — La App para Viajeros  
**Rol:** Security Architect / AppSec Engineer  
**Alcance:** MVP v1 (iOS / Android + Supabase Backend — España)  
**Precedencia de Fuentes de Verdad:** Contrato de Datos y API (v1.1) > ADR > Matriz de Flujos y Estados (v1.1) > PRD (v1.0) > Documento de Diseño (SDD v1.7)  
**Versión:** 1.1 (Resoluciones de seguridad y privacidad cerradas)  
**Estado:** Aprobado para implementación

---

## 1. Activos, fronteras de confianza y superficie de ataque

### 1.1. Activos críticos (v1)

| ID | Activo | Tipo | Ubicación / Almacenamiento | Clasificación | Criticidad |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **A-01** | JWT de sesión (anónima / registrada) y *refresh tokens* | Credencial / Token | Cliente móvil (`expo-secure-store` — iOS Keychain / Android Keystore) | Secreto | Crítica |
| **A-02** | Credenciales de cuenta (email + contraseña) | Identidad | Supabase Auth (región UE) | Sensible / Secreto | Crítica |
| **A-03** | Telemetría GPS en tiempo real (coordenadas, velocidad, progreso $s$) | Dato de localización en vivo | Supabase Realtime *Broadcast* privado (efímero, sin disco) | Personal (Localización) | Alta |
| **A-04** | Rutas planificadas y activas (`group_routes`) | Dato de negocio / seguridad vial | PostgreSQL + PostGIS (Supabase UE) y caché SQLite local | Interna / Integridad crítica | Crítica |
| **A-05** | Propuestas y votos de parada (`stop_proposals`, `stop_votes`) | Estado transaccional grupal | PostgreSQL (Supabase UE) | Interna / Integridad crítica | Alta |
| **A-06** | Histórico de viajes / Bitácora (`trip_logs`) | Dato de localización histórica | SQLite local (fuente de verdad) + Postgres (grupo/respaldo) | Personal (Localización) | Alta |
| **A-07** | Ficha técnica del vehículo (`vehicles`) y preferencias | Dato personal / perfil | SQLite local + `MMKV` + respaldo opcional Postgres | Interna / Personal | Media |
| **A-08** | Claves y configuración de terceros (ej. *fallback* MapTiler) | Secreto de infraestructura | Supabase Secrets (variables de entorno de servidor) | Secreto | Alta |
| **A-09** | Membresía, roles y plazas pre-registradas (`group_members`) | Control de acceso | PostgreSQL (Supabase UE) + caché SQLite | Interna / Seguridad | Crítica |
| **A-10** | Cola *outbox* offline y caché de teselas ($\pm 2\text{ km}$) | Almacenamiento local | SQLite / Sistema de archivos móvil (sandbox cifrado del SO) | Interna | Media |

### 1.2. Actores y roles

| Actor / Rol | Autenticación en v1 | Privilegios declarados | Nivel de confianza |
| :--- | :--- | :--- | :--- |
| **Usuario Anónimo (Invitado / Nuevo)** | `signInAnonymously()` (JWT anónimo) | Crear grupos, unirse vía QR/Deep Link (tras confirmación explícita), reclamar plaza `unclaimed`, usar datos locales. | No confiable (requiere validación RLS/servidor) |
| **Usuario Registrado** | Email + contraseña vinculado al mismo `uid` | Igual que anónimo + respaldo asíncrono en nube (`Last-Write-Wins`) y eliminación de cuenta. | No confiable |
| **Líder del Grupo (`leader`)** | JWT miembro con rol `leader` | Único con permiso `UPDATE` en `group_routes`, `trip-complete`, gestión de alertas de desvío (ocultar visibilidad, sin expulsar) y voto arbitral en caso de empate/falta de quórum. | Semi-confiable (acotado a su grupo) |
| **Integrante Conductor (`member`, `claimed`)** | JWT miembro | Emitir telemetría, proponer paradas y votar en `stop_votes` (con bloqueos `IS_DRIVING`). | Semi-confiable |
| **Copiloto (`is_copilot = true`, máx. 1/vehículo)** | JWT miembro | Exento de bloqueos UI `IS_DRIVING`; puede proponer paradas y usar *In-App Browser*. **Excluido** del denominador y voto en `stop_votes`. | Semi-confiable |
| **Plaza Pre-registrada (`unclaimed`)** | Sin sesión | No interactúa hasta ser reclamada por un invitado. Excluida del denominador de votación. | No aplica |
| **Proveedores Externos** | N/A (salientes vía Edge Fn) | Valhalla, OSRM, Photon, OSM, API Ministerio de España, OpenFreeMap/MapTiler. | Externa / No confiable (validar respuestas) |

### 1.3. Fronteras de confianza (Trust Boundaries)

1. **TB-1 (Entorno Físico / Dispositivo Móvil $\leftrightarrow$ App PackRide):** Riesgo de pérdida/robo del dispositivo, manipulación local de SQLite/`MMKV`, Bluetooth HFP y audio STT en casco.
2. **TB-2 (App Móvil $\leftrightarrow$ Supabase Auth / PostgREST / Realtime / Edge Functions):** Canal de red público (redes móviles 4G/5G intermitentes). Todo dato entrante desde el cliente es no confiable y debe validarse en RLS o Edge Functions.
3. **TB-3 (Supabase Edge Functions $\leftrightarrow$ APIs Externas):** Tránsito desde el *proxy* de Supabase hacia Valhalla/OSRM, Photon, OSM y la API oficial de combustible del Ministerio (España).
4. **TB-4 (App Móvil $\leftrightarrow$ *In-App Browser* de Terceros):** Navegación externa para reservas de alojamiento (US-13), aislada de la sesión y almacenamiento de PackRide.
5. **TB-5 (Invitación QR / Deep Link $\leftrightarrow$ Lobby del Grupo):** Punto de entrada no autenticado previamente que transiciona a un `group_id` tras confirmación explícita del usuario.

### 1.4. Superficie de ataque expuesta en v1

- **Autenticación y Cuenta:** `signInAnonymously()`, `updateUser({ email, password })`, `POST /functions/v1/account-delete`.
- **API de Datos (PostgREST + RLS):** `/rest/v1/groups`, `/rest/v1/group_members`, `/rest/v1/group_routes`.
- **Edge Functions:**
  - `POST /functions/v1/trip-complete`
  - `POST /functions/v1/routing-proxy`
  - `GET /functions/v1/geocoding-proxy?q=...`
  - `GET /functions/v1/pois-proxy`
  - `POST /functions/v1/stop-proposals`
  - `POST /functions/v1/stop-votes`
- **Canales Realtime (privados con RLS):**
  - `Broadcast group:{id}:telemetry` (efímero)
  - `Postgres Changes` sobre `group_routes`, `stop_proposals`, `group_members` (filtrado por `group_id`)
- **Superficie Cliente:** Escáner de códigos QR, parser de Deep Links (WhatsApp/enlace copiado), motor de voz (Wake Word / STT local), *In-App Browser* y almacenamiento local (`SQLite` / `MMKV` / `expo-secure-store`).

---

## 2. Modelo de amenazas y vectores de ataque

Clasificación basada en **STRIDE** (*Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service, Elevation of Privilege*).

| ID | Activo / Flujo | Vector / Amenaza (STRIDE) | Precondición | Impacto | Severidad | Mitigación v1 | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **T-01** | `group_routes` / Cambio de destino | **Elevation of Privilege / Tampering:** Un integrante no líder intenta ejecutar `UPDATE` en `group_routes` para alterar la ruta del convoy. | JWT válido de miembro del grupo (`member`). | Desvío malicioso o accidente del grupo en marcha. | Crítica | Política **RLS** en Postgres que restringe `UPDATE` sobre `group_routes` exclusivamente al `leader`. | Cerrado (RLS) |
| **T-02** | `groups`, `group_members`, `trip_logs` (IDOR) | **Information Disclosure / Tampering:** Un usuario autenticado intenta leer o modificar registros de otro grupo cambiando el `group_id` en PostgREST o Realtime. | Conocimiento o enumeración de un `group_id`. | Fuga de ubicación en vivo, integrantes y bitácoras de terceros. | Crítica | Políticas **RLS** estrictas: solo miembros activos del grupo pueden leer/escribir. Filtro `group_id=eq.{id}` en `Postgres Changes`. | Cerrado (RLS) |
| **T-03** | `group_members` / Cambio de Líder y Copiloto | **Tampering / Seguridad Vial:** Cambio de `leader_id` en marcha o abuso del rol `is_copilot` para saltarse bloqueos `IS_DRIVING`. | Petición `PATCH /rest/v1/group_members` mientras `IS_DRIVING = true` o asignación de >1 copiloto por vehículo. | Pérdida de autoridad de ruta en carretera; distracción al conductor. | Alta | Trigger/RLS en Postgres: bloquea cambio de `leader_id` si `IS_DRIVING = true` (`LEADER_CHANGE_BLOCKED_DRIVING`) e índice único parcial que impide >1 `is_copilot = true` por `(group_id, vehicle_id)`. | Cerrado (Trigger / Constraint) |
| **T-04** | `stop_proposals` / Reintentos | **Denial of Service / Replay:** Reenvío repetido de propuestas de parada (manual, voz o reintento de red) para saturar notificaciones TTS/Widget en marcha. | JWT `claimed` dentro de un grupo activo. | Distracción peligrosa al conductor y spam en el grupo. | Alta | **Idempotency-Key** + índice único (GAP-03) que deduplica reintentos en una ventana de $60\text{ s}$ en `POST /functions/v1/stop-proposals`. | Cerrado (Contrato v1.1) |
| **T-05** | `stop_votes` / Race Conditions y Voto Múltiple | **Tampering / Repudiation:** Un conductor emite múltiples votos, un `copiloto` intenta votar, o votos concurrentes al filo de los $10\text{ s}$ corrompen el quórum $\ge 75\%$. | Concurrencia en la ventana de votación de $10\text{ s}$. | Aprobación o rechazo ilegítimo de paradas; desvío del grupo. | Alta | `UPSERT (proposal_id, member_id)` idempotente; exclusión estricta de `unclaimed` y `is_copilot` en `stop-votes`; evaluación **atómica** en Edge Function (quórum $\ge 75\%$, rol juez del Líder y timeout). | Cerrado (Contrato v1.1) |
| **T-06** | `Broadcast group:{id}:telemetry` | **Spoofing / Information Disclosure:** Un atacante fuera del grupo escucha o inyecta coordenadas falsas (GPS *spoofing*) en el canal de telemetría. | Acceso al identificador del canal `group:{id}:telemetry`. | Rastreo en tiempo real o marcadores falsos (*ghost riders*) en el mapa. | Alta | **Canales privados** en Supabase Realtime protegidos con política RLS sobre `realtime.messages` (solo `auth.uid()` miembro del `group_id`) y secuencia monotónica `seq` para descartar paquetes viejos/repetidos. | Cerrado (RLS Realtime) |
| **T-07** | Edge Functions (`routing-proxy`, `geocoding-proxy`, `pois-proxy`) | **Denial of Service / Abuso de APIs:** Peticiones masivas a los proxies para agotar cuotas de Valhalla/OSRM, Photon, OSM o API Ministerio de España. | JWT válido (fácil de obtener vía `signInAnonymously()`). | Caída de rutas, geocoding y precios para todos los usuarios v1 (coste €0). | Alta | Caché en Postgres/Edge (15 min rutas/geocoding, 12 h combustible, 7 días POIs) + **rate limiting por `uid`** (ver Sección 3.3). | Cerrado (Rate Limit + Caché) |
| **T-08** | `geocoding-proxy?q=...` y `routing-proxy` | **Injection / SSRF / Validación:** Inyección de parámetros maliciosos en `q`, `bbox` o payloads de ruta que alteren la petición aguas arriba a Photon/Valhalla. | Petición manipulada desde cliente. | Errores 5xx, inyección en logs o abuso del proxy. | Media | Validación estricta con **Zod** (`@packride/shared-types`), saneamiento de `q`, `limit` acotado ($\le 10$) y lista blanca de opciones `avoid_*`. | Cerrado (Zod) |
| **T-09** | `trip-complete` / Fin de viaje | **Tampering / Repudiation:** Un miembro no líder intenta cerrar el viaje o un reintento duplica el registro en `trip_logs`. | JWT de miembro o reintento de red. | Cierre prematuro de ruta para todo el grupo o bitácoras duplicadas. | Media | Restringir `POST /functions/v1/trip-complete` al rol `leader` y garantizar **idempotencia** en la escritura de `trip_logs`. | Cerrado (Contrato v1.1) |
| **T-10** | `signInAnonymously()` y `groups` | **Denial of Service / Abuso de creación:** Creación masiva automatizada de usuarios anónimos y salas para agotar almacenamiento gratuito de Supabase. | Ninguna (endpoint público). | Agotamiento de cuota DB/Auth en capa gratuita. | Media | Purga programada vía `pg_cron`: usuarios anónimos inactivos **$> 90\text{ días}$** y salas inactivas **$> 30\text{ días}$** tras `completed`. App Attest / Play Integrity aplazado a v2. | Cerrado (v1 `pg_cron`) |
| **T-11** | Invitación QR / Deep Link | **Spoofing / Phishing:** Un enlace o QR malicioso redirige a un grupo controlado por un atacante o inyecta parámetros maliciosos en la app. | Escaneo de QR de origen no confiable. | Ingreso en grupo falso o fuga de posición GPS al atacante. | Media | Validar esquema/dominio del Deep Link y mostrar **diálogo de confirmación explícito en Lobby** (nombre del grupo y líder) antes de reclamar plaza y emitir telemetría. | Cerrado (UX Segura) |
| **T-12** | *In-App Browser* (Alojamiento) | **Information Disclosure / Phishing:** Una web externa de reservas intenta acceder a tokens de PackRide o ejecuta redirecciones maliciosas. | Usuario abre alojamiento en parado o siendo Copiloto. | Compromiso de sesión o fraude en reserva externa. | Media | Uso de **Custom Tabs / SFSafariViewController** (`expo-web-browser`), totalmente aislado del contexto JS, tokens y SQLite/`MMKV` de PackRide. | Cerrado (Aislamiento SO) |
| **T-13** | Almacenamiento Local (`SQLite`, `MMKV`) | **Information Disclosure:** Acceso físico a un dispositivo robado/desbloqueado exponiendo historial GPS (`trip_logs`), preferencias o tokens. | Acceso físico o dispositivo *rooteado/jailbroken*. | Exposición de rutas habituales y domicilio del usuario. | Media | JWT movido a **`expo-secure-store` (Keychain/Keystore)**; para `SQLite` (`trip_logs`) y `MMKV` (solo preferencias no sensibles) se apoya en el **cifrado nativo de disco del SO (iOS Data Protection / Android FBE)** en v1. SQLCipher aplazado a v2. | Cerrado (v1 Sandbox SO) |

---

## 3. Requisitos de autenticación, autorización y secretos

### 3.1. Política de sesiones y tokens

- **Modelo *Anonymous-First*:** Al primer arranque, el cliente invoca `signInAnonymously()` (Supabase Auth), emitiendo un **JWT anónimo** sin bloquear al usuario (ADR-005, PRD US-01).
- **Vinculación a cuenta permanente:** Al crear cuenta desde un perfil anónimo, se usa `updateUser({ email, password })` conservando el mismo `uid` para mantener la integridad de `profiles`, `group_members` y respaldo local.
- **Almacenamiento seguro del JWT en cliente:** El adaptador de *session storage* de Supabase Auth debe usar **`expo-secure-store`** (iOS Keychain / Android Keystore). `MMKV` queda reservado exclusivamente para preferencias ligeras de UI (opacidad, layout Top 3, estado de onboarding).
- **Expiración y rotación:** Configuración estándar de Supabase Auth: JWT de vida corta (**1 hora**) + *refresh token* rotativo con detección de reutilización.

### 3.2. Control de acceso (RBAC + Propiedad + Estado)

El acceso en v1 combina **membresía**, **rol** y **estado operativo**:

1. **Aislamiento por Grupo (Propiedad / Membresía):** Toda lectura/escritura en `groups`, `group_members`, `group_routes`, `stop_proposals`, `stop_votes` y `trip_logs` está protegida por **PostgreSQL RLS** validando que `auth.uid()` pertenezca al grupo activo. Igualmente, el canal `group:{id}:telemetry` se configura como **canal privado** en Supabase Realtime con política RLS sobre `realtime.messages`.
2. **Permisos Exclusivos del Líder (`leader`):**
   - `UPDATE` en `group_routes` (planificar, modificar destino/paradas, iniciar viaje).
   - Ejecución de `POST /functions/v1/trip-complete` (finalizar viaje y generar `trip_logs`).
   - Ocultar marcador en el mapa ante desvío prolongado (sin expulsión jamás).
   - Voto arbitral en `stop_votes` únicamente cuando no existe consenso $\ge 75\%$ en ningún sentido (sin veto dictatorial si el grupo alcanza $\ge 75\%$).
3. **Permisos de Copiloto (`is_copilot = true`):**
   - Máximo **1 por vehículo** (garantizado mediante índice único parcial en `group_members` sobre `(group_id, vehicle_id) WHERE is_copilot = true`).
   - Exento de bloqueos UI por `IS_DRIVING` ($> 15\text{ km/h}$ por $> 5\text{ s}$; liberación $< 5\text{ km/h}$ por $> 10\text{ s}$).
   - Puede proponer paradas (`stop-proposals`), pero **no** puede votar ni computa en el denominador de `stop-votes`.
4. **Restricciones por Estado (`IS_DRIVING`):**
   - El cambio de `leader_id` en `group_members` queda bloqueado en servidor (trigger/RLS) si `IS_DRIVING = true` (`LEADER_CHANGE_BLOCKED_DRIVING`).
   - En cliente, los conductores tienen bloqueada la exploración web de alojamientos en marcha.

### 3.3. Límites de tasa (*Rate Limiting*) en Edge Functions (v1)

Para proteger las APIs gratuitas externas y la estabilidad del convoy sin coste adicional de Redis en v1, se aplica *rate limiting* ligero por `uid` en las Edge Functions (ventana deslizante en tabla Postgres/memoria de Edge):

| Endpoint | Límite por `uid` | Acción al superar límite |
| :--- | :--- | :--- |
| `GET /functions/v1/geocoding-proxy` | **20 req / min** (con *debounce* 300 ms en cliente) | HTTP `429 Too Many Requests` |
| `POST /functions/v1/routing-proxy` | **10 req / min** | HTTP `429 Too Many Requests` |
| `GET /functions/v1/pois-proxy` | **15 req / min** | HTTP `429 Too Many Requests` |
| `POST /functions/v1/stop-proposals` | **3 req / min** (además de deduplicación de 60 s) | HTTP `429 Too Many Requests` |

### 3.4. Gestión de secretos y variables de entorno

- **Backend (Supabase Edge Functions):** Cualquier clave de terceros (por ejemplo, API key de **MapTiler** como *fallback* de OpenFreeMap según ADR-009) reside exclusivamente en **Supabase Secrets / variables de entorno del servidor**, nunca *hardcodeada* en el bundle móvil ni en el repositorio (ADR-010).
- **Cliente Móvil (`apps/mobile`):** Solo incluye claves públicas (`SUPABASE_URL`, `SUPABASE_ANON_KEY`) y URLs públicas de teselas. Prohibido empaquetar `SUPABASE_SERVICE_ROLE_KEY`.
- **Rotación de secretos:** Rotación anual de claves de terceros (MapTiler) y rotación inmediata ante sospecha de exposición o salida de un miembro del equipo con acceso a Supabase Secrets.

### 3.5. Prohibiciones de logging de datos sensibles

Queda estrictamente prohibido registrar en logs de cliente o de Edge Functions:
- Tokens JWT, *refresh tokens*, cabeceras `Authorization` o contraseñas.
- Coordenadas GPS exactas continuas (lat/lng) asociadas a `uid` o email fuera de los flujos operativos autorizados.
- Direcciones de email o texto libre de búsqueda de geocoding (`q`) que puedan revelar domicilios particulares.

---

## 4. Privacidad, retención de datos y cumplimiento

Dado que **PackRide v1 se lanza exclusivamente en España** (resolución Q-06 en ADR-010), aplica el **RGPD (UE 2016/679)** y la **LOPDGDD (LO 3/2018)** al tratarse datos personales (identificador `uid`, email opcional y datos de geolocalización vinculados a un individuo).

### 4.1. Clasificación y minimización de datos

| Categoría | Datos tratados en v1 | Finalidad (Base legal RGPD) | Estrategia de minimización |
| :--- | :--- | :--- | :--- |
| **Identidad básica** | `uid` (anónimo/registrado), alias de grupo, email y hash de contraseña (solo si se registra) | Ejecución del servicio / gestión de cuenta (Art. 6.1.b RGPD) | Uso *Anonymous-First* sin registro obligatorio; sin datos demográficos innecesarios. |
| **Localización en vivo** | Coordenadas GNSS, velocidad, rumbo, progreso $s$ en ruta | Sincronización del convoy y seguridad vial en marcha (Art. 6.1.b RGPD) | **Efímera:** transmitida vía Realtime *Broadcast* sin escritura en disco en Postgres. *Culling* visual trasero en cliente. |
| **Localización histórica** | Trazado y estadísticas básicas (`trip_logs`) | Bitácora personal y grupal (Art. 6.1.b / 6.1.a para respaldo) | Almacenamiento *Local-First* en SQLite; solo se respalda en nube si el usuario crea cuenta. |
| **Vehículo** | Modelo, tipo combustible, depósito (L), consumo ($\text{L}/100\text{ km}$), nivel inicial (%) | Cálculo de autonomía y alertas de repostaje (Art. 6.1.b RGPD) | Opcional; si no se configura, el grupo muestra *"No configurado"*. |
| **Voz (Audio)** | Comandos STT locales y *Wake Word* (*"Oye PackRide"*) | Interacción manos libres en casco (Art. 6.1.b RGPD) | Procesamiento **100% local/offline** en dispositivo (STT nativo + Vosk/Porcupine). No se sube audio al backend en v1. |

### 4.2. Ciclo de vida, retención y borrado

- **Telemetría GPS en vivo (`Broadcast`):** Sin retención en base de datos (efímera en tránsito).
- **Usuarios anónimos inactivos:** Purga automática mediante `pg_cron` tras **$> 90\text{ días}$** de inactividad (SDD §9.2).
- **Salas / Grupos expirados:** Purga automática mediante `pg_cron` tras **$> 30\text{ días}$** desde el cierre (`completed`) o desde la última actividad si no se inició viaje.
- **Caché de Edge Functions (ADR-010):**
  - Rutas/geocoding: **15 minutos**.
  - Precios de combustible (API Ministerio ES): **12 horas**.
  - POIs estáticos OSM: **7 días**.
- **Eliminación de cuenta y datos (Derecho de Supresión / App Store & Google Play):** Endpoint `POST /functions/v1/account-delete` (idempotente). Elimina el usuario en Supabase Auth, borra `profiles` y `vehicles` en cascada, y **anonimiza** (`user_id = NULL`, `display_name = 'Usuario eliminado'`) las referencias históricas en `trip_logs` compartidos para no corromper las bitácoras de otros compañeros de ruta.

### 4.3. Derechos RGPD (ARCO / DSAR), Encargados y Transferencias

- **Derechos de acceso, rectificación, supresión, limitación y portabilidad:** El usuario puede editar su ficha/preferencias y ejecutar la eliminación de cuenta desde *Perfil / Configuración*. Para solicitudes formales DSAR o portabilidad de datos, se habilitará el buzón **`privacidad@packride.app`** con respuesta en plazo legal ($\le 30\text{ días}$) y Política de Privacidad accesible en la app y fichas de App Store / Google Play.
- **Encargados del tratamiento y Región UE:** El proyecto Supabase se despliega en región **UE (`eu-west-1` Irlanda o `eu-central-1` Fráncfort)**, evitando transferencias internacionales de datos fuera del EEE.
- **Proveedores públicos sin cuenta de usuario:** OpenStreetMap, Photon, Valhalla/OSRM y API Ministerio (España). Al actuar las Edge Functions como proxy, no se expone la IP del usuario móvil a estos servicios (las teselas de OpenFreeMap se descargan directamente sin identificadores de usuario ni cookies).

---

## 5. Trazabilidad y alcance aplazado

### 5.1. Matriz de trazabilidad de controles v1

| Control de Seguridad / Privacidad | Fuente de Verdad Vinculada | Componente / Endpoint / Pantalla |
| :--- | :--- | :--- |
| RLS `UPDATE` exclusivo para `leader` | Contrato §3.1 / SDD §9.2 | `/rest/v1/group_routes`, Pantalla Mapa |
| Bloqueo de cambio de `leader_id` si `IS_DRIVING = true` | Contrato §3.1 y §3.2 (`LEADER_CHANGE_BLOCKED_DRIVING`) | `/rest/v1/group_members`, Lobby |
| Índice único de 1 Copiloto por vehículo | PRD §2.3 / Contrato v1.1 | `group_members` (DB constraint) |
| Deduplicación de propuestas (60 s) | Contrato §3.1 (GAP-03) | `POST /functions/v1/stop-proposals` |
| Votación atómica, idempotente y exclusión de Copiloto/`unclaimed` | Contrato §3.1 / PRD US-09 | `POST /functions/v1/stop-votes` |
| Telemetría GPS efímera en canal privado RLS | SDD §9.2 / Contrato §3.1 | Realtime `Broadcast group:{id}:telemetry` |
| Proxy Edge + caché TTL (15 min / 12 h / 7 días) + *Rate Limit* | ADR-010 (Q-03, Q-06) | `routing-proxy`, `geocoding-proxy`, `pois-proxy` |
| JWT en `expo-secure-store` (Keychain / Keystore) | Threat Model v1.1 | `apps/mobile` (`useAuthStore`) |
| Purga de anónimos ($> 90\text{ d}$) y salas ($> 30\text{ d}$) | SDD §9.2 / Threat Model v1.1 | `pg_cron` (Supabase) |
| Eliminación de cuenta + anonimización de históricos compartidos | Contrato §3.1 / SDD §5.2 | `POST /functions/v1/account-delete`, Perfil |
| Resolución explícita en *Log In* con datos locales previos | ADR-004 / PRD AC-02.3 | Flujo de Login, SQLite local |
| Procesamiento de voz local/offline | SDD §7.4 / §10 | Motor VUI móvil (STT/TTS + Vosk/Porcupine) |

### 5.2. Alcance aplazado (Fuera de v1 / No-Scope)

En línea con el **No-Scope de v1** del PRD y los ADRs, quedan fuera de este modelo de amenazas:
- Protección de pagos, facturación o datos bancarios (no hay pagos ni reservas integradas en v1).
- Moderación/cifrado E2E de chat o feeds sociales (no existen en v1).
- Seguridad de hardware automotriz (OBD-II, CAN-Bus, TPMS).
- Cifrado SQLCipher adicional en SQLite local (v1 usa cifrado nativo de disco del SO).
- Controles avanzados anti-bot en `signInAnonymously()` (App Attest / Play Integrity) y *self-hosting* de Valhalla/Photon/PMTiles en Europa (evaluar en v2 según tráfico).

### 5.3. Registro de resoluciones aplicadas (v1.1)

1. **Región Supabase UE:** Fijada en `eu-west-1` / `eu-central-1` (sin transferencias fuera del EEE).
2. **Almacenamiento seguro del JWT:** Fijado en `expo-secure-store` (Keychain/Keystore); `MMKV` solo para preferencias no sensibles.
3. **Cifrado de SQLite local:** Cifrado nativo del SO en v1; SQLCipher aplazado a v2.
4. ***Rate limiting* en Edge Functions:** Cuotas fijas por `uid` (`20/min` geocoding, `10/min` routing, `15/min` pois, `3/min` stop-proposals).
5. **Expiración de salas y `account-delete`:** Salas purgadas a los `30 días` de cierre/inactividad; `account-delete` anonimiza `uid` en `trip_logs` compartidos.
6. **Límite de 1 Copiloto por vehículo:** Garantizado mediante índice único parcial en `group_members`.
7. **Canal DSAR / Privacidad:** Buzón `privacidad@packride.app` ($\le 30\text{ días}$ RGPD).
8. **Canales privados de Realtime:** Confirmado RLS sobre `realtime.messages` para `group:{id}:telemetry`.
9. **Confirmación de Deep Link / QR y *In-App Browser*:** Confirmación explícita en Lobby y uso de `expo-web-browser` (Custom Tabs / `SFSafariViewController`) aislado de tokens.