# Feature Specification: Planificación de Rutas y Proxies Externos

**Feature Branch**: `004-route-planning-proxies`

**Created**: 2026-12-30

**Status**: Draft

**Input**: User description: "@[docs/features/04-planificacion-rutas-y-proxies-externos-feature.md]"

## Clarifications

### Session 2026-12-30

- Q: En modo planificación, ¿cada recálculo de ruta exitoso debe guardarse y sincronizarse automáticamente con todo el grupo, o solo cuando el Líder pulse un botón explícito de "Guardar / Confirmar ruta"? (FR-003, FR-005) → A: Auto-guardado y sincronización automática con todo el grupo tras cada recálculo exitoso de ruta.
- Q: ¿Cuántas rutas activas (en estado `planning` o `driving`) puede tener simultáneamente un mismo grupo? (FR-006) → A: Máximo 1 ruta activa (`planning` o `driving`) por grupo; solo se puede crear una nueva cuando la anterior esté `completed`.
- Q: ¿Cuánto tiempo máximo debe esperar el servicio intermediario de geocodificación al proveedor externo antes de devolver un error `504 UPSTREAM_TIMEOUT`? (FR-013) → A: `3 s`.
- Q: Si el Líder activa exclusiones de vía (peajes, autopistas o autovías) y el servicio de rutas conmuta al proveedor secundario de respaldo, ¿cómo debe comportarse si ese respaldo no soporta todas las exclusiones solicitadas? (FR-009) → A: Devolver la ruta del proveedor secundario con un indicador y aviso visible de qué exclusiones no se pudieron aplicar.
- Q: En modo planificación, cuando el Líder realiza una pulsación larga sobre el mapa, ¿qué acción debe ejecutarse? (FR-001, US1) → A: Mostrar un menú contextual con tres opciones: *Fijar origen*, *Fijar destino* o *Añadir parada* (*waypoint*).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Planificación de Ruta Pre-Viaje por el Líder (Priority: P1)

Como Líder del grupo en la vista de mapa en modo planificación, quiero buscar un destino mediante autocompletado o pulsación larga en el mapa, configurar exclusiones de vía (peajes, autopistas y autovías) y gestionar paradas intermedias (*waypoints*), para previsualizar la polilínea, la distancia total y el tiempo estimado antes de arrancar y que todo el grupo vea la misma ruta actualizada.

**Why this priority**: Es la funcionalidad central que habilita la coordinación de la ruta compartida. Sin una ruta planificada y visible para todos los miembros, el grupo no puede iniciar el viaje de forma sincronizada.

**Independent Test**: Se puede probar abriendo la vista de mapa como Líder de un grupo, buscando un destino por texto o pulsación larga, activando/desactivando exclusiones de vía, añadiendo/reordenando *waypoints* y verificando que se muestra el trazado con distancia y tiempo estimado y que otro miembro en modo lectura ve exactamente la misma ruta actualizada.

**Acceptance Scenarios**:

1. **Given** un Líder en la vista de mapa en modo planificación sin ruta activa, **When** busca un destino por texto (con al menos una consulta válida tras una breve pausa de escritura) o realiza una pulsación larga sobre el mapa y selecciona *Fijar destino* en el menú contextual (*Fijar origen* / *Fijar destino* / *Añadir parada*), **Then** el sistema obtiene el lugar correspondiente, calcula la ruta desde el origen al destino y muestra el trazado, la distancia total y el tiempo estimado de llegada.
2. **Given** un Líder planificando una ruta recién creada, **When** consulta las opciones de vía, **Then** las exclusiones de peajes, autopistas y autovías aparecen desactivadas por defecto (`false`), y al activar o desactivar cualquiera de ellas el sistema recalcula y actualiza el trazado, la distancia y el tiempo estimado.
3. **Given** un Líder con una ruta en planificación, **When** añade, elimina o reordena *waypoints* intermedios, **Then** la ruta se recalcula reflejando el nuevo orden de paradas y los cambios se sincronizan con el resto de miembros del grupo.
4. **Given** una consulta de búsqueda vacía o que solicita más de 10 resultados, **When** se envía al servicio intermediario de geocodificación, **Then** la petición es rechazada con error de validación (`422`) sin exponer la consulta en registros ni bloquear la interfaz.

---

### User Story 2 - Autoridad Exclusiva del Líder y Vista de Solo Lectura (Priority: P1)

