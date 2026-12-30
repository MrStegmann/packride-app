# Feature Specification: Monorepo y Fundación Compartida

**Feature Branch**: `001-monorepo-shared-foundation`

**Created**: 2026-12-30

**Status**: Draft

**Input**: User description: "@[d:\Github\PackRide\docs\features\01-monorepo-y-fundacion-compartida-feature.md]"

## Clarifications

### Session 2026-12-30

- Q: ¿Qué contratos debe incluir `@packride/shared-types` en `FEAT-001`? → A: Solo convenciones globales (UUID v4, ISO-8601 UTC, estructura de error), el catálogo de 10 códigos de error y los 10 enums/paleta base (`FR-007`–`FR-009`); los DTOs de negocio se incorporan en cada *feature* (`FEAT-002+`).
- Q: ¿Qué deben contener `packages/geo-core`, `packages/voice-intents` y `packages/vehicle-catalog` al cerrar `FEAT-001`? → A: Esqueletos compilables vacíos (configuración del paquete, exportación raíz mínima y prueba de humo), listos para recibir lógica en `FEAT-002+`.
- Q: ¿Cómo deben aplicarse en CI los umbrales de cobertura (`≥ 85%` y `≥ 70%` de `CONST-QA-002`) durante `FEAT-001`? → A: Reporte de cobertura en todo el monorepo con bloqueo estricto (`≥ 85%` líneas/ramas) en `@packride/shared-types`; en el resto de paquetes el bloqueo se activa al incorporar lógica real en `FEAT-002+`.
- Q: ¿Qué herramienta de escaneo automatizado de secretos debe bloquear Pull Requests en CI? → A: `Gitleaks` (*open source*) ejecutado como paso bloqueante en GitHub Actions en cada Pull Request.
- Q: ¿Qué debe incluir `supabase/migrations/` al finalizar `FEAT-001`? → A: Una migración base inicial que habilite las extensiones comunes (p. ej., PostGIS) sin tablas de negocio, acompañada de 1 prueba `pgTAP` de humo que verifique la migración y el entorno.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Setup Reproducible del Espacio de Trabajo y Paquetes Compartidos (Priority: P1)

Como desarrollador de PackRide, quiero instalar dependencias desde la raíz del repositorio y compilar de forma incremental los paquetes compartidos, la aplicación móvil y los módulos compartidos consumidos por el backend, para trabajar desde una fuente única de verdad sin duplicar contratos ni lógica pura de dominio.

**Why this priority**: Es la base bloqueante para todas las *features* de producto (`FEAT-002` a `FEAT-012`). Sin una estructura de repositorio compartida y verificable desde el primer cambio, los tipos, validaciones y reglas de dominio divergirán entre el cliente móvil y el servidor.

**Independent Test**: En un entorno limpio, un desarrollador ejecuta la instalación bloqueada desde el archivo de bloqueo y lanza la verificación y compilación de todo el espacio de trabajo. Todos los paquetes compartidos, el cliente móvil base y los módulos compartidos del servidor compilan sin errores ni dependencias cruzadas prohibidas.

**Acceptance Scenarios**:

1. **Given** un entorno de desarrollo limpio con el repositorio clonado, **When** se ejecuta la instalación reproducible usando el archivo de bloqueo y se lanza la compilación y verificación de tipos del espacio de trabajo, **Then** los paquetes compartidos (`shared-types`, `geo-core`, `voice-intents`, `vehicle-catalog`), la aplicación móvil base y los módulos compartidos del servidor se resuelven y compilan sin errores.
2. **Given** un paquete compartido (`shared-types`, `geo-core`, `voice-intents`, `vehicle-catalog`), **When** se inspeccionan sus dependencias, **Then** no depende de capacidades nativas exclusivas del cliente móvil ni de APIs exclusivas del entorno de servidor.
3. **Given** la aplicación móvil base configurada para compilaciones de desarrollo nativas, **When** se prepara la estructura del proyecto móvil, **Then** las carpetas nativas de ambas plataformas objetivo (iOS y Android) existen bajo control de versiones y listas para recibir la configuración de desarrollo nativa.
4. **Given** un cambio en un módulo compartido, **When** se recompila el espacio de trabajo, **Then** solo se reconstruyen y verifican los paquetes afectados y sus consumidores dependientes (compilación incremental).

