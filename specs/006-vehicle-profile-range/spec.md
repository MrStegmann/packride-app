# Feature Specification: Perfil de Vehículo y Cálculo de Autonomía

**Feature Branch**: `006-vehicle-profile-range`

**Created**: 2027-01-01

**Status**: Draft

**Input**: User description: "@[docs/features/06-perfil-vehiculo-y-autonomia-feature.md]"

## Clarifications

### Session 2027-01-01

- Q: When calculating remaining range, how should accumulated distance be tracked relative to the fuel level the user entered? (FR-007) → A: Per active trip — subtract only the kilometers ridden in the current active trip from the range derived from the configured `initial_fuel_pct`.
- Q: How should a conflict be resolved when a user who already has a local vehicle saved logs into an existing account that also has a vehicle in the cloud? (FR-012) → A: Prompt on Log In, LWW thereafter — require explicit user choice (*Restaurar nube* / *Fusionar* / *Mantener local*) during *Log In* when both local and cloud vehicles exist, and use *Last-Write-Wins* (UTC) only for subsequent background syncs.
- Q: Should a user who has already configured a motorcycle be able to delete or clear it from `P-02` to return to the *"No configurado"* state? (FR-004) → A: Yes, allow delete with confirmation — user can clear the active vehicle in `P-02` (returning to *"No configurado"*), removing it locally and queuing deletion in the cloud for registered users.
- Q: Which specific preference fields and valid ranges should `P-02` expose in v1 for map opacity, snooze intervals, and voice settings? (FR-010) → A: Minimal concrete v1 set — member map opacity (`25%–100%`, default `75%`); Top 3 layout (`separated` | `unified`, default `separated`); snooze presets (`5`, `10`, `15` min, default `10` min); voice toggle and TTS spoken confirmations (`enabled: boolean`, `tts_feedback: boolean`, both default `true`).
- Q: After selecting a motorcycle from the offline catalog, should the user be able to edit its tank capacity or average consumption directly before saving? (FR-001, FR-002) → A: Editable; flips `source` to `manual` — catalog selection prefills the form; modifying tank capacity, fuel type, or consumption saves `source` as `manual` (changing only `initial_fuel_pct` keeps `catalog`).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Configurar el Vehículo desde el Catálogo Offline o Manualmente (Priority: P1)

Como conductor de moto, quiero abrir la pantalla de Perfil y Configuración (`P-02`) y registrar mi motocicleta eligiendo un modelo del catálogo integrado sin necesidad de conexión ni cuenta, o introduciendo sus datos manualmente, para que la app conozca las características de mi vehículo y pueda calcular mi autonomía en ruta.

**Why this priority**: Es la base de datos individual que alimenta la autonomía estimada en conducción, el panel de telemetría del grupo y las alertas de repostaje. Sin esta configuración inicial 100% offline, ningún cálculo de autonomía es posible.

**Independent Test**: Se puede probar completamente sin conexión a internet y sin sesión iniciada abriendo `P-02`, seleccionando un modelo del catálogo o rellenando el formulario manual con datos válidos, guardando y verificando que el vehículo queda activo y disponible al reiniciar la aplicación.

**Acceptance Scenarios**:

1. **Given** un usuario en la pantalla `P-02` sin conexión a internet y sin cuenta registrada, **When** selecciona un modelo del catálogo offline e indica su nivel inicial de depósito en porcentaje, **Then** el sistema guarda el vehículo localmente como vehículo activo, registra su origen como catálogo y marca la fecha/hora de actualización en formato universal (UTC).
2. **Given** un usuario en la pantalla `P-02` usando el formulario manual, **When** introduce nombre de modelo, tipo de combustible permitido, capacidad de depósito positiva, consumo medio positivo y nivel inicial entre `0%` y `100%`, **Then** el sistema guarda el vehículo localmente como vehículo activo con origen manual y muestra confirmación de guardado.
3. **Given** un usuario en el formulario manual de vehículo en `P-02`, **When** introduce valores inválidos (capacidad `<= 0`, consumo medio `<= 0`, nivel inicial `< 0%` o `> 100%`, o nombre de modelo vacío), **Then** la interfaz señala claramente los campos erróneos y no guarda ni sobrescribe el vehículo válido previamente almacenado.
4. **Given** un usuario que ya tenía un vehículo guardado en su dispositivo, **When** guarda una nueva ficha técnica de vehículo en v1, **Then** solo permanece **1** vehículo activo para el usuario.
5. **Given** un usuario que guardó su vehículo en el primer arranque sin red ni identificador de sesión asignado, **When** posteriormente obtiene una identidad anónima, **Then** el sistema vincula ese vehículo existente a su identificador sin duplicar el registro.

