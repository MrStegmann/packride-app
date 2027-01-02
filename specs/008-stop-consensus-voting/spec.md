# Feature Specification: Consenso de Paradas y Votación Atómica

**Feature Branch**: `008-stop-consensus-voting`

**Created**: 2027-01-02

**Status**: Draft

**Input**: User description: "@[docs/features/08-consenso-paradas-y-votacion-atomica-feature.md]"

## Clarifications

### Session 2027-01-02

- Q: ¿Puede un grupo tener varias votaciones de parada pendientes al mismo tiempo para paradas distintas en la misma ruta, o solo una votación abierta a la vez? (FR-002, FR-004) → A: Solo una votación pendiente a la vez por ruta; una propuesta para otra parada distinta se rechaza temporalmente hasta que cierre la votación activa.
- Q: Si un conductor se une al grupo, reclama plaza o sale durante los 10 segundos de una votación, ¿el denominador del quórum del 75% se fija al crear la propuesta o se recalcula en tiempo real? (FR-006) → A: Fijado al crear la propuesta (instantánea del grupo de conductores activos con plaza ocupada y no-copilotos al abrirse la votación).
- Q: Cuando una propuesta de parada ya se cerró antes de cumplir 60 segundos (por ejemplo, rechazada en el segundo 4), ¿la ventana de deduplicación de 60 segundos sigue bloqueando volver a proponer esa misma parada o se levanta al cerrarse? (FR-002) → A: La ventana de 60 s aplica siempre desde la creación, incluso si la propuesta anterior ya cerró (enfriamiento contra repropuestas inmediatas).
- Q: Cuando una propuesta de parada se aprueba, ¿en qué posición de la ruta compartida debe insertarse la nueva parada (`Waypoint`)? (FR-013) → A: Insertada en orden ascendente según su punto de salida a lo largo de la ruta (expresado en kilómetros en UX y almacenado canónicamente en metros como `exit_s_m`), siempre antes del destino final.
- Q: Si una parada ya se aprobó pero falla el recálculo de la ruta, ¿la parada queda igualmente guardada en la ruta compartida para reintentar solo el recálculo sin volver a votar? (FR-013, FR-014) → A: Sí: la propuesta permanece cerrada como aprobada con la parada persistida; reintentar solo vuelve a ejecutar el recálculo de la ruta sin reabrir la votación.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Proponer una parada al grupo sin duplicados (Priority: P1)

Como miembro registrado en ruta (conductor o copiloto), quiero proponer al grupo una parada concreta (gasolinera, restaurante, zona de descanso, alojamiento o punto turístico) con garantías de que un reintento de conexión o dos pulsaciones seguidas no abran votaciones duplicadas, para iniciar una decisión rápida y ordenada mientras rodamos.

**Why this priority**: Es el punto de entrada de todo el flujo de consenso. Sin deduplicación y control de frecuencia, la cobertura móvil intermitente en carretera generaría votaciones repetidas que distraerían al grupo.

**Independent Test**: Puede probarse de forma independiente enviando una propuesta válida y repitiendo la misma solicitud (mismo identificador de reintento o misma parada sobre la misma ruta en menos de 60 segundos), verificando que solo existe una votación abierta y que el resto de los miembros reciben la notificación.

**Acceptance Scenarios**:

1. **Given** un miembro con plaza ocupada (conductor o copiloto) dentro de un grupo con ruta activa, **When** envía una propuesta de parada válida con sus datos de ubicación y categoría, **Then** se crea una única propuesta en estado pendiente, comienza una ventana de votación de 10 segundos y se notifica a todo el grupo.
2. **Given** una propuesta pendiente recién creada para una parada en la ruta activa, **When** el mismo u otro miembro reintenta la propuesta con la misma clave de idempotencia o para la misma parada en menos de 60 segundos, **Then** no se crea una segunda propuesta y prevalece la única propuesta pendiente existente.
3. **Given** un usuario que ya envió 3 propuestas de parada en el último minuto, **When** intenta enviar una cuarta propuesta dentro de esa misma ventana de 1 minuto, **Then** la solicitud se rechaza temporalmente por límite de frecuencia sin alterar las propuestas ya existentes.
4. **Given** un usuario no autenticado o que no pertenece al grupo, **When** intenta crear una propuesta de parada, **Then** la solicitud se rechaza sin exponer datos del grupo ni abrir ninguna votación.

---

### User Story 2 - Votar paradas respetando roles y quórum real del grupo (Priority: P1)