---

### User Story 2 - Contratos Compartidos, Catálogo de Errores y Enums Validables (Priority: P1)

Como desarrollador de PackRide (cliente o backend), quiero consumir un único catálogo centralizado de tipos, esquemas de validación en frontera, enums de dominio y formato normalizado de errores, para garantizar que el cliente móvil y las funciones del servidor acepten y rechacen exactamente los mismos datos.

**Why this priority**: Garantiza consistencia contractual desde el primer día (`CONST-CTR-001`, `CONST-CTR-002`) y evita que fallos silenciosos de validación o errores inconsistentes lleguen a las *features* funcionales.

**Independent Test**: Se ejecutan pruebas de contrato que pasan *payloads* válidos e inválidos (errores HTTP, identificadores, marcas de tiempo y enums fuera del catálogo permitido) a través de los validadores exportados por el paquete de contratos compartidos y se comprueba el rechazo estructurado de cualquier valor inválido.

**Acceptance Scenarios**:

1. **Given** el catálogo de errores normalizado del paquete de contratos compartidos, **When** se valida una respuesta de error estructurada con `{ error: { code, message, details } }` y un código permitido (`UNAUTHORIZED`, `FORBIDDEN_NOT_LEADER`, `FORBIDDEN_COPILOT_VOTE`, `LEADER_CHANGE_BLOCKED_DRIVING`, `PROPOSAL_ALREADY_CLOSED`, `INVALID_ROUTE_TRANSITION`, `VALIDATION_ERROR`, `GEO_OUT_OF_COVERAGE`, `UPSTREAM_ROUTING_ERROR`, `UPSTREAM_TIMEOUT`), **Then** la validación se acepta correctamente y asocia el código HTTP canónico correspondiente (`401`, `403`, `409`, `422`, `502`, `504`).
2. **Given** un *payload* con un código de error no registrado, una estructura de error incompleta o un identificador / marca de tiempo que no cumpla el formato obligatorio (UUID v4 / ISO-8601 UTC), **When** se somete a validación, **Then** la validación rechaza el *payload* con un error estructurado identificando el campo inválido.
3. **Given** los enums compartidos (`PoiCategory`, `MemberRole`, `ClaimStatus`, `FuelType`, `MARKER_COLOR_PALETTE`, `Top3Layout`, `TripStatus`, `ProposalStatus`, `VoteValue`, `VoiceIntent`), **When** se valida un valor fuera del catálogo permitido (por ejemplo, un color fuera de la paleta cerrada de 9 colores o un combustible distinto de `gasolina_95`, `gasolina_98`, `diesel`, `electrico`), **Then** la validación rechaza el valor con un error estructurado.
4. **Given** una modificación incompatible en cualquier contrato compartido, **When** se prepara el cambio para revisión, **Then** los datos de prueba (*fixtures*) y simulaciones (*mocks*) asociados se actualizan en el mismo cambio para mantener las pruebas de contrato en verde.

---

### User Story 3 - Gates Automatizados de Calidad, Base de Datos Efímera y Seguridad en CI (Priority: P2)

Como revisor técnico o responsable de calidad, quiero que cada Pull Request ejecute automáticamente verificaciones bloqueantes de estilo, tipos, pruebas unitarias y de contrato, migraciones de base de datos desde cero en un entorno local efímero y escaneo de secretos, para impedir que regresiones estructurales o filtraciones de credenciales se integren en la rama principal.

**Why this priority**: Activa desde el primer Pull Request las salvaguardas obligatorias de calidad y seguridad (`CONST-QA-001` a `CONST-QA-004`, `CONST-SEC-003`, `CONST-SEC-004`) sin incurrir en costes de infraestructura permanente (*staging* €0).

**Independent Test**: Se abre un Pull Request (o se ejecuta la verificación automatizada) en tres escenarios controlados: uno limpio (debe pasar todos los *checks*), uno con un error de estilo/tipos/migración SQL (debe fallar y bloquear la integración) y uno con un secreto sintético simulado (debe ser detectado y bloqueado).

