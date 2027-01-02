# Feature Specification: POIs, Próxima Parada Más Cercana Anti-Desvío y Recordatorios

**Feature Branch**: `007-pois-top3-reminders`

**Created**: 2027-01-01

**Status**: Draft

**Input**: User description: "@[docs/features/07-pois-top3-anti-desvio-y-recordatorios-feature.md]"

## Clarifications

### Session 2027-01-01

- Q: ¿Cómo deben mostrarse los candidatos en el widget de paradas en conducción? (FR-004, actualización 2027-01-02) → A: Se elimina el modelo *Top 3* y las disposiciones `separated` / `unified` para ahorrar recursos y mejorar el rendimiento. Cada tipo activo muestra **únicamente la parada más cercana** con **distancia determinista desde el conductor** (sin métricas comparativas) y botón de añadir parada: próxima gasolinera (`fuel`), próximo restaurante (`restaurant`) y próxima zona de descanso (sin prioridad sobre paradas específicas; su botón independiente solo se activa cuando la parada es puramente de descanso). Si una zona de descanso coincide o está próxima a otra parada (ej. gasolinera o restaurante), o si gasolinera y restaurante están cerca entre sí, se unifican en **un único botón con todos sus iconos juntos**. Para gasolineras, al alcanzar **`<= 5.0 km`** o **`<= 4 min` de ETA** respecto a la gasolinera mostrada (histéresis de ocultación `> 5.5 km`, pre-calentamiento de matriz `<= 6.0 km`), se añade un **segundo botón** con la siguiente gasolinera más cercana mostrando siempre su **distancia absoluta desde el conductor** (y resaltado ámbar opcional si supera la autonomía restante).
- Q: ¿Qué debe ocurrir con el ciclo del recordatorio cuando el usuario pulsa **No** y cuándo se reinicia a `0` el contador de posposiciones (`Posponer`)? (FR-014) → A: **No** descarta el aviso actual y reinicia el ciclo completo (`stop_frequency_km` o siguiente cruce de umbral de autonomía); el contador de posposiciones se reinicia a `0` tras **Sí**, **No** o al completar una parada real.
- Q: ¿Qué criterio debe determinar si al pulsar **Posponer** el recordatorio se aplaza `+15 km` o `+15 min`? (FR-014) → A: Si el recordatorio se disparó por distancia o autonomía en km, **Posponer** aplaza `+15 km`; si se disparó por tiempo o el viaje lleva el criterio temporal activo, aplaza `+15 min`.
- Q: Ante un recordatorio activo durante la conducción, ¿deben aceptarse también respuestas por voz (`Sí`, `No`, `Posponer`) y qué ocurre si el conductor no responde? (FR-013) → A: Se aceptan **Sí**, **No** y **Posponer** tanto por voz offline como de forma táctil (paridad 1:1); si no hay respuesta en `30 s`, el aviso se oculta sin cambiar la ruta ni consumir una posposición.
- Q: Si coinciden el recordatorio de parada por distancia (`stop_frequency_km`) y el de autonomía de combustible, ¿cómo debe mostrarlos el sistema? (FR-012) → A: Se muestra un único aviso consolidado priorizando combustible (autonomía) sobre parada fija, con una sola acción **Sí / No / Posponer** y contador de posposiciones unificado.
- Q: ¿Cómo comprueba el sistema que se ha realizado una parada o repostado combustible? (FR-017) → A: Al aceptar una parada y encontrarse dentro del rango de una parada de repostaje (aunque la parada añadida no fuese de tipo `fuel`, siempre que se detecte que se está en una gasolinera), la app pregunta en aviso y en el Lobby «¿Has repostado?» con las opciones **Tanque lleno** o introducir manualmente los litros en un campo de texto, más un campo opcional para el precio total del repostaje.
- Q: Cuando el conductor responde **Sí** a un recordatorio automático de parada o combustible (no a un marcador concreto del mapa), ¿cómo debe elegir el sistema la parada que se propone al grupo? (FR-015) → A: Proponer directamente el candidato n.º 1 válido del *Top 3* (de `fuel` si es aviso de combustible o consolidado; si no hay candidatos válidos, avisar sin enviar propuesta).
- Q: Cuando el usuario confirma un repostaje en la pregunta «¿Has repostado?» (**Tanque lleno** o litros manuales + precio opcional), ¿qué debe hacer el sistema con ese registro? (FR-017) → A: Actualizar la autonomía estimada del vehículo (100% con **Tanque lleno** o sumando los litros indicados), reiniciar el ciclo de recordatorio de combustible y guardar el repostaje en la bitácora personal *local-first*.
- Q: ¿Qué criterio de proximidad debe usar la app para considerar que el usuario está «dentro del rango de una gasolinera» y mostrar «¿Has repostado?»? (FR-017) → A: Radio de `100 m` respecto a la gasolinera y velocidad `< 10 km/h` durante al menos `15 s`.
- Q: ¿Qué umbral de autonomía restante debe disparar el recordatorio automático de combustible cuando está activado `auto_suggest_fuel_on_limit`? (FR-012) → A: Cuando la autonomía restante sea `<= 20%` del depósito o `<= 50 km` (lo que ocurra primero).
- Q: Para un integrante con rol Copiloto (`is_copilot = true`), ¿qué acciones de esta funcionalidad debe poder realizar en su dispositivo? (FR-002 / FR-015 / FR-017) → A: Puede personalizar sus categorías locales de POIs, consultar el *Top 3* y enviar propuestas de parada al grupo (sin poder votar ni editar la ruta); los avisos personales de autonomía/repostaje solo aplican al conductor del vehículo.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Visualizar Capas de POIs y Destacar Gasolineras en Conducción (Priority: P1)

