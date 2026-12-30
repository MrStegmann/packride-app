# Catálogo de Features — PackRide (v1)

## Propósito y uso con Spec-Kit

Este directorio contiene las especificaciones modulares por *feature* de **PackRide MVP v1**, derivadas estrictamente de `.specify/memory/constitution.md` y `docs/`. Cada archivo está acotado e independiente para alimentar el flujo de Spec-Driven Development (`/speckit-specify` -> `/speckit-plan` -> `/speckit-tasks`).

### Precedencia aplicada ante conflictos

1. **`.specify/memory/constitution.md` (v1.1.0)** — invariantes y *gates* no negociables.
2. **`docs/contratos_de_datos_y_api_packride_v1.md` (v1.1)** — esquemas, estados y errores.
3. **`docs/matriz_de_flujos_y_estados_packride_v1_0.md` (v1.1)** — transiciones y concurrencia.
4. **`docs/architecture_decision_records_adr_packride_v1.md` (v1.0)** — decisiones técnicas vigentes (`ADR-001`–`ADR-012`).
5. **`docs/prd_y_alcance_mvp_packride.md` (v1.0)** — alcance v1 y No-Scope.
6. **`docs/documento_de_dise_o_packride_prd_sdd.md` (v1.7)** — diseño complementario.

*(Documentos de soporte integrados: `estrategia_de_pruebas_y_definition_of_done_packride_v1.md`, `threat_model_y_requisitos_de_seguridad_y_privacidad_packride_v1.md` y `runbook_plan_de_despliegue_y_observabilidad_packride_v1_1.md`).*

### Conflictos resueltos por precedencia

- **MapTiler key en cliente (`Runbook v1.1` vs `constitution.md GOV-01` / `Threat Model v1.1`):** prevalece `constitution.md`; prohibida `EXPO_PUBLIC_MAPTILER_API_KEY` en `apps/mobile`. El *fallback* debe resolverse vía Secrets de Supabase / proxy Edge (`FEAT-004`, `FEAT-012`).
- **Idempotencia en `stop-proposals` (`Contrato v1.1 GAP-03` vs `Matriz v1.1 OPEN-01`):** prevalece `Idempotency-Key` (header UUID v4) + índice único `(route_id, poi_id)` en ventana de `60 s`; se documenta alineación con `client_proposal_id` (`FEAT-008`).
- **Filtros automáticos de alojamiento (`> 4.3 estrellas` y tarifas en `SDD §7.5` vs `PRD v1.0` / `Contrato v1.1`):** excluidos de v1 (`FEAT-011`).
- **Porcupine vs Vosk (`SDD §10` vs `ADR-012 Q-05`):** prevalece **Vosk** offline español (coste €0); Porcupine descartado (`FEAT-009`).
- **Timeout de propuestas no críticas y fin de viaje (`PRD §7.2` `[TBD]` vs `ADR-008 Q-01` / `ADR-011 Q-02`):** ya resueltos (`expired_approved` para `fuel`/`rest_area`, `expired_rejected` para el resto; fin de viaje manual por Líder desde Lobby).

## Índice de features (en orden de implementación)

| Orden | ID | Feature | Destino | Prioridad | US / ADRs principales | Upstream |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| `1` | `FEAT-001` | Monorepo y Fundación Compartida | `docs/features/01-monorepo-y-fundacion-compartida-feature.md` | Fundacional | `ADR-001`, `ADR-002`, `ADR-006` | — |
| `2` | `FEAT-002` | Identidad Anónima y Persistencia Local-First | `docs/features/02-identidad-anonima-y-persistencia-local-first-feature.md` | P0 | `US-01`, `US-02`, `ADR-004`, `ADR-005` | `FEAT-001` |
| `3` | `FEAT-003` | Grupos, Lobby, Roles e Invitaciones | `docs/features/03-grupos-lobby-roles-e-invitaciones-feature.md` | P0 | `US-01`, `US-03`, `US-04`, `ADR-006`, `ADR-007` | `FEAT-001`, `FEAT-002` |
| `4` | `FEAT-004` | Planificación de Rutas y Proxies Externos | `docs/features/04-planificacion-rutas-y-proxies-externos-feature.md` | P0 | `US-05`, `ADR-009`, `ADR-010` | `FEAT-001`–`FEAT-003` |
| `5` | `FEAT-005` | Conducción en Vivo, Mapa 3D y Telemetría | `docs/features/05-conduccion-en-vivo-mapa-3d-y-telemetria-feature.md` | P0 | `US-04`–`US-06`, `US-08`, `ADR-003`, `ADR-007`, `ADR-011` | `FEAT-001`, `FEAT-003`, `FEAT-004` |
| `6` | `FEAT-006` | Perfil de Vehículo y Cálculo de Autonomía | `docs/features/06-perfil-vehiculo-y-autonomia-feature.md` | P1 | `US-01`, `US-03`, `US-11`, `ADR-004` | `FEAT-001`, `FEAT-002` |
| `7` | `FEAT-007` | POIs, Top 3 Anti-Desvío y Recordatorios | `docs/features/07-pois-top3-anti-desvio-y-recordatorios-feature.md` | P1 | `US-07`, `US-11`, `ADR-010` | `FEAT-001`, `FEAT-003`–`FEAT-006` |
| `8` | `FEAT-008` | Consenso de Paradas y Votación Atómica | `docs/features/08-consenso-paradas-y-votacion-atomica-feature.md` | P0 | `US-09`, `ADR-008` | `FEAT-001`, `FEAT-003`, `FEAT-004`, `FEAT-007` |
| `9` | `FEAT-009` | Voz Offline y Widget Táctil Espejo | `docs/features/09-voz-offline-y-widget-espejo-feature.md` | P0 | `US-10`, `ADR-012` | `FEAT-001`, `FEAT-005`, `FEAT-006` |
| `10` | `FEAT-010` | Protocolo de Desvío sin Expulsión | `docs/features/10-protocolo-desvio-sin-expulsion-feature.md` | P1 | `US-12`, `ADR-011` | `FEAT-003`, `FEAT-005` |
| `11` | `FEAT-011` | Alojamiento Externo y Bitácora de Viaje | `docs/features/11-alojamiento-externo-y-bitacora-viaje-feature.md` | P1 | `US-13`, `US-04`, `ADR-011` | `FEAT-002`–`FEAT-005`, `FEAT-007` |
| `12` | `FEAT-012` | Seguridad, Privacidad, Retención y Observabilidad | `docs/features/12-seguridad-privacidad-retencion-y-observabilidad-feature.md` | P0 | `Threat Model v1.1`, `Runbook v1.1`, `DoD v1.1` | `FEAT-001`–`FEAT-011` |