Como miembro o copiloto de un grupo, quiero visualizar en tiempo real la ruta planificada por el Líder en modo de solo lectura sin poder alterarla ni iniciar el viaje, para garantizar una única fuente de verdad sobre el itinerario acordado.

**Why this priority**: Protege la integridad de la ruta grupal y la seguridad vial/coordinación definida por las reglas del grupo, evitando modificaciones conflictivas o no autorizadas.

**Independent Test**: Se puede probar accediendo a la vista de mapa como miembro estándar y como copiloto en un grupo con Líder asignado, verificando que los controles de edición e inicio de viaje no están disponibles y que cualquier intento directo de modificar la ruta o cambiar su estado es rechazado por el sistema.

**Acceptance Scenarios**:

1. **Given** un grupo con una ruta en planificación visto por un miembro estándar o un copiloto, **When** abre la vista de mapa, **Then** visualiza el trazado, origen, destino, *waypoints*, distancia y tiempo estimado en modo de solo lectura, sin controles habilitados para editar la ruta ni iniciar el viaje.
2. **Given** un miembro estándar o copiloto autenticado, **When** intenta modificar la ruta del grupo o iniciar el viaje mediante una solicitud directa, **Then** el sistema rechaza la operación por falta de permisos de liderazgo (`403 FORBIDDEN_NOT_LEADER`) y mantiene intacto el estado anterior.
3. **Given** un usuario que no pertenece al grupo, **When** intenta leer o modificar la ruta del grupo, **Then** el sistema deniega el acceso.

---

### User Story 3 - Inicio del Viaje y Preparación Offline del Corredor (Priority: P1)

Como Líder con una ruta ya planificada, quiero pulsar *"Iniciar viaje"* para cambiar el estado de la ruta a conducción activa, propagar el arranque a todos los clientes del grupo y comenzar en segundo plano la descarga offline de la cartografía del corredor (`± 2 km`), para que todos dispongan de mapa legible incluso si pierden cobertura durante el trayecto.

**Why this priority**: Marca la transición operativa del modo planificación al modo conducción y habilita la continuidad visual sin conexión en carretera.

**Independent Test**: Se puede probar con una ruta en estado `planning`, pulsando *"Iniciar viaje"* como Líder, verificando el cambio de estado a `driving`, la sincronización inmediata en otros miembros conectados, el inicio en segundo plano de la descarga del corredor de `± 2 km` y el rechazo de transiciones de estado inválidas.

**Acceptance Scenarios**:

1. **Given** una ruta en estado `planning` con destino válido, **When** el Líder pulsa *"Iniciar viaje"*, **Then** el estado pasa a `driving`, se propaga a todos los miembros del grupo en tiempo real y se inicia en segundo plano la descarga offline de la cartografía del corredor (`± 2 km`) alrededor de la ruta sin bloquear la pantalla.
2. **Given** una ruta que ya se encuentra en estado `driving` o `completed`, **When** cualquier usuario (incluido el Líder) intenta retrocederla a `planning` o reactivarla directamente de `completed` a `driving`, **Then** el sistema rechaza la transición con error de conflicto (`409 INVALID_ROUTE_TRANSITION`).
3. **Given** un grupo cuya ruta anterior está en estado `completed`, **When** el Líder crea una nueva ruta, **Then** se genera una nueva instancia en estado `planning` dentro del mismo grupo sin sobrescribir el historial completado.

---

### User Story 4 - Intermediación Segura, Caché, Límites de Uso y Resiliencia ante Fallos (Priority: P2)

Como operador y usuario de PackRide, quiero que toda consulta de rutas, autocompletado de direcciones y respaldo cartográfico se gestione de forma intermediada en servidor con caché temporal, límites de uso por usuario y respaldo automático ante caídas de proveedores externos, para mantener el servicio gratuito, proteger la privacidad del usuario y asegurar disponibilidad continua.

**Why this priority**: Garantiza la sostenibilidad de costes (€0 en MVP), la privacidad (sin exponer la IP del usuario ni secretos de terceros en la app) y la tolerancia a fallos de servicios externos.

**Independent Test**: Se puede probar enviando solicitudes repetidas de geocodificación y cálculo de rutas, forzando fallos/demoras en el proveedor principal de rutas, agotando los límites por minuto y simulando la indisponibilidad del servicio principal de mapas base.

**Acceptance Scenarios**:

