<!--
Sync Impact Report (temporary scratch review material — remove before commit)
- Version change: 1.0.0 → 1.1.0 (MINOR: resolved GOV-01..GOV-05 pending governance items with binding rules)
- Ratified: 2026-12-30
- Last Amended: 2026-12-30
- Modified principles:
  - CONST-SEC-003: Removed pending conflict reference and fixed MapTiler fallback key to Supabase Secrets (no third-party secrets in mobile bundle); added CI secret-scanning gate
  - CONST-SEC-004: Added automated CI secret-scanning gate alignment
- Added sections / content:
  - Formal amendment approvers/quorum (PATCH/MINOR vs MAJOR) in Governance
  - Maximum TTL for temporary waivers (14 calendar days, max 1 renewal = 28 days) in Governance
  - Closed governance resolutions log (GOV-01..GOV-05) replacing pending [TBD] / [SUPUESTO] table
- Removed sections:
  - Pending [TBD] / [SUPUESTO] open blockers table (all resolved)
- Follow-up TODOs:
  - Update docs/runbook_plan_de_despliegue_y_observabilidad_packride_v1_1.md to align EXPO_PUBLIC_MAPTILER_API_KEY with server-only MAPTILER_API_KEY (outside constitution workflow scope)
-->
# PackRide Constitution

**Ámbito:** MVP v1 (iOS / Android + Backend Serverless Supabase — España).
**Propósito no negociable:** Coordinación grupal de viajeros en moto con arquitectura *Local-First*, entrada *Anonymous-First* sin fricción y seguridad vial en marcha (manos libres determinista y sin bloqueos innecesarios al copiloto).

## Core Principles

### I. Arquitectura e IA

- **`CONST-ARCH-001` — Monorepo y fuente única de verdad** *(Fuente: ADR-001, SDD §8)*
  La lógica de dominio compartida, tipos DTO, esquemas de validación y catálogos DEBEN residir en `packages/*` (`shared-types`, `geo-core`, `voice-intents`, `vehicle-catalog`). Queda PROHIBIDO duplicar lógica pura o contratos entre `apps/mobile` y `supabase/functions`.
  **Gate / Verificación:** Revisión estructural en PR + build incremental `pnpm` / `Turborepo` + `tsc --noEmit` sin importaciones cruzadas indebidas.

- **`CONST-ARCH-002` — Desacoplamiento entre renderizado de mapa y telemetría de alta frecuencia** *(Fuente: ADR-003, SDD §9.1)*
  `apps/mobile` DEBE mantener arquitectura modular *feature-first* con stores segmentados en Zustand (`useAuthStore`, `useGroupStore`, `useDrivingStore`). Las actualizaciones GNSS/GeoJSON de alta frecuencia sobre MapLibre GL Native DEBEN ejecutarse vía referencias directas, sin provocar re-renders del árbol React en cada paquete GPS.
  **Gate / Verificación:** Revisión de PR en módulos de mapa/servicios + pruebas unitarias de stores/refs.

- **`CONST-ARCH-003` — Persistencia *Local-First* sin sobrescritura silenciosa** *(Fuente: ADR-004, Contrato §1.3, SDD §3.2)*
  Los datos individuales (`vehicles`, preferencias y bitácora personal) DEBEN crearse, leerse y persistirse en SQLite/MMKV sin requerir `uid` remoto ni conexión. La sincronización en nube de usuarios registrados DEBE ser asíncrona (*Last-Write-Wins* por `updated_at` ISO-8601 UTC), EXCEPTO en *Log In* con datos locales previos, donde es OBLIGATORIO exigir resolución explícita del usuario (*Restaurar nube* / *Fusionar* / *Mantener local*).
  **Gate / Verificación:** Test de integración offline SQLite/MMKV (sin `uid`) + test E2E/humo de conflicto en *Log In*.

- **`CONST-ARCH-004` — Separación dual de tráfico en tiempo real** *(Fuente: ADR-007, SDD §9.2, Threat Model §4.1)*
  La telemetría GPS en vivo DEBE transmitirse exclusivamente por canales efímeros **Supabase Realtime Broadcast** (cero escritura en disco en PostgreSQL). Los eventos críticos persistentes (`group_routes`, `stop_proposals`, `stop_votes`, `group_members`) DEBEN sincronizarse mediante **Postgres Changes**.
  **Gate / Verificación:** Revisión de migraciones/suscripciones Realtime + test de integración verificando cero `INSERT` en DB por paquetes de telemetría.

