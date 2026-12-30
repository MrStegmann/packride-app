# Feature Specification: Identidad Anónima y Persistencia Local-First

**Feature Branch**: `002-anonymous-auth-local-sync`

**Created**: 2026-12-30

**Status**: Draft

**Input**: User description: "@[docs/features/02-identidad-anonima-y-persistencia-local-first-feature.md]"

## Clarifications

### Session 2026-12-30

- Q: ¿Cómo debe comportarse la opción *Fusionar* en `ConflictResolutionModal` cuando existen datos locales y en nube? → A: **LWW por entidad + unión de bitácoras**: los vehículos (`vehicles`) con el mismo identificador se resuelven por `updated_at` más reciente (UTC), los vehículos distintos se conservan ambos, las bitácoras (`trip_logs`) se unen sin duplicados por identificador, y el vehículo activo es el que tenga el `updated_at` más reciente.
- Q: Al iniciar sesión en una cuenta existente con datos locales previos y elegir *Mantener local* en `ConflictResolutionModal`, ¿qué debe ocurrir con el respaldo en la nube? → A: **Reemplazar respaldo en la nube**: los datos locales sustituyen al respaldo de la nube mediante la cola de sincronización (`outbox`) para mantener consistencia entre dispositivos.
- Q: ¿Qué nivel de confirmación se exige al pulsar *"Eliminar mi cuenta y datos"* antes de enviar la solicitud al servidor? → A: **Diferenciado por tipo de identidad**: diálogo único de confirmación irreversible para usuarios anónimos; reingreso de contraseña (o palabra clave explícita si no está disponible) para usuarios registrados.
- Q: ¿Debe v1 incluir una opción *Cerrar sesión* para usuarios registrados sin eliminar su cuenta en la nube, y qué ocurre con sus datos locales? → A: **Incluido en v1 con limpieza local**: *Cerrar sesión* borra los datos personales locales del dispositivo e inicia una nueva sesión anónima limpia preservando intacto el respaldo en la nube.
- Q: ¿Cómo debe tratar la cola de sincronización (`outbox`) un error no reintentable del servidor (p. ej., `422` o `403`) distinto de fallos de red o `5xx`? → A: **Fallo inmediato sin bloqueo**: detener reintentos de ese evento, moverlo a estado fallido (sin bloquear el resto de eventos de la cola) y mostrar un aviso discreto no bloqueante.
- Q: Si un usuario sigue en estado `LocalOnly` (nunca obtuvo identidad remota) y confirma *"Eliminar mi cuenta y datos"*, ¿cómo debe responder la app? → A: **Limpieza local directa**: borrar los datos locales y preferencias del dispositivo sin llamar al servidor, ya que no existe identidad remota ni respaldo en la nube.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Acceso Inmediato Sin Registro (Online y Offline) (Priority: P1)

Como viajero en moto que abre PackRide en el punto de encuentro ("la prueba de la gasolinera"), quiero entrar directamente a la pantalla de inicio y configurar mis datos locales incluso sin cobertura móvil, para empezar a usar la app sin ninguna pantalla de registro o inicio de sesión que me bloquee.

**Why this priority**: Es la ruta crítica de entrada del MVP v1. Cualquier fricción o bloqueo por falta de cuenta o de cobertura provoca abandono inmediato antes de salir a rodar.

**Independent Test**: Se instala la app desde cero y se abre en dos escenarios independientes: (a) con conexión a internet y (b) en modo avión (sin red). En ambos casos, el usuario llega a la pantalla de inicio sin ver un formulario bloqueante de login, puede guardar preferencias y datos de su vehículo en el dispositivo, y al recuperar conexión en el caso (b) obtiene su identidad anónima conservando íntegros los datos creados offline.

**Acceptance Scenarios**:

1. **Given** una instalación nueva con conexión a internet, **When** el usuario abre la app por primera vez, **Then** se crea una sesión anónima en segundo plano, sus credenciales de sesión se guardan únicamente en almacenamiento seguro del dispositivo (separado de las preferencias no sensibles de interfaz) y se muestra la Pantalla de Inicio (`P-01`) sin pantalla de login bloqueante.
2. **Given** una instalación nueva sin cobertura móvil ni Wi-Fi, **When** el usuario abre la app y accede a Perfil/Ajustes (`P-02`), **Then** la app entra en estado solo-local (`LocalOnly`), permite registrar datos locales (sin propietario remoto asignado) y operar con normalidad.
3. **Given** un usuario en estado `LocalOnly` que ya guardó datos locales, **When** el dispositivo recupera conexión a internet, **Then** el sistema obtiene una identidad anónima en segundo plano y asocia los datos locales existentes sin pérdida ni duplicación.
4. **Given** un usuario con sesión anónima cuyo identificador remoto fue purgado tras más de 90 días de inactividad, **When** vuelve a abrir la app, **Then** sus datos locales (vehículo y bitácoras) se conservan intactos, se genera silenciosamente una nueva identidad anónima y solo se muestra un aviso discreto si intenta abrir un grupo histórico remoto expirado.

---

### User Story 2 - Creación de Cuenta Opcional y Respaldo en Nube (Priority: P1)

Como usuario anónimo que ya tiene datos locales o participa en grupos activos, quiero vincular opcionalmente un correo electrónico y una contraseña a mi identidad actual, para respaldar mis datos en la nube y poder recuperarlos en otro dispositivo sin perder mi historial ni mis grupos.

**Why this priority**: Permite la continuidad de los datos entre dispositivos y es el paso previo necesario para iniciar sesión o gestionar la cuenta con respaldo persistente en nube.

**Independent Test**: Un usuario anónimo con datos locales creados completa el formulario *"Crear cuenta"* con correo y contraseña válidos. Se comprueba que su identificador único de usuario no cambia y que sus datos locales se envían a la nube en segundo plano (y se encolan para reintento si la red falla temporalmente).

**Acceptance Scenarios**:

1. **Given** un usuario anónimo con grupos activos y datos locales guardados, **When** completa *"Crear cuenta"* con un correo y contraseña válidos, **Then** sus credenciales quedan vinculadas conservando exactamente el mismo identificador de usuario (`uid`) y sus datos locales comienzan a respaldarse en la nube en segundo plano.
2. **Given** un usuario anónimo que intenta vincular su cuenta, **When** introduce un correo electrónico que ya está registrado en el sistema, **Then** se mantiene su sesión anónima actual, no se pierden datos locales y se muestra un error comprensible en línea que le permite corregir o cambiar a *Iniciar sesión*.
3. **Given** un usuario registrado que modifica datos en dos dispositivos diferentes durante el uso diario, **When** ambos dispositivos sincronizan sus cambios con la nube, **Then** el conflicto se resuelve automáticamente prevaleciendo la modificación más reciente (*Last-Write-Wins* según marca de tiempo en UTC).
4. **Given** una operación de sincronización hacia la nube que falla por pérdida de red o error temporal del servidor, **When** el dispositivo reintenta el envío, **Then** los cambios pendientes se conservan en una cola local y se reintentan progresivamente con espera creciente y variación aleatoria (*jitter*) hasta un máximo de 5 intentos; si agota los intentos, queda en pausa y se reanuda al recuperar conectividad o reabrir la app.

---

### User Story 3 - Inicio de Sesión con Resolución Explícita de Conflictos (Priority: P2)

Como usuario que ya tiene una cuenta registrada, quiero iniciar sesión desde un dispositivo nuevo o desde uno que ya tiene datos locales previos, para recuperar mi respaldo en la nube o decidir explícitamente cómo combinarlo sin que la app sobrescriba mis datos en silencio.

**Why this priority**: Protege los datos creados offline o de forma anónima frente a pérdidas accidentales al cambiar de cuenta o de dispositivo, cumpliendo el principio de no sobrescritura silenciosa.