1. **Given** una solicitud válida de cálculo de ruta, **When** el proveedor principal responde con error de servidor o tarda más de `4 s`, **Then** el sistema conmuta automáticamente al proveedor secundario de respaldo y devuelve una ruta válida (incluyendo un indicador y aviso visible si alguna exclusión de vía solicitada no pudo aplicarse); si ambos proveedores fallan simultáneamente, responde con error de servicio de rutas (`502 UPSTREAM_ROUTING_ERROR`).
2. **Given** solicitudes idénticas de geocodificación o cálculo de rutas realizadas dentro de una ventana de `15 min`, **When** se vuelve a pedir el mismo resultado, **Then** el sistema sirve la respuesta desde la caché temporal sin consultar innecesariamente al proveedor externo.
3. **Given** un usuario autenticado que supera `20` solicitudes por minuto en geocodificación o `10` solicitudes por minuto en cálculo de rutas, **When** envía una nueva petición dentro de ese mismo minuto, **Then** el sistema responde con límite excedido (`429`) sin afectar al resto de usuarios.
4. **Given** el servicio de geocodificación no responde en `3 s`, **When** el usuario está buscando un destino, **Then** el sistema responde con error de tiempo de espera (`504 UPSTREAM_TIMEOUT`) y muestra un estado recuperable sin bloquear la pantalla.
5. **Given** el proveedor principal de mapas base no está disponible, **When** el usuario abre el mapa, **Then** la aplicación conmuta al mapa de respaldo sin incluir ninguna clave secreta de terceros en el dispositivo cliente y sin bloquear el arranque mientras el proveedor principal responda.

---

### Edge Cases