- **`CONST-ARCH-005` — Consenso y transiciones críticas atómicas en servidor** *(Fuente: ADR-008, Contrato §1.3–1.4, Threat Model T-05)*
  La evaluación de quórum (`≥ 75%`), la regla arbitral del Líder, el cierre por *timeout* y la inserción de *waypoints* en `group_routes` DEBEN ejecutarse de forma atómica en el servidor (Edge Function / transacción PostgreSQL). Queda PROHIBIDO calcular o cerrar el quórum en el cliente.
  **Gate / Verificación:** Tests de concurrencia e integración en `stop-votes` / `stop-proposals` sobre Supabase local efímero.

- **`CONST-AI-001` — Procesamiento de voz determinista y offline (prohibición de LLM en conducción)** *(Fuente: ADR-012, PRD §6, Threat Model §4.1)*
  La interpretación de comandos de voz en marcha DEBE ser 100% local, offline y determinista (`@packride/voice-intents`) con latencia p95 `< 100 ms`. Queda PROHIBIDO enviar audio crudo al backend o integrar LLMs/STT en la nube en el bucle de conducción. Toda acción crítica por voz DEBE mantener paridad exacta 1:1 con el widget táctil espejo.
  **Gate / Verificación:** Suite unitaria `Vitest` de `@packride/voice-intents` (latencia `< 100 ms` y paridad de intenciones) + *smoke* físico iOS/Android con BT HFP en modo avión.

### II. Contratos de Datos, API y Dominio

- **`CONST-CTR-001` — Validación estricta en frontera con esquemas compartidos** *(Fuente: Contrato §2.1, Threat Model T-08, Estrategia §2–3)*
  Todo *payload* de entrada/salida en Edge Functions, DTOs y *fixtures* de prueba DEBE validarse con los esquemas **Zod** exportados por `@packride/shared-types`. Todo cambio incompatible en el Contrato de Datos y API DEBE actualizar en el mismo PR sus *fixtures* y *mocks*.
  **Gate / Verificación:** Tests de contrato (`Vitest` / `Deno Test`) validando conformidad Zod en CI.

- **`CONST-CTR-002` — Convenciones globales de tipos, errores y ordenación** *(Fuente: Contrato §2.1–2.2, §3.2)*
  Todas las Edge Functions DEBEN devolver errores con la estructura normalizada `{ error: { code, message, details } }` usando los códigos registrados en el catálogo de errores (`401`, `403`, `409`, `422`, `502`, `504`). Los identificadores de entidad (`id`, `group_id`, `owner_id`) DEBEN ser UUID v4; los *timestamps* (`updated_at`, `ts`) DEBEN usar ISO-8601 UTC; `telemetry_frame` DEBE incluir un entero monotónico `seq` para descartar paquetes fuera de orden.
  **Gate / Verificación:** Tests de contrato de respuestas HTTP/error + tests unitarios de descarte por `seq <= last_seq`.

- **`CONST-CTR-003` — Idempotencia en mutaciones críticas** *(Fuente: Contrato §3.1, §4.2 GAP-03, Threat Model T-04/T-05/T-09)*
  Las operaciones críticas frente a reintentos de red DEBEN ser idempotentes: `POST /functions/v1/stop-proposals` (cabecera `Idempotency-Key` + índice único de deduplicación en ventana de `60 s`), `POST /functions/v1/stop-votes` (`UPSERT (proposal_id, member_id)`), `POST /functions/v1/trip-complete` y `POST /functions/v1/account-delete`.
  **Gate / Verificación:** Tests de integración/concurrencia ejecutando peticiones duplicadas y comprobando efecto único.

