# FEAT-002: Identidad Anónima y Persistencia Local-First

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-002`
- **Slug:** `identidad-anonima-y-persistencia-local-first`
- **Destino:** `docs/features/02-identidad-anonima-y-persistencia-local-first-feature.md`
- **Ámbito:** MVP v1 — Autenticación *Anonymous-First*, arranque offline, vinculación Email/Contraseña, *SyncEngine* (`outbox`) y borrado de cuenta (`account-delete`)
- **Prioridad:** P0 (ruta crítica de entrada y cumplimiento RGPD / tiendas)

### Propósito

Eliminar toda fricción de registro antes de salir a rodar ("la prueba de la gasolinera") mediante sesiones anónimas transparentes y operación 100% *Local-First*, permitiendo vinculación opcional con Email + Contraseña sin pérdida de `uid` ni sobrescritura silenciosa de datos locales, además de borrado de cuenta conforme a RGPD y tiendas.

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - `signInAnonymously()` en segundo plano al abrir la app (sin pantalla de login bloqueante).
  - Estado `LocalOnly` en primer arranque 100% offline (permite operar con SQLite/MMKV sin `uid` remoto y vincular al recuperar red).
  - Almacenamiento de JWT y *refresh tokens* exclusivamente en `expo-secure-store` (iOS Keychain / Android Keystore); `MMKV` solo para preferencias no sensibles de UI.
  - Vinculación opcional a `Email + Contraseña` mediante `updateUser({ email, password })` preservando el mismo `uid` y subiendo respaldo `Local -> Nube`.
  - *Log In* en dispositivo vacío (`Nube -> Local`) y en dispositivo con datos locales previos con modal explícito (*Restaurar nube* / *Fusionar* / *Mantener local*).
  - Motor `SyncEngine` con cola `outbox` en SQLite y política de reintentos con backoff exponencial + *jitter*.
  - Renovación automática de JWT y recuperación silenciosa si el `uid` anónimo fue purgado tras `> 90 días`.
  - Eliminación de cuenta y datos vía `POST /functions/v1/account-delete` (limpieza local solo tras `200 OK` remoto).
- **Excluido de esta *feature* / No-Scope v1:**
  - Proveedores OAuth sociales (Google, Apple Sign-In, Facebook, SMS/OTP) — prohibidos en v1 (`CONST-SEC-001`).
  - Cifrado adicional SQLCipher para SQLite local (v1 usa cifrado nativo de disco del SO; SQLCipher aplazado a v2).
  - Controles anti-bot App Attest / Play Integrity sobre `signInAnonymously()` (aplazado a v2).

### Contexto de negocio y técnico

Los viajeros abandonan la app si se les exige registrarse en el punto de encuentro. El backend usa Supabase Auth para emitir JWT válidos desde el primer momento y habilitar RLS real. Los datos individuales viven en SQLite local (fuente de verdad) y solo se respaldan en nube cuando el usuario se registra.

### Constitución y ADRs aplicables

- **Constitución:** `CONST-ARCH-003`, `CONST-CTR-001`, `CONST-CTR-002`, `CONST-CTR-003`, `CONST-SEC-001`, `CONST-SEC-003`, `CONST-SEC-004`, `CONST-SEC-005`.
- **ADRs:** `ADR-004` (Persistencia *Local-First* SQLite + MMKV + LWW), `ADR-005` (Identidad *Anonymous-First* sin pérdida de `uid`).

## Flujos, reglas de negocio y user stories

### Recorrido principal

1. **Primer arranque online (`P-01`):** La app invoca `signInAnonymously()` en segundo plano, guarda JWT/refresh en `expo-secure-store` y muestra la Pantalla de Inicio sin login bloqueante.
2. **Primer arranque offline (`P-01`):** Si falla por falta de red, la app entra en `LocalOnly`, permite configurar moto y preferencias en SQLite/MMKV (`owner_id = null`) y vincula un `uid` anónimo al recuperar cobertura.
3. **Crear cuenta opcional (`P-02`):** El usuario introduce `email + password`; `updateUser` vincula credenciales manteniendo el mismo `uid` y sube respaldo local (`Local -> Nube`).
4. **Iniciar sesión (`P-02`):** Si SQLite local está vacío, descarga respaldo (`Nube -> Local`). Si existen datos locales previos, abre modal obligatorio de resolución (*Restaurar nube* / *Fusionar* / *Mantener local*).
5. **Eliminar cuenta (`P-02`):** Tras confirmación explícita, llama a `POST /functions/v1/account-delete`. Solo al recibir `200 OK` remoto limpia SQLite/MMKV y vuelve a estado `Anonymous` limpio.

### Estados, transiciones y concurrencia

- **Estados de sesión:** `Init` -> `AnonReady` | `LocalOnly`; `Anonymous` -> `Linking` -> `Registered`; `Anonymous`/`SignedOut` -> `Restoring` | `ConflictResolutionModal` -> `Registered`; `Registered` -> `Deleting` -> `Deleted (Anon)`.
- **Edición concurrente en 2 dispositivos:** `Last-Write-Wins (LWW)` por `updated_at` (ISO-8601 UTC) en uso diario de usuarios registrados. **Excepción obligatoria:** en *Log In* con datos locales previos nunca hay sobrescritura silenciosa.
- **Reintentos `SyncEngine` (`outbox`):** Backoff exponencial con *jitter* **`2 s -> 4 s -> 8 s -> 16 s -> 32 s`** (máx. `5` intentos por evento) ante errores de red o `5xx`. Tras 5 fallos, el evento pasa a `paused` y se reanuda al recuperar conectividad (`NetInfo`) o reabrir la app.
- **`uid` anónimo purgado (`> 90 días`):** Conserva intactos moto y bitácoras en SQLite, genera un nuevo `uid` anónimo silencioso y muestra aviso discreto solo si se intenta abrir un grupo histórico remoto expirado.

### Reglas de negocio e invariantes

- Prohibido mostrar pantallas bloqueantes de login al abrir la app.
- Prohibido introducir OAuth social en v1.
- El borrado de cuenta debe ser idempotente, eliminar el usuario en Auth, borrar `profiles`/`vehicles` en cascada y anonimizar `trip_logs` compartidos (`user_id = NULL`, `display_name = 'Usuario eliminado'`).
- Prohibido registrar JWT, *refresh tokens*, cabeceras `Authorization`, contraseñas o emails en logs.
- Si falla el *Log In*, mostrar el mensaje exacto: *"Correo o contraseña incorrectos. Verifica tus datos e inténtalo de nuevo."* sin borrar datos locales.
- Si falla `account-delete`, mantener sesión y datos locales intactos y permitir reintentar.

### User stories trazables

- **US-01:** Acceso inmediato sin registro obligatorio (`AC-01.1`, `AC-01.2`, `AC-01.3`, `AC-01.4`).
- **US-02:** Registro opcional, respaldo y resolución de conflictos (`AC-02.1`, `AC-02.2`, `AC-02.3`, `AC-02.4`).

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

| Operación | Transporte / Ruta | Auth | Idempotencia | Notas |
| :--- | :--- | :--- | :--- | :--- |
| Crear sesión anónima | Supabase Auth `signInAnonymously()` | Pública | No | En segundo plano (`ADR-005`). |
| Vincular Email/Password | Supabase Auth `updateUser({ email, password })` | JWT anónimo | No | Preserva el mismo `uid`. |
| Eliminar cuenta y datos | Edge Fn `POST /functions/v1/account-delete` | JWT registrado/anónimo | Sí | Borra Auth/`profiles`/`vehicles`, anonimiza `trip_logs`. |

### DTOs, schemas y errores

- **Entidad `profiles`:** PK `id` (`uuid`, ref `auth.users.id`), almacenada en Supabase Postgres + caché SQLite.
- **Store cliente:** `useAuthStore` (Zustand) + adaptador de sesión en `expo-secure-store`.
- **Errores aplicables:** `UNAUTHORIZED` (`401`), `VALIDATION_ERROR` (`422`), errores `5xx` de red/servidor (disparan reintento en `outbox` o mantienen estado local intacto).

### Dependencias upstream y downstream

- **Upstream:** `FEAT-001` (monorepo, `@packride/shared-types`, Supabase local).
- **Downstream:** `FEAT-006` (respaldo LWW de `vehicles`), `FEAT-003` (membresía `uid` en grupos), `FEAT-011` (bitácora local/anonimización en `trip_logs`), `FEAT-012` (purga `pg_cron` `> 90 días`).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Arranque anónimo online):**
  - **Dado** una instalación nueva con conexión a internet,
  - **Cuando** el usuario abre la app,
  - **Entonces** se ejecuta `signInAnonymously()`, el JWT se guarda en `expo-secure-store` (no en `MMKV`) y se muestra `P-01` Inicio sin pantalla de login.
- **AC-02 (Primer arranque offline):**
  - **Dado** una instalación nueva sin cobertura móvil ni Wi-Fi,
  - **Cuando** el usuario abre la app y accede a `P-02`,
  - **Entonces** entra en estado `LocalOnly`, puede guardar datos locales (`owner_id = null`) y al recuperar red obtiene `uid` anónimo preservando los datos previos.
- **AC-03 (Vinculación sin pérdida de `uid`):**
  - **Dado** un usuario anónimo con grupos activos y datos locales,
  - **Cuando** completa *"Crear cuenta"* con email y contraseña válidos,
  - **Entonces** el `uid` permanece idéntico y los datos locales se respaldan en nube en segundo plano.
- **AC-04 (Conflicto explícito en *Log In*):**
  - **Dado** un dispositivo con datos locales previos en SQLite,
  - **Cuando** el usuario inicia sesión en una cuenta existente con respaldo en nube,
  - **Entonces** la app no sobrescribe en silencio y muestra el diálogo con opciones: *Restaurar nube*, *Fusionar* o *Mantener local*.
- **AC-05 (Eliminación de cuenta segura e idempotente):**
  - **Dado** un usuario registrado que confirma *"Eliminar mi cuenta y datos"*,
  - **Cuando** `POST /functions/v1/account-delete` responde `200 OK` (incluso ante doble envío),
  - **Entonces** el usuario desaparece de Auth, `profiles`/`vehicles` se borran en cascada, `trip_logs` compartidos quedan con `user_id = NULL` y `display_name = 'Usuario eliminado'`, y solo entonces se limpia SQLite/MMKV volviendo a sesión anónima.

### Casos borde

- Cancelación del modal `ConflictResolutionModal`: permanece en sesión actual sin mutar SQLite.
- Fallo de red en `account-delete`: mantiene sesión y datos locales intactos y permite reintentar.
- Error de email ya en uso al vincular cuenta: mantiene sesión anónima y muestra error inline recuperable.
- Expiración/purga de `refresh_token` anónimo (`> 90 días`): mantiene SQLite local y crea nuevo `uid` silencioso.

### Definition of Done (DoD)

- [ ] Tests de integración offline SQLite/MMKV (sin `uid`) y *outbox* (`SyncEngine` backoff) en verde.
- [ ] Test de integración `account-delete` (idempotencia, cascada y anonimización) en verde.
- [ ] Test E2E/humo (`Maestro`) validando arranque anónimo online/offline, preservación de `uid` en `updateUser` y modal de conflicto en *Log In*.
- [ ] Verificación de almacenamiento exclusivo de JWT en `expo-secure-store` y cero PII/tokens en logs.
- [ ] `ESLint`, `tsc --noEmit` y revisión adicional obligatoria de seguridad/backend por modificar `supabase/functions/account-delete`.

## Trazabilidad y preguntas abiertas

### Trazabilidad con fuentes de verdad

- `constitution.md` (`CONST-ARCH-003`, `CONST-CTR-003`, `CONST-SEC-001`, `CONST-SEC-003`, `CONST-SEC-004`, `CONST-SEC-005`).
- `docs/contratos_de_datos_y_api_packride_v1.md` (`§1.1`, `§1.3 #9-#10`, `§3.1`).
- `docs/matriz_de_flujos_y_estados_packride_v1_0.md` (`P-01`, `P-02`, `§2`, `§3`, `OPEN-02`, `OPEN-03`, `OPEN-04`).
- `docs/architecture_decision_records_adr_packride_v1.md` (`ADR-004`, `ADR-005`).
- `docs/prd_y_alcance_mvp_packride.md` (`US-01`, `US-02`).
- `docs/threat_model_y_requisitos_de_seguridad_y_privacidad_packride_v1.md` (`§3.1`, `§3.5`, `§4.2`, `T-10`, `T-13`).

### Preguntas abiertas y supuestos bloqueantes

- `[TBD]` **Esquema completo de `profiles` y payload exacto de respuesta de `POST /functions/v1/account-delete`**: el contrato solo fija `profiles.id` y el efecto de anonimización (`user_id = NULL`, `display_name = 'Usuario eliminado'`), pero no el DTO completo ni la tabla `outbox` en SQLite; definir en `/speckit-plan`.
- `[TBD]` **Regla exacta de la opción *Fusionar* en `ConflictResolutionModal`**: las fuentes no detallan si la fusión aplica LWW por entidad/campo (`vehicles` + unión de `trip_logs`) o qué ocurre ante conflicto de `vehicles` activos. Bloqueante para `/speckit-specify` de casos borde de *Log In*.
- `[SUPUESTO]` **Validación de política de contraseña** en `updateUser({ email, password })`: los documentos no fijan longitud mínima ni requisitos de complejidad; se asume la configuración estándar de Supabase Auth hasta confirmar en `/speckit-plan`.
