# Estrategia de Pruebas y Definition of Done (DoD) — PackRide (v1)

**Producto:** PackRide — La App para Viajeros  
**Rol:** QA Architect / Staff Software Engineer  
**Alcance:** MVP v1 (iOS / Android + Supabase Backend — España)  
**Precedencia de Fuentes de Verdad:** Contrato de Datos y API (v1.1) > Matriz de Flujos y Estados (v1.1) > ADR (v1.0) > PRD (v1.0) > Documento de Diseño (SDD v1.7)  
**Versión:** 1.1 (Preguntas abiertas y supuestos resueltos)  
**Estado:** Aprobado para ejecución en desarrollo v1

---

## Alcance y pirámide de pruebas

La estrategia de pruebas de **PackRide v1** se alinea estrictamente con el alcance del MVP y el **No-Scope** del PRD. No se exigen suites de pruebas de carga masiva ni automatización E2E exhaustiva para funcionalidades excluidas en v1 (OAuth social, filtros automáticos de precios/valoraciones de hoteles $> 4.3$, cifrado SQLCipher o cobertura fuera de España).

El esfuerzo se organiza en cinco niveles dentro del monorepo (`pnpm` + `Turborepo`):

| Nivel de prueba | Qué se prueba en v1 | Alcance / Paquetes implicados | Responsable | Prioridad |
| :--- | :--- | :--- | :--- | :--- |
| **Unitarias (`Vitest`)** | Lógica pura y determinista sin E/S: proyección lineal $s$ en polilínea, *culling* trasero ($s_{\text{integrante}} > s_{\text{usuario}}$), filtro anti-desvío ($\Delta d \le 1.5\text{ km}$, $\Delta t \le 3\text{ min}$), expulsión de gasolinera ($s_{\text{usuario}} > s_{\text{salida}} + 30\text{ m}$), formateo de distancias, cálculo de autonomía/consumo (`tank_capacity_l`, `avg_consumption_l_100km`), parser de intenciones de voz (`< 100 ms`), reglas de `IS_DRIVING` ($> 15\text{ km/h}$ por $> 5\text{ s}$; liberación $< 5\text{ km/h}$ por $> 10\text{ s}$) y validación de esquemas Zod. | `packages/geo-core`, `packages/voice-intents`, `packages/vehicle-catalog`, `packages/shared-types`, utilidades puras en `apps/mobile`. | Desarrollador de la tarea (PR) | **Crítica (P0)** |
| **Integración (`Supabase CLI` + `pgTAP` / `Deno Test`)** | Persistencia local en SQLite y MMKV (modelo *Local-First*, cola *outbox* offline, *Last-Write-Wins* con `updated_at`), almacenamiento seguro del JWT en `expo-secure-store`, políticas **RLS de Supabase** (aislamiento por `group_id`, `UPDATE` exclusivo de `leader` en `group_routes`), triggers/constraints de PostgreSQL (bloqueo de `leader_id` con `IS_DRIVING = true`, índice único parcial de 1 Copiloto por vehículo) y Edge Functions con caché TTL y *rate limiting*. | `supabase/` (migraciones, RLS, Edge Functions), capa de servicios en `apps/mobile`. | Desarrollador + QA / Backend | **Crítica (P0)** |
| **Contrato (Esquemas y API)** | Conformidad de *payloads* de entrada/salida, códigos HTTP y códigos de error internos frente al **Contrato de Datos y API (v1.1)**: `VehicleProfileDTO`, `UNAUTHORIZED` (401), `FORBIDDEN_NOT_LEADER` (403), `FORBIDDEN_COPILOT_VOTE` (403), `LEADER_CHANGE_BLOCKED_DRIVING` (409), `PROPOSAL_ALREADY_CLOSED` (409), `INVALID_ROUTE_TRANSITION` (409), `VALIDATION_ERROR` (422), `GEO_OUT_OF_COVERAGE` (422), `UPSTREAM_ROUTING_ERROR` (502), `UPSTREAM_TIMEOUT` (504). | `packages/shared-types` (Zod) $\leftrightarrow$ `supabase/functions/*` $\leftrightarrow$ cliente `apps/mobile`. | Staff Engineer / QA Architect | **Crítica (P0)** |
| **Estados y concurrencia** | Máquina de estados `trip_status` (`planning` $\rightarrow$ `driving` $\rightarrow$ `completed` y transiciones inválidas), idempotencia de `POST /functions/v1/stop-proposals` (`Idempotency-Key` en ventana de $60\text{ s}$), votación atómica e idempotente en `POST /functions/v1/stop-votes` (`UPSERT (proposal_id, member_id)`), quórum $\ge 75\%$ excluyendo `unclaimed` e `is_copilot`, *timeout* de $10\text{ s}$ con resolución por defecto positiva para descanso/repostaje, y orden monotónico `seq` en Realtime *Broadcast* (`group:{id}:telemetry`). | Edge Functions transaccionales, Supabase Realtime privado, stores Zustand (`useGroupStore`, `useDrivingStore`). | QA + Backend Engineer | **Alta (P1)** |
| **E2E / Humo (`Maestro`)** | Flujos críticos end-to-end en dispositivo/emulador: arranque *Anonymous-First* (online y offline), vinculación Email/Contraseña conservando `uid`, creación/unión a grupo vía QR/Deep Link con confirmación explícita en Lobby, inicio de ruta (`planning` $\rightarrow$ `driving`), propuesta/votación de parada (paridad voz $\leftrightarrow$ widget táctil), alerta de desvío al Líder ($> 3\text{ km}$) sin expulsión, finalización manual en Lobby (`trip-complete`) y borrado de cuenta (`account-delete`). | `apps/mobile` + Supabase local efímero en CI / dispositivo físico en release. | QA / Equipo de Release | **Media-Alta (P1/P2)** |