**Acceptance Scenarios**:

1. **Given** un Pull Request con código válido, migraciones SQL limpias y pruebas deterministas en verde, **When** se ejecuta el *pipeline* de integración continua, **Then** todos los *checks* obligatorios (estilo, verificación de tipos, pruebas unitarias con reporte de cobertura, pruebas del servidor, migraciones desde cero + pruebas de base de datos en instancia local efímera y escaneo de secretos) finalizan en verde.
2. **Given** un Pull Request que introduce un error de estilo, un fallo de tipos, una prueba rota o una migración SQL inválida, **When** se ejecuta el *pipeline* de integración continua, **Then** el *check* correspondiente falla y bloquea la integración (*merge*).
3. **Given** un Pull Request que contiene un secreto simulado o credencial expuesta en código, configuración o datos de prueba, **When** se ejecuta el escaneo automatizado de secretos en integración continua, **Then** el *pipeline* falla y bloquea la integración.
4. **Given** las suites de pruebas automatizadas del repositorio, **When** se ejecutan en integración continua o en paralelo, **Then** se ejecutan con **0 reintentos** en pruebas unitarias y de contrato, utilizan simulaciones deterministas para cualquier frontera externa y emplean datos 100% sintéticos ubicados dentro de España sin colisiones entre ejecuciones.

---

### Edge Cases