- **`CONST-CTR-004` — Invariantes de dominio y seguridad vial** *(Fuente: Contrato §1.3, ADR-011, Threat Model T-01/T-03)*
  Las siguientes invariantes DEBEN cumplirse en servidor y cliente:
  - Todo grupo activo tiene exactamente **1** `leader`; queda PROHIBIDO cambiar `leader_id` o `role` mientras `IS_DRIVING = true` (`409 LEADER_CHANGE_BLOCKED_DRIVING`).
  - Máximo **1** `is_copilot = true` por `(group_id, vehicle_id)` (índice único parcial en PostgreSQL). El Copiloto NO puede votar ni computar en el denominador de `stop-votes` (`403 FORBIDDEN_COPILOT_VOTE`), ni editar unilateralmente `group_routes`.
  - Si existe consenso `≥ 75%` de conductores `claimed` activos no-copilotos, el Líder NO puede vetarlo.
  - Ninguna acción de desvío (*off-route*) puede expulsar a un integrante del grupo; solo puede alternar visibilidad (`is_hidden_on_map`).
  - El viaje finaliza únicamente de forma explícita por el `leader` vía `trip-complete`, sin desintegrar el grupo.
  **Gate / Verificación:** Suite `pgTAP`/RLS + tests de contrato y estados (`403`, `409`).

- **`CONST-CTR-005` — Aislamiento de proveedores externos vía proxy Edge** *(Fuente: ADR-010, Threat Model T-07/T-08)*
  La app móvil (`apps/mobile`) tiene PROHIBIDO invocar directamente APIs externas de *routing*, *geocoding*, POIs o precios de combustible. Todo tráfico saliente hacia terceros DEBE pasar por Edge Functions con saneamiento Zod, caché TTL y *rate limiting* por `uid`.
  **Gate / Verificación:** Revisión de PR / lint sobre URLs salientes en `apps/mobile` + tests `Deno Test` de caché y HTTP `429`.

### III. Seguridad y Privacidad

- **`CONST-SEC-001` — Identidad *Anonymous-First* sin bloqueo ni OAuth social en v1** *(Fuente: ADR-005, Threat Model §3.1, SDD §3.1)*
  El acceso inicial DEBE usar `signInAnonymously()` en segundo plano sin pantallas bloqueantes de login. La vinculación opcional a `email + password` DEBE preservar el mismo `uid`. Queda PROHIBIDO introducir proveedores OAuth sociales (Google/Apple/SMS) en v1.
  **Gate / Verificación:** Test E2E/integración validando arranque anónimo y preservación de `uid` tras `updateUser`.

- **`CONST-SEC-002` — Aislamiento estricto por Row Level Security (RLS)** *(Fuente: ADR-006, Threat Model T-01/T-02/T-06)*
  Todas las tablas compartidas (`groups`, `group_members`, `group_routes`, `stop_proposals`, `stop_votes`, `trip_logs`) DEBEN tener RLS activa restringiendo acceso a miembros del grupo (`UPDATE` en `group_routes` exclusivo de `leader`). El canal Realtime `group:{id}:telemetry` DEBE ser privado y estar protegido por política RLS sobre `realtime.messages`.
  **Gate / Verificación:** Suite `pgTAP` verificando denegación de acceso cruzado (IDOR), `UPDATE` no-líder y suscripción Realtime no autorizada.

- **`CONST-SEC-003` — Almacenamiento seguro de credenciales y prohibición de secretos en cliente** *(Fuente: Threat Model §3.1, §3.4; GOV-01/GOV-04)*
  Los JWT de sesión y *refresh tokens* DEBEN almacenarse exclusivamente en `expo-secure-store` (iOS Keychain / Android Keystore); `MMKV` queda restringido a preferencias no sensibles de UI. `SUPABASE_SERVICE_ROLE_KEY` y cualquier clave secreta de terceros (incluida la clave de *fallback* de MapTiler) DEBEN residir exclusivamente en Secrets del servidor; queda PROHIBIDO empaquetarlos en `apps/mobile` o versionarlos en el repositorio.
  **Gate / Verificación:** Revisión de PR + escaneo automatizado de secretos en CI (`Gitleaks` o *GitHub Secret Scanning* nativo) bloqueando merge ante coincidencias.