> **Nota de exclusión (No-Scope v1):** No se incluyen pruebas de carga distribuida, pruebas de OAuth social (Google/Apple Sign-In), pruebas automatizadas sobre `In-App Browser` de plataformas externas de reserva (solo se valida aislamiento de contexto OS y retorno al modal de fijación), ni validación de tarifas/estrellas de hoteles.

---

## Datos de prueba, fixtures y mocks

### Estrategia de datos sintéticos y versionado
* **Datos 100% sintéticos:** Todos los perfiles, vehículos, correos electrónicos, alias de grupo y trazados GPS de prueba deben generarse de forma sintética (rutas ficticias dentro de España para cumplir cobertura v1 `Q-06`).
* **Prohibición estricta de PII real:** Queda prohibido utilizar correos electrónicos personales reales, tokens JWT reales, credenciales de producción o coordenadas GPS reales de domicilios de usuarios/desarrolladores en entornos locales, CI o pruebas compartidas.
* **Versionado y sincronización con el contrato:**
  * Los *fixtures* de DTOs y *payloads* de API deben validarse contra los esquemas **Zod** exportados por `@packride/shared-types`.
  * Cualquier cambio incompatible en el Contrato de Datos y API exige actualizar en el mismo PR los *fixtures* y *mocks* asociados.
  * **Catálogo de vehículos:** Las pruebas consumen directamente la versión controlada en `packages/vehicle-catalog` para evitar duplicación de datos.

### Estrategia de mocks para dependencias externas
Dado el objetivo de **coste €0** y las restricciones de APIs gratuitas en v1, en pruebas automatizadas (unitarias, integración y CI) se deben *mockear* los proveedores externos en la frontera **TB-3** (`Edge Functions <-> APIs Externas`):
* **Routing (`routing-proxy`):** *Mocks* deterministas de respuestas de **Valhalla** y del *fallback* **OSRM**, incluyendo escenarios de error simultáneo (`502 UPSTREAM_ROUTING_ERROR`).
* **Geocoding (`geocoding-proxy`):** *Mocks* de **Photon** para autocompletado y escenarios de `504 UPSTREAM_TIMEOUT`.
* **POIs y Combustible (`pois-proxy`):** *Mocks* de **OSM** y de la **API oficial de combustible del Ministerio de España**, incluyendo coordenadas fuera de España para validar `422 GEO_OUT_OF_COVERAGE`.
* **Hardware nativo en tests automatizados:** *Mocks* controlados de proveedor GNSS (trayectorias simuladas con timestamps), Bluetooth HFP / STT offline y teselas vectoriales de MapLibre para pruebas deterministas.

### Aislamiento y limpieza entre ejecuciones
* **Local / Unitarias:** Estado en memoria reiniciado antes de cada caso de prueba (`beforeEach`). Stores de Zustand reseteados tras cada test.
* **SQLite / MMKV:** Base de datos en memoria o archivo temporal único por suite, destruido al finalizar la ejecución.
* **Supabase / RLS / Edge Functions:** Cada suite de integración genera identificadores únicos (`group_id`, `uid`) por ejecución y realiza limpieza (*teardown* / rollback) al finalizar para evitar colisiones entre ejecuciones paralelas en CI.

---

## Criterios de entrada y Definition of Done (DoD)