Como conductor de moto en ruta, quiero ver en el mapa las categorías de puntos de interés (POIs) configuradas para mi grupo (`fuel`, `rest_area`, `lodging`, `restaurant`, `tourism`), poder personalizar qué categorías quiero ver en mi dispositivo y distinguir de un vistazo las gasolineras frente al resto de POIs durante la conducción, para localizar con rapidez dónde repostar sin saturar visualmente el mapa.

**Why this priority**: Es la base visual de descubrimiento en ruta; permite encontrar gasolineras de forma segura en marcha sin perder la opción de consultar otras paradas de interés cuando el grupo lo necesita.

**Independent Test**: Se puede probar de forma independiente abriendo un mapa en Modo Conducción con categorías heredadas de la sala de grupo, aplicando un ajuste individual de categorías y verificando que las gasolineras aparecen más grandes y con mayor contraste que el resto de POIs.

**Acceptance Scenarios**:

1. **Given** un usuario en Modo Conducción (`P-06`) dentro de un grupo que tiene definidas categorías predeterminadas de POIs, **When** visualiza el mapa sin haber aplicado ajustes personales, **Then** el mapa muestra únicamente las categorías heredadas del grupo.
2. **Given** un usuario en Modo Conducción con categorías heredadas del grupo, **When** realiza una selección individual (*override*) activando o desactivando categorías en su dispositivo, **Then** el mapa respeta su selección personal sin alterar la configuración compartida del grupo ni la de otros integrantes.
3. **Given** un mapa en Modo Conducción mostrando gasolineras junto con otras categorías de POIs (`rest_area`, `lodging`, `restaurant`, `tourism`), **When** se renderizan los marcadores, **Then** las gasolineras se destacan a escala `1.25x` con mayor contraste, mientras que el resto de POIs se muestran a escala `0.85x` y `65%` de opacidad.

---

### User Story 2 - Consultar la Próxima Parada Más Cercana Anti-Desvío con Umbral de 5 km para Gasolineras (Priority: P1)