- **`CONST-SEC-004` — Prohibición de PII y secretos en logs y datos de prueba** *(Fuente: Threat Model §3.5, Estrategia §2; GOV-04)*
  Queda PROHIBIDO registrar en logs (cliente o Edge Functions) tokens JWT, *refresh tokens*, cabeceras `Authorization`, contraseñas, emails, coordenadas GPS exactas vinculadas a `uid`/email o texto libre de búsquedas `q`. Todo *fixture* y entorno de prueba/CI DEBE usar datos 100% sintéticos dentro de España.
  **Gate / Verificación:** Revisión de PR + escaneo automatizado de secretos en CI + validación de *fixtures* sintéticos y formato estructurado de logs en tests.

- **`CONST-SEC-005` — Cumplimiento RGPD/LOPDGDD, región UE y ciclo de vida de datos** *(Fuente: Threat Model §4.1–4.3, ADR-005)*
  El proyecto Supabase DEBE desplegarse en región UE (`eu-west-1` o `eu-central-1`). `POST /functions/v1/account-delete` DEBE eliminar el usuario en Auth, borrar en cascada `profiles`/`vehicles` y anonimizar referencias en `trip_logs` compartidos (`user_id = NULL`, `display_name = 'Usuario eliminado'`). Deben mantenerse tareas `pg_cron` de purga para usuarios anónimos inactivos `> 90 días` y salas cerradas/inactivas `> 30 días`.
  **Gate / Verificación:** Test de integración de `account-delete` + verificación de jobs `pg_cron` y región en *release checklist*.

- **`CONST-SEC-006` — Aislamiento de entradas externas (Deep Links e *In-App Browser*)** *(Fuente: Threat Model T-11/T-12)*
  Toda invitación por QR o Deep Link DEBE validar esquema/dominio y exigir confirmación explícita en Lobby antes de reclamar plaza o emitir telemetría. La navegación web externa DEBE ejecutarse en contexto aislado del SO (`expo-web-browser`: Custom Tabs / `SFSafariViewController`), sin acceso a tokens ni almacenamiento local de PackRide.
  **Gate / Verificación:** Revisión de PR + prueba manual/E2E de confirmación en Lobby y aislamiento de navegador.

### IV. Calidad y Gates Obligatorios (DoD)

- **`CONST-QA-001` — Gates estáticos y de compilación bloqueantes en PR** *(Fuente: Estrategia §3–4)*
  Todo PR DEBE superar sin errores `ESLint`, `tsc --noEmit` en los paquetes afectados del monorepo y aplicación limpia de migraciones SQL desde cero (`supabase/migrations/`) en una instancia Supabase local efímera en GitHub Actions.
  **Gate / Verificación:** Checks obligatorios en verde en CI (`GitHub Actions`).

- **`CONST-QA-002` — Suites automatizadas, cobertura mínima y cero reintentos unitarios** *(Fuente: Estrategia §1, §3–4)*
  Todo PR DEBE ejecutar en verde tests unitarios (`Vitest`), de contrato (Zod) y de integración (`pgTAP` RLS + `Deno Test`), con **0 reintentos** en pruebas unitarias/contrato y sin deshabilitar tests existentes. Cobertura mínima obligatoria:
  - **`≥ 85%`** en líneas y ramas para `@packride/geo-core`, `@packride/voice-intents` y lógica transaccional de `stop-votes` / `stop-proposals`.
  - **`≥ 70%`** en utilidades y stores (`useGroupStore`, `useDrivingStore`) de `apps/mobile`.
  **Gate / Verificación:** Reporte de cobertura y estado de suites en CI (bloquea merge si incumple).

- **`CONST-QA-003` — Revisión por pares diferenciada por riesgo** *(Fuente: Estrategia §3)*
  Todo PR requiere mínimo **1 aprobación** obligatoria. Todo PR que modifique migraciones SQL, políticas RLS o `supabase/functions/` DEBE contar con **revisión adicional obligatoria** de seguridad/backend.
  **Gate / Verificación:** Regla de *branch protection* / revisión obligatoria en PR.

- **`CONST-QA-004` — Mocks deterministas en frontera TB-3 y aislamiento por suite** *(Fuente: Estrategia §2)*
  Las pruebas automatizadas y CI DEBEN *mockear* los proveedores externos en la frontera TB-3 (Valhalla, OSRM, Photon, OSM y API del Ministerio de España) y generar identificadores únicos con limpieza (*teardown*/rollback) al finalizar cada suite.
  **Gate / Verificación:** Revisión de PR + ejecución paralela reproducible en CI sin llamadas reales a APIs externas.

