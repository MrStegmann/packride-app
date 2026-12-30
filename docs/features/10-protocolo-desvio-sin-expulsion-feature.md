# FEAT-010: Protocolo de Desvío sin Expulsión

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-010`
- **Slug:** `protocolo-desvio-sin-expulsion`
- **Destino:** `docs/features/10-protocolo-desvio-sin-expulsion-feature.md`
- **Ámbito:** MVP v1 — Detección *off-route* (`> 150 m`), contorno ámbar temporal (`30 s`), alerta exclusiva al Líder (`> 3 km` configurable) y ocultación reversible (`is_hidden_on_map`) sin expulsión
- **Prioridad:** P1 (seguridad vial y regla de negocio no negociable)

### Propósito

Detectar desvíos de integrantes que circulan por delante de forma discreta y sin generar distracciones constantes, permitiendo solo al Líder decidir si oculta su marcador del mapa ante un desvío prolongado, sin expulsar jamás a nadie del grupo.

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - Detección de desvío leve (`> 150 m` respecto a la polilínea activa) en integrantes visibles delante del usuario (`s_integrante > s_usuario`).
  - Aviso visual discreto: contorno ámbar en el icono del integrante durante un máximo de **`30 s`** (después vuelve a estado visual normal).
  - Escalado exclusivo al **Líder** si el desvío persiste y supera `GroupSettingsDTO.off_route_leader_alert_km` (default **`> 3 km`**, `Q-07`).
  - Alerta en `P-07` / TTS únicamente para el Líder: *"[Nombre] se ha alejado del itinerario > X km. ¿Continúa la ruta con vosotros?"* (**`Sí`** / **`No`**).
  - Acción **`No`**: actualiza `is_hidden_on_map = true` (oculta el marcador en el mapa, reactivable en cualquier momento desde el Lobby `P-04`).
  - Acción **`Sí`**: mantiene la visibilidad intacta.
- **Excluido de esta *feature* / No-Scope v1:**
  - Expulsión automática o manual de un integrante por desvío — prohibido por invariante constitucional (`CONST-CTR-004`).

### Contexto de negocio y técnico

En rutas en moto es habitual que un compañero se separe temporalmente o decida abandonar la ruta común hacia otra dirección. Una alerta permanente distraería al grupo y expulsarlo rompería el registro de sala/bitácora; ocultar su marcador de forma reversible preserva la seguridad y la cohesión del grupo.

### Constitución y ADRs aplicables

- **Constitución:** `CONST-CTR-004`, `CONST-SEC-002`.
- **ADRs:** `ADR-011` (`Q-07`: umbral por defecto `> 3 km` sin expulsión jamás).

## Flujos, reglas de negocio y user stories

### Recorrido principal

1. Durante `P-06`, `@packride/geo-core` evalúa la distancia perpendicular de cada integrante visible por delante respecto a la polilínea activa.
2. Si supera `150 m`, su icono muestra un contorno ámbar discreto durante `30 s` y luego regresa a su estilo normal.
3. Si continúa fuera de la ruta y supera `off_route_leader_alert_km` (default `3 km`), se lanza la alerta **solo al Líder** (`P-07` + TTS).
4. Si el Líder responde **`Sí`**, no cambia la visibilidad. Si responde **`No`**, el integrante pasa a `is_hidden_on_map = true`, sigue perteneciendo a `group_members` y puede reactivarse desde `P-04`.

### Estados, transiciones y concurrencia

- **Estados de visibilidad *off-route*:** `OnRoute` -> `OffRouteWarning` (contorno ámbar `<= 30 s` si `> 150 m`) -> alerta al Líder si `> off_route_leader_alert_km` -> `is_hidden_on_map = true` (si Líder pulsa `No`) o permanece visible (si pulsa `Sí`).
- **Reactivación:** Desde `P-04` (Lobby), `is_hidden_on_map = false`.

### Reglas de negocio e invariantes

- Ninguna acción de desvío puede eliminar o expulsar a un registro de `group_members` (`CONST-CTR-004`).
- Solo el `leader` recibe la alerta de desvío prolongado y puede alternar `is_hidden_on_map` por este protocolo.
- El contorno ámbar se detiene automáticamente tras `30 s` para evitar distracción visual continua.

### User stories trazables

- **US-12:** Protocolo de desvío (*Off-Route*) sin expulsión (`AC-12.1`, `AC-12.2`, `AC-12.3`).

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

Esta *feature* no introduce Edge Functions nuevas. Reutiliza:
- `PATCH /rest/v1/group_members` (actualización de `is_hidden_on_map` bajo RLS) y **Postgres Changes** sobre `group_members`.
- Campo `is_off_route` presente en `TelemetryFrameDTO` (`FEAT-005`).

### DTOs, schemas y errores

- Campos relevantes existentes: `TelemetryFrameDTO.is_off_route` (`boolean`), `GroupSettingsDTO.off_route_leader_alert_km` (`number`, default `3`), `group_members.is_hidden_on_map` (`boolean`).
- **Errores:** `UNAUTHORIZED` (`401`), `FORBIDDEN_NOT_LEADER` (`403`).

### Dependencias upstream y downstream

- **Upstream:** `FEAT-003` (`group_members`, `GroupSettingsDTO`), `FEAT-005` (`TelemetryFrameDTO`, progreso `s` y polilínea activa).
- **Downstream:** `FEAT-009` (presentación de alerta en `P-07` / TTS y respuesta `VOTE_YES`/`VOTE_NO` del Líder).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Aviso visual temporal de `30 s`):**
  - **Dado** un integrante visible delante (`s_integrante > s_usuario`) que se desvía `> 150 m`,
  - **Cuando** transcurren `30 s`,
  - **Entonces** su icono muestra contorno ámbar durante ese intervalo y luego vuelve a su estado visual normal.
- **AC-02 (Escalado exclusivo al Líder):**
  - **Dado** que el integrante continúa fuera de la ruta y supera `off_route_leader_alert_km` (default `3 km`),
  - **Cuando** se evalúa el umbral,
  - **Entonces** la alerta se muestra únicamente al `leader` (ningún otro miembro la recibe).
- **AC-03 (Ocultación reversible sin expulsión):**
  - **Dado** la alerta de desvío prolongado recibida por el Líder,
  - **Cuando** el Líder responde **No**,
  - **Entonces** `is_hidden_on_map` cambia a `true`, el integrante sigue activo en `group_members` (jamás expulsado) y puede reactivarse desde `P-04`.

### Casos borde

- Miembro ya oculto (`is_hidden_on_map = true`) que vuelve a la ruta: no debe generar alertas repetidas mientras permanezca oculto; reactivable manualmente desde `P-04`.
- Miembro desviado que va detrás del usuario (`s_integrante <= s_usuario`): no se renderiza por *culling* trasero, aunque el Líder sí recibe el escalado si supera `off_route_leader_alert_km`.

### Definition of Done (DoD)

- [ ] Tests unitarios (`Vitest`) en `@packride/geo-core` de cálculo de distancia a polilínea (`> 150 m`, `> 3 km`) y temporizador de `30 s`.
- [ ] Test RLS/integración verificando que `is_hidden_on_map` nunca ejecuta `DELETE` sobre `group_members` y que solo el `leader` puede ejecutar esta mutación.
- [ ] Test E2E/humo (`Maestro`) del flujo de alerta al Líder y ocultación sin expulsión.
- [ ] `ESLint` y `tsc --noEmit` en verde.

## Trazabilidad y preguntas abiertas

### Trazabilidad con fuentes de verdad

- `constitution.md` (`CONST-CTR-004`, `CONST-SEC-002`).
- `docs/contratos_de_datos_y_api_packride_v1.md` (`§1.3 #7`, `§2.2`).
- `docs/matriz_de_flujos_y_estados_packride_v1_0.md` (`P-06`, `P-07`, `§2`, `§4`).
- `docs/architecture_decision_records_adr_packride_v1.md` (`ADR-011`, `Q-07`).
- `docs/prd_y_alcance_mvp_packride.md` (`US-12`).

### Preguntas abiertas y supuestos bloqueantes

- `[SUPUESTO]` **Calibración de `off_route_leader_alert_km` (`3 km`) y `cooldown` tras respuesta `Sí` del Líder**: `docs/` no fija si tras responder `Sí` se silencia la alerta por una distancia/tiempo para evitar spam. Confirmar en `/speckit-specify`.