### Criterios de entrada para pruebas (Entry Criteria)
* Contrato de Datos y API (v1.1) y esquemas Zod en `@packride/shared-types` compilando sin errores.
* Migraciones SQL y políticas RLS aplicables de forma limpia desde cero (`supabase/migrations/`).
* Variables de entorno de prueba configuradas sin secretos de producción ni `SUPABASE_SERVICE_ROLE_KEY` en `apps/mobile`.

### DoD por nivel

#### 1. Nivel Tarea / Pull Request (PR)
* [ ] **Tests unitarios y de integración en verde** para la lógica modificada (sin deshabilitar pruebas existentes).
* [ ] **Cobertura mínima en lógica crítica:**
  * **$\ge 85\%$** en líneas y ramas para `@packride/geo-core`, `@packride/voice-intents` y lógica transaccional de `stop-votes` / `stop-proposals`.
  * **$\ge 70\%$** en utilidades y stores (`useGroupStore`, `useDrivingStore`) de `apps/mobile`.
  * Sin umbral estricto en componentes puramente visuales de UI en v1 (se cubren vía *smoke* con Maestro).
* [ ] **Conformidad de contrato:** si la tarea toca DTOs, endpoints o errores, validación contra `@packride/shared-types` en verde.
* [ ] **Linting y análisis estático:** ejecución sin errores de **ESLint** y verificación estricta de tipos TypeScript (`tsc --noEmit`) en todos los paquetes afectados del monorepo.
* [ ] **Seguridad básica:** sin PII real en *fixtures*, sin logs de JWT/coordenadas exactas/emails/queries `q` y sin secretos *hardcodeados*.
* [ ] **Revisión por pares:** mínimo **1 aprobación** obligatoria en PR (y revisión adicional obligatoria si modifica migraciones SQL/RLS o `supabase/functions/`).

#### 2. Nivel Historia de Usuario / Flujo Crítico
* [ ] Todos los **Criterios de Aceptación (Dado / Cuando / Entonces)** del PRD v1.0 cuentan con al menos una verificación trazable (automatizada o script de prueba manual para hardware real).
* [ ] Casos borde de la **Matriz de Flujos y Estados** cubiertos (transiciones inválidas, rol `copilot` vs `leader` vs `member`, `unclaimed` y pérdida/recuperación de red).
* [ ] Pruebas de integración/contrato en verde contra **Supabase local efímero** en CI.
* [ ] Trazabilidad actualizada en la matriz de pruebas si se modificó alguna regla de negocio o código de error.

#### 3. Nivel Release v1 (MVP)
* [ ] **Build reproducible** generado con éxito para iOS y Android (`apps/mobile`) y despliegue limpio de migraciones + Edge Functions en región UE (`eu-west-1` o `eu-central-1`).
* [ ] **Suite de humo (E2E con Maestro)** en verde en al menos **1 dispositivo físico iOS y 1 Android** con intercomunicador Bluetooth / audio (validando Bluetooth HFP, STT offline/Vosk `< 100 ms`, `IS_DRIVING` y caché offline del corredor $\pm 2\text{ km}$).
* [ ] **Cero defectos bloqueantes (P0/S1)** abiertos.
* [ ] **Verificación de cumplimiento y tiendas:** flujo de `POST /functions/v1/account-delete` validado (borrado + anonimización de `trip_logs` compartidos), política de privacidad accesible y purga `pg_cron` configurada ($> 90\text{ días}$ anónimos / $> 30\text{ días}$ salas).
* [ ] **Documentación mínima** de release y notas de despliegue actualizadas.

---

## Entornos, ejecución y criterios de salida

### Stack de herramientas y ejecución (Local y CI)
* **Entorno Local:**
  * **Test Runner:** `Vitest` para paquetes TypeScript compartidos (`@packride/*`) y utilidades puras; `Deno Test` para Edge Functions; `Supabase CLI` (`pgTAP`) para migraciones y políticas RLS.
  * **E2E Móvil:** `Maestro` para flujos de humo declarativos en iOS/Android.
  * Ejecución incremental mediante `pnpm` y `Turborepo`.
* **Entorno de CI (`GitHub Actions`):**
  * Pipeline automático en cada PR que ejecuta: `ESLint`, `tsc --noEmit`, `Vitest` (con reporte de cobertura), validación de contrato Zod y `Supabase CLI` local efímero (migraciones + RLS + `Deno Test`).
  * **Sin entorno de *staging* en la nube en v1:** Para preservar el objetivo de **coste €0**, no se mantiene un proyecto Supabase de *staging* permanente en v1; CI levanta una instancia efímera limpia en cada ejecución y el proyecto Supabase en la nube (`eu-west-1` / `eu-central-1`) se reserva para producción/release. *(Un entorno de staging separado se evaluará en v2 según crecimiento).*