---

### User Story 2 - Calcular y Exponer la Autonomía Restante de Forma Determinista (Priority: P1)

Como conductor en grupo, quiero que el sistema calcule de forma determinista y coherente mi autonomía restante estimada a partir de la capacidad de mi depósito, el nivel inicial configurado, mi consumo medio y los kilómetros recorridos acumulados, para disponer de una estimación fiable durante el viaje y compartirla con mi grupo.

**Why this priority**: Permite anticipar paradas de repostaje en ruta (la moto con menor autonomía suele marcar el ritmo de paradas del grupo) y alimenta la telemetría grupal en vivo y las futuras consultas por voz.

**Independent Test**: Se puede probar de forma independiente entregando una ficha técnica válida y distintos valores de kilómetros recorridos al cálculo de autonomía y comprobando que devuelve siempre exactamente el mismo resultado esperado, incluyendo los límites de depósito lleno, parcial y vacío (`0 km`).

**Acceptance Scenarios**:

1. **Given** una ficha técnica de vehículo válida y los kilómetros recorridos acumulados en el viaje, **When** el sistema calcula la autonomía restante, **Then** obtiene un valor determinista acorde a la capacidad del depósito, el nivel inicial de combustible y el consumo medio.
2. **Given** un vehículo cuyo consumo acumulado iguala o supera la cantidad de combustible disponible, **When** el sistema calcula la autonomía restante, **Then** devuelve `0 km` sin valores negativos ni errores numéricos.
3. **Given** un conductor con vehículo configurado participando en un viaje en grupo, **When** se comparte su telemetría en vivo, **Then** el estado incluye su autonomía restante estimada para que el panel del grupo y los recordatorios de repostaje la utilicen.

---

### User Story 3 - Rodar y Participar en Grupo Sin Ficha Técnica Configurada (Priority: P1)

Como conductor que todavía no quiere o no puede configurar su moto, quiero poder unirme a un grupo y rodar con normalidad sin que la falta de vehículo me bloquee, mostrando en el panel grupal mi consumo/autonomía como *"No configurado"*, para priorizar la entrada rápida y sin fricción al viaje.

**Why this priority**: Respeta el principio de cero fricción en el arranque: configurar la moto mejora la experiencia pero no debe impedir jamás salir en ruta con el grupo.

**Independent Test**: Se puede probar entrando en un grupo con un perfil sin vehículo configurado y comprobando que el usuario puede participar y emitir velocidad media y kilómetros recorridos mientras el panel grupal muestra el estado *"No configurado"* para consumo y autonomía.

**Acceptance Scenarios**:

1. **Given** un conductor sin vehículo configurado en `P-02`, **When** participa en un grupo y se visualiza el panel de telemetría del grupo, **Then** se muestran con normalidad su velocidad media y kilómetros recorridos, y el consumo/autonomía aparece claramente como *"No configurado"*.
2. **Given** un conductor sin vehículo configurado, **When** inicia o continúa un viaje en grupo, **Then** la aplicación no bloquea la salida ni genera errores por ausencia de ficha técnica.

---

### User Story 4 - Configurar Preferencias Personales y Respetar la Seguridad Vial (Priority: P2)

Como usuario de PackRide, quiero ajustar mis preferencias personales ligeras de visualización, avisos y voz desde `P-02` (opacidad de los integrantes en el mapa, distribución del resumen *Top 3*, intervalos de aplazamiento o *snooze* y ajustes de voz), y que el acceso a la edición en `P-02` quede bloqueado para el conductor mientras conduce (permaneciendo libre para el Copiloto), para personalizar la experiencia sin comprometer la seguridad vial.

**Why this priority**: Completa la pantalla `P-02` con personalización útil para viajes largos y refuerza la seguridad en marcha bloqueando manipulaciones de configuración al conductor.

**Independent Test**: Se puede probar cambiando cada preferencia en `P-02` offline y verificando que persiste tras cerrar y reabrir la app; además, activando el estado de conducción en marcha para verificar que el conductor no puede acceder a editar `P-02` mientras el Copiloto sí conserva acceso.

**Acceptance Scenarios**:

1. **Given** un usuario con el vehículo detenido o en rol de Copiloto, **When** modifica sus preferencias personales (opacidad de integrantes en mapa, distribución del *Top 3* entre separada o unificada, intervalo de *snooze* y ajustes de voz), **Then** las preferencias se guardan localmente de forma inmediata sin requerir conexión y persisten tras reiniciar la aplicación.
2. **Given** un conductor con el viaje en marcha (estado de conducción activo), **When** intenta acceder a la edición de `P-02` desde la pantalla principal, **Then** el acceso queda bloqueado por seguridad vial.
3. **Given** un Copiloto dentro de un grupo con el viaje en marcha, **When** accede a `P-02`, **Then** puede abrir y ajustar la configuración sin bloqueo.

---

### User Story 5 - Respaldo Opcional en la Nube para Usuarios Registrados (Priority: P2)

Como usuario registrado que ha vinculado su cuenta, quiero que la ficha técnica de mi vehículo guardada localmente se respalde de forma asíncrona en la nube aplicando la regla de última modificación ganadora (*Last-Write-Wins*), para no perder la configuración de mi moto si cambio de dispositivo sin depender de la conexión al guardar.

**Why this priority**: Aporta continuidad multi-dispositivo a los usuarios registrados manteniendo la prioridad local (*Local-First*): guardar en el dispositivo nunca espera a la red.

**Independent Test**: Se puede probar guardando una ficha de vehículo offline con una cuenta registrada, recuperando la conexión para comprobar que se encola y sincroniza en segundo plano, y comprobando que entre dos actualizaciones con distinta fecha UTC prevalece la más reciente.

**Acceptance Scenarios**:

1. **Given** un usuario registrado sin conexión a internet, **When** guarda o actualiza su vehículo en `P-02`, **Then** el cambio se guarda inmediatamente en local y queda en cola para respaldarse en cuanto haya conectividad.
2. **Given** un usuario registrado con actualizaciones del mismo vehículo en distintos momentos tras haber iniciado sesión, **When** se ejecuta la sincronización asíncrona en segundo plano en la nube, **Then** prevalece la versión con marca de tiempo de actualización UTC más reciente (*Last-Write-Wins*).
3. **Given** un usuario con un vehículo guardado localmente que inicia sesión (*Log In*) en una cuenta existente que ya tiene un vehículo respaldado en la nube, **When** se detecta conflicto entre ambos registros, **Then** el sistema no sobrescribe ninguno de forma silenciosa y exige elección explícita del usuario (*Restaurar nube* / *Fusionar* / *Mantener local*).
4. **Given** un usuario no registrado (anónimo u offline), **When** guarda su vehículo en `P-02`, **Then** los datos permanecen únicamente en el almacenamiento local del dispositivo sin intentos innecesarios de respaldo remoto.

---

### Edge Cases

