# FEAT-003: Grupos, Lobby, Roles e Invitaciones

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-003`
- **Slug:** `grupos-lobby-roles-e-invitaciones`
- **Destino:** `docs/features/03-grupos-lobby-roles-e-invitaciones-feature.md`
- **Ámbito:** MVP v1 — Pantalla de Inicio (`P-01`), Escáner QR / Deep Link (`P-03`), Lobby del Grupo (`P-04`), roles (`leader`, `member`, `is_copilot`), invitaciones y configuración de consenso
- **Prioridad:** P0 (núcleo de coordinación grupal y seguridad vial)

### Propósito

Permitir crear salas, pre-registrar integrantes (`unclaimed`), invitar compañeros por QR/Deep Link/WhatsApp con confirmación explícita en Lobby, administrar roles con garantías estrictas de seguridad vial (líder único bloqueado en marcha, máximo 1 copiloto por vehículo) y configurar las reglas del grupo.

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - `P-01` Inicio: listado de grupos (activos/históricos) desde caché SQLite + remoto, *Crear nuevo grupo*, *Escanear QR* y acceso discreto a *Perfil/Configuración*. **Sin acceso directo al Mapa.**
  - `P-03` Escáner QR / Deep Link de invitación: validación de esquema/dominio y diálogo de confirmación explícito en Lobby (nombre del grupo y líder) antes de reclamar plaza o emitir telemetría.
  - `P-04` Lobby del Grupo: alta manual `unclaimed`, reclamación `claimed`, asignación de Líder (solo en parado), vinculación de Copiloto (máx. 1 por `(group_id, vehicle_id)`), panel de telemetría grupal, configuración `GroupSettingsDTO`, compartir vía WhatsApp / copiar Deep Link / mostrar QR, botón *Abrir Mapa* y *Salir del grupo* (con sucesión atómica del líder).
  - Modo degradado si el permiso de cámara QR está revocado (permite unirse vía Deep Link/WhatsApp + banner con CTA a `Linking.openSettings()`).
- **Excluido de esta *feature* / No-Scope v1:**
  - Cambio de Líder en movimiento (`IS_DRIVING = true`) — prohibido por seguridad vial.
  - Expulsión automática o manual de integrantes por desvío (`FEAT-010`).
  - Red social pública, feeds o descubrimiento abierto de grupos (No-Scope v1).
  - Filtrado automático de hoteles por valoración (`> 4.3`) o tarifas en tiempo real (No-Scope v1).

### Contexto de negocio y técnico

PackRide separa la administración del grupo (`P-01`/`P-04`) de la conducción (`P-06`). El creador es Líder por defecto y puede pre-registrar compañeros para agilizar la salida. La seguridad vial y el control de acceso se imponen tanto en UI como en base de datos (RLS, triggers e índice único parcial).

### Constitución y ADRs aplicables

- **Constitución:** `CONST-ARCH-002`, `CONST-CTR-001`, `CONST-CTR-002`, `CONST-CTR-004`, `CONST-SEC-002`, `CONST-SEC-006`.
- **ADRs:** `ADR-005` (Auth anónima), `ADR-006` (Postgres + RLS), `ADR-007` (Postgres Changes para `group_members`).

## Flujos, reglas de negocio y user stories

### Recorrido principal

1. En `P-01`, el usuario crea un grupo nuevo (queda como `leader` y `claimed`) o abre `P-03` para escanear QR / abrir Deep Link.
2. Si entra por invitación (`P-03`), valida esquema/dominio y muestra confirmación explícita con nombre del grupo y líder antes de unirse o reclamar una plaza `unclaimed` (`unclaimed -> claimed`).
3. En `P-04`, el Líder configura `GroupSettingsDTO`, pre-registra compañeros (`unclaimed`), puede reasignar el liderazgo (solo con `IS_DRIVING = false`) o vincular 1 Copiloto por vehículo.
4. Cualquier miembro consulta el panel de telemetría grupal y accede al mapa mediante *Abrir Mapa* (`P-05`/`P-06`).
5. Si el Líder pulsa *Salir del grupo* desde el Lobby en parado, el liderazgo se transfiere atómicamente al miembro `claimed` no-copiloto más antiguo (`joined_at ASC`); si es el último `claimed`, el grupo se archiva.

### Estados, transiciones y concurrencia

- **Estado `claim_status` en `group_members`:** `∅ -> claimed` (creador o nuevo invitado), `∅ -> unclaimed` (pre-registrado por Líder), `unclaimed -> claimed` (invitado reclama plaza). **Inválida:** `claimed -> unclaimed`.
- **Roles en `P-04`:** `Idle (Parado)` -> `LeaderUpdated` (solo si `IS_DRIVING = false`); `Idle` -> `CopilotAssigned` (solo si vehículo tiene `0` copilotos).
- **Concurrencia:** Restricción en servidor mediante índice único parcial `(group_id, vehicle_id) WHERE is_copilot = true` y trigger/RLS que bloquea cambios de `leader_id`/`role` si `IS_DRIVING = true`.
- **Pérdida de señal/batería del Líder en `driving`:** No hay reasignación automática; la ruta sigue sincronizada y la reasignación solo se habilita en parado desde el Lobby.

### Reglas de negocio e invariantes

- Todo grupo activo (`planning` o `driving`) tiene exactamente **1** `leader`.
- Prohibido cambiar `leader_id` o `role` mientras `IS_DRIVING = true` (`409 LEADER_CHANGE_BLOCKED_DRIVING`).
- Máximo **1** `is_copilot = true` por `(group_id, vehicle_id)`. El Copiloto no puede votar ni computar en el denominador de `stop-votes`, ni editar unilateralmente `group_routes`.
- Prohibido acceder al Mapa directamente desde `P-01` Inicio.
- Toda invitación QR/Deep Link exige confirmación explícita antes de reclamar plaza o emitir telemetría (`CONST-SEC-006`).
- Si no hay red al cargar grupos en `P-01`, mostrar caché SQLite con badge discreto *"Sin conexión — Mostrando datos locales"*.

### User stories trazables

- **US-01:** `AC-01.2` (restricción de navegación en Inicio).
- **US-03:** `AC-03.1`, `AC-03.2`, `AC-03.3` (creación de grupo, pre-registro/invitaciones, telemetría grupal).
- **US-04:** `AC-04.2`, `AC-04.3` y caso borde de segundo copiloto.

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

| Operación | Transporte / Ruta | Auth / Rol | Notas |
| :--- | :--- | :--- | :--- |
| CRUD Grupos y miembros | PostgREST `/rest/v1/groups`, `/rest/v1/group_members` + RLS | JWT miembro | `PATCH` idempotente; cambio de `leader_id` bloqueado si `IS_DRIVING = true`. |
| Sincronización de miembros | Realtime Postgres Changes (`group_members`) | JWT miembro (RLS) | Filtro `group_id=eq.{id}`. |

### DTOs, schemas y errores

- **`GroupSettingsDTO` (`@packride/shared-types`, defaults cerrados `GAP-06`):**

| Campo | Tipo | Obligatorio | Valor por defecto |
| :--- | :--- | :---: | :--- |
| `stop_frequency_km` | `number` | Sí | `100` |
| `auto_suggest_fuel_on_limit` | `boolean` | Sí | `true` |
| `snooze_interval_km` | `number` | Sí | `15` |
| `snooze_interval_min` | `number` | Sí | `15` |
| `max_snoozes` | `number` | Sí | `3` |
| `lagging_threshold_km` | `number` | Sí | `2` |
| `lagging_threshold_min` | `number` | Sí | `2` |
| `off_route_leader_alert_km` | `number` | Sí | `3` |
| `vote_timeout_sec` | `number` | Sí | `10` |
| `default_poi_categories` | `PoiCategory[]` | Sí | `['fuel', 'rest_area']` |

- **Store cliente:** `useGroupStore` (Zustand).
- **Errores:** `UNAUTHORIZED` (`401`), `FORBIDDEN_NOT_LEADER` (`403`), `LEADER_CHANGE_BLOCKED_DRIVING` (`409`), `VALIDATION_ERROR` (`422`).

### Dependencias upstream y downstream

- **Upstream:** `FEAT-001` (contratos/RLS), `FEAT-002` (identidad `uid`), `FEAT-006` (consumo/autonomía en panel de telemetría).
- **Downstream:** `FEAT-004` (planificación desde Lobby), `FEAT-005` (telemetría en vivo y `IS_DRIVING`), `FEAT-008` (denominador `claimed` no-copilotos), `FEAT-010` (reactivar `is_hidden_on_map`), `FEAT-011` (fin de viaje manual desde Lobby).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Creación de grupo y restricciones de Inicio):**
  - **Dado** un usuario en `P-01` sin grupos,
  - **Cuando** visualiza el estado vacío y pulsa **Crear nuevo grupo**,
  - **Entonces** no existe ningún botón de acceso directo al Mapa en `P-01`, y al crear el grupo queda asignado como `leader` y `claimed` con `GroupSettingsDTO` por defecto.
- **AC-02 (Unión por QR / Deep Link con confirmación explícita):**
  - **Dado** un enlace o QR válido de un grupo con plazas `unclaimed`,
  - **Cuando** el invitado abre la invitación (`P-03`),
  - **Entonces** el sistema valida esquema/dominio, muestra confirmación explícita con nombre del grupo y líder, y solo tras aceptar permite elegir alias o reclamar una plaza `unclaimed` (`-> claimed`).
- **AC-03 (Bloqueo de cambio de Líder en movimiento):**
  - **Dado** un grupo con `IS_DRIVING = true`,
  - **Cuando** el Líder intenta reasignar `leader_id` o `role` en `P-04` o vía PostgREST,
  - **Entonces** la UI mantiene el control deshabilitado y el servidor devuelve `409 LEADER_CHANGE_BLOCKED_DRIVING`.
- **AC-04 (Máximo 1 Copiloto por vehículo):**
  - **Dado** un vehículo en un grupo que ya tiene 1 `group_member` con `is_copilot = true`,
  - **Cuando** se intenta asignar un segundo copiloto al mismo `(group_id, vehicle_id)`,
  - **Entonces** la UI y el índice único parcial de PostgreSQL rechazan la operación hasta desvincular al actual.
- **AC-05 (Sucesión atómica al abandonar el Líder en parado):**
  - **Dado** un grupo en parado donde existen otros miembros `claimed` no-copilotos,
  - **Cuando** el Líder pulsa *Salir del grupo* desde `P-04`,
  - **Entonces** el rol `leader` se transfiere atómicamente al miembro `claimed` no-copiloto más antiguo (`joined_at ASC`); si es el último `claimed`, el grupo se archiva.

### Casos borde

- Intento de transición inválida `claimed -> unclaimed` rechazado en servidor.
- Permiso de cámara revocado en `P-03`: permite unirse por Deep Link/WhatsApp y muestra banner con CTA a `Linking.openSettings()`.
- Miembro sin vehículo configurado aparece en el panel del Lobby con consumo *"No configurado"*.
- Reenvío concurrente de *Crear grupo*: botón deshabilitado tras primer toque para evitar duplicados.

### Definition of Done (DoD)

- [ ] Suite `pgTAP`/RLS verificando aislamiento por `group_id` (IDOR), `409 LEADER_CHANGE_BLOCKED_DRIVING` e índice único parcial de 1 Copiloto.
- [ ] Cobertura `>= 70%` en `useGroupStore` y utilidades de roles/invitaciones.
- [ ] Test E2E/humo (`Maestro`) validando creación de grupo, invitación QR/Deep Link con confirmación explícita en Lobby y reclamación `unclaimed`.
- [ ] `ESLint`, `tsc --noEmit` y revisión adicional obligatoria de seguridad/backend por migraciones SQL/RLS.

## Trazabilidad y preguntas abiertas

### Trazabilidad con fuentes de verdad

- `constitution.md` (`CONST-CTR-004`, `CONST-SEC-002`, `CONST-SEC-006`).
- `docs/contratos_de_datos_y_api_packride_v1.md` (`§1.1`–`§1.4.B`, `§2.2`, `§3.1`–`§3.2`, `GAP-01`, `GAP-04`, `GAP-06`).
- `docs/matriz_de_flujos_y_estados_packride_v1_0.md` (`P-01`, `P-03`, `P-04`, `§2`, `§4`, `OPEN-07`).
- `docs/prd_y_alcance_mvp_packride.md` (`US-01`, `US-03`, `US-04`).
- `docs/threat_model_y_requisitos_de_seguridad_y_privacidad_packride_v1.md` (`T-02`, `T-03`, `T-11`).

### Preguntas abiertas y supuestos bloqueantes

- `[TBD]` **Esquema completo DTO/SQL de `groups` y `group_members`**: aunque las columnas clave están citadas en los documentos (`id`, `created_by`, `leader_id`, `group_id`, `user_id`, `vehicle_id`, `role`, `claim_status`, `is_copilot`, `is_hidden_on_map`, `marker_color`, `joined_at`, `settings`), falta la tabla formal de campos y tipos en `Contrato v1.1`; cerrar en `/speckit-plan`.
- `[TBD]` **Código de error HTTP para 2º Copiloto**: `Matriz §4` menciona `400` / bloqueo UI, pero el catálogo de `Contrato §3.2` solo incluye `401, 403, 409, 422, 502, 504`. Definir código normalizado (ej. `409 COPILOT_LIMIT_REACHED`) en `/speckit-specify`.
- `[TBD]` **Esquema de URL del Deep Link / Universal Link** (ej. custom scheme + dominio web para WhatsApp): no está especificado en `docs/`; definir antes de configurar `ios/` y `android/`.
- `[TBD]` **Campo de presupuesto orientativo del grupo**: mencionado en `PRD AC-03.1` y `SDD §5.3`, pero omitido en `GroupSettingsDTO` de `Contrato v1.1` (donde se excluye filtrado automático de alojamiento en API). Confirmar si se guarda solo como campo informativo en `groups`.
- `[SUPUESTO]` **Defaults conservadores de `GroupSettingsDTO`** (`100 km`, `15 km/15 min`, `max_snoozes=3`, `2 km/2 min`, `3 km`): aprobados para *seed* v1 en `GAP-06`, pendientes de calibración en campo.