**Independent Test**: Se inicia sesión con una cuenta existente que tiene respaldo en nube en dos escenarios: (a) dispositivo sin datos locales previos (descarga automática) y (b) dispositivo con datos locales previos (aparece el diálogo obligatorio con tres opciones: *Restaurar nube*, *Fusionar* o *Mantener local*, además de poder cancelar sin cambios).

**Acceptance Scenarios**:

1. **Given** un dispositivo con almacenamiento local vacío, **When** el usuario inicia sesión con credenciales válidas de una cuenta con respaldo en nube, **Then** la app descarga y guarda localmente el respaldo de la nube y lo muestra al usuario.
2. **Given** un dispositivo que ya contiene datos locales previos, **When** el usuario inicia sesión en una cuenta existente con respaldo en nube, **Then** la app no sobrescribe ningún dato en silencio y presenta un diálogo obligatorio con las opciones: *Restaurar nube*, *Fusionar* y *Mantener local*.
3. **Given** el diálogo de resolución de conflictos abierto, **When** el usuario elige cancelar o cerrar el diálogo, **Then** permanece en su sesión actual y no se altera ningún dato local.
4. **Given** el diálogo de resolución de conflictos abierto, **When** el usuario elige *Fusionar*, **Then** el sistema combina datos locales y en nube aplicando *Last-Write-Wins* por entidad para vehículos con el mismo identificador (conservando ambos si son distintos), une las bitácoras (`trip_logs`) sin duplicados y establece como vehículo activo el de `updated_at` (UTC) más reciente.
5. **Given** el diálogo de resolución de conflictos abierto, **When** el usuario elige *Mantener local*, **Then** el sistema conserva los datos locales del dispositivo y reemplaza el respaldo de la nube con dichos datos a través de la cola de sincronización (`outbox`).
6. **Given** un usuario que intenta iniciar sesión, **When** las credenciales son incorrectas, **Then** la app conserva intactos los datos locales y muestra el mensaje exacto: *"Correo o contraseña incorrectos. Verifica tus datos e inténtalo de nuevo."*

---

### User Story 4 - Eliminación Segura e Idempotente de Cuenta y Datos (Priority: P2)

Como usuario registrado o anónimo que desea ejercer su derecho de supresión (RGPD y políticas de tiendas de aplicaciones), quiero eliminar mi cuenta y mis datos personales desde la app con confirmación explícita, para tener la garantía de que mi información se borra de la nube y del dispositivo sin dejar registros huérfanos ni fallos parciales.

**Why this priority**: Es obligatorio para cumplimiento legal (RGPD/LOPDGDD) y aprobación en las tiendas de aplicaciones.

**Independent Test**: Un usuario registrado confirma la acción *"Eliminar mi cuenta y datos"* (incluyendo el envío repetido para comprobar idempotencia). Se verifica que, tras la confirmación exitosa del servidor, desaparece su cuenta y datos personales en la nube, sus registros en viajes compartidos quedan anonimizados, y solo entonces se limpia el dispositivo y vuelve a una sesión anónima limpia.

**Acceptance Scenarios**:

1. **Given** un usuario que confirma explícitamente *"Eliminar mi cuenta y datos"* (diálogo único de confirmación irreversible para usuarios anónimos; reingreso de contraseña, o palabra clave explícita si no está disponible, para usuarios registrados), **When** la solicitud de eliminación completa con éxito en el servidor (incluso si se envía más de una vez por reintento de red), **Then** la cuenta desaparece del sistema de autenticación, sus datos personales (perfil y vehículos) se eliminan en cascada, las referencias en bitácoras de viaje compartidas se anonimizan (sin identificador de usuario y mostradas como *"Usuario eliminado"*), y solo entonces se limpian los datos locales del dispositivo y se inicia una nueva sesión anónima limpia.
2. **Given** un usuario que confirma la eliminación de su cuenta, **When** la solicitud falla por falta de red o error del servidor, **Then** la sesión actual y todos los datos locales permanecen intactos y el usuario recibe la opción de reintentar.

---

### Edge Cases

