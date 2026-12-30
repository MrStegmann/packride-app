# FEAT-012: Seguridad, Privacidad, Retención y Observabilidad

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-012`
- **Slug:** `seguridad-privacidad-retencion-y-observabilidad`
- **Destino:** `docs/features/12-seguridad-privacidad-retencion-y-observabilidad-feature.md`
- **Ámbito:** MVP v1 — Endurecimiento transversal: región UE, `pg_cron` de purga, logs JSON estructurados sin PII, `correlation_id`, *healthchecks*, alertas v1, despliegue y *rollback* (`EAS Update` OTA)
- **Prioridad:** P0 (gates de *release* v1 y cumplimiento RGPD/LOPDGDD)

### Propósito

Operacionalizar los requisitos no negociables de seguridad, privacidad, retención de datos, observabilidad mínima y despliegue/recuperación del MVP v1 sobre Supabase en la región UE con coste €0, sin introducir *stacks* enterprise fuera de alcance.

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - Despliegue de Supabase en región **UE (`eu-west-1` o `eu-central-1`)**.
  - Trabajos **`pg_cron`** de purga automática: usuarios anónimos inactivos **`> 90 días`** y salas cerradas/inactivas **`> 30 días`** tras `completed`.
  - Auditoría y suite integral `pgTAP` de políticas RLS en todas las tablas compartidas y en `realtime.messages`.
  - Logs JSON estructurados en Edge Functions y diagnósticos locales (`timestamp`, `level`, `service`, `event`, `correlation_id` / `request_id` vía `x-request-id`, `duration_ms`, `status_code`, `error_code`) con exclusión estricta de PII y secretos.
  - *Healthchecks* ligeros: `GET <SUPABASE_URL>/auth/v1/health` y `GET /functions/v1/<fn>/health` en proxies Edge (`routing-proxy`, `pois-proxy`).
  - Catálogo de alertas v1: `5xx > 2%` en `5 min` (P1), fallback OSRM `> 10 min` (P2), fallo API Ministerio 2 ciclos (P3), fallo `pg_cron` (P3), cuota Supabase `> 80%` (P2), pico `401/403 > 25` en `5 min` (P2).
  - Canal DSAR / privacidad (`privacidad@packride.app`, plazo `<= 30 días` RGPD) y Política de Privacidad accesible desde app/tiendas.
  - Procedimiento de despliegue *Expand-and-Contract* y *rollback* (`EAS Update` OTA para JS/TS; build previo en tiendas para cambios nativos; snapshot diario Supabase RPO `<= 24 h`).
- **Excluido de esta *feature* / No-Scope v1:**
  - Observabilidad enterprise auto-alojada (Prometheus, Grafana, Datadog, colector OpenTelemetry externo).
  - Entorno de *staging* permanente en nube (v1 usa Supabase CLI local efímero en CI).
  - PITR (*Point-in-Time Recovery*) más allá de backups diarios en *free tier*.
  - Cifrado SQLCipher adicional y App Attest / Play Integrity (v2).

### Contexto de negocio y técnico

Al operar exclusivamente en España (`Q-06`), PackRide está sujeto a RGPD (UE 2016/679) y LOPDGDD (LO 3/2018) por tratar `uid`, email opcional y datos de geolocalización. Las medidas de esta *feature* garantizan cumplimiento legal y estabilidad operativa con coste €0.

### Constitución y ADRs aplicables

- **Constitución:** `CONST-SEC-002`, `CONST-SEC-003`, `CONST-SEC-004`, `CONST-SEC-005`, `CONST-QA-001`, `CONST-QA-003`, `CONST-QA-005`.
- **ADRs:** `ADR-005` (purga `pg_cron > 90 días`), `ADR-006` (Postgres + RLS), `ADR-010` (proxies Edge y *rate limiting*).

## Flujos, reglas de negocio y user stories

### Recorrido principal

1. El proyecto Supabase se despliega en `eu-west-1` o `eu-central-1` con extensiones `postgis` y `pg_cron` activadas y backups diarios verificados.
2. En cada petición crítica, el cliente propaga `x-request-id` (UUID v4) hacia Edge Functions, que emiten logs JSON estructurados sin PII ni secretos.
3. Los jobs `pg_cron` ejecutan periódicamente la purga de anónimos inactivos (`> 90 días`) y salas cerradas/inactivas (`> 30 días`).
4. Antes de cada *release* v1 se ejecutan los 6 *smoke tests* del Runbook, verificación de región UE, revisión de `cron.job_run_details` y checklist de 0 defectos S1/P0.

### Estados, transiciones y concurrencia

No aplica máquina de estados de usuario en esta *feature*. Los jobs `pg_cron` deben ser idempotentes y seguros ante re-ejecución.

### Reglas de negocio e invariantes

- Prohibido registrar en logs: JWT, *refresh tokens*, cabeceras `Authorization`, contraseñas, emails, coordenadas GPS exactas vinculadas a `uid`/email, texto libre `q` de geocoding o transcripciones crudas de voz (`CONST-SEC-004`).
- `SUPABASE_SERVICE_ROLE_KEY` y cualquier clave secreta de terceros (incluida MapTiler) residen exclusivamente en Secrets de Supabase (`CONST-SEC-003` / `GOV-01`).
- Ningún defecto S1/P0 ni fallo de seguridad vial (`IS_DRIVING`), RLS/IDOR o privacidad (`account-delete`) admite *waiver* para *release* v1.
- *Waivers* S2/P1 tienen TTL máximo de **`14 días naturales`** (renovable 1 vez, máx. **`28 días`**).

### User stories trazables

Transversal a `US-01`–`US-13`; se apoya directamente en `Threat Model v1.1`, `Runbook v1.1` y `Estrategia de Pruebas y DoD v1.1`.

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

| Operación | Transporte / Ruta | Auth | Criterio OK |
| :--- | :--- | :--- | :--- |
| Health Auth Supabase | `GET <SUPABASE_URL>/auth/v1/health` | Pública | HTTP `200`. |
| Health Edge Proxies | `GET /functions/v1/<fn>/health` | Pública / sintética | HTTP `200` `{ "status": "ok", "provider": "primary\|fallback" }`. |

### DTOs, schemas y errores

- **Formato mínimo de log estructurado (JSON):** `timestamp` (ISO-8601 UTC), `level` (`debug | info | warn | error`), `service`, `event`, `correlation_id` / `request_id` (UUID v4), `duration_ms`, `status_code`, `error_code`.

### Dependencias upstream y downstream

- **Upstream:** `FEAT-001` a `FEAT-011` (tablas, RLS y Edge Functions desplegadas).
- **Downstream:** Release v1 (TestFlight / Google Play Internal Testing -> producción).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Purga automática `pg_cron`):**
  - **Dado** usuarios anónimos inactivos `> 90 días` y salas cerradas/inactivas `> 30 días`,
  - **Cuando** se ejecutan los jobs `pg_cron` en Supabase,
  - **Entonces** dichos registros se purgan automáticamente sin afectar a usuarios activos ni salas abiertas, y `cron.job_run_details` registra ejecución exitosa.
- **AC-02 (Logs estructurados sin PII ni secretos):**
  - **Dado** peticiones con `x-request-id` hacia Edge Functions (incluyendo errores `4xx`/`5xx`),
  - **Cuando** se inspeccionan los logs emitidos,
  - **Entonces** contienen JSON estructurado con `correlation_id` y **cero** JWT, emails, contraseñas, coordenadas exactas vinculadas a `uid` o búsquedas `q`.
- **AC-03 (*Healthchecks* operativos):**
  - **Dado** las Edge Functions desplegadas,
  - **Cuando** se consulta `GET /functions/v1/routing-proxy/health` y `GET /functions/v1/pois-proxy/health`,
  - **Entonces** responden HTTP `200` con el estado del proveedor (`primary` o `fallback`).
- **AC-04 (Conformidad de región UE y *release gate*):**
  - **Dado** un candidato a *release* v1,
  - **Cuando** se ejecuta el checklist de *release*,
  - **Entonces** Supabase está en `eu-west-1` o `eu-central-1`, hay **0 defectos S1/P0 abiertos**, y los 6 *smoke tests* (`Maestro` físico iOS + Android) están en verde.

### Casos borde

- Re-ejecución manual de un job `pg_cron` tras fallo temporal: comportamiento idempotente sin errores ni borrado de datos válidos.
- Despliegue con fallo de migración no reversible: se aplica estrategia *roll-forward* o restauración desde snapshot diario (RPO `<= 24 h`).

### Definition of Done (DoD)

- [ ] Suite `pgTAP` completa de RLS (incluyendo `realtime.messages`) en verde en CI.
- [ ] Tests de integración verificando lógica SQL de purga `pg_cron` (`> 90 d` anónimos / `> 30 d` salas) y formato JSON sin PII de logs.
- [ ] Escaneo de secretos (`Gitleaks` o *GitHub Secret Scanning* nativo) bloqueando PRs con coincidencias.
- [ ] Checklist de *release* v1 firmado (builds reproducibles iOS/Android, región UE, `account-delete`, `privacidad@packride.app`, 0 S1/P0).

## Trazabilidad y preguntas abiertas

### Trazabilidad con fuentes de verdad

- `constitution.md` (`CONST-SEC-002`–`005`, `CONST-QA-001`, `CONST-QA-003`, `CONST-QA-005`, `GOV-01`, `GOV-03`, `GOV-04`).
- `docs/threat_model_y_requisitos_de_seguridad_y_privacidad_packride_v1.md` (`§3.3`–`§3.5`, `§4.2`–`§4.3`, `T-10`).
- `docs/runbook_plan_de_despliegue_y_observabilidad_packride_v1_1.md` (`§Configuración`, `§Procedimiento de despliegue`, `§Plan de rollback`, `§Healthchecks, logs, trazas y alertas`).
- `docs/estrategia_de_pruebas_y_definition_of_done_packride_v1.md` (`§3`–`§4`).

### Preguntas abiertas y supuestos bloqueantes

- `[TBD]` **Frecuencia exacta (expresión cron)** de los jobs `pg_cron` de purga (`> 90 d` y `> 30 d`) y **mecanismo de notificación de alertas v1** (email/webhook/panel Supabase): no están especificados en `docs/`; definir en `/speckit-plan`.
- `[TBD]` **Actualización del `Runbook v1.1`** para retirar `EXPO_PUBLIC_MAPTILER_API_KEY` de `apps/mobile` y alinearlo con `constitution.md` (`GOV-01` / `CONST-SEC-003`).
- `[SUPUESTO]` **Rotación anual de claves de terceros** (MapTiler) y disponibilidad de `EAS Update` (*free tier*) para *rollback* OTA de JS/TS.