Como conductor con plaza ocupada en el grupo, quiero emitir mi voto (`sí` o `no`) durante los 10 segundos de la votación sabiendo que solo cuentan los conductores activos no-copilotos, que mi voto no se duplica si mi teléfono reintenta enviarlo y que la votación se cierra de forma única y consistente para todos.

**Why this priority**: Garantiza la equidad de la decisión en grupo y evita que votos duplicados, plazas vacías o pasajeros sin moto alteren el resultado.

**Independent Test**: Puede probarse con un grupo mixto (por ejemplo, 3 conductores activos, 1 plaza sin ocupar y 1 copiloto), verificando que el copiloto recibe un rechazo al intentar votar, que las plazas sin ocupar no influyen en el porcentaje requerido y que reenviar el mismo voto mantiene un único registro por conductor.

**Acceptance Scenarios**:

1. **Given** un grupo con 3 conductores activos con plaza ocupada, 1 plaza sin ocupar y 1 copiloto, **When** se evalúa una votación de parada, **Then** el quórum del 75% se calcula exclusivamente sobre los 3 conductores activos (excluyendo la plaza sin ocupar y al copiloto).
2. **Given** una propuesta de parada pendiente, **When** el copiloto intenta emitir un voto, **Then** el sistema rechaza el voto indicando que los copilotos no pueden votar y no altera el recuento.
3. **Given** un conductor activo que ya emitió su voto en una propuesta pendiente, **When** su dispositivo reenvía la misma petición de voto por un reintento de red, **Then** el voto permanece único por conductor sin sumar votos adicionales ni corromper el quórum.
4. **Given** una propuesta ya cerrada en cualquiera de sus estados finales, **When** llega un voto tardío de cualquier conductor, **Then** el sistema lo rechaza indicando que la propuesta ya está cerrada y no modifica el resultado.

---

### User Story 3 - Resolver con consenso no dictatorial y arbitraje del Líder (Priority: P1)

Como miembro del grupo, quiero que si al menos el 75% de los conductores activos votan en el mismo sentido (a favor o en contra), esa decisión prevalezca siempre sobre el voto del Líder; y que solo cuando no exista consenso al menos del 75%, el voto del Líder actúe como árbitro para desempatar la parada.

**Why this priority**: Preserva el espíritu de coordinación grupal en moto: el Líder facilita y desempata cuando no hay mayoría cualificada, pero no puede vetar una decisión clara del grupo.

**Independent Test**: Puede probarse con un grupo de 4 conductores activos donde 3 votan `sí` (75%) y el Líder vota `no` (debe aprobarse), y con otro caso donde 2 votan `sí` y 2 votan `no` (sin consenso, prevalece el sentido del voto del Líder).

**Acceptance Scenarios**:

1. **Given** 4 conductores activos con plaza ocupada donde 3 votan `sí` (75%) y el Líder vota `no`, **When** el servidor evalúa la propuesta, **Then** la propuesta se cierra como aprobada y la parada se añade de forma única a la ruta del grupo.
2. **Given** 4 conductores activos con plaza ocupada donde 3 votan `no` (75%) y el Líder vota `sí`, **When** el servidor evalúa la propuesta, **Then** la propuesta se cierra como rechazada y no se añade ninguna parada a la ruta.
3. **Given** una propuesta pendiente que llega al cierre sin alcanzar un 75% en el mismo sentido (o cuando el consenso del 75% ya es matemáticamente imposible), **When** el Líder ha emitido un voto (`sí` o `no`), **Then** la propuesta se resuelve en el sentido del voto arbitral del Líder.

---

### User Story 4 - Cerrar automáticamente por expiración según la categoría de parada (Priority: P2)

Como conductor en carretera, quiero que si una votación dura 10 segundos sin alcanzar el 75% de consenso ni contar con voto del Líder (por ejemplo, si el Líder va sin cobertura), el sistema cierre la votación automáticamente aprobando las paradas de seguridad (`fuel` y `rest_area`) y rechazando las paradas de ocio (`restaurant`, `lodging`, `tourism`), para no perder oportunidades críticas de repostaje o descanso ni desviar al grupo sin motivo.

**Why this priority**: En moto con cobertura irregular, quedarse esperando indefinidamente un voto del Líder podría dejar al grupo sin gasolina o sin un descanso necesario.

**Independent Test**: Puede probarse abriendo una propuesta de gasolinera (`fuel`) o área de descanso (`rest_area`) y otra de restaurante (`restaurant`) sin alcanzar consenso ni voto del Líder, dejando transcurrir los 10 segundos y comprobando que la primera termina aprobada por expiración (con parada añadida) y la segunda rechazada por expiración (sin alterar la ruta).

**Acceptance Scenarios**:

1. **Given** una propuesta pendiente de categoría `fuel` o `rest_area` sin consenso del 75% ni voto del Líder, **When** expira la ventana de 10 segundos, **Then** la propuesta pasa a estado final de aprobada por expiración, se añade la parada a la ruta del grupo y se notifica a todos los dispositivos.
2. **Given** una propuesta pendiente de categoría `restaurant`, `lodging` o `tourism` sin consenso del 75% ni voto del Líder, **When** expira la ventana de 10 segundos, **Then** la propuesta pasa a estado final de rechazada por expiración, la ruta permanece sin cambios y se notifica a todos los dispositivos.
3. **Given** una propuesta de `fuel` donde el Líder está desconectado durante toda la ventana, **When** transcurren los 10 segundos, **Then** la parada se aprueba automáticamente por expiración sin requerir intervención del Líder.

---

### User Story 5 - Actualizar la ruta del grupo de forma atómica y notificar errores (Priority: P2)

Como miembro del grupo, quiero que toda parada aprobada (por consenso, arbitraje del Líder o expiración segura) se inserte una sola vez en la ruta compartida del grupo y se sincronice en todos los dispositivos; y si el recálculo de la ruta falla, quiero recibir un aviso claro manteniendo la ruta actual con opción a reintentar.

**Why this priority**: Garantiza que todos los pilotos sigan exactamente la misma ruta sin paradas duplicadas ni estados divergentes entre teléfonos.

**Independent Test**: Puede probarse aprobando una propuesta con múltiples votos simultáneos al final de la ventana y comprobando que solo aparece una parada nueva en la ruta compartida; además, simulando un fallo de recálculo de ruta y comprobando que se mantiene la ruta previa y se muestra el aviso esperado.

**Acceptance Scenarios**:

1. **Given** una propuesta que pasa a estado aprobado (normal o por expiración), **When** el servidor consolida el cierre, **Then** inserta la parada una única vez en la ruta del grupo en la misma operación atómica que cierra la propuesta y sincroniza el cambio con todos los miembros.
2. **Given** una parada recién aprobada cuyo recálculo de ruta falla por un error temporal, **When** no se puede obtener la nueva ruta, **Then** la propuesta permanece cerrada como aprobada con la parada persistida, el sistema mantiene intacto el trazado actual, informa al usuario con el mensaje *"No se pudo recalcular la ruta. Manteniendo ruta actual."* y permite reintentar solo el recálculo sin volver a votar.

---

### Edge Cases