Como conductor en ruta, quiero consultar en un widget compacto únicamente la próxima gasolinera, el próximo restaurante y la próxima zona de descanso más cercana realmente accesibles en mi sentido de marcha —sin mandarme en sentido contrario ni obligarme a grandes rodeos— con distancias fáciles de leer, botón de añadir parada y renovación automática cuando supero una salida, para tomar decisiones de parada seguras con el mínimo consumo de recursos del dispositivo. Además, cuando esté a `<= 5 km` de la gasolinera mostrada, quiero ver un segundo botón con la siguiente gasolinera más cercana para decidir si me conviene parar ahora o seguir.

**Why this priority**: Es el principal valor diferencial de la funcionalidad en España; evita sugerir paradas en sentido contrario o con desvíos largos y reduce el coste de renderizado y llamadas de matriz frente al antiguo *Top 3*.

**Independent Test**: Se puede probar de forma independiente evaluando un conjunto de candidatos en ruta (incluyendo uno en sentido contrario, uno con desvío excesivo y varios válidos) y verificando que el widget muestra solo la parada más cercana válida por tipo (`fuel`, `restaurant`, `rest_area` agregando zonas de servicio y restaurantes), que al situarse a `<= 5 km` de la gasolinera principal aparece un segundo botón con la siguiente gasolinera más cercana, que el formato de distancia es correcto y que expulsa un candidato en cuanto se supera su salida en más de `30 m`.

**Acceptance Scenarios**:

1. **Given** un conjunto de POIs candidatos a lo largo de la ruta del usuario, **When** el sistema evalúa qué candidato mostrar por tipo, **Then** descarta automáticamente aquellos que se encuentran en sentido único contrario, requieren un desvío adicional superior a `1.5 km` o añaden más de `3 min` al trayecto.
2. **Given** candidatos válidos mostrados en el widget de Próxima Parada, **When** la distancia al POI es inferior a `1 km`, **Then** se muestra redondeada a múltiplos de `50 m` (por ejemplo, `650 m`); cuando es igual o superior a `1 km`, **Then** se muestra en kilómetros con un decimal (por ejemplo, `4.2 km`).
3. **Given** un POI visible en el widget cuya salida está en un punto kilométrico determinado, **When** el usuario rebasa esa salida por más de `30 m`, **Then** el POI se expulsa automáticamente del widget y asciende el siguiente candidato válido.
4. **Given** un usuario en conducción con múltiples tipos de parada activos, **When** visualiza el widget, **Then** ve únicamente **1 parada más cercana** por tipo con distancia determinista desde el conductor y botón de añadir parada: gasolinera (`fuel`), restaurante (`restaurant`) y zona de descanso únicamente si es puramente de descanso (sin prioridad sobre paradas específicas). Si dos o más tipos coinciden en el mismo POI o están físicamente cercanos entre sí, se muestran en **un solo botón unificado con todos sus iconos juntos** (por ejemplo, `rest_area` + `fuel` o `fuel` + `restaurant`).
5. **Given** una gasolinera principal visible en el widget, **When** la distancia restante hasta ella alcanza `<= 5.0 km` (o su ETA es `<= 4 min`), **Then** se añade un segundo botón mostrando la **siguiente gasolinera más cercana** posterior a la actual con su **distancia absoluta desde el conductor** (sin métricas comparativas). El botón se mantiene visible hasta `> 5.5 km` (histéresis) o hasta rebasar la 1.ª gasolinera, se pre-calienta en matriz desde `<= 6.0 km` y puede resaltarse en ámbar si supera la autonomía restante del vehículo.

---

### User Story 3 - Consultar Precios Oficiales de Combustible en España con Protección de Cuotas y Cobertura (Priority: P1)

Como conductor que viaja por España, quiero conocer los precios reales y actualizados de combustible en las gasolineras de mi ruta, sabiendo que el servicio sigue disponible incluso si el proveedor de precios falla momentáneamente o si salgo temporalmente de España (donde simplemente no se muestran precios oficiales), para planificar mejor mis repostajes.

**Why this priority**: Los precios oficiales de combustible en España aportan un valor inmediato y a coste cero para los motociclistas, mientras que la caché y el control de cobertura garantizan estabilidad del servicio y cumplimiento de las reglas de acceso.