* **Control de *flakiness* y reintentos:**
  * Pruebas unitarias y de contrato: **0 reintentos** (100% deterministas).
  * Pruebas E2E (`Maestro`) en CI: máximo **2 reintentos controlados** únicamente para fallos de infraestructura/emulador. Una prueba que pasa solo al reintentar se etiqueta como `flaky` y genera un ticket de corrección inmediata para no enmascarar condiciones de carrera en `stop_votes` o `seq` de Realtime.

### Gestión de defectos bloqueantes y excepciones (*waivers*)
* **Clasificación de severidad:**
  * **Bloqueante (S1 / P0):** Fallo de seguridad vial (bloqueo `IS_DRIVING` inoperante, pérdida de liderazgo en marcha), fuga de datos entre grupos (fallo RLS/IDOR), corrupción de quórum/votación, imposibilidad de iniciar/finalizar viaje o fallo de `account-delete`.
  * **Alta (S2 / P1):** Degradación funcional sin *workaround* razonable (ej. fallo del *culling* trasero, error en cálculo de autonomía o *timeout* sin *fallback* en `routing-proxy`).
  * **Media / Baja (S3/S4):** Problemas visuales menores o desajustes cosméticos que no afectan a la seguridad ni al flujo principal.
* **Criterios de salida (Exit Criteria):**
  * 0 defectos **S1/P0** abiertos.
  * 0 defectos **S2/P1** abiertos sin plan de mitigación aprobado.
  * 100% de las pruebas P0 (unitarias críticas, contrato y RLS) en verde.
* **Excepciones / *Waivers* temporales:**
  * Ningún defecto **S1/P0** de seguridad vial, RLS o privacidad RGPD admite *waiver* para release v1.
  * Defectos **S2/P1** o incumplimientos menores de DoD pueden recibir un *waiver* temporal únicamente con aprobación explícita de QA Architect + Product Owner, documentando causa raíz, impacto, mitigación operativa y fecha límite de cierre en backlog v1.x.

---

## Trazabilidad y registro de decisiones cerradas

### Matriz de trazabilidad (Flujos críticos y casos borde $\rightarrow$ Tipo de prueba)