- **Resolución dual cliente/servidor:** Los módulos compartidos deben poder importarse tanto desde el entorno del cliente móvil como desde el entorno del servidor sin errores de resolución de rutas ni incompatibilidades por extensiones de archivo.
- **Ejecución paralela y limpieza de pruebas:** Las ejecuciones concurrentes de suites en integración continua no deben colisionar en identificadores ni depender de llamadas reales a servicios externos de terceros.
- **Base de datos efímera desde cero:** La migración base inicial (sin tablas de negocio, solo extensiones comunes como PostGIS) debe aplicarse limpiamente desde cero en una instancia local efímera y superarse mediante al menos una prueba `pgTAP` de humo.
- **Ausencia de secretos y PII en *fixtures*:** Ningún *fixture* de ruta o ejemplo de prueba puede incluir coordenadas personales reales, tokens reales, correos reales ni datos fuera de España.
- **Frontera de plataforma en paquetes compartidos:** Una importación accidental de una API nativa móvil o de una API exclusiva del servidor dentro de `packages/*` debe detectarse y bloquearse en revisión o verificación estática.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: El repositorio DEBE estructurarse como un monorepo con espacios de trabajo claramente separados para la aplicación móvil (`apps/mobile`), los paquetes compartidos (`packages/shared-types`, `packages/geo-core`, `packages/voice-intents`, `packages/vehicle-catalog`) y los recursos de backend/base de datos (`supabase/`). En `FEAT-001`, `geo-core`, `voice-intents` y `vehicle-catalog` se entregan como esqueletos compilables vacíos con exportación raíz mínima y prueba de humo, sin lógica de negocio de `FEAT-002+`.
- **FR-002**: El espacio de trabajo DEBE permitir compilación y verificación incremental con resolución reproducible de dependencias a partir de un archivo de bloqueo (*lockfile*).
- **FR-003**: El cliente móvil base DEBE estar preparado para compilaciones de desarrollo nativas con sus proyectos nativos de iOS y Android bajo control de versiones.
- **FR-004**: El paquete de contratos compartidos (`@packride/shared-types`) DEBE ser la única fuente de verdad para tipos de transferencia de datos (DTOs), esquemas de validación en frontera, enums de dominio y catálogo de errores normalizado consumidos por el cliente móvil y el servidor. En `FEAT-001`, el alcance se limita a las convenciones globales (`FR-007`), el catálogo de errores base (`FR-008`) y los enums/paleta base (`FR-009`); los DTOs de negocio se añaden incrementalmente en cada *feature* (`FEAT-002+`).
- **FR-005**: Ningún paquete en `packages/*` DEBE depender de APIs nativas del dispositivo móvil ni de APIs exclusivas del entorno de ejecución del servidor.
- **FR-006**: Queda prohibido duplicar definiciones de tipos DTO, esquemas de validación, catálogo de errores o lógica pura de dominio entre `apps/mobile` y `supabase/functions`.
- **FR-007**: El paquete `@packride/shared-types` DEBE definir y validar las convenciones globales obligatorias: identificadores en formato UUID v4, marcas de tiempo en formato ISO-8601 UTC y estructura estándar de error `{ error: { code, message, details } }`.
- **FR-008**: El catálogo de errores base en `@packride/shared-types` DEBE incluir los siguientes códigos y mapeos HTTP canónicos: `UNAUTHORIZED` (`401`), `FORBIDDEN_NOT_LEADER` (`403`), `FORBIDDEN_COPILOT_VOTE` (`403`), `LEADER_CHANGE_BLOCKED_DRIVING` (`409`), `PROPOSAL_ALREADY_CLOSED` (`409`), `INVALID_ROUTE_TRANSITION` (`409`), `VALIDATION_ERROR` (`422`), `GEO_OUT_OF_COVERAGE` (`422`), `UPSTREAM_ROUTING_ERROR` (`502`), `UPSTREAM_TIMEOUT` (`504`).
- **FR-009**: El paquete `@packride/shared-types` DEBE exportar y validar los enums compartidos base: `PoiCategory`, `MemberRole`, `ClaimStatus`, `FuelType` (`gasolina_95`, `gasolina_98`, `diesel`, `electrico`), `MARKER_COLOR_PALETTE` (9 colores hexadecimales cerrados de alto contraste), `Top3Layout`, `TripStatus`, `ProposalStatus`, `VoteValue` y `VoiceIntent`.
- **FR-010**: Todo cambio incompatible en un contrato compartido DEBE incluir en el mismo cambio la actualización de sus datos de prueba (*fixtures*) y simulaciones (*mocks*).
- **FR-011**: El repositorio DEBE contar con una configuración compartida de análisis estático (estilo) y verificación de tipos aplicable a todos los paquetes del monorepo.
- **FR-012**: El repositorio DEBE contar con configuración de pruebas automatizadas para paquetes/cliente (con reporte de cobertura y **0 reintentos**), pruebas de funciones del servidor y pruebas de base de datos sobre una instancia local efímera. En `FEAT-001`, el umbral bloqueante de cobertura (`≥ 85%` en líneas y ramas) se exige en `@packride/shared-types`; el resto de paquetes emiten reporte y activarán su umbral constitucional (`CONST-QA-002`) al incorporar lógica real en `FEAT-002+`.
- **FR-013**: El flujo de integración continua DEBE ejecutar en cada Pull Request los siguientes *gates* bloqueantes: análisis estático, verificación de tipos, pruebas automatizadas con reporte de cobertura, aplicación limpia de `supabase/migrations/` desde cero junto con pruebas de base de datos en entorno local efímero, pruebas de funciones del servidor y escaneo automatizado de secretos con `Gitleaks` (*open source*).
- **FR-014**: Todos los datos de prueba (*fixtures*) y configuraciones de integración continua DEBEN ser 100% sintéticos (rutas sintéticas dentro de España) y contener cero secretos o información personal real (PII).
- **FR-015**: La integración continua DEBE estar diseñada para operar sin entorno de *staging* permanente en la nube (coste €0), utilizando únicamente instancias locales efímeras durante la ejecución del *pipeline*.
- **FR-016**: El proceso de integración de cambios en la rama principal DEBE exigir revisión por pares (mínimo 1 aprobación; revisión adicional obligatoria de seguridad/backend cuando se modifiquen migraciones SQL, políticas de acceso o funciones del servidor).

### Key Entities *(include if feature involves data)*