- **Cancelación del diálogo de conflicto en *Log In*:** El usuario permanece en su sesión anterior sin que se modifique ningún registro local ni se sobrescriba información en la nube.
- **Doble envío o reintento de eliminación de cuenta:** Si la petición de borrado se envía dos veces (por ejemplo, doble toque o caída de red antes de recibir respuesta), la operación produce el mismo resultado final sin errores de estado inconsistente.
- **Fallo de red durante la eliminación de cuenta:** Si no llega confirmación exitosa del servidor, bajo ningún concepto se limpia el almacenamiento local del dispositivo; se conserva la sesión y se permite reintentar.
- **Eliminación de datos en estado `LocalOnly`:** Como nunca se creó una identidad remota ni respaldo en la nube, la confirmación borra los datos locales y preferencias directamente en el dispositivo sin llamar al servidor.
- **Correo ya registrado al vincular cuenta:** Se conserva la sesión anónima y los datos locales; se informa del conflicto en línea de forma recuperable.
- **Expiración o purga de sesión anónima (> 90 días):** Los datos locales (vehículo y bitácoras) se mantienen intactos, se crea una nueva sesión anónima en segundo plano y solo se avisa discretamente si se intenta acceder a un grupo histórico ya expirado.
- **Renovación automática de sesión vencida:** Las credenciales de sesión se renuevan en segundo plano sin interrumpir la operación local ni expulsar al usuario a una pantalla de login.
- **Sin acceso a proveedores sociales externos en v1:** No debe existir ninguna opción de inicio de sesión o registro mediante redes sociales (Google, Apple, Facebook) ni SMS/OTP.
- **Cero exposición de datos sensibles en registros de diagnóstico:** Ni credenciales de sesión, ni contraseñas, ni correos electrónicos, ni cabeceras de autorización pueden quedar registrados en logs del cliente o del servidor.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: El sistema DEBE permitir el acceso directo a la Pantalla de Inicio (`P-01`) en el primer arranque sin mostrar ninguna pantalla de inicio de sesión o registro bloqueante.
- **FR-002**: Cuando exista conexión en el primer arranque, el sistema DEBE crear una sesión anónima en segundo plano y almacenar sus credenciales exclusivamente en almacenamiento seguro del dispositivo (nunca en el almacén de preferencias no sensibles).
- **FR-003**: Cuando no exista conexión en el primer arranque, el sistema DEBE entrar en estado solo-local (`LocalOnly`), permitir crear y guardar preferencias y datos individuales en el dispositivo sin requerir un identificador remoto, y obtener una sesión anónima al recuperar cobertura preservando todos los datos previos.
- **FR-004**: El sistema DEBE renovar automáticamente las credenciales de sesión vigentes cuando sea necesario, y ante una sesión anónima expirada o purgada tras más de 90 días de inactividad DEBE conservar los datos locales, crear una nueva sesión anónima silenciosa y avisar discretamente solo si se intenta abrir un grupo histórico remoto expirado.
- **FR-005**: El sistema DEBE permitir a un usuario anónimo vincular opcionalmente un correo electrónico y una contraseña preservando exactamente su mismo identificador de usuario (`uid`) y disparando el respaldo de sus datos locales hacia la nube en segundo plano.
- **FR-006**: Si al vincular una cuenta el correo ya está en uso, el sistema DEBE mantener la sesión anónima y los datos locales intactos y mostrar un error en línea recuperable.
- **FR-007**: El sistema DEBE prohibir en v1 cualquier proveedor de autenticación social o externa (Google, Apple, Facebook, SMS/OTP).
- **FR-008**: Al iniciar sesión con credenciales válidas en un dispositivo sin datos locales previos, el sistema DEBE descargar el respaldo de la nube al dispositivo.
- **FR-009**: Al iniciar sesión con credenciales válidas en un dispositivo con datos locales previos, el sistema DEBE impedir cualquier sobrescritura silenciosa y mostrar un diálogo obligatorio de resolución con las opciones: *Restaurar nube*, *Fusionar* y *Mantener local* (más la opción de cancelar sin cambios).
- **FR-010**: Al seleccionar *Fusionar* en el diálogo de conflicto de inicio de sesión, el sistema DEBE aplicar *Last-Write-Wins* por entidad según `updated_at` (UTC) para `vehicles` con el mismo identificador, conservar todos los vehículos distintos, unir las bitácoras (`trip_logs`) sin duplicados y marcar como vehículo activo aquel con `updated_at` más reciente. Al seleccionar *Mantener local*, el sistema DEBE conservar los datos locales y reemplazar el respaldo en la nube con dichos datos mediante la cola de sincronización (`outbox`).
- **FR-011**: Si fallan las credenciales en el inicio de sesión, el sistema DEBE mantener los datos locales intactos y mostrar exactamente el mensaje: *"Correo o contraseña incorrectos. Verifica tus datos e inténtalo de nuevo."*
- **FR-012**: En el uso diario de usuarios registrados con múltiples dispositivos, el sistema DEBE resolver ediciones concurrentes mediante *Last-Write-Wins* basado en marca de tiempo UTC (`updated_at`).
- **FR-013**: El sistema DEBE gestionar una cola local persistente de eventos pendientes de sincronización (*outbox*) con política de reintentos exponenciales y variación aleatoria (*jitter*) de `2 s → 4 s → 8 s → 16 s → 32 s` (máximo 5 intentos por evento) ante errores de red o del servidor (`5xx`); tras agotar los 5 intentos, el evento DEBE quedar en estado pausado y reanudarse al recuperar conectividad o reabrir la app. Ante errores no reintentables del servidor (p. ej., `422` o `403`), el sistema DEBE detener los reintentos de inmediato, marcar el evento en estado fallido sin bloquear el resto de la cola y mostrar un aviso discreto no bloqueante.
- **FR-014**: El sistema DEBE permitir a usuarios registrados y anónimos solicitar la eliminación explícita e idempotente de su cuenta y datos, exigiendo diálogo único de confirmación irreversible para usuarios anónimos y reingreso de contraseña (o palabra clave explícita si no está disponible) para usuarios registrados; en el servidor DEBE eliminar la identidad de autenticación, borrar en cascada su perfil y vehículos personales, y anonimizar sus referencias en bitácoras de viaje compartidas asignando ausencia de usuario y el nombre visible *"Usuario eliminado"*.
- **FR-015**: Para usuarios con identidad remota (anónima o registrada), el sistema DEBE limpiar los datos locales del dispositivo y volver a una sesión anónima limpia únicamente después de recibir confirmación exitosa del servidor para la eliminación de cuenta; si la solicitud falla, DEBE conservar la sesión y los datos locales intactos y permitir reintentar. Si el usuario se encuentra en estado `LocalOnly` (sin identidad remota), DEBE limpiar los datos locales y preferencias directamente en el dispositivo sin invocar al servidor.
- **FR-016**: El sistema NO DEBE registrar credenciales de sesión, tokens de refresco, cabeceras de autorización, contraseñas ni correos electrónicos en ningún log de cliente o servidor.
- **FR-017**: El sistema DEBE ofrecer la opción *Cerrar sesión* a los usuarios registrados sin eliminar su cuenta ni su respaldo en la nube; al confirmar, DEBE limpiar las credenciales seguras y los datos personales locales del dispositivo e iniciar una nueva sesión anónima limpia (o `LocalOnly` si no hay conexión).