- **`CONST-QA-005` — Gates de release v1 y cero bloqueantes S1/P0** *(Fuente: Estrategia §3–4)*
  Un *release* v1 SOLO puede aprobarse con **0 defectos S1/P0 abiertos**, builds reproducibles iOS/Android, y suite *smoke* (`Maestro`) en verde en al menos **1 dispositivo físico iOS y 1 Android** validando audio/BT HFP, voz offline `< 100 ms`, `IS_DRIVING`, caché offline del corredor, `account-delete` y purga `pg_cron`.
  **Gate / Verificación:** Checklist de *release* firmado antes de distribución pública.

## Precedencia de Fuentes y Reglas de Inclusión

1. **Precedencia ante conflictos:** `ADR / Threat Model` > `Contratos de datos y API` > `Estrategia de pruebas / DoD` > `Documento de diseño (SDD)` > otros anexos operativos/producto (`Runbook`, `Matriz de flujos`, `PRD`).
2. **Filtro constitucional:** Solo integran este documento reglas que **(a)** bloquean un PR, plan o *release* si se incumplen, **(b)** son verificables mediante un *gate* objetivo y **(c)** permanecen estables entre *features*, *releases* y proveedores.

## Registro de Exclusiones Relevantes

| Elemento encontrado en `docs/` | Documento origen | Motivo de exclusión | Destino |
| :--- | :--- | :--- | :--- |
| Historial de alternativas descartadas (polyrepo, Flutter, Redux, CRDT, Firebase, Google Maps, Porcupine) | ADR v1.0 | Narrativa histórica; solo entran las invariantes cerradas vigentes. | Anexos ADR |
| Alcance MVP, *User Stories* (`US-01`–`US-13`), AC, KPIs de producto y tabla No-Scope | PRD v1.0 | Detalle de producto/alcance cambiante por iteración. | `spec.md` |
| Inventario de pantallas (`P-01`–`P-08`), FSM completa de UI, copy de errores y casos borde de UX | Matriz de Flujos v1.1 | Secuencias de recorrido y detalle de interacción. | `spec.md` / `plan.md` |
| Payloads JSON detallados, enums de UI (`MARKER_COLOR_PALETTE`, `Top3Layout`), defaults de `GroupSettingsDTO` | Contratos v1.1 | Esquemas detallados de contrato, no invariantes constitucionales. | `@packride/shared-types` / `plan.md` |
| Reglas de visualización (escala `1.25x`, opacidad `75%`, *pitch* 3D `45°–55°`, z-index) | SDD v1.7 / PRD v1.0 | Guía visual/UX y parámetros de *feature*. | `spec.md` / Design tokens |
| Variables de entorno concretas, URLs públicas, *rollout*, *rollback*, `EAS Update`, *healthchecks* y alertas P1/P2/P3 | Runbook v1.1 | Procedimientos operativos y configuración dependiente de proveedor. | `runbook` / `plan.md` |
| Valores numéricos de *rate limits* (`20/10/15/3 req/min`), TTLs de caché (`12 h`/`7 d`/`15 min`) y umbrales calibrables (`2 km`, `3 km`, `100 km`) | ADR-010/011, Threat Model v1.1 | Matrices vivas/parámetros calibrables en operación. | `plan.md` / configuración |
| Matriz de amenazas STRIDE completa y trazabilidad `TR-01`–`TR-12` / `GAP-01`–`GAP-07` | Threat Model v1.1, Estrategia v1.1 | Trazabilidad detallada de verificación, no reglas constitucionales. | `tasks.md` / docs de QA y AppSec |

## Governance

### Referencias de Gobernanza Vigentes

- **ADR (v1.0):** `docs/architecture_decision_records_adr_packride_v1.md` (`ADR-001` a `ADR-012`, estado `Aceptado`, 2026-12-30).
- **Threat Model y Seguridad/Privacidad (v1.1):** `docs/threat_model_y_requisitos_de_seguridad_y_privacidad_packride_v1.md`.
- **Contratos de Datos y API (v1.1):** `docs/contratos_de_datos_y_api_packride_v1.md`.
- **Estrategia de Pruebas y DoD (v1.1):** `docs/estrategia_de_pruebas_y_definition_of_done_packride_v1.md`.
- **Documento de Diseño (SDD v1.7):** `docs/documento_de_dise_o_packride_prd_sdd.md`.