- **Transiciones inválidas de estado de ruta**: Intentar pasar `driving -> planning`, `completed -> driving` o que un no-líder intente cualquier cambio de estado debe rechazarse (`409 INVALID_ROUTE_TRANSITION` o `403 FORBIDDEN_NOT_LEADER`).
- **Parámetros de búsqueda inválidos**: Enviar texto de búsqueda vacío o solicitar `limit > 10` debe rechazarse con error de validación (`422 VALIDATION_ERROR`).
- **Fallo simultáneo de proveedores de rutas**: Cuando tanto el proveedor principal como el secundario fallan o superan el tiempo límite, el sistema devuelve `502 UPSTREAM_ROUTING_ERROR` y conserva la última ruta válida en pantalla si existía.
- **Exclusiones no soportadas en proveedor de respaldo**: Si el proveedor secundario devuelve una ruta sin poder aplicar alguna exclusión de vía solicitada (`avoid_tolls`, `avoid_highways` o `avoid_expressways`), la respuesta DEBE marcarse como degradada e informar de forma visible al Líder qué exclusiones no se aplicaron.
- **Tiempo de espera agotado en autocompletado**: Cuando el proveedor de geocodificación supera `3 s` sin responder, se devuelve `504 UPSTREAM_TIMEOUT` sin congelar el buscador ni el mapa.
- **Indisponibilidad del mapa base principal**: Si el mapa base principal cae, el sistema cambia al mapa de respaldo de forma transparente y sin exponer credenciales en el dispositivo.
- **Privacidad en registros**: Ningún registro del servidor o del cliente debe almacenar el texto libre de búsqueda (`q`), tokens de sesión ni credenciales de terceros.
- **Pérdida de conectividad durante la descarga offline**: Si la descarga en segundo plano de la cartografía del corredor (`± 2 km`) se interrumpe al iniciar el viaje, el viaje continúa en estado `driving` sin bloquearse ni revertirse.
- **Acceso no autenticado**: Cualquier petición a los servicios intermediarios o a la ruta del grupo sin sesión válida debe rechazarse con error de autenticación (`401 UNAUTHORIZED`).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: El sistema DEBE ofrecer una vista de mapa en modo planificación accesible desde el Lobby del grupo donde el Líder pueda seleccionar origen, destino (por autocompletado o mediante pulsación larga en mapa con menú contextual: *Fijar origen*, *Fijar destino* o *Añadir parada*), opciones de vía y *waypoints* intermedios.
- **FR-002**: El sistema DEBE inicializar siempre en `false` las tres exclusiones de vía: evitar peajes (`avoid_tolls`), evitar autopistas (`avoid_highways`) y evitar autovías (`avoid_expressways`).
- **FR-003**: El sistema DEBE permitir al Líder añadir, eliminar y reordenar *waypoints* intermedios y previsualizar el trazado resultante, la distancia total (`distance_m`) y el tiempo estimado de llegada (`eta_sec`).
- **FR-004**: El sistema DEBE restringir estrictamente la creación, modificación y cambio de estado de la ruta del grupo al rol de Líder (`leader`), tanto en la interfaz (solo lectura para `member` y `copilot`) como en el servidor (rechazando con `403 FORBIDDEN_NOT_LEADER`).
- **FR-005**: El sistema DEBE guardar y sincronizar automáticamente en tiempo real con todos los miembros autorizados del grupo cada recálculo exitoso de la ruta planificada (origen, destino, exclusiones o *waypoints*) y cualquier cambio de estado, sin exigir un botón adicional de confirmación de guardado.
- **FR-006**: El sistema DEBE hacer cumplir el ciclo de vida de la ruta (`∅ -> planning -> driving -> completed`) y garantizar como máximo **1** ruta activa (`planning` o `driving`) simultánea por grupo; solo se permite crear una nueva instancia `planning` cuando no exista otra ruta activa (p. ej., tras quedar la anterior en `completed`), rechazando transiciones inválidas (`driving -> planning`, `completed -> driving`) y duplicidades activas con `409 INVALID_ROUTE_TRANSITION`.
- **FR-007**: Al pulsar *"Iniciar viaje"* el Líder sobre una ruta en `planning`, el sistema DEBE transicionar la ruta a `driving`, propagar el cambio a todos los clientes del grupo e iniciar en segundo plano la descarga offline de las teselas vectoriales del corredor (`± 2 km`) alrededor del trazado.
- **FR-008**: El sistema DEBE canalizar todo el tráfico de cálculo de rutas y de autocompletado/geocodificación exclusivamente a través de servicios intermediarios en servidor, prohibiendo llamadas directas desde la aplicación móvil a proveedores externos.
- **FR-009**: El servicio intermediario de cálculo de rutas DEBE consultar al proveedor principal y conmutar automáticamente al proveedor secundario de respaldo ante error `5xx` o tiempo de respuesta superior a `4 s`; si el respaldo no soporta alguna exclusión de vía solicitada, DEBE devolver la ruta igualmente con un indicador explícito de modo degradado y la lista de exclusiones no aplicadas para mostrar aviso visible en la interfaz; si ambos proveedores fallan, DEBE responder con `502 UPSTREAM_ROUTING_ERROR`.
- **FR-010**: El servicio intermediario de cálculo de rutas DEBE admitir su reutilización tanto para la planificación inicial como para comprobaciones posteriores de desvío (*Detour Check*) consumidas por otras *features*.
- **FR-011**: El servicio intermediario de geocodificación DEBE validar la consulta (`q` no vacío, coordenadas opcionales de referencia y `limit <= 10`), aplicando un retardo mínimo de `300 ms` (*debounce*) en el cliente antes de consultar y rechazando entradas inválidas con `422 VALIDATION_ERROR`.
- **FR-012**: Ambos servicios intermediarios (rutas y geocodificación) DEBEN aplicar caché temporal con duración (TTL) de `15 min` y límites de tasa por usuario autenticado de `10 req/min` (rutas) y `20 req/min` (geocodificación), respondiendo con HTTP `429` cuando se exceda el límite.
- **FR-013**: El servicio intermediario de geocodificación DEBE devolver `504 UPSTREAM_TIMEOUT` cuando el proveedor externo supere un tiempo límite de espera de `3 s`.
- **FR-014**: Todos los errores devueltos por los servicios intermediarios DEBEN seguir una estructura normalizada con código, mensaje y detalles (`401`, `403`, `409`, `422`, `429`, `502`, `504`).
- **FR-015**: El sistema NO DEBE registrar nunca en logs el texto libre de búsqueda (`q`) enviado al servicio de geocodificación ni ningún dato personal identificable o credencial secreta.
- **FR-016**: El mapa base DEBE utilizar un proveedor principal gratuito y disponer de un mecanismo de respaldo ante su caída, cumpliendo estrictamente la prohibición de almacenar o empaquetar claves secretas de terceros en la aplicación móvil; cualquier credencial de respaldo DEBE residir únicamente en el servidor.
- **FR-017**: La aplicación móvil DEBE validar todos los datos de entrada y salida de rutas y geocodificación mediante esquemas compartidos de validación antes de renderizar o persistir.

### Key Entities *(include if feature involves data)*