**Independent Test**: Se puede probar de forma independiente solicitando POIs y precios dentro y fuera de España, verificando la reutilización en caché durante los periodos establecidos, el aviso de fuera de cobertura para precios fuera de España y el respeto al límite de solicitudes por minuto por usuario.

**Acceptance Scenarios**:

1. **Given** una consulta de precios de combustible dentro de España, **When** el servicio responde correctamente, **Then** entrega los precios oficiales asociados a las gasolineras y los reutiliza en caché durante `12 horas`, mientras que los POIs estáticos se reutilizan durante `7 días`.
2. **Given** una consulta de precios de combustible cuyas coordenadas están fuera de España, **When** el servicio evalúa la cobertura geográfica, **Then** rechaza la obtención de precios indicando que la ubicación está fuera de cobertura geográfica, sin bloquear la consulta de POIs estáticos cuando corresponda.
3. **Given** un mismo usuario que realiza múltiples solicitudes seguidas al servicio de POIs, **When** supera el límite de `15` solicitudes por minuto, **Then** las solicitudes excedentes se rechazan temporalmente por límite de frecuencia para proteger la disponibilidad del servicio.
4. **Given** un usuario en la aplicación móvil, **When** necesita consultar POIs o precios de combustible, **Then** toda solicitud se realiza exclusivamente a través del servicio intermediario seguro del sistema, sin realizar nunca conexiones directas desde el dispositivo a proveedores externos.

---

### User Story 4 - Recibir Recordatorios de Parada y Combustible con Aprobación Obligatoria y *Snooze* Limitado (Priority: P2)

Como conductor en viaje largo, quiero recibir un aviso visual y hablado cuando alcanco mi frecuencia de parada configurada o mi umbral de autonomía de combustible, pidiéndome siempre confirmación explícita (**Sí**, **No** o **Posponer**) antes de modificar mi ruta, y permitiéndome posponer el aviso hasta un máximo de 3 veces, para mantener el ritmo de paradas y la seguridad vial sin que la app cambie mi ruta por su cuenta.

**Why this priority**: Aporta seguridad preventiva contra la fatiga y el agotamiento de combustible, respetando en todo momento el control del conductor sobre la ruta activa.

**Independent Test**: Se puede probar de forma independiente simulando el alcance de la distancia de parada configurada o del umbral de autonomía, comprobando que la ruta no cambia sin un **"Sí"** explícito, que cada **"Posponer"** aplaza `+15 km` o `+15 min` y que tras 3 posposiciones la opción **Posponer** queda deshabilitada.

**Acceptance Scenarios**:

1. **Given** un viaje en marcha con una frecuencia de parada configurada (por defecto `100 km`) o con la sugerencia automática de combustible activada al llegar al umbral de autonomía (activada por defecto), **When** se alcanza dicho umbral, **Then** se muestra una alerta visual acompañada de aviso por voz ofreciendo exactamente tres acciones: **Sí**, **No** y **Posponer**.
2. **Given** un recordatorio activo en pantalla, **When** el usuario no responde en `30 s` o pulsa/dice **No** o **Posponer**, **Then** el sistema no modifica la ruta ni añade ninguna parada automáticamente; en caso de falta de respuesta tras `30 s`, el aviso se oculta sin consumir una posposición. Solo tras recibir un **Sí** explícito (táctil o por voz) se inicia la incorporación de la parada a través del flujo de propuesta del grupo.
3. **Given** un recordatorio activo con menos de `3` posposiciones previas, **When** el usuario pulsa **Posponer**, **Then** el aviso se aplaza `+15 km` si se disparó por distancia o autonomía en km (o `+15 min` si se disparó por tiempo o criterio temporal activo) y se incrementa el contador de posposiciones.
4. **Given** un recordatorio que ya ha sido pospuesto `3` veces consecutivas, **When** vuelve a aparecer el aviso posterior, **Then** el botón **Posponer** queda deshabilitado, dejando únicamente las opciones **Sí** y **No**.
5. **Given** un recordatorio activo, **When** el usuario pulsa **No**, **Then** el aviso se descarta, se reinicia el ciclo completo del recordatorio (`stop_frequency_km` o siguiente cruce de umbral de autonomía) y el contador de posposiciones vuelve a `0` (también vuelve a `0` tras pulsar **Sí** o completar una parada real).
6. **Given** que el usuario aceptó una parada y se encuentra dentro del rango de una gasolinera (incluso si la parada añadida no era de categoría `fuel`), **When** el sistema detecta que está en la gasolinera, **Then** muestra la pregunta **«¿Has repostado?»** tanto en aviso como en el Lobby, permitiendo elegir **Tanque lleno** o introducir manualmente los litros en un campo de texto y, de forma opcional, registrar el precio total del repostaje.

