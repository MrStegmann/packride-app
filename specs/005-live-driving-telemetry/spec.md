# Feature Specification: Conducción en Vivo, Mapa 3D y Telemetría

**Feature Branch**: `005-live-driving-telemetry`

**Created**: 2026-12-30

**Status**: Draft

**Input**: User description: "@[docs/features/05-conduccion-en-vivo-mapa-3d-y-telemetria-feature.md]"

## Clarifications

### Session 2026-12-30

- Q: Cuando el Líder circula por detrás del usuario sobre la ruta (`s_lider <= s_usuario`), ¿debe ocultarse igual que el resto por *culling* trasero o mantenerse visible en el mapa? (FR-010) → A: Option A — Ocultar también al Líder si va detrás del usuario (`s_lider <= s_usuario`), aplicando el *culling* trasero sin excepciones.
- Q: En el modo *Dead Reckoning* para un compañero que va por delante y deja de emitir telemetría, ¿cuánto tiempo sin paquetes debe pasar para activar *"Posición estimada (Sin señal)"* y durante cuánto tiempo máximo debe seguir proyectándose su avance? (FR-014) → A: Option A — Activar tras `15 s` sin paquetes y detener la proyección a los `120 s` (manteniendo el marcador congelado con etiqueta *"Sin señal"* hasta reconexión).
- Q: En la alerta periférica de rezagado (distancia `> 2 km` o detenido `> 2 min`), ¿respecto a qué referencia debe calcularse la distancia y qué integrantes deben quedar excluidos del cálculo? (FR-012) → A: Option A — Medir la distancia del último conductor visible respecto al Líder (`s_lider - s_ultimo`), excluyendo copilotos (`is_copilot`) y miembros ocultos (`is_hidden_on_map`).
- Q: En el indicador discreto de velocidad frente al límite de la vía (`maxspeed`), ¿debe haber un único umbral de aviso en ámbar o dos niveles progresivos (ámbar y rojo)? (FR-013) → A: Option A — Un único estado de aviso (ámbar) cuando la velocidad suavizada supere `maxspeed + 5 km/h`.
- Q: Cuando un compañero se encuentra desviado de la ruta (`is_off_route = true`), ¿cómo debe tratarse en el renderizado del mapa y en el *culling* trasero? (FR-010) → A: Option A — Si `is_hidden_on_map = true`, se oculta del mapa; si sigue visible con `is_off_route = true`, se muestra en su posición GPS real sin aplicarle *culling* trasero por `s`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Vista de Mapa en Modo Conducción 3D y Orientación en Marcha (Priority: P1)

Como conductor en un grupo con viaje iniciado, quiero ver un mapa 3D orientado en el sentido de mi marcha con mi posición situada en el tercio inferior, zoom automático según velocidad, un botón para recentrar si muevo la cámara y un indicador discreto de mi velocidad frente al límite de la vía, para conducir con lectura rápida, fluida y sin distracciones.

**Why this priority**: Es la pantalla principal de uso durante todo el viaje en moto; una orientación clara, fluida y sin elementos que tapen la visión hacia delante es esencial para la seguridad vial y la usabilidad.

**Independent Test**: Se puede probar iniciando un viaje en un grupo con ruta activa, simulando un desplazamiento a distintas velocidades (ciudad y autopista), desplazando manualmente la cámara para verificar el retorno automático a los 10 s o al pulsar *Recentrar*, y superando en más de `5 km/h` el límite de la vía para comprobar la alerta visual discreta.

**Acceptance Scenarios**:

1. **Given** un viaje en curso con ruta activa y permiso de ubicación concedido, **When** el conductor abre la vista de conducción, **Then** el mapa se muestra en perspectiva 3D (inclinación entre `45°` y `55°`) orientada en el sentido de la marcha, situando la propia posición en el tercio inferior y ajustando el nivel de zoom automáticamente según la velocidad.
2. **Given** un conductor siguiendo el mapa en modo automático, **When** desplaza o gira la cámara manualmente, **Then** aparece el control *"Recentrar"* y, si no hay nuevas interacciones durante `10 s` (o cuando el usuario lo pulsa), la cámara regresa suavemente al seguimiento centrado en sentido de marcha.
3. **Given** un conductor en movimiento en una vía con límite de velocidad conocido o de respaldo legal, **When** su velocidad suavizada supera en más de `5 km/h` dicho límite, **Then** el indicador de velocidad cambia de forma discreta a un único estado de aviso en ámbar sin bloquear la vista del mapa.
4. **Given** un conductor recibiendo actualizaciones de ubicación de alta frecuencia de varios compañeros, **When** el mapa se actualiza, **Then** la interfaz mantiene fluidez visual constante sin bloqueos ni parpadeos de pantalla.

---

### User Story 2 - Sincronización Efímera y Privada de Telemetría Grupal (Priority: P1)

Como integrante activo de un grupo en marcha, quiero compartir mi posición, rumbo, velocidad, progreso en la ruta, estado de conducción y autonomía estimada en tiempo real únicamente con los miembros de mi grupo, sin almacenar trazas GPS punto a punto en la base de datos y descartando paquetes antiguos o duplicados fuera de orden, para mantener una visión fiel, privada y de coste operativo cero.

**Why this priority**: Garantiza tanto la privacidad y seguridad del grupo (nadie externo puede ver ubicaciones) como la sostenibilidad económica de la plataforma (cero escrituras persistentes por paquetes GPS) y la coherencia visual (sin marcadores que salten hacia atrás).

**Independent Test**: Se puede probar con dos miembros activos en el mismo grupo y un usuario externo no miembro: verificar que el externo recibe denegación de acceso al canal del grupo, que los miembros válidos intercambian paquetes en vivo sin generar registros nuevos en la base de datos persistente, y que al inyectar un paquete con secuencia igual o inferior a la última procesada para un miembro se descarta sin retroceder su marcador.

**Acceptance Scenarios**:

1. **Given** un grupo en conducción emitiendo telemetría en vivo, **When** un usuario que no pertenece al grupo intenta suscribirse al canal de telemetría del grupo, **Then** el sistema deniega el acceso.
2. **Given** miembros activos de un mismo grupo emitiendo telemetría en vivo, **When** el sistema procesa e intercambia sus posiciones, **Then** todos los miembros autorizados reciben las actualizaciones en tiempo real y no se registra ninguna escritura persistente de puntos GPS en la base de datos.
3. **Given** un cliente que ya ha procesado un paquete con número de secuencia `N` de un compañero, **When** recibe un paquete del mismo compañero con secuencia menor o igual a `N`, **Then** el paquete se descarta y el marcador del compañero no retrocede en el mapa.
4. **Given** la emisión y registro de eventos de diagnóstico durante la conducción, **When** se generan logs operativos, **Then** no se registran coordenadas GPS exactas vinculadas a identificadores de usuario o correo electrónico.

---

### User Story 3 - Visibilidad de Compañeros, *Culling* Trasero y Alerta de Rezagados (Priority: P1)

Como conductor en grupo, quiero ver en el mapa únicamente a los compañeros que van por delante de mí sobre la ruta, con mi propia posición siempre visible y sin ser tapada, el Líder claramente distinguido, colores diferenciados de una paleta fija y un aviso periférico si el último compañero se queda rezagado, para concentrarme en el tramo que tengo delante sin perder control sobre la cohesión del grupo.

**Why this priority**: Evita la saturación visual en el mapa cuando se rueda en grupo y garantiza que el conductor siempre vea su propia ubicación, al Líder y si alguien se ha quedado atrás o detenido.