- **Propuesta para otra parada durante votación activa:** Si ya existe una propuesta pendiente en la ruta activa y llega una propuesta para una parada distinta, el sistema la rechaza temporalmente sin alterar la votación en curso hasta que esta cierre.
- **Votos simultáneos al límite de tiempo (segundo 9.9):** Si varios conductores envían su voto justo cuando se cumple la expiración de 10 segundos, el sistema resuelve la propuesta en un único estado final, sin emitir dos cierres distintos ni insertar la parada por duplicado.
- **Cambio de voto antes del cierre:** Un conductor que votó previamente mientras la propuesta sigue pendiente y reenvía un voto distinto antes del cierre actualiza su único voto registrado (prevalece el último recibido antes de cerrarse la propuesta) y se reevalúa el quórum.
- **Grupo con 1 solo conductor activo:** Ese conductor constituye el 100% del denominador; al votar `sí` se aprueba inmediatamente y al votar `no` se rechaza inmediatamente.
- **Grupo sin conductores activos elegibles:** No se debe dividir por cero; si no existen conductores activos con plaza ocupada y no-copilotos, no se puede alcanzar quórum y no se permite crear una votación sin votantes válidos.
- **Rechazo de propuesta por el Copiloto:** El Copiloto puede iniciar propuestas de parada sin restricciones adicionales (salvo el límite de frecuencia común), pero cualquier intento de votar suyo es rechazado sin afectar al resultado.
- **Cambio de miembros durante la votación:** Si un conductor se une, reclama plaza o sale del grupo mientras la ventana de 10 segundos está abierta, el denominador del quórum se mantiene fijado al valor registrado al crearse la propuesta.
- **Miembro desconectado durante toda la votación:** Si el Líder o un conductor pierde cobertura durante los 10 segundos, la votación no queda bloqueada y se cierra según las reglas de quórum o expiración por categoría.
- **Datos de parada inválidos o incompletos:** Si una propuesta llega con coordenadas fuera de rango, categoría desconocida o identificador de ruta/grupo inválido, se rechaza con error de validación sin abrir votación.
- **Consenso alcanzado antes de que el Líder vote:** Si el grupo alcanza el 75% a favor o en contra antes de los 10 segundos, la propuesta se cierra de inmediato y el voto posterior del Líder recibe aviso de propuesta ya cerrada.
- **Cierre atómico con estado terminal:** Ninguna transición posterior puede sacar una propuesta de un estado final (`approved`, `rejected`, `expired_approved`, `expired_rejected`).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: El sistema MUST permitir que cualquier miembro autenticado con plaza ocupada del grupo (incluyendo copilotos) cree una propuesta de parada asociada a la ruta activa, indicando grupo, ruta, categoría, identificador de POI, coordenadas, etiqueta, punto kilométrico de salida y estimación de desvío en distancia y tiempo.
- **FR-002**: El sistema MUST garantizar la deduplicación e idempotencia de propuestas de parada mediante clave de idempotencia del cliente y bloqueando cualquier nueva propuesta para la misma combinación de ruta y parada durante 60 segundos desde la creación de la anterior (incluso si ya se cerró, como enfriamiento contra repropuestas inmediatas); además, solo MUST permitirse una votación pendiente a la vez por ruta, rechazando temporalmente propuestas para paradas distintas hasta que cierre la votación activa.
- **FR-003**: El sistema MUST limitar la creación de propuestas de parada a un máximo de 3 por minuto por usuario, rechazando los excesos con una respuesta de límite de frecuencia sin afectar a propuestas válidas existentes.
- **FR-004**: El sistema MUST abrir una ventana de votación de 10 segundos desde el momento en que se crea una propuesta pendiente y notificar al resto de los miembros del grupo en tiempo real.
- **FR-005**: El sistema MUST permitir votar (`sí` o `no`) únicamente a conductores autenticados, con plaza ocupada, activos en la ruta y que no tengan rol de copiloto. Los intentos de voto por parte de un copiloto MUST rechazarse explícitamente sin alterar el recuento.
- **FR-006**: El sistema MUST calcular el denominador del quórum de votación (75%) exclusivamente con los conductores activos que tienen plaza ocupada y no son copilotos, excluyendo plazas sin ocupar y copilotos. Este denominador MUST fijarse como una instantánea en el momento de crear la propuesta y mantenerse estable durante toda la ventana de 10 segundos.
- **FR-007**: El sistema MUST registrar como máximo un voto por conductor y propuesta; los reintentos o reenvíos de voto mientras la propuesta está pendiente MUST actualizar o mantener ese único registro de forma idempotente sin duplicar el conteo.
- **FR-008**: El sistema MUST evaluar y resolver cada propuesta de manera atómica exclusivamente en el servidor (nunca en el dispositivo del usuario), garantizando que una propuesta pase una sola vez de estado pendiente (`pending`) a uno de los cuatro estados finales: `approved`, `rejected`, `expired_approved` o `expired_rejected`.
- **FR-009**: El sistema MUST hacer prevalecer el consenso del grupo cuando al menos el 75% de los conductores elegibles votan en el mismo sentido (`sí` o `no`), incluso si el Líder votó en sentido contrario.
- **FR-010**: Cuando no exista consenso de al menos el 75%, el sistema MUST aplicar el voto del Líder como decisión arbitral; si el Líder emite su voto antes de los 10 segundos y aún es matemáticamente posible alcanzar el 75%, el voto se registra sin cerrar anticipadamente la votación para permitir que el resto del grupo pueda alcanzar consenso.
- **FR-011**: Si la ventana de 10 segundos expira sin consenso del 75% ni voto del Líder, el sistema MUST cerrar la propuesta como `expired_approved` para las categorías de seguridad (`fuel`, `rest_area`) y como `expired_rejected` para las categorías restantes (`restaurant`, `lodging`, `tourism`).
- **FR-012**: El sistema MUST rechazar cualquier voto recibido cuando la propuesta ya se encuentre en un estado final, devolviendo un error de conflicto sin modificar el resultado ni la ruta.
- **FR-013**: Cuando una propuesta termine en `approved` o `expired_approved`, el sistema MUST insertar la parada de forma única y atómica en la ruta compartida del grupo junto con el cierre de la propuesta, ordenada de forma ascendente según su punto de salida a lo largo de la ruta (expresado en kilómetros en UX y almacenado canónicamente en metros como `exit_s_m`) y siempre antes del destino final, y notificar el cambio a todos los dispositivos del grupo.
- **FR-014**: Si falla el recálculo de la ruta tras aprobarse una parada, el sistema MUST mantener cerrada la propuesta como aprobada con la parada ya persistida en la ruta compartida, conservar intacto el trazado vigente sin cambios, mostrar el aviso *"No se pudo recalcular la ruta. Manteniendo ruta actual."* y permitir reintentar únicamente el recálculo sin volver a votar.
- **FR-015**: El sistema MUST restringir el acceso a las propuestas, votos y actualizaciones de ruta únicamente a miembros autorizados del grupo correspondiente.
- **FR-016**: El sistema MUST rechazar entradas inválidas (categorías no soportadas, coordenadas inválidas, identificadores mal formados o valores de desvío negativos) con mensajes de error claros y estructurados.