### Procedimiento de Enmienda, Versionado y Excepciones (*Waivers*)

- **Supremacía y revisión:** Esta constitución prevalece sobre prácticas informales. Todo PR, `plan.md` y *release* DEBE verificar conformidad contra las reglas `CONST-XXX`.
- **Enmiendas y versionado semántico (`MAJOR.MINOR.PATCH`):**
  - `MAJOR`: Eliminación o redefinición incompatible de una invariante `CONST-XXX` o cambio de precedencia.
  - `MINOR`: Nueva regla constitucional, nuevo dominio o ampliación material de un *gate* obligatorio.
  - `PATCH`: Aclaraciones de redacción o referencias sin alterar el rigor ni el alcance del bloqueo.
  - **Aprobadores y quórum de enmienda (`GOV-02`):**
  - `PATCH` / `MINOR`: Aprobación de **Tech Lead / Architect + Product Owner** (en equipo unipersonal/dúo, 1 revisor par designado con registro explícito en PR).
  - `MAJOR`: Aprobación unánime de **Tech Lead / Architect + Product Owner + QA / Security Lead**, acompañada de análisis de impacto y plan de migración.
  - Toda enmienda DEBE incluir trazabilidad al documento de `docs/` que la sustenta.
- **Excepciones temporales (*Waivers*) (`GOV-03`):** *(Fuente: Estrategia §4)*
  - Ningún defecto **S1/P0** ni incumplimiento de seguridad vial (`IS_DRIVING`), RLS/IDOR o privacidad RGPD (`account-delete`) admite *waiver* para *release* v1.
  - Defectos **S2/P1** o incumplimientos menores de DoD solo admiten *waiver* temporal con aprobación explícita de **QA Architect + Product Owner**, documentando causa raíz, impacto, mitigación operativa y fecha límite de cierre.
  - **Duración máxima (TTL):** **`14 días naturales`** (1 sprint), renovable **1 única vez** (máximo total **`28 días naturales`**) con nueva aprobación y evidencia de mitigación actualizada. Al expirar sin cierre, el *waiver* caduca automáticamente y vuelve a bloquear el siguiente PR/*release*.

### Registro de Resoluciones de Gobernanza (`GOV-01` a `GOV-05` — Cerrados)

| ID | Resolución adoptada (v1.1.0) | Justificación |
| :--- | :--- | :--- |
| `GOV-01` | Se mantiene la prohibición estricta de `Threat Model v1.1 §3.4`: **ninguna clave de terceros** (incluida MapTiler) reside en `apps/mobile`; cualquier *fallback* autenticado DEBE resolverse vía Secrets de Supabase / proxy Edge. | Preserva la precedencia de Threat Model sobre Runbook y elimina exposición de claves en el bundle móvil. |
| `GOV-02` | Quórum formalizado: `PATCH`/`MINOR` por **Tech Lead / Architect + Product Owner**; `MAJOR` por **Tech Lead / Architect + Product Owner + QA/Security Lead**. | Equilibra velocidad en MVP con rigor en cambios que afecten invariantes o precedencia. |
| `GOV-03` | TTL máximo de *waivers* S2/P1 fijado en **`14 días naturales`**, renovable **1 sola vez** (máx. **`28 días`**). | Evita deuda técnica/de seguridad indefinida manteniendo flexibilidad operativa controlada. |
| `GOV-04` | Se adopta escaneo automatizado de secretos en CI (**`Gitleaks`** *open source* o *GitHub Secret Scanning* nativo) como *gate* obligatorio de PR en `CONST-SEC-003` y `CONST-SEC-004`. | Coste €0, sin infraestructura adicional y verificación determinista en cada PR. |
| `GOV-05` | Se confirma **`2026-12-30`** como fecha oficial de ratificación. | Alineada con la aceptación de `ADR-001`..`ADR-012` y el arranque formal de v1. |

**Version**: 1.1.0 | **Ratified**: 2026-12-30 | **Last Amended**: 2026-12-30