**Independent Test**: Se puede probar situando sobre la misma polilínea al usuario actual, a un Líder y a compañeros delante y detrás de su progreso lineal, comprobando que los compañeros traseros no se dibujan, que la propia posición tiene opacidad `100%` y prioridad superior, que el Líder muestra su halo/corona, que el resto usa opacidad configurable (por defecto `75%`) y que se muestra la pastilla periférica de rezagado cuando el último integrante queda a más de `2 km` o detenido más de `2 min`.

**Acceptance Scenarios**:

1. **Given** un grupo en ruta donde algunos compañeros (incluido, llegado el caso, el Líder) tienen un progreso lineal mayor que el usuario y otros menor o igual, **When** el mapa renderiza los marcadores del grupo, **Then** únicamente se muestran los compañeros que van por delante del usuario (`progreso_integrante > progreso_usuario`), sin excepciones.
2. **Given** varios marcadores cercanos en la vista de conducción, **When** se superponen visualmente, **Then** se respeta estrictamente el orden de prioridad: 1) propia posición al `100%` de opacidad (nunca tapada), 2) Líder con distintivo visual (corona/halo), y 3) resto de compañeros con opacidad configurable (por defecto `75%`).
3. **Given** la representación visual de los vehículos en el mapa, **When** se dibuja cualquier integrante del grupo, **Then** se utiliza iconografía fija de motocicleta con un color asignado exclusivamente dentro de la paleta cerrada de 9 colores definida para el grupo.
4. **Given** un último integrante del grupo que queda a más de `2 km` por detrás o detenido durante más de `2 min` (o los umbrales configurados para el grupo), **When** el mapa actualiza el estado del grupo, **Then** se muestra un indicador periférico de rezagado para alertar sin obstruir el centro del mapa.

---

### User Story 4 - Detección de Conducción, Muestreo Adaptativo y Continuidad sin Señal (*Dead Reckoning*) (Priority: P1)

Como conductor en carretera, quiero que la aplicación detecte con estabilidad si estoy en marcha (sin falsos cambios en semáforos o túneles), adapte la frecuencia de muestreo GPS para ahorrar batería y estime la posición de los compañeros que pierdan cobertura móvil hasta que vuelvan a conectarse, para mantener la seguridad y la continuidad de la ruta incluso en zonas sin señal.

**Why this priority**: En rutas de montaña y túneles la pérdida de señal móvil o GPS es habitual; sin histéresis de estado ni estimación de posición, las protecciones viales se desactivarían erróneamente y los marcadores desaparecerían o saltarían bruscamente.

**Independent Test**: Se puede probar simulando secuencias de velocidad para validar la activación (`> 15 km/h` por `> 5 s`), la liberación (`< 5 km/h` por `> 10 s`), la pérdida de GPS dentro de un túnel (manteniendo el estado de conducción), los intervalos de muestreo (`2 s`, `5 s`, `30 s`) y la desconexión/reconexión de un compañero delante para comprobar el modo *"Posición estimada (Sin señal)"* y la transición suave al volver.

**Acceptance Scenarios**:

1. **Given** un usuario detenido (`IS_DRIVING = false`), **When** su velocidad GPS supera `15 km/h` de forma sostenida durante más de `5 s`, **Then** el estado pasa a conducción activa (`IS_DRIVING = true`).
2. **Given** un usuario en conducción activa (`IS_DRIVING = true`), **When** su velocidad cae por debajo de `5 km/h` de forma sostenida durante más de `10 s`, **Then** el estado vuelve a detenido (`IS_DRIVING = false`).
3. **Given** un usuario en conducción activa (`IS_DRIVING = true`), **When** pierde señal GPS temporalmente (por ejemplo, al entrar en un túnel), **Then** el estado `IS_DRIVING` permanece activo hasta recuperar una lectura válida que cumpla la condición de parada (`< 5 km/h` durante más de `10 s`).
4. **Given** un dispositivo siguiendo la ubicación del usuario durante el viaje, **When** circula por ciudad/cruces, por autopista (`> 80 km/h`) o permanece detenido, **Then** el sistema ajusta automáticamente el intervalo de muestreo a `2 s`, `5 s` y `30 s` respectivamente.
5. **Given** un compañero que va por delante y deja de emitir telemetría por pérdida de cobertura móvil, **When** se supera la ventana sin paquetes en vivo, **Then** su posición se estima proyectando su avance sobre la polilínea activa con aspecto semitransparente y la etiqueta *"Posición estimada (Sin señal)"*, y al recuperar la señal se interpola suavemente hacia su posición real sin saltos bruscos.