### Key Entities

- **Perfil de usuario (`profiles`)**: Representa la identidad del usuario (anónima o registrada), enlazada de forma única a su identificador de autenticación (`id`), sincronizada entre la nube y una copia local de caché.
- **Estado de sesión local**: Representa la fase actual de identidad del dispositivo (`Init`, `LocalOnly`, `AnonReady`, `Anonymous`, `Linking`, `Registered`, `Restoring`, `ConflictResolutionModal`, `Deleting`, `Deleted`) junto con sus credenciales resguardadas en almacenamiento seguro.
- **Cola de sincronización (`outbox`)**: Registro local persistente de cambios pendientes de envío a la nube, con contador de intentos y estado (pendiente, en reintento, pausado o fallido) para garantizar entrega eventual ante fallos de red.
- **Datos personales locales (`vehicles`, preferencias y bitácoras)**: Información propiedad del usuario que se almacena primero en el dispositivo (con soporte para propietario nulo en modo `LocalOnly`) y se respalda en la nube cuando el usuario vincula una cuenta.
- **Bitácora de viaje compartida (`trip_logs`)**: Registro de viajes compartidos cuya referencia al usuario se anonimiza (`user_id = null`, nombre visible *"Usuario eliminado"*) cuando el titular elimina su cuenta.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: El 100% de las instalaciones nuevas permiten llegar a la Pantalla de Inicio (`P-01`) y usar funcionalidades locales sin encontrar ninguna pantalla bloqueante de registro o inicio de sesión, tanto con conexión como en modo avión.
- **SC-002**: El 100% de los usuarios anónimos que vinculan un correo y contraseña conservan el mismo identificador único de usuario (`uid`) y mantienen intactos el 100% de sus datos locales previos y grupos activos.
- **SC-003**: El 0% de los inicios de sesión en dispositivos con datos locales previos producen sobrescritura silenciosa; el 100% exigen selección explícita en el diálogo de resolución de conflictos.
- **SC-004**: Ante errores temporales de red o servidor, el 100% de los eventos de sincronización pendientes siguen el esquema de reintentos (`2 s → 4 s → 8 s → 16 s → 32 s`, máx. 5 intentos) y se pausan/reanudan sin pérdida de datos al recuperar conectividad o reabrir la app.
- **SC-005**: El 100% de las solicitudes confirmadas de eliminación de cuenta completadas en el servidor son idempotentes (doble envío sin error ni inconsistencia), borran perfil/vehículos en cascada, anonimizan bitácoras compartidas como *"Usuario eliminado"* y limpian el dispositivo únicamente tras recibir confirmación exitosa del servidor (0% de limpiezas locales prematuras ante fallo).
- **SC-006**: 0 ocurrencias de credenciales de sesión, tokens de refresco, cabeceras de autorización, contraseñas o correos electrónicos en logs de cliente o servidor, y 0 credenciales de sesión almacenadas en el almacén de preferencias no sensibles.