- **Unidades para tipo de combustible eléctrico (`electrico`)**: Aunque el conjunto global de tipos de combustible del producto incluye `electrico`, en v1 las motos eléctricas quedan ocultas en la interfaz `P-02` y excluidas del catálogo offline integrado para mantener coherencia con las unidades de combustión (`L` y `L/100 km`). El soporte para vehículos eléctricos se pospone a v2.
- **Primer arranque offline sin identificador de usuario**: Si el usuario guarda su moto antes de recibir su identificador anónimo, el propietario queda temporalmente sin asignar (`null`) y debe asociarse automáticamente cuando se obtenga la identidad, sin duplicar el vehículo.
- **Depósito inicialmente vacío o recorrido superior al depósito**: Con nivel inicial `0%` o con distancia recorrida mayor que la autonomía total disponible, la autonomía restante debe devolverse como `0 km` (nunca valores negativos).
- **Edición cancelada o fallida con vehículo previo válido**: Si el usuario introduce un valor inválido al editar su moto ya configurada, el registro anterior permanece intacto y activo.
- **Eliminación de vehículo configurado**: Si el usuario confirma la eliminación de su vehículo activo en `P-02`, vuelve al estado *"No configurado"* (sin bloquear su participación en grupos). En usuarios registrados, la eliminación queda en cola para propagarse a la nube de forma asíncrona.
- **Cambio o personalización de modelo desde el catálogo**: Al seleccionar otro modelo del catálogo offline, los valores de tipo de combustible, capacidad y consumo se actualizan a los del nuevo modelo; el usuario puede ajustar su nivel inicial manteniendo origen `catalog`. Si además modifica capacidad, tipo de combustible o consumo antes de guardar, el registro se guarda con origen `manual`.
- **Aislamiento entre usuarios en la nube**: Un usuario registrado solo puede consultar o actualizar el respaldo remoto de su propio vehículo, nunca el de otro usuario.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: El sistema DEBE ofrecer en la pantalla de Perfil y Configuración (`P-02`) dos vías para configurar la motocicleta: selección desde un catálogo offline integrado (de coste cero y disponible sin red) y formulario manual. La selección desde el catálogo DEBE prerrellenar el formulario permitiendo ajustar el nivel inicial manteniendo origen `catalog`; si el usuario modifica nombre del modelo, capacidad de depósito, tipo de combustible o consumo medio, el vehículo DEBE guardarse con origen `manual`.
- **FR-002**: Cada ficha técnica de vehículo DEBE incluir: identificador único (UUID v4 generado en el cliente), identificador de propietario opcional (vacío mientras no exista identidad anónima asignada), indicador de vehículo activo, origen (`catalog` o `manual`), nombre del modelo (mínimo 1 carácter), tipo de combustible restringido al conjunto cerrado (`gasolina_95`, `gasolina_98`, `diesel`, `electrico`), capacidad de depósito (`> 0`), consumo medio (`> 0`), nivel inicial de combustible (`0` a `100` inclusive) y marca de tiempo de actualización en formato ISO-8601 UTC.
- **FR-003**: El sistema DEBE validar todas las restricciones de la ficha técnica antes de guardar; si algún campo es inválido, DEBE mostrar el error correspondiente en la interfaz, impedir el guardado y conservar intacto cualquier registro válido anterior.
- **FR-004**: En v1, el sistema DEBE mantener únicamente **1** vehículo activo por usuario.
- **FR-005**: El sistema DEBE permitir crear, leer, actualizar y eliminar (previa confirmación, volviendo al estado *"No configurado"*) la ficha técnica del vehículo 100% offline en el dispositivo, sin exigir cuenta registrada ni identificador de usuario previo.
- **FR-006**: Cuando un usuario que guardó su vehículo sin identificador de usuario obtenga posteriormente una identidad anónima, el sistema DEBE asociar ese identificador al registro existente sin crear duplicados.
- **FR-007**: El sistema DEBE calcular la autonomía restante estimada de forma pura y determinista a partir de la capacidad del depósito, el nivel inicial de combustible, el consumo medio y los kilómetros recorridos acumulados en el viaje activo (sin arrastrar distancia de viajes anteriores), acotando el resultado inferiormente a `0 km`.
- **FR-008**: La autonomía restante estimada DEBE quedar disponible para su emisión en la telemetría grupal en vivo y para su consumo por los recordatorios de repostaje y futuras consultas por voz.
- **FR-009**: El sistema DEBE permitir que un conductor sin vehículo configurado participe en grupos y viajes con normalidad, mostrando su velocidad media y kilómetros recorridos en el panel grupal y presentando el consumo/autonomía con la etiqueta *"No configurado"*.
- **FR-010**: En `P-02`, el sistema DEBE permitir configurar y persistir localmente las preferencias personales ligeras del usuario: opacidad de los integrantes en el mapa (`25%–100%`, por defecto `75%`), distribución del resumen *Top 3* (`separated` o `unified`, por defecto `separated`), intervalo de aplazamiento (*snooze*) seleccionable entre `5`, `10` o `15` minutos (por defecto `10` min), y ajustes de voz (`enabled` para activar/desactivar comandos de voz y `tts_feedback` para confirmaciones habladas, ambos `true` por defecto).
- **FR-011**: El sistema DEBE bloquear el acceso a la edición en `P-02` cuando el usuario tenga rol de conductor y el estado de conducción en marcha esté activo; el Copiloto DEBE mantener acceso libre a `P-02` durante la marcha.
- **FR-012**: Para usuarios registrados, el sistema DEBE encolar de forma asíncrona el respaldo (creación, actualización y eliminación) de la ficha técnica en la nube aplicando resolución de conflictos por última escritura ganadora (*Last-Write-Wins*) según la marca de tiempo de actualización en UTC para la sincronización continua en segundo plano, EXCEPTO durante el *Log In* con datos locales previos y datos en la nube, donde es OBLIGATORIO exigir resolución explícita del usuario (*Restaurar nube* / *Fusionar* / *Mantener local*) sin sobrescritura silenciosa, garantizando aislamiento para que cada usuario solo acceda a sus propios vehículos.
- **FR-013**: En v1, el sistema DEBE ocultar la opción `electrico` en la interfaz de configuración de vehículo (`P-02`) y excluir motocicletas eléctricas del catálogo offline integrado, operando únicamente con tipos de combustible de combustión (`gasolina_95`, `gasolina_98`, `diesel`) coherentes con las unidades de capacidad en litros (`L`) y consumo en `L/100 km` (el soporte de vehículos eléctricos queda pospuesto a v2).