---

### User Story 5 - Navegación en Segundo Plano al Lobby y Degradación Segura sin Permiso GPS (Priority: P2)

Como conductor o pasajero, quiero poder volver al Lobby sin que se detenga el seguimiento GPS ni el audio del viaje, y si revoco accidentalmente el permiso de ubicación quiero que la aplicación no se cierre inesperadamente y me indique cómo reactivarlo, para mantener el viaje continuo y una recuperación sencilla.

**Why this priority**: Los usuarios necesitan consultar el Lobby o gestionar el grupo durante paradas sin interrumpir el viaje, y el sistema debe tolerar cambios de permisos del sistema operativo sin fallos críticos.

**Independent Test**: Se puede probar navegando desde la vista de conducción al Lobby y verificando que el seguimiento GPS y la emisión de telemetría continúan activos hasta finalizar el viaje explícitamente; y revocando el permiso de ubicación para comprobar que la pantalla no falla y muestra el banner con acceso directo a los ajustes del dispositivo.

**Acceptance Scenarios**:

1. **Given** un viaje en curso desde la vista de conducción, **When** el usuario pulsa *Volver al Lobby* o navega hacia atrás hacia el Lobby, **Then** el viaje no finaliza y tanto el seguimiento GPS como el audio en segundo plano continúan activos hasta que el Líder finalice explícitamente el viaje.
2. **Given** un usuario con un viaje activo cuyo permiso de ubicación ha sido revocado en el dispositivo, **When** abre o permanece en la vista de conducción, **Then** la aplicación no se cierra inesperadamente, mantiene el mapa visible en modo planificación y muestra un banner no bloqueante con una acción *"Abrir Ajustes"* para restaurar el permiso.

---

### Edge Cases