---

### Edge Cases

- **Pérdida de red o fallo del servicio de POIs en marcha**: Cuando el dispositivo pierde conectividad o el servicio intermediario no responde, la app continúa mostrando los POIs previamente almacenados en caché local para el corredor de la ruta (`± 2 km`) sin bloquear la conducción.
- **Fallo temporal de la fuente oficial de precios de combustible en España**: Si la fuente de precios no está disponible momentáneamente, se conservan los últimos precios cacheados (hasta su vigencia de `12 horas`) y las gasolineras siguen apareciendo con normalidad usando los datos estáticos.
- **Sin candidatos válidos tras el filtro anti-desvío**: Si en un tramo de la ruta no hay candidatos válidos para un tipo (o no existe una 2.ª gasolinera cuando la 1.ª está a `<= 5 km`), el widget omite ese botón o muestra estado vacío sin rellenar con opciones en sentido contrario o desvíos excesivos.
- **Expulsión rápida en autovía con salidas próximas**: Al superar `s_usuario > s_salida + 30 m`, el POI pasado desaparece de inmediato del *Top 3* aunque no haya nuevos datos del servidor, evitando recomendar una salida ya perdida.
- **Conductor fuera de España intentando ver precios**: Si un grupo o conductor cruza una frontera fuera de España, la app no debe presentar errores bloqueantes ni bloquear el mapa; simplemente informa que los precios oficiales de combustible no están disponibles fuera de cobertura.
- **Vehículo sin ficha técnica configurada**: Si el usuario no tiene configurada la autonomía de su moto, siguen funcionando los recordatorios por distancia fija de parada (`stop_frequency_km`), pero no se disparan falsas alertas de umbral de autonomía.
- **Límite de posposiciones en interacción por voz y táctil**: Si el recordatorio ya agotó sus `3` posposiciones, tanto la interfaz táctil como cualquier acción de posponer deben impedir una cuarta posposición y ofrecer solo **Sí** / **No**.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: El sistema DEBE soportar exactamente las 5 categorías de POIs en v1: combustible (`fuel`), áreas de descanso (`rest_area`), alojamientos (`lodging`), restaurantes (`restaurant`) y turismo (`tourism`).
- **FR-002**: El mapa en Modo Conducción (`P-06`) DEBE heredar inicialmente las categorías de POIs configuradas para el grupo y DEBE permitir que cada usuario realice un ajuste local individual (*override*) sin afectar a los demás integrantes ni a la configuración del grupo.
- **FR-003**: En Modo Conducción (`P-06`), el sistema DEBE resaltar visualmente las gasolineras a escala `1.25x` con mayor contraste, y mostrar el resto de categorías de POIs a escala `0.85x` y `65%` de opacidad.
- **FR-004**: El sistema DEBE proporcionar un widget de **Próxima Parada Más Cercana** (sustituyendo al antiguo *Top 3* y eliminando las disposiciones `separated` | `unified`) que muestre **únicamente 1 parada más cercana** por cada tipo activo con **distancia determinista desde el conductor** (sin métricas comparativas) y botón de añadir parada, filtrando siempre en el sentido de marcha del usuario:
  - **Gasolinera** más cercana (`fuel`). Cuando la distancia restante a la gasolinera mostrada sea **`<= 5.0 km`** o su ETA sea **`<= 4 min`**, el sistema DEBE mostrar un **segundo botón** con la **siguiente gasolinera más cercana** mostrando siempre su **distancia absoluta desde el conductor**. DEBE aplicarse histéresis (no ocultar hasta `> 5.5 km` y `ETA > 4.5 min`, o al rebasar la 1.ª gasolinera), pre-calentar su distancia en la matriz de routing desde **`<= 6.0 km`**, y permitir resaltarla en ámbar si supera la autonomía restante (`remainingRangeKm`).
  - **Restaurante** más cercano (`restaurant`).
  - **Zona de descanso** más cercana: puede ser cualquier zona donde se pueda parar, pero **NO tiene prioridad** sobre paradas específicas (`fuel`, `restaurant`). Su botón independiente solo se activa cuando la parada es **puramente de descanso**.
  - **Unificación de iconos:** cuando una parada combine varios servicios o existan paradas de distinto tipo físicamente cercanas entre sí, el widget DEBE unificarlas en **un único botón** mostrando juntos los iconos correspondientes (ej. zona de descanso + gasolinera; gasolinera + restaurante).