### Key Entities *(include if feature involves data)*

- **Perfil de Vehículo (`VehicleProfile`)**: Representa la motocicleta configurada por el usuario. Contiene su identificador único, propietario opcional, estado activo (único en v1), origen (`catalog` o `manual`), nombre del modelo, tipo de combustible cerrado, capacidad del depósito, consumo medio, nivel inicial en porcentaje y fecha/hora de última actualización en UTC.
- **Entrada de Catálogo de Vehículos**: Registro de solo lectura embebido offline con los datos de referencia de modelos de motocicleta habituales (nombre de modelo, tipo de combustible, capacidad de depósito y consumo medio).
- **Preferencias Personales de Usuario**: Conjunto ligero de ajustes locales no sensibles de experiencia de uso: opacidad de los integrantes en el mapa (`25%–100%`, defecto `75%`), distribución del panel *Top 3* (`separated` | `unified`, defecto `separated`), intervalo de *snooze* (`5`, `10` o `15` min, defecto `10` min) y ajustes de voz (`enabled`, `tts_feedback`, defecto `true`).
- **Autonomía Estimada (`estimated_range_km`)**: Valor numérico derivado (en kilómetros) calculado de forma determinista a partir del Perfil de Vehículo y la distancia acumulada recorrida en el viaje activo.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Un usuario puede seleccionar un modelo del catálogo offline, indicar su nivel de depósito y guardar su vehículo en menos de `30 segundos` sin conexión a internet.
- **SC-002**: El `100%` de los intentos de guardado con datos fuera de rango (capacidad `<= 0`, consumo `<= 0`, nivel `< 0%` o `> 100%`, o modelo vacío) son rechazados sin alterar el vehículo válido previamente guardado.
- **SC-003**: El cálculo de autonomía restante es `100%` determinista: dadas la misma ficha técnica y la misma distancia recorrida, devuelve siempre exactamente el mismo valor en kilómetros y nunca valores negativos.
- **SC-004**: El `100%` de los conductores sin vehículo configurado pueden unirse y participar en un viaje grupal viendo su velocidad media y kilómetros recorridos, con el consumo/autonomía mostrado como *"No configurado"*.
- **SC-005**: En sesiones con respaldo remoto continuo, el `100%` de los conflictos de sincronización en segundo plano sobre el mismo vehículo se resuelven a favor de la versión con fecha/hora UTC más reciente, el `100%` de los conflictos durante *Log In* con datos locales previos solicitan confirmación explícita del usuario sin sobrescritura silenciosa, y ningún vehículo queda expuesto a otros usuarios.
- **SC-006**: El `100%` de las preferencias personales guardadas en `P-02` permanecen intactas tras cerrar y reabrir la aplicación sin conexión.

## Assumptions

- **Alcance de v1 (mono-vehículo)**: Aunque el modelo incluye el indicador de vehículo activo para facilitar una futura gestión multi-moto en v2, la experiencia de v1 opera exclusivamente con **1** vehículo activo por usuario.
- **Sin integración con hardware de la moto**: En v1 no existe lectura automática de nivel de depósito ni odómetro desde la motocicleta (OBD-II, CAN-Bus o TPMS); el usuario aporta el nivel inicial manualmente.
- **Lista inicial del catálogo offline**: El catálogo embebido inicial incluirá una selección representativa de motocicletas habituales en el mercado español; su lista exacta de modelos y valores de referencia se definirá durante la fase de planificación técnica.
- **Valores por defecto de preferencias personales**: Se fijan en `FR-010` los valores iniciales para v1: opacidad de integrantes al `75%` (rango `25%–100%`), distribución *Top 3* en `separated`, intervalo de *snooze* de `10` min (`5` / `10` / `15` min) y `enabled` / `tts_feedback` de voz en `true`.
- **Dependencias previas**: La especificación asume la existencia de las capacidades de persistencia local offline, identidad anónima opcional y transporte de telemetría grupal definidas en las funcionalidades anteriores del producto.
- **Seguridad y privacidad**: Las preferencias personales almacenadas en local contienen únicamente ajustes de interfaz no sensibles (nunca credenciales ni tokens). El respaldo remoto de vehículos exige que cada usuario solo acceda a sus propios registros.