- **Velocidad superior al límite vial:** Si la velocidad GNSS suavizada excede `maxspeed + 5 km/h`, el indicador de velocidad cambia a un único estado de aviso discreto en ámbar; si no existe dato `maxspeed` en la vía, se aplica el límite legal de respaldo según tipo de vía en España.
- **Pérdida de GPS en marcha (túnel):** Si la señal GNSS se interrumpe mientras `IS_DRIVING = true`, el sistema conserva `IS_DRIVING = true` y no desbloquea acciones restringidas a parado.
- **Paquetes fuera de orden o duplicados tras reconexión:** Si llegan paquetes tardíos con `seq <= last_seq` del mismo miembro, se descartan silenciosamente para evitar retrocesos visuales.
- **Recuperación tras *Dead Reckoning*:** Al recibir de nuevo paquetes reales después de un periodo en modo estimado, la posición del marcador debe transicionar suavemente desde la ubicación estimada a la real en lugar de teletransportarse.
- **Navegación atrás al Lobby:** Volver al Lobby no cierra el viaje ni interrumpe la telemetría ni el audio en segundo plano.
- **Permiso GPS revocado o denegado:** Sin permisos de ubicación, la app no colapsa; conserva el mapa legible en modo planificación y ofrece acceso directo a ajustes mediante un banner no bloqueante.
- **Múltiples marcadores superpuestos en el mismo punto:** La propia posición del usuario permanece siempre por encima (`100%` opacidad) y nunca queda oculta por otro marcador, incluido el del Líder.
- **Compañero desviado (`is_off_route = true`) u oculto (`is_hidden_on_map = true`):** Si un integrante tiene `is_hidden_on_map = true`, no se renderiza en el mapa. Si permanece visible con `is_off_route = true`, se muestra en su posición GPS real sin aplicarle *culling* trasero por `s`.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: El sistema DEBE ejecutar un servicio de ubicación en primer plano (*foreground*) durante todo el viaje activo con muestreo adaptativo: cada `2 s` en ciudad/cruces, cada `5 s` en autopista (`> 80 km/h`) y cada `30 s` cuando el usuario está detenido.
- **FR-002**: El sistema DEBE calcular y mantener el estado `IS_DRIVING` con histéresis: activarse (`true`) únicamente cuando la velocidad GPS sea superior a `15 km/h` durante más de `5 s`, y liberarse (`false`) únicamente cuando sea inferior a `5 km/h` durante más de `10 s`.
- **FR-003**: Ante una pérdida temporal de señal GPS mientras `IS_DRIVING` es `true`, el sistema DEBE mantener `IS_DRIVING = true` hasta recuperar una lectura válida que cumpla la condición de parada (`< 5 km/h` durante más de `10 s`).
- **FR-004**: La vista de conducción DEBE presentar una cámara 3D orientada en el sentido de la marcha (*heading-up*, inclinación entre `45°` y `55°`), ubicar la propia posición del usuario en el tercio inferior de la pantalla y aplicar zoom automático en función de la velocidad.
- **FR-005**: Cuando el usuario interactúe manualmente con la cámara del mapa, el sistema DEBE mostrar un botón *"Recentrar"* y devolver automáticamente la cámara al seguimiento centrado en sentido de marcha tras `10 s` sin interacción adicional.
- **FR-006**: Las actualizaciones de posición y capas dinámicas en el mapa DEBEN aplicarse de forma desacoplada del ciclo de renderizado de la interfaz para mantener fluidez continua ante paquetes frecuentes.
- **FR-007**: La telemetría en vivo DEBE intercambiarse exclusivamente mediante un canal privado efímero por grupo (`group:{id}:telemetry`) accesible solo por miembros activos autorizados del grupo, sin realizar escrituras (`INSERT`) de paquetes GPS en la base de datos persistente.
- **FR-008**: Cada paquete de telemetría transmitido DEBE incluir identificador del miembro, entero monotónico de secuencia (`seq`), latitud, longitud, rumbo (`heading_deg`), velocidad (`speed_kmh`), progreso lineal sobre la ruta (`progress_s_m`), indicadores de conducción (`is_driving`), desvío (`is_off_route`), estimación (`is_estimated_dead_reckoning`), autonomía estimada (`estimated_range_km`) y marca de tiempo ISO-8601 UTC (`ts`).
- **FR-009**: El cliente receptor DEBE registrar el último número de secuencia procesado por miembro y descartar todo paquete entrante cuyo `seq` sea menor o igual al último procesado (`seq <= last_seq[member_id]`).
- **FR-010**: El sistema DEBE calcular la referenciación lineal de progreso (`s`) de cada integrante sobre la polilínea de la ruta activa y aplicar *culling* trasero sin excepciones (incluido el Líder) para renderizar en el mapa únicamente a los compañeros que van por delante del usuario (`s_integrante > s_usuario`). No obstante, si un integrante tiene `is_hidden_on_map = true`, DEBE ocultarse del mapa; si permanece visible con `is_off_route = true`, DEBE mostrarse en su posición GPS real sin aplicarle *culling* trasero por `s`.
- **FR-011**: El mapa DEBE aplicar iconografía fija de motocicleta con colores restringidos a la paleta cerrada de 9 colores definida para PackRide, respetando la jerarquía visual: 1) propia posición al `100%` de opacidad (nunca tapada), 2) Líder con distintivo visual de corona/halo, y 3) resto de integrantes con opacidad configurable (por defecto `75%`).
- **FR-012**: El sistema DEBE mostrar un indicador periférico de rezagado cuando el último conductor activo y visible (excluyendo copilotos con `is_copilot = true` y miembros ocultos con `is_hidden_on_map = true`) se encuentre a más de `2 km` por detrás del Líder (`s_lider - s_ultimo > 2 km`), o cuando cualquier conductor activo y visible (excluyendo `is_copilot = true` y `is_hidden_on_map = true`) permanezca detenido durante más de `2 min` (priorizando el miembro detenido en caso de alerta simultánea; valores configurables mediante las preferencias del grupo).
- **FR-013**: La vista de conducción DEBE mostrar el límite de velocidad de la vía (metadato `maxspeed` disponible o límite legal de respaldo) frente a la velocidad GNSS suavizada del usuario, destacando el indicador en un único estado de aviso discreto en ámbar cuando supere el límite en más de `5 km/h`.
- **FR-014**: Cuando un compañero que va por delante deje de enviar telemetría en vivo durante `15 s` por pérdida de señal, el sistema DEBE activar el modo *Dead Reckoning*: proyectar su avance sobre la polilínea activa usando la velocidad media del grupo o una velocidad de referencia, representarlo semitransparente con la etiqueta *"Posición estimada (Sin señal)"* durante un máximo de `120 s` (tras lo cual la proyección se detiene y el marcador permanece congelado como *"Sin señal"*), e interpolar suavemente su posición al recuperar señal.
- **FR-015**: La acción *Volver al Lobby* (o navegación atrás desde la vista de conducción) DEBE regresar al Lobby sin finalizar el viaje ni detener el seguimiento GPS ni el audio en segundo plano; el viaje solo finaliza por acción explícita del Líder.
- **FR-016**: Si el permiso de ubicación GPS está revocado o denegado, el sistema DEBE evitar cierres inesperados, mantener el mapa visible en modo planificación y mostrar un banner no bloqueante con un botón *"Abrir Ajustes"* que dirija a la configuración del sistema operativo.
- **FR-017**: Queda prohibido registrar en logs operativos coordenadas GPS exactas vinculadas a un identificador de usuario o correo electrónico.