- **FR-005**: El cálculo anti-desvío DEBE descartar todo candidato que esté en una vía de sentido único contrario (`oneway=yes`), que implique un desvío adicional superior a `1.5 km` (`Δd > 1.5 km`) o que añada un tiempo adicional superior a `3 min` (`Δt > 3 min`).
- **FR-006**: El widget de Próxima Parada DEBE formatear las distancias en kilómetros con un decimal cuando la distancia sea igual o superior a `1 km` (ej. `4.2 km`), y redondeadas a múltiplos de `50 m` cuando sea inferior a `1 km` (ej. `650 m`).
- **FR-007**: El widget de Próxima Parada DEBE expulsar automáticamente cualquier POI cuyo punto de salida haya sido rebasado por el usuario en más de `30 m` (`s_usuario > s_salida + 30 m`), haciendo ascender al siguiente candidato válido.
- **FR-008**: Todas las consultas de POIs y precios de combustible realizadas por la aplicación móvil DEBEN pasar exclusivamente por el servicio intermediario seguro del sistema, prohibiéndose cualquier llamada directa desde el cliente móvil a proveedores externos.
- **FR-009**: El servicio intermediario de POIs DEBE mantener en caché los POIs estáticos durante `7 días` y los precios oficiales de combustible de España durante `12 horas`, además de aplicar un límite de frecuencia de `15` solicitudes por minuto por usuario autenticado.
- **FR-010**: El servicio intermediario de POIs DEBE validar la cobertura geográfica de España para consultas de precios de combustible y devolver un rechazo específico de fuera de cobertura geográfica cuando las coordenadas estén fuera de España.
- **FR-011**: Ante fallo de red o indisponibilidad del servicio de POIs durante la marcha, la aplicación móvil DEBE recurrir a la caché local de POIs del corredor (`± 2 km`). Ante fallo temporal de la fuente oficial de precios en España, el servicio DEBE seguir entregando los últimos precios cacheados (dentro de su periodo de vigencia) sin bloquear la visualización de las gasolineras estáticas.
- **FR-012**: El sistema DEBE disparar recordatorios automáticos de parada/combustible al alcanzar la frecuencia de parada configurada (`stop_frequency_km`, valor por defecto `100 km`) o el umbral de autonomía (`<= 20%` del depósito o `<= 50 km` restantes, lo que ocurra primero) cuando la sugerencia automática de combustible esté habilitada (`auto_suggest_fuel_on_limit`, valor por defecto `true`). Si ambos umbrales coinciden, DEBE mostrarse un único aviso consolidado priorizando combustible (autonomía) sobre parada fija, con una sola acción **Sí / No / Posponer** y contador de posposiciones unificado.
- **FR-013**: Todo recordatorio de parada o combustible DEBE presentarse de forma visual y mediante aviso hablado, aceptando las acciones **Sí**, **No** y **Posponer** con paridad 1:1 entre interacción táctil y voz offline local. Requiere aprobación explícita (**Sí**) antes de modificar la ruta o añadir una parada; queda estrictamente prohibido alterar la ruta de forma automática. Si no hay respuesta en `30 s`, el aviso DEBE ocultarse sin modificar la ruta ni consumir una posposición.
- **FR-014**: Cada recordatorio activo DEBE ofrecer la opción **Posponer** (*snooze*), que aplaza el aviso `+15 km` cuando se disparó por distancia o autonomía en km y `+15 min` cuando se disparó por tiempo o criterio temporal activo, con un límite máximo estricto de `3` posposiciones consecutivas; al alcanzar `3`, la opción **Posponer** DEBE quedar deshabilitada dejando únicamente **Sí** y **No**. Pulsar **No** DEBE descartar el aviso y reiniciar el ciclo completo (`stop_frequency_km` o siguiente cruce de umbral de autonomía). El contador de posposiciones DEBE reiniciarse a `0` tras **Sí**, **No** o al completar una parada real (permanecer `<= 100 m` del POI de parada aceptado a velocidad `< 10 km/h` durante al menos `15 s`).
- **FR-015**: La selección de un POI en el mapa o en el widget de Próxima Parada, así como la respuesta **Sí** a un recordatorio, DEBE encaminar la incorporación de la parada a través del flujo de propuesta de parada del grupo, sin modificar la ruta compartida de forma unilateral. Cuando la respuesta **Sí** procede de un recordatorio automático, el sistema DEBE proponer directamente el candidato principal válido (de categoría `fuel` si el aviso es de combustible o consolidado —**nunca** la 2.ª gasolinera `next_fuel` de forma automática; `next_fuel` solo se propone mediante pulsación o comando explícito); si no existen candidatos válidos, DEBE informar al usuario sin crear ninguna propuesta. Un integrante con rol Copiloto (`is_copilot = true`) PUEDE personalizar sus categorías locales de POIs, consultar el widget y enviar propuestas de parada, pero NO puede votar en `stop-votes` ni editar directamente `group_routes`; los avisos personales de autonomía y repostaje aplican exclusivamente al conductor del vehículo.
- **FR-016**: Queda fuera del alcance de v1 mostrar precios de combustible en tiempo real fuera de España y filtrar automáticamente alojamientos por puntuación o rango de precios.
- **FR-017**: Al aceptar una parada y encontrarse el usuario dentro del rango de una gasolinera (radio `<= 100 m` y velocidad `< 10 km/h` durante al menos `15 s`) —incluso si la parada añadida no era de categoría `fuel`— el sistema DEBE mostrar la pregunta **«¿Has repostado?»** tanto en un aviso como en el Lobby. La respuesta DEBE permitir indicar **Tanque lleno** o introducir manualmente los litros repostados en un campo de texto, e incluir un campo opcional para el precio total del repostaje. Al confirmar un repostaje, el sistema DEBE actualizar la autonomía estimada del vehículo (`100%` si se selecciona **Tanque lleno** o sumando los litros introducidos), reiniciar el ciclo de recordatorio de combustible y registrar el repostaje de forma *local-first* en la bitácora personal del usuario (sin depender de conexión ni sobrescribir datos en nube de forma silenciosa).

