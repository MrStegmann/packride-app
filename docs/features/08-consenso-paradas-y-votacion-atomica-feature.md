# FEAT-008: Consenso de Paradas y Votación Atómica

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-008`
- **Slug:** `consenso-paradas-y-votacion-atomica`
- **Destino:** `docs/features/08-consenso-paradas-y-votacion-atomica-feature.md`
- **Ámbito:** MVP v1 — Edge Functions `stop-proposals` y `stop-votes`, motor de consenso atómico en servidor, quórum `>= 75%`, regla arbitral del Líder, expiración de `10 s` por categoría e inserción atómica de *waypoints*
- **Prioridad:** P0 (integridad transaccional y seguridad del grupo en ruta)

### Propósito

Permitir que cualquier miembro `claimed` (incluyendo Copiloto) proponga una parada y que la votación se resuelva de forma atómica e idempotente en servidor en una ventana de `10 s`, evitando condiciones de carrera, votos duplicados y bloqueos dictatoriales.

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - `POST /functions/v1/stop-proposals` con cabecera `Idempotency-Key` (UUID v4) + índice único en `(route_id, poi_id)` para propuestas `pending` en ventana de **`60 s`** y *rate limit* **`3 req/min`** por `uid`.
  - `POST /functions/v1/stop-votes` con `UPSERT (proposal_id, member_id)` idempotente y evaluación atómica en servidor/PostgreSQL.
  - Denominador de quórum (`>= 75%`) compuesto exclusivamente por `group_members` con `claim_status = 'claimed'`, `is_copilot = false` y activos en ruta.
  - Regla de juez/árbitro no dictatorial del Líder: el consenso `>= 75%` en el mismo sentido prevalece siempre; el voto del Líder solo resuelve cuando no existe consenso.
  - Expiración a los **`10 s`** sin consenso ni voto del Líder (`Q-01`): `expired_approved` para categorías seguras (`fuel`, `rest_area`) y `expired_rejected` para el resto (`restaurant`, `lodging`, `tourism`).
  - Inserción atómica del *waypoint* aprobado en `group_routes` y sincronización en todos los dispositivos vía **Postgres Changes** (`stop_proposals`, `stop_votes`, `group_routes`).
- **Excluido de esta *feature* / No-Scope v1:**
  - Cálculo o cierre del quórum en el cliente móvil (prohibido por `CONST-ARCH-005`).
  - Derecho a voto del Copiloto o de plazas `unclaimed`.

### Contexto de negocio y técnico

Con motos rodando a velocidades de carretera y cobertura móvil intermitente, los reintentos de red o votos simultáneos al filo de los `10 s` corromperían un quórum calculado en el cliente. Ejecutar toda la lógica en Edge Functions / transacción PostgreSQL garantiza una única verdad compartida.

### Constitución y ADRs aplicables

- **Constitución:** `CONST-ARCH-004`, `CONST-ARCH-005`, `CONST-CTR-001`, `CONST-CTR-002`, `CONST-CTR-003`, `CONST-CTR-004`, `CONST-SEC-002`, `CONST-QA-002`.
- **ADRs:** `ADR-007` (Postgres Changes), `ADR-008` (Consenso atómico y reglas `Q-01`).

## Flujos, reglas de negocio y user stories

### Recorrido principal

1. Un miembro `claimed` (conductor o Copiloto) propone una parada desde un POI / *Top 3* o por voz (`FEAT-009`).
2. El cliente envía `POST /functions/v1/stop-proposals` con `Idempotency-Key`. El servidor deduplica en ventana de `60 s`, persiste en estado `pending` y arranca el temporizador de `10 s`.
3. Supabase Realtime (Postgres Changes) notifica a todo el grupo para abrir el Widget/TTS (`FEAT-009`) con ventana automática de escucha de `8 s`.
4. Los conductores `claimed` no-copilotos envían su voto (`yes` | `no`) a `POST /functions/v1/stop-votes`.
5. En cada voto (o al expirar `10 s`), el servidor evalúa atómicamente: (a) quórum `>= 75%`, (b) si no hay consenso, voto arbitral del Líder, (c) si expira sin consenso ni voto del Líder, `expired_approved` (`fuel`, `rest_area`) o `expired_rejected` (`restaurant`, `lodging`, `tourism`).
6. Si resulta `approved` o `expired_approved`, el servidor inserta atómicamente el *waypoint* en `group_routes` y notifica a todos los dispositivos.

### Estados, transiciones y concurrencia

- **Estados de `stop_proposals`:** `pending` | `approved` *(terminal)* | `rejected` *(terminal)* | `expired_approved` *(terminal)* | `expired_rejected` *(terminal)*.
- **Transiciones válidas:** `∅ -> pending`, `pending -> approved`, `pending -> rejected`, `pending -> expired_approved`, `pending -> expired_rejected`.
- **Transiciones inválidas:** Cualquier salida desde un estado terminal; voto tardío tras cierre devuelve `409 PROPOSAL_ALREADY_CLOSED`.
- **Concurrencia:** `UPSERT (proposal_id, member_id)` en `stop_votes` + transacción atómica para el cierre de la propuesta e inserción en `group_routes`.

### Reglas de negocio e invariantes

- Denominador `>= 75%`: excluye `unclaimed` e `is_copilot = true`.
- El Copiloto **sí puede** crear propuestas (`stop-proposals`), pero **no puede** votar (`403 FORBIDDEN_COPILOT_VOTE`).
- Si el grupo alcanza consenso `>= 75%`, el Líder no puede vetarlo.
- Si el cálculo/recálculo de ruta falla al insertar el *waypoint*, notificar por TTS/banner *"No se pudo recalcular la ruta. Manteniendo ruta actual."* y permitir reintentar.

### User stories trazables

- **US-09:** Propuesta y consenso automático de paradas (`AC-09.1`, `AC-09.2`, `AC-09.3`, `AC-09.4`).

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

| Operación | Transporte / Ruta | Auth / Rol | Idempotencia | Notas |
| :--- | :--- | :--- | :--- | :--- |
| Proponer Parada | Edge Fn `POST /functions/v1/stop-proposals` | JWT (`claimed`, incl. Copiloto) | Sí (`Idempotency-Key` + índice único `60 s`) | `3 req/min` por `uid`; abre votación `10 s`. |
| Votar / Resolver Propuesta | Edge Fn `POST /functions/v1/stop-votes` | JWT (`claimed`, no Copiloto) | Sí (`UPSERT (proposal_id, member_id)`) | Atómico: quórum `>= 75%`, juez Líder, timeout `Q-01`. |
| Eventos de consenso | Realtime Postgres Changes (`stop_proposals`, `stop_votes`, `group_routes`) | JWT miembro (RLS) | — | Filtro `group_id=eq.{id}`. |

### DTOs, schemas y errores

- **`StopProposalDTO` y `VoteInputDTO` (`@packride/shared-types`):**

```json
{
  "group_id": "660e8400-e29b-41d4-a716-446655440001",
  "route_id": "550e8400-e29b-41d4-a716-446655440000",
  "category": "fuel",
  "poi_id": "osm:node/123456789",
  "lat": 36.6012,
  "lng": -4.5311,
  "label": "Repsol KM 18",
  "exit_s_m": 14500,
  "detour_distance_m": 420,
  "detour_duration_sec": 65
}
```

```json
{
  "proposal_id": "990e8400-e29b-41d4-a716-446655440004",
  "vote": "yes"
}
```

- **Errores:** `UNAUTHORIZED` (`401`), `FORBIDDEN_COPILOT_VOTE` (`403`), `PROPOSAL_ALREADY_CLOSED` (`409`), `VALIDATION_ERROR` (`422`), HTTP `429` (*rate limit*).

### Dependencias upstream y downstream

- **Upstream:** `FEAT-001` (Zod/errores), `FEAT-003` (miembros `claimed`, `leader`, `is_copilot`), `FEAT-004` (`group_routes`, `routing-proxy`), `FEAT-007` (POIs válidos del corredor).
- **Downstream:** `FEAT-009` (presentación en Widget flotante + TTS y comandos `VOTE_YES` / `VOTE_NO`).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Deduplicación e idempotencia de propuestas):**
  - **Dado** un miembro `claimed` que envía dos veces `POST /functions/v1/stop-proposals` para el mismo `(route_id, poi_id)` en menos de `60 s` (o con el mismo `Idempotency-Key`),
  - **Cuando** el servidor procesa ambas peticiones,
  - **Entonces** existe una única propuesta `pending` en la base de datos.
- **AC-02 (Exclusión de Copiloto y `unclaimed`):**
  - **Dado** un grupo con 3 conductores `claimed`, 1 `unclaimed` y 1 Copiloto,
  - **Cuando** el Copiloto llama a `POST /functions/v1/stop-votes`,
  - **Entonces** recibe `403 FORBIDDEN_COPILOT_VOTE`; el denominador del quórum es exactamente `3`.
- **AC-03 (Prevalencia de consenso `>= 75%` sobre el Líder):**
  - **Dado** 4 conductores `claimed` donde 3 votan `yes` (`75%`) y el Líder vota `no`,
  - **Cuando** el servidor evalúa el estado de la propuesta,
  - **Entonces** la propuesta cierra en `approved` e inserta atómicamente el *waypoint* en `group_routes`.
- **AC-04 (Rol arbitral sin consenso y timeout por categoría):**
  - **Dado** una propuesta `pending` sin quórum `>= 75%` ni voto del Líder tras `10 s`,
  - **Cuando** expira el temporizador,
  - **Entonces** categorías `fuel`/`rest_area` pasan a `expired_approved` e insertan *waypoint*; categorías `restaurant`/`lodging`/`tourism` pasan a `expired_rejected`.
- **AC-05 (Voto tardío rechazado):**
  - **Dado** una propuesta ya cerrada en estado terminal,
  - **Cuando** llega un voto tardío a `stop-votes`,
  - **Entonces** el servidor devuelve `409 PROPOSAL_ALREADY_CLOSED`.

### Casos borde

- Votos simultáneos al segundo `9.9` resueltos atómicamente sin duplicar *waypoint* ni emitir dos estados terminales.
- Líder desconectado durante propuesta de `fuel`: el timeout de `10 s` la aprueba automáticamente (`expired_approved`).

### Definition of Done (DoD)

- [ ] Cobertura `>= 85%` (líneas y ramas) en lógica transaccional de `stop-proposals` y `stop-votes`.
- [ ] Tests de concurrencia e integración en Supabase local efímero (`Deno Test` + `pgTAP`) cubriendo duplicados, quórum `>= 75%`, Copiloto `403`, cierre `409` y timeout `Q-01`.
- [ ] Validación de conformidad Zod de DTOs y respuestas de error.
- [ ] `ESLint`, `tsc --noEmit` y revisión adicional obligatoria de seguridad/backend.

## Trazabilidad y preguntas abiertas

### Trazabilidad con fuentes de verdad

- `constitution.md` (`CONST-ARCH-005`, `CONST-CTR-003`, `CONST-CTR-004`, `CONST-QA-002`).
- `docs/contratos_de_datos_y_api_packride_v1.md` (`§1.3 #4-#6`, `§1.4.C`, `§2.2`, `§3.1`–`§3.2`, `GAP-03`).
- `docs/matriz_de_flujos_y_estados_packride_v1_0.md` (`P-07`, `§2`, `§3`, `OPEN-01`).
- `docs/architecture_decision_records_adr_packride_v1.md` (`ADR-008`, `Q-01`).
- `docs/prd_y_alcance_mvp_packride.md` (`US-09`).
- `docs/threat_model_y_requisitos_de_seguridad_y_privacidad_packride_v1.md` (`T-04`, `T-05`).

### Preguntas abiertas y supuestos bloqueantes

- `[TBD]` **Alineación de nombre de clave de idempotencia**: `Contrato v1.1 §3.1 / GAP-03` y `CONST-CTR-003` fijan la cabecera HTTP `Idempotency-Key` (UUID v4), mientras que `Matriz v1.1 §2/§3/OPEN-01` refiere `client_proposal_id`. Por precedencia manda el Contrato (`Idempotency-Key`); confirmar en `/speckit-plan` si además se almacena en columna SQL homónima.
- `[TBD]` **Mecanismo exacto de disparo de expiración a los `10 s` en Supabase** (job programado, evaluación *lazy* en lectura/escritura o Edge scheduled/RPC con timer): `docs/` no especifica el mecanismo técnico de reloj exacto en servidor; definir en `/speckit-plan`.