### Key Entities *(include if feature involves data)*

- **Propuesta de parada (`StopProposal`)**: Representa una solicitud para añadir una parada a la ruta activa del grupo. Incluye referencias al grupo, ruta y usuario proponente; categoría (`fuel`, `rest_area`, `restaurant`, `lodging`, `tourism`); identificador y etiqueta del POI; coordenadas; punto kilométrico de salida; desvío estimado en distancia y tiempo; clave de idempotencia; instantánea del total de votantes elegibles al abrir la votación; estado (`pending`, `approved`, `rejected`, `expired_approved`, `expired_rejected`); y marcas de creación, expiración y cierre.
- **Voto de parada (`StopVote`)**: Representa la decisión única (`yes` o `no`) de un conductor elegible sobre una propuesta concreta. Mantiene relación única por combinación de propuesta y miembro votante, junto con la marca temporal de registro o actualización.
- **Miembro elegible del grupo**: Miembro del grupo cuyo rol determina su participación en el consenso: plaza ocupada (`claimed`), indicador de copiloto, rol de Líder y estado de actividad en ruta.
- **Parada en ruta (`Waypoint`)**: Punto de parada confirmado dentro de la ruta compartida del grupo, añadido únicamente cuando una propuesta concluye en `approved` o `expired_approved`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: El 100% de las solicitudes duplicadas de propuesta de parada (misma clave de idempotencia o misma parada en la misma ruta dentro de 60 segundos) producen exactamente 1 única propuesta pendiente en el sistema.
- **SC-002**: El 100% de los intentos de voto realizados por copilotos o sobre propuestas ya cerradas son rechazados sin alterar el recuento ni el resultado final.
- **SC-003**: En escenarios con votos concurrentes en los últimos milisegundos de la ventana de 10 segundos, el 100% de las propuestas terminan en un único estado final coherente y las paradas aprobadas se insertan como máximo 1 vez en la ruta del grupo.
- **SC-004**: El 100% de las votaciones donde al menos el 75% de los conductores elegibles coinciden en el sentido del voto cierran respetando dicho consenso, con independencia del sentido del voto del Líder.
- **SC-005**: El 100% de las votaciones expiradas sin consenso ni voto del Líder se resuelven correctamente según categoría (`fuel`/`rest_area` aprobadas por expiración; `restaurant`/`lodging`/`tourism` rechazadas por expiración).
- **SC-006**: Los miembros del grupo reciben las actualizaciones de nuevas propuestas, votos y cierre de votación en menos de 2 segundos en condiciones normales de conectividad móvil.
- **SC-007**: El 100% de los fallos de recálculo de ruta tras aprobar una parada conservan intacta la ruta vigente y presentan el aviso de mantenimiento de ruta actual con opción de reintento.

## Assumptions

- Los grupos activos tienen exactamente un Líder definido y al menos un conductor activo con plaza ocupada (dependencia de gestión de grupos y roles ya especificada en `FEAT-003`).
- El reloj del servidor es la única fuente de verdad temporal para la ventana de 10 segundos y la deduplicación de 60 segundos, evitando desajustes por relojes de dispositivo.
- El cálculo de la clave de idempotencia sigue la convención canónica del contrato de la aplicación (clave única UUID enviada por el cliente por intento de propuesta); cualquier alineación de nombre de columna interna se definirá en planificación técnica.
- El mecanismo técnico exacto para disparar la evaluación al cumplirse los 10 segundos en servidor se definirá en `/speckit-plan`.
- La presentación visual del widget de votación, la escucha automática de 8 segundos y los comandos de voz (`VOTE_YES` / `VOTE_NO`) pertenecen a la especificación de voz y widgets (`FEAT-009`) y consumen los eventos generados por esta funcionalidad.
- La identidad de los miembros, la validación de categorías de POI y la ruta activa provienen de las funcionalidades previas (`FEAT-001`, `FEAT-003`, `FEAT-004`, `FEAT-007`).
- Se mantiene fuera de alcance de v1 cualquier cálculo o cierre de quórum en el dispositivo cliente, así como otorgar derecho a voto a copilotos o plazas sin ocupar.