## Assumptions

- **Política de contraseñas**: Al no especificarse longitud mínima ni reglas de complejidad en las fuentes de verdad, se asume la política estándar por defecto del proveedor de autenticación hasta su confirmación en `/speckit-plan`.
- **Verificación de correo**: Se asume que la vinculación opcional a correo y contraseña no bloquea el respaldo inicial `Local → Nube` a la espera de verificación externa de correo, salvo ajuste explícito en `/speckit-plan`.
- **Cifrado de base de datos local**: En v1 se asume el cifrado nativo de disco del sistema operativo para el almacenamiento local; el cifrado adicional a nivel de archivo (p. ej., SQLCipher) queda explícitamente fuera de alcance (aplazado a v2).
- **Protección anti-bot**: Los controles de atestación de dispositivo (App Attest / Play Integrity) sobre el alta anónima quedan fuera de alcance en v1 (aplazados a v2).
- **Esquema detallado de contratos y cola local**: El esquema completo de `profiles`, el cuerpo de respuesta exacto de la operación de eliminación de cuenta y el diseño físico de la tabla `outbox` se definirán durante `/speckit-plan`, respetando las invariantes de `@packride/shared-types`.
- **Dependencias**: Esta *feature* se apoya en la fundación del monorepo y entorno local establecida en `FEAT-001`, y sirve de base para `FEAT-003` (membresía `uid` en grupos), `FEAT-006` (respaldo LWW de vehículos), `FEAT-011` (bitácora local y anonimización) y `FEAT-012` (purga periódica de cuentas anónimas inactivas `> 90 días`).