### Key Entities *(include if feature involves data)*

- **Paquete de Telemetría (`TelemetryFrame`)**: Mensaje efímero emitido por un integrante durante la conducción activa; contiene `member_id`, `seq` monotónico, posición (`lat`, `lng`), rumbo (`heading_deg`), velocidad (`speed_kmh`), progreso lineal sobre la ruta (`progress_s_m`), estado `is_driving`, indicador `is_off_route`, indicador `is_estimated_dead_reckoning`, autonomía estimada (`estimated_range_km`) y marca temporal UTC (`ts`). No se persiste en base de datos.
- **Estado de Seguimiento de Miembro en Vivo**: Estado volátil en cliente por cada integrante del grupo, compuesto por último `seq` procesado, última posición recibida o estimada, progreso `s`, estado de conectividad (en línea / estimado sin señal) y tiempo acumulado detenido.
- **Preferencias de Visualización y Alertas del Grupo (`GroupSettings`)**: Configuración compartida del grupo que define los umbrales de rezagado (distancia y tiempo detenido) y la opacidad de los marcadores no líderes.
- **Paleta de Colores de Marcadores**: Conjunto cerrado de 9 colores hexadecimales asignables a los marcadores de motocicleta de los integrantes del grupo.
- **Ruta Activa del Grupo**: Polilínea de referencia vigente sobre la que se proyecta el progreso lineal `s`, el *culling* trasero y la estimación de *Dead Reckoning*.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: El `100%` de los intentos de suscripción al canal privado de telemetría por usuarios ajenos al grupo son denegados, y un viaje activo genera exactamente `0` escrituras persistentes en base de datos por paquetes de telemetría GPS.
- **SC-002**: El `100%` de los paquetes de telemetría recibidos con secuencia duplicada o anterior (`seq <= last_seq`) son descartados sin producir retrocesos visuales en el marcador del integrante.
- **SC-003**: El `100%` de los compañeros en ruta situados detrás del usuario sobre la polilínea activa (incluido el Líder si `s_lider <= s_usuario`) quedan ocultos por *culling* trasero, los integrantes con `is_hidden_on_map = true` no se renderizan, los visibles con `is_off_route = true` permanecen visibles en su posición GPS real, y la propia posición del usuario permanece visible al `100%` de opacidad sin quedar oculta por otros marcadores en ningún escenario de superposición.
- **SC-004**: El estado de conducción (`IS_DRIVING`) se mantiene `true` en el `100%` de las pérdidas temporales de señal GPS en marcha y respeta los tiempos de histéresis (`> 5 s` para activar por encima de `15 km/h` y `> 10 s` para liberar por debajo de `5 km/h`).
- **SC-005**: La vista de conducción mantiene una experiencia visual fluida (objetivo `60 FPS`) sin degradación perceptible por re-renderizados innecesarios durante la recepción continua de paquetes de telemetría.
- **SC-006**: Cuando el usuario desplaza manualmente la cámara del mapa, el retorno automático al modo de seguimiento centrado se ejecuta en `10 s` sin interacción (o de forma inmediata al pulsar *"Recentrar"*).
- **SC-007**: Los compañeros sin cobertura por delante pasan tras `15 s` sin paquetes a estado estimado semitransparente (*"Posición estimada (Sin señal)"*), detienen su proyección a los `120 s` si no reconectan y se interpolan suavemente al recuperar señal sin saltos instantáneos.
- **SC-008**: La revocación del permiso GPS produce `0` cierres inesperados de la aplicación y siempre presenta el acceso directo *"Abrir Ajustes"* manteniendo el mapa accesible en modo planificación.