- **Ruta del Grupo (`group_routes`)**: Itinerario compartido de una salida grupal (máximo 1 ruta activa en estado `planning` o `driving` por grupo; las rutas `completed` se conservan como historial). Atributos clave: identificador único, referencia al grupo, estado del viaje (`planning`, `driving`, `completed`), opciones de vía (`avoid_tolls`, `avoid_highways`, `avoid_expressways`), punto de origen (latitud, longitud, etiqueta), punto de destino (latitud, longitud, etiqueta), lista ordenada de *waypoints*, geometría codificada del trazado (*polyline6*), distancia total en metros, tiempo estimado en segundos, usuario que realizó la última actualización y marca temporal UTC.
- **Parada Intermedia (*Waypoint*)**: Punto ordenado a lo largo de la ruta. Atributos clave: identificador, orden secuencial, coordenadas (latitud, longitud), etiqueta descriptiva, categoría opcional y distancia acumulada de salida (`exit_s_m`).
- **Entrada de Caché y Cuota de Intermediación**: Registro efímero en servidor que almacena respuestas recientes de rutas/geocodificación con vigencia de `15 min` y contabiliza solicitudes por usuario dentro de ventanas de `1 min` para aplicar límites de tasa.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Un Líder puede buscar un destino, ajustar exclusiones de vía, añadir al menos un *waypoint* y visualizar la ruta completa con distancia y tiempo estimado en menos de `2 minutos` desde que abre la vista de mapa.
- **SC-002**: El `100%` de los intentos de modificación de ruta o inicio de viaje realizados por miembros no-líder o copilotos son rechazados en el servidor sin alterar el estado de la ruta del grupo.
- **SC-003**: El `100%` de las transiciones de estado inválidas (`driving -> planning`, `completed -> driving`) son rechazadas manteniendo la integridad del historial de rutas.
- **SC-004**: El `100%` de las solicitudes de cálculo de ruta en las que el proveedor principal falla o tarda más de `4 s` conmutan automáticamente al proveedor secundario, devolviendo ruta válida cuando este responde o error normalizado (`502`) cuando ambos fallan.
- **SC-005**: Las solicitudes repetidas de geocodificación o rutas dentro de `15 min` reutilizan la respuesta cacheada, y el `100%` de las solicitudes por encima de `20 req/min` (geocodificación) o `10 req/min` (rutas) por usuario reciben rechazo por límite de uso (`429`).
- **SC-006**: Cuando el Líder pulsa *"Iniciar viaje"*, el cambio de estado se refleja en los dispositivos conectados del grupo en menos de `3 segundos` en condiciones normales de red y la descarga offline del corredor (`± 2 km`) comienza en segundo plano sin bloquear la navegación.
- **SC-007**: `0` llamadas directas desde la aplicación móvil a proveedores externos de rutas o geocodificación, `0` claves secretas de terceros presentes en el cliente móvil y `0` apariciones de texto libre de búsqueda (`q`) en registros del sistema.

## Assumptions

- **Dependencias previas disponibles**: Se asume que la base compartida de esquemas/tipos (`FEAT-001`), la autenticación anónima con sesión válida (`FEAT-002`) y la gestión de grupos y rol de Líder (`FEAT-003`) están operativas.
- **Guardado de cambios en planificación**: Tras cada recálculo exitoso de una ruta válida en modo planificación, la ruta se guarda y sincroniza automáticamente con todos los miembros del grupo (sin borrador local aislado), manteniendo siempre una única fuente de verdad antes de pulsar *"Iniciar viaje"*.
- **Rango de zoom offline**: El rango exacto de niveles de zoom (`minZoom`/`maxZoom`) para la descarga offline del corredor `± 2 km` se definirá durante la fase de planificación técnica (`/speckit-plan`) priorizando legibilidad en carretera y tamaño reducido de descarga.
- **Diseño del respaldo cartográfico sin claves en cliente**: En cumplimiento de la resolución de gobernanza vigente (`GOV-01` / `CONST-SEC-003`), el mecanismo exacto para servir el mapa de respaldo mediante servidor sin empaquetar claves secretas en la app móvil se concretará en `/speckit-plan`, actualizando además cualquier documentación operativa desfasada.
- **Mecanismo de *rate limiting* y caché**: Se asume una solución sin coste adicional de infraestructura externa (sin servicios gestionados de caché de pago), cuyo almacenamiento concreto se decidirá en `/speckit-plan`.
- **Fuera de alcance v1**: Rutas sinuosas (*Curvy Roads*), importación/exportación GPX avanzada, autoalojamiento de servicios de mapas/rutas/geocodificación y la lógica de cierre del viaje (`driving -> completed`, gestionada por `FEAT-011`).
