# Feature Specification: Grupos, Lobby, Roles e Invitaciones

**Feature Branch**: `003-groups-lobby-roles`

**Created**: 2026-12-30

**Status**: Draft

**Input**: User description: "@[docs/features/03-grupos-lobby-roles-e-invitaciones-feature.md]"

## Clarifications

### Session 2026-12-30

- Q1: ¿Cuál es el esquema personalizado y el dominio web oficial de los enlaces de invitación/Universal Links? → A: **`packride://join/{group_id}` + `https://packride.app/join/{group_id}`** (Universal/App Links clicables desde WhatsApp/navegador con *fallback* a esquema nativo).
- Q2: ¿Debe incluirse en v1 un campo opcional e informativo de presupuesto orientativo al crear/editar el grupo en el Lobby, o se omite por completo? → A: **Incluirlo como campo opcional e informativo en el grupo**, sin lógica de filtrado automático ni integración con APIs externas.
- Q3: When the Leader taps *Salir del grupo* in the Lobby while stopped and the only other `claimed` members left are Copilots (`is_copilot = true`), what should happen? → A: **Archive the group immediately** (treating Copilots as ineligible to lead an active group, without promoting them automatically or blocking the Leader's exit).
- Q4: Who is authorized to assign or unlink a Copilot (`is_copilot = true`) for a vehicle inside the group while stopped? → A: **Only the Leader** can assign or unlink a Copilot (while `IS_DRIVING = false`), returning `403 FORBIDDEN_NOT_LEADER` for non-leaders.
- Q5: What should happen when a user who is already a `claimed` member of a group opens that group's QR code or invite link? → A: **Open the group's Lobby directly** without creating a duplicate member record or showing the join confirmation dialog.
- Q6: Can the Leader remove pre-registered (`unclaimed`) seats or other `claimed` members from the Lobby while stopped (`IS_DRIVING = false`)? → A: **Only `unclaimed` pre-registered seats can be deleted by the Leader** (while stopped); `claimed` members can only leave voluntarily.
- Q7: What format should the optional indicative budget field (`FR-020`) use when creating or editing a group? → A: **Short optional free-text field (max 60 characters, e.g., `"50 €/día aprox."`)**, purely informational with no calculations or filtering.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Inicio y Creación de Grupo (Priority: P1)

Como viajero en moto que abre PackRide, quiero consultar mis grupos activos e históricos desde la pantalla de Inicio (incluso sin conexión) y crear una nueva sala de viaje quedando inmediatamente asignado como Líder, para organizar la salida de forma rápida y sin mezclar la gestión del grupo con la vista de navegación en carretera.

**Why this priority**: Es la puerta de entrada a toda coordinación grupal. Sin la pantalla de Inicio y la creación de salas con reglas predeterminadas, no es posible invitar compañeros ni iniciar una ruta compartida.

**Independent Test**: Se abre la pantalla de Inicio en un usuario sin grupos (estado vacío) y con grupos previos (online y sin conexión). Se verifica que no exista ningún acceso directo al Mapa en Inicio, que en modo sin conexión se muestren los grupos cacheados con un aviso discreto, y que al crear un grupo nuevo el usuario quede como Líder con plaza reclamada y reglas de grupo por defecto.

**Acceptance Scenarios**:

1. **Given** un usuario en la pantalla de Inicio sin grupos, **When** visualiza el estado vacío y pulsa **Crear nuevo grupo**, **Then** no existe ningún botón ni acceso directo al Mapa en la pantalla de Inicio, y al completarse la creación el usuario queda asignado como Líder con plaza reclamada (`claimed`) y las reglas de consenso y alertas por defecto.
2. **Given** un usuario que pulsa **Crear nuevo grupo**, **When** toca el botón varias veces de forma consecutiva antes de recibir confirmación, **Then** el botón permanece deshabilitado tras el primer toque para evitar la creación de grupos duplicados.
3. **Given** un usuario con grupos guardados previamente pero sin conexión a red, **When** abre la pantalla de Inicio, **Then** visualiza el listado de grupos activos e históricos desde los datos locales junto con el aviso discreto *"Sin conexión — Mostrando datos locales"*.
4. **Given** un usuario en la pantalla de Inicio, **When** necesita consultar o editar su información personal, **Then** dispone de un acceso discreto a Perfil/Configuración desde esa misma pantalla.

---

### User Story 2 - Invitaciones por QR / Enlace Profundo y Confirmación Explícita (Priority: P1)

Como compañero de ruta invitado a un grupo, quiero unirme escaneando un código QR o abriendo un enlace compartido (por ejemplo, vía mensajería) y revisar primero el nombre del grupo y de su Líder antes de confirmar mi entrada, para evitar unirme por error a una sala equivocada o compartir mi ubicación sin consentimiento.

**Why this priority**: Es el mecanismo principal para sumar integrantes al grupo de forma segura y sin fricción, cumpliendo la exigencia de consentimiento explícito antes de reclamar plaza o emitir telemetría.

**Independent Test**: Se genera un código QR y un enlace de invitación de un grupo con plazas pre-registradas sin reclamar. Un segundo usuario abre la invitación (con permiso de cámara concedido y con permiso revocado), comprueba que la validación del enlace y la pantalla de confirmación explícita se muestran antes de cualquier unión o emisión de ubicación, y reclama una plaza disponible o crea una nueva con su alias.

**Acceptance Scenarios**:

1. **Given** una invitación válida (código QR o enlace profundo) de un grupo con plazas pre-registradas (`unclaimed`), **When** el invitado la abre en el escáner/receptor de invitaciones, **Then** el sistema valida el esquema y el dominio del enlace y muestra un diálogo de confirmación explícito en el Lobby con el nombre del grupo y del Líder antes de reclamar plaza o emitir telemetría.
2. **Given** el invitado en el diálogo de confirmación explícita, **When** acepta unirse al grupo, **Then** puede elegir su alias como nuevo integrante o reclamar una plaza pre-registrada (`unclaimed → claimed`).
3. **Given** el invitado en el diálogo de confirmación explícita, **When** rechaza o cancela la invitación, **Then** no se modifica ninguna plaza del grupo ni se emite ubicación del usuario.
4. **Given** un invitado que revocó el permiso de cámara del dispositivo, **When** abre la vista de escáner QR, **Then** puede seguir uniéndose mediante enlace profundo o invitación compartida y visualiza un aviso con acceso directo para abrir los ajustes de permisos del dispositivo.
5. **Given** un usuario en el Lobby de un grupo, **When** decide invitar a otros compañeros, **Then** puede compartir el enlace por mensajería (como WhatsApp), copiarlo al portapapeles o mostrar el código QR en pantalla.

---

### User Story 3 - Gestión del Lobby, Pre-registro y Panel de Telemetría Grupal (Priority: P2)

Como Líder o miembro dentro del Lobby del grupo, quiero pre-registrar compañeros sin app instalada aún, configurar las reglas de paradas y alertas del grupo, y consultar el estado y autonomía estimada de todos los integrantes antes de abrir el mapa.

**Why this priority**: Agiliza la preparación antes de salir ("pre-salida") y asegura que todo el grupo comparte las mismas reglas de paradas, alertas de desvío y tiempos de votación.

**Independent Test**: Desde el Lobby de un grupo recién creado, el Líder pre-registra un compañero, modifica los parámetros de reglas del grupo y verifica que los cambios se reflejan en tiempo real para los demás miembros. Se comprueba también el estado visible de un integrante sin vehículo configurado y la entrada al Mapa mediante el botón *Abrir Mapa*.

**Acceptance Scenarios**:

1. **Given** un Líder en el Lobby del grupo, **When** añade manualmente a un compañero antes de que instale o abra la app, **Then** el integrante queda registrado como plaza pendiente (`unclaimed`) visible para el grupo y disponible para ser reclamada al unirse por invitación.
2. **Given** un Líder en el Lobby, **When** actualiza las reglas de consenso y alertas del grupo (frecuencia de paradas, sugerencia automática de combustible, intervalos de aplazamiento, máximo de aplazamientos, umbrales de rezago y desvío, tiempo de votación y categorías de interés por defecto), **Then** la configuración se guarda y se sincroniza para todos los miembros del grupo.
3. **Given** un miembro cuyo perfil no tiene vehículo configurado, **When** cualquier integrante consulta el panel de telemetría grupal en el Lobby, **Then** dicho miembro aparece con su consumo indicado como *"No configurado"*.
4. **Given** un miembro en el Lobby, **When** pulsa **Abrir Mapa**, **Then** el sistema navega desde el Lobby hacia la vista de planificación/mapa del grupo.

---

### User Story 4 - Gestión de Roles, Líder Único en Parado y Copiloto por Vehículo (Priority: P1)

Como Líder del grupo, quiero poder reasignar el liderazgo únicamente cuando el grupo está en parado y vincular hasta un máximo de un Copiloto por vehículo, garantizando en todo momento las invariantes de seguridad vial.

**Why this priority**: Protege la seguridad vial al impedir cambios de rol durante la conducción y evita duplicidades o alteraciones en el cómputo de votaciones grupales.

**Independent Test**: Con el grupo en parado, el Líder reasigna el liderazgo y asigna un Copiloto a un vehículo. Después se intenta (a) cambiar el Líder o rol con el grupo en movimiento (`IS_DRIVING = true`), (b) asignar un segundo Copiloto al mismo vehículo, y (c) revertir una plaza reclamada a estado sin reclamar; las tres operaciones deben rechazarse tanto en la interfaz como en el servidor.

**Acceptance Scenarios**:

1. **Given** un grupo en parado (`IS_DRIVING = false`), **When** el Líder reasigna el rol de liderazgo a otro miembro reclamado no-copiloto, **Then** el grupo mantiene exactamente 1 Líder y el cambio se refleja para todos los miembros.
2. **Given** un grupo en movimiento (`IS_DRIVING = true`), **When** el Líder intenta cambiar el Líder asignado o modificar roles desde el Lobby o directamente contra el servidor, **Then** la interfaz mantiene el control deshabilitado y el servidor rechaza la operación por conflicto de conducción activa (`LEADER_CHANGE_BLOCKED_DRIVING`).
3. **Given** un vehículo dentro del grupo que ya tiene 1 miembro vinculado como Copiloto, **When** se intenta asignar un segundo Copiloto al mismo vehículo dentro de ese grupo, **Then** tanto la interfaz como el servidor rechazan la operación hasta desvincular al Copiloto actual.
4. **Given** un miembro asignado como Copiloto, **When** participa en el grupo, **Then** no puede emitir votos ni computa en el denominador de votaciones grupales, ni puede editar unilateralmente la ruta compartida.

---

### User Story 5 - Salida del Grupo y Sucesión Atómica del Líder (Priority: P2)

Como Líder o miembro en parado dentro del Lobby, quiero poder salir del grupo de forma segura sabiendo que, si soy el Líder y quedan compañeros activos, el liderazgo se transfiere automáticamente sin dejar el grupo huérfano, y si soy el último miembro reclamado, el grupo se archiva.

**Why this priority**: Mantiene la invariante de "exactamente 1 Líder por grupo activo" y evita grupos bloqueados o abandonados cuando alguien abandona la ruta antes de salir.

**Independent Test**: Se ejecutan tres escenarios independientes en parado desde el Lobby: (1) sale un miembro normal; (2) sale el Líder existiendo al menos otro miembro reclamado no-copiloto; (3) sale el último miembro reclamado del grupo.

**Acceptance Scenarios**:

1. **Given** un grupo en parado con otros miembros reclamados no-copilotos, **When** el Líder pulsa *Salir del grupo* desde el Lobby, **Then** el liderazgo se transfiere de forma atómica al miembro reclamado no-copiloto más antiguo según su fecha de incorporación.
2. **Given** un grupo en parado donde el Líder es el último miembro reclamado (`claimed`) no-copiloto (sin otros miembros o quedando únicamente Copilotos con `is_copilot = true`), **When** pulsa *Salir del grupo*, **Then** el grupo pasa a estado archivado sin promover automáticamente a ningún Copiloto.
3. **Given** un grupo en movimiento (`IS_DRIVING = true`), **When** el Líder pierde señal o batería, **Then** no se produce ninguna reasignación automática del liderazgo; la ruta permanece sincronizada y la reasignación solo se habilita en parado desde el Lobby.

---

### Edge Cases

- **Transición de estado de plaza inválida:** Cualquier intento de cambiar una plaza ya reclamada (`claimed`) de vuelta a no reclamada (`unclaimed`) DEBE ser rechazado por el servidor.
- **Permiso de cámara revocado:** En el escáner QR, el usuario conserva la alternativa de unirse mediante enlace profundo / invitación compartida y ve un banner con acción directa a los ajustes del sistema del dispositivo.
- **Miembro sin vehículo configurado:** El panel de telemetría grupal muestra al integrante con el consumo etiquetado como *"No configurado"*, sin bloquear la visualización del resto del grupo.
- **Doble toque en *Crear nuevo grupo*:** El botón se deshabilita tras el primer toque hasta completar o fallar la operación para impedir grupos duplicados.
- **Invitación con esquema o dominio inválido:** El receptor de enlaces/QR rechaza la entrada sin reclamar plaza ni emitir telemetría, mostrando un aviso comprensible al usuario.
- **Segundo Copiloto concurrente:** Si dos solicitudes simultáneas intentan vincular un Copiloto al mismo vehículo dentro del grupo, solo una se confirma y la otra se rechaza por límite alcanzado.
- **Acceso no autorizado entre grupos:** Un usuario que no pertenece a un grupo no puede consultar ni modificar sus miembros o configuración.
- **Invitación abierta por un miembro existente:** Si un usuario que ya pertenece al grupo como miembro `claimed` abre el QR o enlace de invitación del mismo grupo, el sistema navega directamente al Lobby sin mostrar el diálogo de confirmación ni duplicar su plaza.
- **Pérdida de red en Inicio:** La pantalla muestra los grupos almacenados localmente junto con el badge discreto *"Sin conexión — Mostrando datos locales"*.
- **Pérdida de conectividad/batería del Líder en marcha:** El liderazgo no se reasigna automáticamente mientras el grupo está en movimiento; el cambio queda disponible solo al volver a estado parado desde el Lobby.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: La pantalla de Inicio MUST mostrar los grupos activos e históricos del usuario (desde caché local del dispositivo y sincronizados con el servidor), ofrecer las acciones *Crear nuevo grupo* y *Escanear QR*, incluir un acceso discreto a *Perfil/Configuración*, y NO incluir ningún acceso directo al Mapa.
- **FR-002**: Cuando no haya conexión al cargar la pantalla de Inicio, el sistema MUST mostrar los grupos almacenados localmente acompañados del aviso discreto *"Sin conexión — Mostrando datos locales"*.
- **FR-003**: Al crear un nuevo grupo, el sistema MUST deshabilitar el botón tras el primer toque para evitar duplicados, asignar al creador como `leader` y `claimed`, e inicializar las reglas del grupo con los valores por defecto:
  - Frecuencia de paradas (`stop_frequency_km`): `100`
  - Sugerencia automática de combustible al límite (`auto_suggest_fuel_on_limit`): `true`
  - Intervalo de aplazamiento por distancia (`snooze_interval_km`): `15`
  - Intervalo de aplazamiento por tiempo (`snooze_interval_min`): `15`
  - Máximo de aplazamientos (`max_snoozes`): `3`
  - Umbral de rezago por distancia (`lagging_threshold_km`): `2`
  - Umbral de rezago por tiempo (`lagging_threshold_min`): `2`
  - Umbral de alerta al Líder por desvío (`off_route_leader_alert_km`): `3`
  - Tiempo límite de votación en segundos (`vote_timeout_sec`): `10`
  - Categorías de puntos de interés por defecto (`default_poi_categories`): `['fuel', 'rest_area']`
- **FR-004**: El sistema MUST permitir al Líder pre-registrar compañeros manualmente como plazas pendientes (`unclaimed`) dentro del Lobby, así como eliminar únicamente plazas `unclaimed` creadas por error mientras el grupo esté en parado (`IS_DRIVING = false`); los miembros `claimed` solo pueden salir voluntariamente del grupo.
- **FR-005**: Todo flujo de unión por código QR o enlace profundo MUST validar el esquema y dominio oficiales de la invitación (`packride://join/{group_id}` o `https://packride.app/join/{group_id}`) y exigir confirmación explícita en el Lobby (mostrando nombre del grupo y nombre del Líder) antes de reclamar plaza o emitir telemetría.
- **FR-006**: Al aceptar una invitación válida, el usuario MUST poder unirse como nuevo integrante (`claimed`) eligiendo un alias o reclamar una plaza pre-registrada existente (`unclaimed → claimed`). Si el usuario ya es miembro `claimed` del grupo, abrir el QR o enlace MUST llevarlo directamente al Lobby sin crear un registro duplicado ni mostrar el diálogo de confirmación.
- **FR-007**: El sistema MUST rechazar en servidor cualquier intento de transición inválida `claimed → unclaimed`.
- **FR-008**: Si el permiso de cámara está revocado al abrir el escáner QR, el sistema MUST permitir unirse por enlace profundo o invitación compartida y mostrar un aviso con acción para abrir los ajustes del dispositivo.
- **FR-009**: El Lobby MUST permitir compartir el enlace de invitación por mensajería (como WhatsApp), copiarlo al portapapeles y mostrar un código QR de la sala.
- **FR-010**: El Lobby MUST mostrar un panel de telemetría grupal con todos los integrantes del grupo; si un miembro no tiene vehículo configurado, su consumo MUST mostrarse como *"No configurado"*.
- **FR-011**: El Lobby MUST permitir acceder al mapa del grupo mediante el botón *Abrir Mapa* y permitir configurar las reglas del grupo por parte del Líder.
- **FR-012**: Todo grupo activo (`planning` o `driving`) MUST tener exactamente 1 Líder (`leader`).
- **FR-013**: El sistema MUST bloquear el cambio de Líder o de rol mientras el grupo esté en movimiento (`IS_DRIVING = true`), manteniendo deshabilitado el control en la interfaz y devolviendo un error normalizado de conflicto (`409 LEADER_CHANGE_BLOCKED_DRIVING`) desde el servidor.
- **FR-014**: Solo el Líder (con `IS_DRIVING = false`) MUST poder vincular o desvincular un Copiloto (`is_copilot = true`) en un vehículo del grupo (devolviendo `403 FORBIDDEN_NOT_LEADER` a no-líderes). El sistema MUST permitir como máximo 1 Copiloto por cada combinación de grupo y vehículo, rechazando la asignación de un segundo Copiloto tanto en la interfaz como en el servidor (con error normalizado de conflicto `409 COPILOT_LIMIT_REACHED`) hasta desvincular al actual.
- **FR-015**: Un miembro con rol de Copiloto NO MUST poder votar, NO MUST computar en el denominador de votaciones grupales y NO MUST poder editar unilateralmente la ruta compartida.
- **FR-016**: Cuando el Líder pulse *Salir del grupo* desde el Lobby en parado, el sistema MUST transferir el liderazgo de forma atómica al miembro `claimed` no-copiloto más antiguo (por fecha de incorporación ascendente); si no existe otro miembro `claimed` no-copiloto (incluyendo cuando solo quedan Copilotos), el sistema MUST archivar el grupo.
- **FR-017**: Si el Líder pierde conexión o batería durante la conducción (`driving`), el sistema NO MUST reasignar automáticamente el liderazgo; la ruta debe mantenerse sincronizada y la reasignación solo debe habilitarse en parado desde el Lobby.
- **FR-018**: Todos los cambios de miembros y roles del grupo MUST sincronizarse en tiempo real para los miembros autorizados del mismo grupo, y el acceso a datos de un grupo MUST restringirse exclusivamente a sus integrantes (prevención de acceso cruzado entre grupos).
- **FR-019**: El sistema MUST devolver errores normalizados (`UNAUTHORIZED` / `401`, `FORBIDDEN_NOT_LEADER` / `403`, `LEADER_CHANGE_BLOCKED_DRIVING` / `409`, `COPILOT_LIMIT_REACHED` / `409`, `VALIDATION_ERROR` / `422`) ante intentos inválidos o no autorizados.
- **FR-020**: El sistema MUST permitir definir y editar un campo opcional e informativo de presupuesto orientativo del grupo como texto libre corto (máximo 60 caracteres, p. ej. `"50 €/día aprox."`) al crearlo o desde el Lobby, sin asociarle lógica de filtrado automático, cálculos ni llamadas a APIs externas.

### Key Entities

- **Grupo (`Group`)**: Sala de viaje compartida que agrupa integrantes, estado del ciclo de vida (`planning`, `driving`, archivado), referencia al creador, Líder actual único, presupuesto orientativo opcional (texto libre de hasta 60 caracteres, solo informativo) y configuración de reglas del grupo.
- **Miembro del Grupo (`GroupMember`)**: Participación de una persona (o plaza pre-registrada) dentro de un grupo, con vehículo asociado opcional, rol (`leader` o `member`), estado de reclamación (`unclaimed` o `claimed`), indicador de Copiloto, color de marcador, visibilidad en mapa y fecha/hora de incorporación.
- **Configuración del Grupo (`GroupSettings`)**: Conjunto de reglas compartidas que gobiernan la frecuencia de paradas, sugerencia automática de combustible, aplazamientos, umbrales de rezago y desvío, tiempo límite de votación y categorías de interés por defecto.
- **Invitación de Grupo (`GroupInvitation`)**: Representación compartible (código QR o enlace profundo validado) que referencia a un grupo para permitir el acceso controlado con confirmación explícita en el Lobby.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: El 100% de los intentos de crear un grupo desde un estado vacío en Inicio terminan con el creador como único Líder con plaza reclamada y reglas por defecto aplicadas, sin posibilidad de crear duplicados por pulsaciones rápidas.
- **SC-002**: El 0% de los flujos de Inicio ofrecen acceso directo al Mapa; el 100% de los accesos al Mapa pasan explícitamente por el Lobby del grupo.
- **SC-003**: El 100% de las invitaciones abiertas por QR o enlace profundo muestran confirmación explícita (nombre del grupo y Líder) antes de reclamar plaza o emitir telemetría.
- **SC-004**: El 100% de los intentos de cambiar el Líder o rol con el grupo en movimiento son bloqueados tanto en interfaz como en servidor con respuesta de conflicto normalizada.
- **SC-005**: El 100% de los intentos (incluidos los concurrentes) de asignar un segundo Copiloto al mismo vehículo dentro de un grupo son rechazados hasta desvincular al actual.
- **SC-006**: El 100% de las salidas del Líder en parado mantienen un grupo consistente: exactamente 1 nuevo Líder si quedan otros miembros reclamados no-copilotos, o el grupo archivado si no queda ningún otro miembro reclamado no-copiloto.
- **SC-007**: En ausencia de red, el 100% de los usuarios con grupos cacheados pueden visualizar su lista de grupos junto con el aviso discreto de modo sin conexión.

## Assumptions

- **Identidad previa disponible:** Se asume que el usuario ya cuenta con la capacidad de identidad anónima y persistencia local básica definida en la funcionalidad anterior (`FEAT-002`).
- **Código de error para segundo Copiloto:** Dado que el catálogo previo de errores no incluía un código específico para este conflicto, se adopta `409 COPILOT_LIMIT_REACHED` por consistencia con `409 LEADER_CHANGE_BLOCKED_DRIVING`.
- **Valores por defecto de reglas del grupo:** Se adoptan los valores conservadores aprobados para v1 (`100 km`, `15 km / 15 min`, `max_snoozes = 3`, `2 km / 2 min`, `3 km`, `10 s`, `['fuel', 'rest_area']`), sujetos a calibración posterior en campo.
- **Alcance excluido:** Queda fuera de esta especificación el cambio de Líder en movimiento, la expulsión automática o manual por desvío (`FEAT-010`), la red social pública o descubrimiento abierto de grupos, y el filtrado automático de hoteles por valoración o tarifas en tiempo real.
- **Esquema detallado de datos:** La definición formal de tipos y tablas detalladas se cerrará durante la fase de planificación técnica (`/speckit-plan`).
- **Dependencias con otras funcionalidades:** Esta funcionalidad se apoya en los contratos compartidos y reglas de aislamiento (`FEAT-001`), la identidad del usuario (`FEAT-002`) y los datos de consumo/autonomía mostrados en el panel de telemetría (`FEAT-006`). Es base para la planificación de ruta (`FEAT-004`), la telemetría en vivo y estado de conducción (`FEAT-005`), las votaciones de paradas (`FEAT-008`), la visibilidad en mapa (`FEAT-010`) y el cierre manual de viaje (`FEAT-011`).