## Assumptions

- **Dependencias previas disponibles:** El monorepo, los contratos compartidos (`@packride/shared-types`), la librería geométrica (`@packride/geo-core`), la gestión de grupos/colores/ajustes (`FEAT-003`) y la ruta activa con descarga offline del corredor `± 2 km` (`FEAT-004`) ya están definidos y disponibles para esta funcionalidad.
- **Autonomía estimada opcional/externa:** El campo `estimated_range_km` incluido en el paquete de telemetría es suministrado por la funcionalidad de vehículos y autonomía (`FEAT-006`) cuando esté disponible; en ausencia de dato, puede enviarse como valor nulo o por defecto sin bloquear la telemetría.
- **Ventana y fórmula de *Dead Reckoning*:** La ventana de activación (`15 s` sin paquetes) y el tope de proyección (`120 s`) quedan fijados en FR-014; la fórmula concreta de `v_ref` a partir de la velocidad media del grupo se detallará en `/speckit-plan`.
- **Tabla de velocidades legales de respaldo en España:** Cuando la vía carezca de metadato `maxspeed`, se aplicará una tabla estática de límites legales por tipo de vía en España que se detallará en `/speckit-plan`.
- **Origen de `maxspeed` / `roadClass`:** Cuando la ruta activa o el corredor offline (`FEAT-004`) exponga metadatos de segmento (`maxspeed`, `roadClass`), `LocationService` utilizará el valor del tramo más cercano a `progress_s_m`. Si no existe metadato de tramo en v1, aplicará el respaldo seguro `getSpeedLimitFallbackKmh("unknown")` (`90 km/h`).
- **Suavizado GNSS y *offset* anti-solapamiento:** El filtro ligero de suavizado de velocidad/rumbo y el criterio exacto de *offset* visual para evitar solapamientos sobre el marcador propio se calibrarán en `/speckit-plan` y pruebas físicas en dispositivo.
- **Alcance excluido en v1:** Múltiples iconos de vehículos, avatares 3D, fotografías en el mapa y soporte para Apple CarPlay / Android Auto quedan explícitamente fuera del alcance de esta versión.