### Key Entities *(include if feature involves data)*

- **Punto de Interés (`POI`)**: Representa una ubicación relevante en ruta. Atributos clave: identificador, categoría (`fuel`, `rest_area`, `lodging`, `restaurant`, `tourism`), coordenadas, posición de salida a lo largo de la ruta (`s_salida`), desvío en distancia y tiempo respecto a la ruta activa, indicador de sentido único y, solo para gasolineras en España, precios oficiales vigentes por tipo de combustible.
- **Candidato *Top 3***: Proyección ordenada de un POI válido tras aplicar el filtro anti-desvío, con su distancia restante formateada, su indicador de salida para expulsión automática y su grupo de visualización según la disposición elegida (`separated`: grupo `fuel` o grupo de otras categorías activas; `unified`: lista única mezclada).
- **Preferencia de Categorías de POIs**: Conjunto de categorías activas heredadas de la configuración del grupo y posible *override* individual persistido localmente para el usuario.
- **Estado de Recordatorio de Parada/Combustible**: Estado temporal del aviso activo (`AlertShown`, `Snoozed`), tipo de umbral disparado (distancia de parada, autonomía de combustible o consolidado con prioridad a combustible), contador de posposiciones acumuladas unificado (`0` a `3`) y próximo umbral de disparo tras un aplazamiento (`+15 km` o `+15 min`).
- **Confirmación de Repostaje**: Registro personal *local-first* en la bitácora del usuario asociado a una parada detectada en rango de gasolinera que captura la respuesta a «¿Has repostado?» mediante indicador de **Tanque lleno** o cantidad manual de litros, junto con un precio total opcional del repostaje, y actualiza la autonomía estimada del vehículo y el ciclo de recordatorio de combustible.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: El `100%` de los candidatos mostrados en el Widget *Top 3* cumplen simultáneamente no ser sentido contrario (`oneway=yes`), desvío `<= 1.5 km` y tiempo añadido `<= 3 min`.
- **SC-002**: El `100%` de los POIs cuya salida es superada por más de `30 m` desaparecen del Widget *Top 3* de forma inmediata tras registrarse la nueva posición sobre la ruta.
- **SC-003**: El `100%` de las consultas de precios de combustible realizadas fuera de España son rechazadas como fuera de cobertura sin exponer precios inventados ni bloquear el resto de categorías del mapa.
- **SC-004**: El `0%` de los recordatorios automáticos modifican la ruta sin una aprobación explícita (**Sí**) del usuario.
- **SC-005**: El `100%` de los usuarios que posponen un recordatorio `3` veces consecutivas ven la opción **Posponer** deshabilitada en el siguiente aviso, sin posibilidad de ejecutar una cuarta posposición.
- **SC-006**: El `0%` de las solicitudes de POIs o precios de combustible salen directamente desde la aplicación móvil hacia proveedores externos de datos.
- **SC-007**: El `100%` de las distancias visibles en el *Top 3* respetan el formato de redondeo a `50 m` por debajo de `1 km` y 1 decimal en kilómetros desde `1 km` en adelante.
- **SC-008**: El `100%` de las paradas aceptadas en las que el usuario permanece dentro de un radio `<= 100 m` de una gasolinera a velocidad `< 10 km/h` durante al menos `15 s` (sea o no una parada de categoría `fuel`) presentan la pregunta «¿Has repostado?» en aviso y en el Lobby con las opciones **Tanque lleno**, entrada manual de litros y campo opcional de precio total.