## No-Scope global de v1

Quedan fuera de todas las *features* v1: OAuth social (Google/Apple/Facebook/SMS), filtros automáticos de hoteles por rating (`> 4.3`) y tarifas en tiempo real, pagos/reservas in-app, múltiples iconos de vehículos/avatares 3D, chat/VoIP grupal, LLM/STT en la nube en conducción, Porcupine, expulsión por desvío, cambio de líder en marcha, Apple CarPlay / Android Auto, rutas *Curvy Roads*/GPX avanzado, hardware OBD-II/CAN-Bus/TPMS, red social pública, app web, cobertura de precios de combustible fuera de España, SQLCipher, App Attest/Play Integrity y *staging* permanente en nube.

## Registro consolidado de `[TBD]` / `[SUPUESTO]`

### Bloqueantes para `/speckit-specify` o `/speckit-plan`

- **`FEAT-001`:** `[TBD]` Versiones exactas de toolchain (Node, `pnpm`, Expo SDK, RN, TS, Deno, Supabase CLI) y estrategia de importación dual Metro/Deno.
- **`FEAT-002`:** `[TBD]` Esquema completo de `profiles`, tabla SQLite `outbox`, payload respuesta de `account-delete` y regla exacta de *Fusionar* en `ConflictResolutionModal`.
- **`FEAT-003`:** `[TBD]` DTO/SQL completo de `groups` y `group_members`, código de error normalizado para 2º Copiloto (`400` en Matriz vs catálogo `401/403/409/422/502/504`), esquema URL de Deep Link/Universal Link y campo informativo de presupuesto orientativo.
- **`FEAT-004`:** `[TBD]` Arquitectura proxy Edge para *fallback* de MapTiler (alineación con `GOV-01` / `CONST-SEC-003`), schemas JSON completos de `routing-proxy` y `geocoding-proxy`, y `minZoom`/`maxZoom` del corredor offline `± 2 km`.
- **`FEAT-005`:** `[TBD]` Fórmula/ventana de activación de `Dead Reckoning` (`v_ref`) y tabla de velocidades legales de *fallback* por tipo de vía en España.
- **`FEAT-006`:** `[TBD]` Mapeo de unidades para `fuel_type = 'electrico'` (`tank_capacity_l` / `avg_consumption_l_100km`) y lista inicial de `@packride/vehicle-catalog`.
- **`FEAT-007`:** `[TBD]` Schema JSON de respuesta de `pois-proxy` y polígono/bbox exacto de España para `GEO_OUT_OF_COVERAGE`.
- **`FEAT-008`:** `[TBD]` Alineación de columna/header `Idempotency-Key` vs `client_proposal_id` y mecanismo exacto de disparo de expiración a los `10 s` en servidor.
- **`FEAT-009`:** `[TBD]` Modelo exacto Vosk español (tamaño y estrategia de empaquetado/descarga).
- **`FEAT-011`:** `[TBD]` Schema DTO completo de `trip_logs`, payload de `trip-complete`, URLs externas de alojamientos y captura de coordenadas al regresar de `P-08`.
- **`FEAT-012`:** `[TBD]` Expresión cron de jobs `pg_cron`, canal de notificación de alertas v1 y actualización pendiente del `Runbook v1.1` respecto a `EXPO_PUBLIC_MAPTILER_API_KEY`.