- **Espacio de trabajo del monorepo**: Estructura raíz que agrupa la aplicación móvil (`apps/mobile`), los cuatro paquetes compartidos (`shared-types`, `geo-core`, `voice-intents`, `vehicle-catalog`) y los artefactos de backend/base de datos (`supabase/`).
- **Catálogo de errores normalizado**: Conjunto cerrado de códigos de error de dominio asociados a códigos de estado HTTP canónicos y a una estructura de respuesta común (`error.code`, `error.message`, `error.details`).
- **Enums compartidos de dominio**: Conjuntos cerrados de valores válidos reutilizados en todo el producto (`PoiCategory`, `MemberRole`, `ClaimStatus`, `FuelType`, `MARKER_COLOR_PALETTE`, `Top3Layout`, `TripStatus`, `ProposalStatus`, `VoteValue`, `VoiceIntent`).
- **Migraciones base de base de datos**: Migración SQL inicial versionada y reproducible que habilita las extensiones comunes necesarias (p. ej., PostGIS) sin tablas de negocio, aplicable limpiamente desde cero en un entorno local efímero y verificada con una prueba `pgTAP` de humo.
- **Fixtures sintéticos**: Datos de prueba deterministas ubicados en España, libres de PII y secretos reales, alineados con los esquemas de contrato compartidos.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Un desarrollador en un entorno limpio puede instalar dependencias desde el archivo de bloqueo y completar la compilación y verificación de tipos de todo el monorepo con **0 errores** en el primer intento.
- **SC-002**: El **100%** de los 10 códigos de error base y de los 10 conjuntos de enums/paletas definidos en esta especificación cuentan con validación estricta que acepta valores válidos y rechaza con error estructurado cualquier valor fuera de catálogo.
- **SC-003**: **0** paquetes en `packages/*` contienen importaciones de APIs nativas del dispositivo móvil o exclusivas del servidor.
- **SC-004**: El **100%** de los Pull Requests con errores inducidos (estilo, tipos, migración SQL inválida o secreto simulado) resultan bloqueados automáticamente por el *pipeline* de integración continua antes de poder integrarse.
- **SC-005**: Las pruebas unitarias y de contrato se ejecutan con **0 reintentos**, **0 llamadas reales** a APIs externas y **0 colisiones** en ejecuciones paralelas.
- **SC-006**: Las migraciones base de base de datos se aplican limpiamente desde cero en una instancia local efímera sin intervención manual ni infraestructura permanente en la nube (**coste €0** en entorno de *staging*/CI).
- **SC-007**: El **100%** de los archivos del repositorio y *fixtures* de prueba superan el escaneo automatizado de secretos sin hallazgos abiertos.

## Assumptions

- **Alcance estrictamente fundacional**: Esta *feature* no implementa pantallas de interfaz de usuario, navegación, GPS, voz, mapas ni lógica de negocio de producto (`FEAT-002` a `FEAT-012`), ni aplicaciones web o de escritorio (fuera de alcance v1).
- **Decisiones técnicas diferidas a `/speckit-plan`**: Las versiones exactas del *toolchain* (entornos de ejecución, gestor de paquetes, SDK móvil, compilador de tipos y herramientas CLI) y la estrategia concreta de resolución dual de importaciones entre el empaquetador móvil y el entorno del servidor se fijarán en `/speckit-plan` sin alterar el alcance funcional descrito aquí.
- **Herramienta de escaneo de secretos**: Conforme a `GOV-04` de la Constitución, se utiliza `Gitleaks` (*open source*) como paso bloqueante en GitHub Actions (coste €0 tanto en repositorios públicos como privados).
- **Entorno de CI sin *staging* permanente**: Se asume el uso de GitHub Actions con instancia local efímera de base de datos en cada ejecución para cumplir con la restricción de coste €0 de v1.
- **Revisión diferenciada por riesgo**: Las reglas de protección de rama en el repositorio Git aplicarán el requisito de 1 aprobación general y revisión adicional de seguridad/backend para cambios en migraciones, políticas de acceso o funciones del servidor (`CONST-QA-003`).
- **Trazabilidad documental**: Esta especificación deriva de `FEAT-001`, la Constitución (`CONST-ARCH-001`, `CONST-CTR-001`, `CONST-CTR-002`, `CONST-SEC-003`, `CONST-SEC-004`, `CONST-QA-001` a `CONST-QA-004`), `ADR-001`, `ADR-002`, `ADR-006`, Contratos de Datos y API v1.1 (`§2.1`, `§3.2`) y Estrategia de Pruebas y DoD v1.1 (`§1`–`§4`).