| ID | Flujo / Caso borde (Fuente) | Tipo(s) de prueba principal(es) | Criterio / Error clave verificado |
| :--- | :--- | :--- | :--- |
| **TR-01** | Arranque *Anonymous-First* sin red y vinculación posterior a Email/Contraseña (`ADR-005`, `US-01`, `US-02`) | Integración + E2E/Humo (`Maestro`) | `signInAnonymously()`, operación local offline y `updateUser()` preservando `uid`. |
| **TR-02** | Eliminación de cuenta y anonimización de históricos compartidos (`Contrato §3.1`, `Threat Model §4.2`) | Integración + Contrato + E2E/Humo | `POST /functions/v1/account-delete` idempotente; `user_id = NULL`, `display_name = 'Usuario eliminado'` en `trip_logs`. |
| **TR-03** | Permisos de `group_routes` y bloqueo de cambio de líder en marcha (`Contrato §3.1–3.2`, `Threat Model T-01/T-03`) | Integración (`pgTAP`/RLS) + Contrato | `403 FORBIDDEN_NOT_LEADER`, `409 LEADER_CHANGE_BLOCKED_DRIVING`. |
| **TR-04** | Transiciones de estado `trip_status` (`planning` $\rightarrow$ `driving` $\rightarrow$ `completed`) (`Matriz §1.4`, `Q-02`) | Estados/Concurrencia + Contrato | Rechazo de `driving -> planning` y `completed -> driving` con `409 INVALID_ROUTE_TRANSITION`. |
| **TR-05** | Propuesta de parada con reintentos de red o doble pulsación (`Contrato §3.1`, `GAP-03`, `T-04`) | Integración + Estados/Concurrencia | `Idempotency-Key` + índice único deduplican reintentos en ventana de $60\text{ s}$. |
| **TR-06** | Votación concurrente, quórum $\ge 75\%$, exclusión de Copiloto/unclaimed y *timeout* de $10\text{ s}$ (`PRD US-09`, `Q-01`, `T-05`) | Unitaria (`Vitest`) + Estados/Concurrencia + Contrato | `UPSERT (proposal_id, member_id)`, `403 FORBIDDEN_COPILOT_VOTE`, `409 PROPOSAL_ALREADY_CLOSED`, default positivo en descanso/repostaje. |
| **TR-07** | *Culling* trasero, z-index, opacidad y rezagados (`PRD US-06`, `SDD §6.2`) | Unitaria (`Vitest`) + E2E/Humo | Solo dibuja $s_{\text{integrante}} > s_{\text{usuario}}$; pastilla de rezagado ($> 2\text{ km}$ o $> 2\text{ min}$). |
| **TR-08** | Widget "Próxima Parada Más Cercana" por tipo (1 por tipo; unificación de iconos; 2.ª gasolinera con histéresis), anti-desvío y expulsión tras salida (`SDD §6.3`) | Unitaria (`Vitest`) + Contrato | Descarta `oneway=yes` contrario, $\Delta d \le 1.5\text{ km}$, $\Delta t \le 3\text{ min}$, distancia determinista desde el conductor (sin métricas comparativas), `rest_area` solo si es puramente de descanso, unifica iconos en paradas coincidentes/cercanas, añade 2.ª gasolinera a $\le 5.0\text{ km}$ / $\le 4\text{ min}$ (histéresis $> 5.5\text{ km}$ / $> 4.5\text{ min}$), expulsa en $s_{\text{usuario}} > s_{\text{salida}} + 30\text{ m}$. |
| **TR-09** | Voz offline + Widget táctil espejo y consultas auditivas (`PRD US-10`) | Unitaria (`Vitest`) + E2E/Humo (dispositivo físico) | Latencia $< 100\text{ ms}$, ventana escucha $8\text{ s}$, paridad exacta Sí/No/Posponer. |
| **TR-10** | Protocolo de desvío (*Off-Route*) sin expulsión (`PRD US-12`, `Q-07`) | Unitaria + Estados + E2E/Humo | Contorno ámbar $\le 30\text{ s}$ si $> 150\text{ m}$; alerta solo al Líder si $> 3\text{ km}$; ocultar sin expulsar. |
| **TR-11** | Proxies externos, caché TTL, *rate limiting* y cobertura España (`ADR-010`, `Q-03`, `Q-06`, `T-07`) | Integración (`Deno Test`) + Contrato | `429 Too Many Requests`, `422 GEO_OUT_OF_COVERAGE`, `502 UPSTREAM_ROUTING_ERROR`, `504 UPSTREAM_TIMEOUT`. |
| **TR-12** | Telemetría GPS efímera en canal privado RLS (`Contrato §3.1`, `T-06`) | Integración (RLS Realtime) + Concurrencia | Rechazo a no miembros; descarte de paquetes fuera de orden por `seq` monotónico. |

---

### Registro de resoluciones cerradas (v1.1)

| ID | Decisión aplicada | Justificación pragmática para PackRide v1 |
| :--- | :--- | :--- |
| **`TBD-QA-01`** | **Cobertura mínima:** $\ge 85\%$ en `@packride/geo-core`, `@packride/voice-intents` y `stop-votes`; $\ge 70\%$ en utilidades/stores de `apps/mobile`. | Concentra el rigor en la lógica determinista de seguridad vial y quórum sin ralentizar el desarrollo de UI en el MVP. |
| **`TBD-QA-02`** | **Stack de testing y CI:** `Vitest` (unitarias/contrato) + `Deno Test` (Edge Functions) + `pgTAP`/`Supabase CLI` (RLS) + `Maestro` (E2E humo) en `GitHub Actions`. | Rápido en monorepos `pnpm` + `Turborepo`, compatible con TypeScript/Zod y 100% gratuito en repositorios de v1. |
| **`TBD-QA-03`** | **Entorno de pruebas:** Supabase local efímero en CI (sin proyecto de *staging* permanente en la nube en v1). | Preserva el principio de **coste €0** en v1; *staging* dedicado se pospone a v2. |
| **`TBD-QA-04`** | **Aprobaciones en PR:** Mínimo **1 aprobación** obligatoria (con revisión adicional si se tocan migraciones SQL/RLS o Edge Functions). | Mantiene velocidad de iteración en MVP sin comprometer la frontera de seguridad de Supabase. |
| **`SUP-QA-01` a `05`** | **Confirmados:** `ESLint` + `tsc --noEmit` en monorepo; IDs únicos con limpieza por suite en integración; smoke físico en 1 iOS + 1 Android con audio/BT; máximo 2 reintentos en E2E con etiqueta `flaky`; reutilización directa de `packages/vehicle-catalog`. | Estandariza la ejecución determinista, protege la seguridad vial en hardware real y evita duplicación de datos. |