## Assumptions

- Los usuarios conducen principalmente por España en v1, por lo que los precios oficiales de combustible se limitan a territorio español.
- La configuración inicial de categorías del grupo (`default_poi_categories`), la disposición del *Top 3* (`separated` | `unified`) y la frecuencia de parada (`stop_frequency_km`, por defecto `100 km`) proceden de la configuración previa del grupo y preferencias personales del usuario.
- El cálculo de autonomía restante y el tipo de combustible del vehículo provienen del perfil de vehículo configurado por el usuario; cuando no hay vehículo configurado, el recordatorio de parada por distancia sigue funcionando de forma independiente.
- El progreso longitudinal del usuario sobre la ruta (`s_usuario`) y la evaluación de desvíos se calculan a partir de la ruta activa y la telemetría en conducción ya definidas en el proyecto.
- El valor por defecto de `+15 km` (disparos por distancia o autonomía en km) o `+15 min` (disparos por tiempo o criterio temporal activo) en *snooze* aplica de forma determinista según el disparador, y la respuesta **Sí** delega la creación de la parada en el flujo de propuesta/consenso existente del grupo.
- El esquema detallado de respuesta del servicio intermediario, el polígono o rectángulo exacto de cobertura de España y el tamaño de celda geográfica para la caché de `7 días` se definirán en la fase de planificación técnica (`/speckit-plan`).
