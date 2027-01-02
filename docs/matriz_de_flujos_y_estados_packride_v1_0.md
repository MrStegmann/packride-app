# Matriz de Flujos y Estados — PackRide (v1.1)

**Rol:** Senior Product Designer (Estados técnicos, concurrencia, reglas de negocio y casos borde)  
**Fuentes de verdad y precedencia aplicada:**  
1. **Contrato de Datos y API v1.1** (estados, errores, payloads, máquinas de estado)  
2. **ADR** (ADR-001 a ADR-012: auth, offline, reintentos, voz, GPS)  
3. **PRD / Alcance y MVP v1.0** (US-01 a US-13, AC y No-Scope)  
4. **Documento de Diseño (SDD) v1.7** (contexto visual/UX complementario)  
**Estado:** Consolidado v1.1 — Preguntas abiertas (`OPEN-01` a `OPEN-07`) resueltas.

> **Alcance estricto v1:** No se incluyen pagos in-app, OAuth social (Apple/Google/SMS), chat/VoIP, filtros automáticos de hotel por rating/precio, CarPlay/Android Auto ni expulsión de miembros.

---

## 1. Inventario de Pantallas y Flujos Críticos (v1)

| ID | Pantalla / Vista | Rol en el flujo principal | Precondiciones de acceso | Trazabilidad (US / Contrato / ADR) |
| :--- | :--- | :--- | :--- | :--- |
| **P-01** | **Inicio (Gestión de Grupos)** | Hub limpio y anónimo. Lista grupos activos/históricos y permite crear grupo o escanear QR. **Regla estricta:** no permite abrir el mapa directamente. | Ninguna. Primer arranque ejecuta `signInAnonymously()` en segundo plano (sin login bloqueante). | US-01, ADR-005, SDD §5.1 |
| **P-02** | **Perfil y Configuración** | Gestión de identidad opcional (`Email + Contraseña`), borrado de cuenta, ficha técnica de moto (catálogo offline o manual) y preferencias de mapa/voz/snooze. | Accesible desde icono superior en P-01. En marcha (`IS_DRIVING`), bloqueado para conductores; libre para Copiloto. | US-01, US-02, US-11, `profiles`, `vehicles`, `account-delete`, ADR-004, ADR-005 |
| **P-03** | **Escáner QR / Deep Link de Invitación** | Une al usuario a una sala existente y permite reclamar una plaza `unclaimed` pre-registrada o entrar como nuevo miembro. | Permiso de cámara (para QR) o apertura desde Deep Link/WhatsApp. | US-03, `groups`, `group_members`, SDD §5.3 |
| **P-04** | **Lobby del Grupo (Sala de Operaciones)** | Administración de miembros (`unclaimed`/`claimed`), asignación de Líder (solo en parado), asignación de Copiloto (máx. 1 por vehículo), panel de telemetría/autonomía, reglas de consenso, invitaciones y **botón explícito de Fin de Viaje**. | Pertenecer al grupo (o ser creador). | US-03, US-04, US-11, US-12, `trip-complete`, ADR-011, SDD §5.3 |
| **P-05** | **Vista de Mapa — Modo Planificación** | Previsualización de ruta liderada, POIs de 5 categorías y salida hacia el viaje. | Acceder desde P-04 (*Abrir Mapa*) con ruta definida (o definiéndola si es Líder). | US-05, US-07, `group_routes`, `routing-proxy`, `pois-proxy`, SDD §5.4 |
| **P-06** | **Vista de Mapa — Modo Conducción** | HUD de navegación en vivo: *culling* trasero, capas `z-index`, Top 3 anti-desvío, cámara 3D, telemetría vial, *Dead Reckoning* y protocolo de desvío. | Pulsar *"Iniciar viaje"* desde P-05. Activa *Foreground Service* GPS y caché offline del corredor ($\pm 2\text{ km}$). | US-04, US-06, US-07, US-08, US-12, `telemetry_frame`, ADR-011, SDD §6 |
| **P-07** | **Widget No Invasivo de Alertas + Voz (Overlay en P-06)** | Tarjeta flotante con botones espejo exactos de comandos de voz (`Sí`, `No`, `Posponer`) para consenso de paradas, recordatorios con *snooze* y alertas de desvío al Líder. | Viaje activo en P-06 (o recepción de evento `stop_proposals` / alerta de umbral). | US-09, US-10, US-11, US-12, `stop_proposals`, `stop_votes`, `@packride/voice-intents`, ADR-012 |
| **P-08** | **In-App Browser (Alojamientos)** | Exploración y reserva externa de alojamientos en destino. Al cerrar, dispara modal para fijar el alojamiento en el mapa (y como destino final si es Líder). | En parado para conductores, o **libre en marcha para Copiloto**. | US-13, US-04, SDD §7.5 |

---

## 2. Matriz de Transiciones y Estados

> **Convención:** Los estados de dominio de `stop_proposals` siguen estrictamente el **Contrato de Datos v1.1** (`∅ → pending → approved | rejected | expired_approved | expired_rejected`).

| Pantalla / Flujo | Estado actual | Evento / Acción | Condición / Regla | Estado destino | Respuesta UI / Feedback | Error / Fallback |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **P-01 Inicio (Auth Anónimo)** | `Init` | Apertura de la app por 1ª vez | Hay conexión a internet | `AnonReady` | Ejecuta `signInAnonymously()` en segundo plano; muestra lista de grupos (vacía) sin pantalla de login. | Si falla por falta de red: entra a `LocalOnly` (AC-01.4), permite crear/editar moto en P-02 y vincula `uid` al recuperar red. |
| **P-01 Inicio (Grupos)** | `AnonReady` | Carga de grupos locales + remotos | No existen grupos creados ni unidos | `EmptyState` | Muestra estado vacío con CTAs primarios: **Crear nuevo grupo** y **Escanear QR**. | Si hay error de lectura remota, muestra caché SQLite de grupos con badge discreto de *"Sin conexión — Mostrando datos locales"*. |
| **P-02 Perfil (Registro)** | `Anonymous` | Tap en *"Crear cuenta"* (Email + Password) | Email válido y contraseña válida | `Linking` → `Registered` | Vincula credenciales preservando el mismo `uid` (no pierde grupos). Sube respaldo local en segundo plano (`Local → Nube`). | Error de email ya en uso / red: mantiene sesión anónima intacta y muestra error inline recuperable. |
| **P-02 Perfil (Login)** | `Anonymous` / `SignedOut` | Tap en *"Iniciar sesión"* | Dispositivo local **vacío** (sin moto ni historial) | `Restoring` → `Registered` | Descarga respaldo de nube (`Nube → Local`) y puebla SQLite. | Mensaje exacto: *"Correo o contraseña incorrectos. Verifica tus datos e inténtalo de nuevo."* (sin borrar datos locales). |
| **P-02 Perfil (Login)** | `Anonymous` / `SignedOut` | Tap en *"Iniciar sesión"* | Existen **datos locales previos** en SQLite | `ConflictResolutionModal` | **Nunca sobrescribe en silencio.** Muestra diálogo explícito: *Restaurar nube* / *Fusionar* / *Mantener local*. | Si el usuario cancela el diálogo, permanece en sesión actual sin mutar SQLite. |
| **P-02 Perfil (Cuenta)** | `Registered` | Tap en *"Eliminar mi cuenta y datos"* | Confirmación explícita del usuario | `Deleting` → `Deleted (Anon)` | Invoca `account-delete`. **Solo tras recibir `200 OK` remoto** limpia SQLite/MMKV local y vuelve a estado `Anonymous` limpio. | Si falla red o el servidor devuelve error, **mantiene la sesión y los datos locales intactos** y muestra aviso para reintentar. |
| **P-02 Perfil (Vehículo)** | `EditingVehicle` | Guardar ficha (catálogo o manual) | `tank_capacity_l > 0`, `avg_consumption_l_100km > 0`, `0 ≤ initial_fuel_pct ≤ 100`, `fuel_type` en enum | `SavedLocal` | Persiste en SQLite (`is_active: true`, `updated_at` ISO-8601 UTC). Si es `Registered`, encola sync LWW. | Validación fallida: marca campos inválidos sin guardar. Sin ficha técnica, grupo muestra consumo como *"No configurado"*. |
| **P-04 Lobby (Roles)** | `Idle (Parado)` | Reasignar Líder | `IS_DRIVING == false` | `LeaderUpdated` | Actualiza `group_members` (`leader`), añade halo/corona en mapa y sincroniza en todos los clientes. | Si `IS_DRIVING == true`: botón **bloqueado/deshabilitado** con mensaje de seguridad vial (no permite mutar). |
| **P-04 Lobby (Copiloto)** | `Idle` | Vincular usuario como Copiloto | Vehículo tiene `0` copilotos asignados | `CopilotAssigned` | Marca `is_copilot: true`. Ese usuario queda exento de bloqueos `IS_DRIVING` (excepto editar ruta/votar quórum). | Si el vehículo ya tiene **1 Copiloto**, bloquea la acción hasta desvincular al actual. |
| **P-04 Lobby (Fin de viaje)** | `TripActive` | Líder pulsa *"Finalizar viaje"* | Solo ejecutable por rol `leader` | `CompletingTrip` → `TripFinished (Lobby)` | Ejecuta `trip-complete` con `Idempotency-Key`, guarda trazado y estadísticas en SQLite local (bitácora) y **mantiene el grupo unido**. | Si no hay red al finalizar: guarda bitácora en SQLite local y encola evento `outbox` para sincronizar `trip-complete` al reconectar. |
| **P-05/P-06 Mapa (Seguridad)** | `Idle / Stationary` | Velocidad GPS `> 15 km/h` por `> 5 s` | No es `Copiloto` | `IS_DRIVING = true` | Bloquea cambio de líder y exploración web de alojamientos. Destaca gasolineras (`1.25x`) vs otros POIs (`0.85x`, `65%` opacidad). | Si se pierde señal GPS en marcha, mantiene el **último estado seguro (`IS_DRIVING = true`)** hasta recuperar lectura válida o permanecer `< 5 km/h` por `> 10 s`. |
| **P-05/P-06 Mapa (Seguridad)** | `IS_DRIVING = true` | Velocidad GPS `< 5 km/h` por `> 10 s` | Lectura sostenida | `IS_DRIVING = false` | Libera bloqueos de interacción en parado y permite abrir `In-App Browser` (P-08). | N/A |
| **P-06 Mapa (Render & Red)** | `DrivingOnline` | Pérdida de cobertura de red | Último paquete `telemetry_frame` recibido | `DeadReckoning` | Proyecta compañeros sobre polilínea con $\bar{v}_{\text{grupo}}$ o $v_{\text{ref}}$; marcador semitransparente + etiqueta *"Posición estimada (Sin señal)"*. | Al recuperar cobertura, reemplaza inmediatamente por telemetría real sin saltos bruscos de cámara. |
| **P-06 Mapa (Próxima Parada)** | `DrivingActive` | `s_usuario > s_salida + 30 m` o `dist(gasolinera_1) <= 5.0 km` / `ETA <= 4 min` | Parada más cercana por tipo (`fuel`, `restaurant`, `rest_area` solo si es puramente de descanso) con `oneway=yes` / $\Delta d \le 1.5\text{ km}$ / $\Delta t \le 3\text{ min}$ | `NearestStopUpdated` | Expulsa la parada superada y sube la siguiente válida. Unifica iconos en 1 botón si coinciden o están próximas (`rest_area`+`fuel`, `fuel`+`restaurant`). Si `gasolinera_1` alcanza $\le 5.0\text{ km}$ o $\le 4\text{ min}$, muestra 2.º botón con distancia absoluta desde el conductor (histéresis $> 5.5\text{ km}$ / $> 4.5\text{ min}$, pre-calentamiento $\le 6.0\text{ km}$). | Si `pois-proxy` falla o no hay red, usa caché local de POIs del corredor (`± 2 km`). |
| **P-06 Mapa (Desvío)** | `OnRoute` | Integrante por delante se desvía `> 150 m` | `s_integrante > s_usuario` | `OffRouteWarning` | Contorno ámbar discreto en su icono durante **$30\text{ s}$** y luego se detiene para no distraer. | Si sigue fuera y supera `off_route_leader_alert_km` (def. `> 3 km`), envía alerta solo al Líder (*"¿Continúa la ruta?"* `Sí`/`No`). `No` oculta su marcador (`is_hidden_on_map`), **jamás expulsa**. |
| **P-07 Consenso de Paradas** | `∅` | Miembro `claimed` (incl. Copiloto) propone parada | Voz o botón de añadir parada en POI / Próxima Parada | `pending` | Crea `stop_proposals` (con `client_proposal_id` idempotente), arranca temporizador de **$10\text{ s}$**, alerta visual + TTS y ventana automática de escucha `8 s`. | Estados terminales no admiten transiciones salientes (contrato v1.1). |
| **P-07 Consenso de Paradas** | `pending` | Votos `yes` alcanzan $\ge 75\%$ **o** Líder vota `yes` | Dentro de ventana de `10 s` | `approved` | Inserción atómica del *waypoint* en `group_routes` y sincronización en todos los dispositivos. | Si falla la inserción en `routing-proxy`, notifica por TTS/banner *"No se pudo recalcular la ruta. Manteniendo ruta actual."* y permite reintentar. |
| **P-07 Consenso de Paradas** | `pending` | Votos `no` alcanzan $\ge 75\%$ **o** Líder vota `no` | Dentro de ventana de `10 s` | `rejected` | Cierra Widget y notifica por TTS/visual que la parada fue descartada. | N/A |
| **P-07 Consenso de Paradas** | `pending` | Timer alcanza `10 s` sin consenso ni voto Líder | Categoría `fuel` o `rest_area` | `expired_approved` | Aprueba automáticamente e inserta *waypoint* en `group_routes` (Q-01). | N/A |
| **P-07 Consenso de Paradas** | `pending` | Timer alcanza `10 s` sin consenso ni voto Líder | Categoría `restaurant`, `lodging` o `tourism` | `expired_rejected` | Rechaza automáticamente y mantiene ruta actual (Q-01). | N/A |
| **P-07 Recordatorio** | `AlertShown` | Usuario dice / pulsa **"Posponer"** | Nº de posposiciones `< 3` (límite v1 confirmado) | `Snoozed` | Aplaza alerta (`+15 km` o `+15 min` según config). | Al alcanzar `3` posposiciones, deshabilita *"Posponer"* y deja solo `Sí` / `No` (seguridad vial). |
| **P-08 Alojamiento** | `InAppBrowserOpen` | Usuario cierra el navegador y vuelve a PackRide | Sesión de reserva externa cerrada | `PinLodgingModal` | Muestra modal preguntando si desea fijar el alojamiento en el mapa (y como destino final si es Líder). | Si el usuario es conductor y `IS_DRIVING == true`, bloquea apertura de P-08 y ofrece solo respuesta auditiva. |

---

## 3. Concurrencia, Reintentos y Recuperación

| Escenario | Estrategia resuelta para v1 | Comportamiento en UI | Estado |
| :--- | :--- | :--- | :--- |
| **Doble envío en botones críticos** (Crear grupo, Proponer parada, Finalizar viaje) | **Idempotencia obligatoria (`Idempotency-Key` UUID v4 en cabecera HTTP)** para `trip-complete` y `client_proposal_id` único en `stop_proposals`. | Deshabilitar botón inmediatamente tras el primer toque / mostrar estado `Loading`. | Resuelto (`OPEN-01`). |
| **Votación simultánea / Race condition de quórum** | Resolución server-side (Edge Function en Supabase) con voto del Líder como árbitro absoluto e inserción atómica de *waypoint* en `group_routes`. | Al recibir estado terminal (`approved` / `rejected` / `expired_*`), el Widget se cierra y bloquea votos tardíos. | Resuelto en Contrato v1.1. |
| **Edición concurrente de perfil / moto en 2 dispositivos** | `Last-Write-Wins (LWW)` basado en `updated_at` (ISO-8601 UTC) en SQLite ↔ Supabase para usuarios registrados (ADR-004). | Transparente en uso diario; **excepto** en *Login con datos locales previos*, donde se exige resolución explícita (*Restaurar* / *Fusionar* / *Mantener*). | Resuelto en ADR-004. |
| **Token JWT expirado o `uid` anónimo purgado (`> 90 días`)** | Renovación automática del SDK de Supabase Auth. Si `refresh_token` fue purgado por `pg_cron`, la app **conserva bitácoras y moto en SQLite**, genera un nuevo `uid` anónimo silencioso (`signInAnonymously()`) y muestra aviso discreto solo si intenta acceder a un grupo histórico remoto expirado. | Nunca expulsa al usuario a una pantalla de login ni borra datos locales. | Resuelto (`OPEN-04`). |
| **Política de reintentos y backoff del `SyncEngine` (`outbox`)** | Backoff exponencial con *jitter*: **`2 s → 4 s → 8 s → 16 s → 32 s` (máx. `5` intentos por evento)** ante errores de red/`5xx`. Si agota los 5 intentos, el evento pasa a estado `paused` en `outbox` y se reanuda automáticamente al recuperar conectividad (`NetInfo`) o al abrir la app. | Mantiene mapa y ruta actual navegables usando caché offline del corredor ($\pm 2\text{ km}$). Sin pop-ups intrusivos en marcha. | Resuelto (`OPEN-02`). |
| **Pérdida de red a mitad de viaje** | Cola `outbox` en SQLite + `LocationService` (GPS adaptativo `2s`/`5s`/`30s`) + `Dead Reckoning`. | Indicador discreto *"Sin señal"* y marcadores estimados semitransparentes. Al reconectar, vacía `outbox`. | Confirmado en ADR-004 y ADR-011. |

---

## 4. Catálogo de Casos Borde

| Caso borde | Estado resultante | Acción de recuperación para el usuario |
| :--- | :--- | :--- |
| **Primer arranque sin cobertura** (no se obtiene `uid` remoto) | `LocalOnly` (`owner_id: null` en `VehicleProfileDTO`). | Permite configurar moto y preferencias offline. Al recuperar red, ejecuta `signInAnonymously()` y vincula automáticamente. |
| **Intento de asignar 2º Copiloto al mismo vehículo** | Operación rechazada (`400` / bloqueo UI). | Muestra aviso; el usuario debe desvincular al Copiloto actual en P-04 antes de asignar uno nuevo. |
| **Intento de cambiar Líder en marcha (`IS_DRIVING == true`)** | Acción bloqueada en P-04. | Detener el vehículo (`< 5 km/h` por `> 10 s`) para desbloquear el selector de Líder en el Lobby. |
| **Ruido aerodinámico en casco impide reconocer *Wake Word* (Vosk) / STT** | Sin cambio de estado / no ejecuta acción errónea. | Usar **botón físico Bluetooth HFP** del intercomunicador o los **botones táctiles espejo del Widget (P-07)**. |
| **Miembro con desvío prolongado (`> 3 km`)** | Se notifica solo al Líder; **nunca se expulsa**. | Si el Líder pulsa `No`, el miembro pasa a `is_hidden_on_map: true`. Puede reactivarse en cualquier momento desde P-04 (Lobby). |
| **Conductor sin ficha técnica de vehículo** | Estado válido; `fuel_consumption` = *"No configurado"*. | Puede seguir rodando y compartiendo velocidad media/km. Puede añadir su moto en P-02 cuando esté parado. |
| **Navegación atrás desde P-06 (Mapa) hacia P-04 (Lobby)** | El viaje **no se finaliza**; GPS y audio siguen en segundo plano. | Puede volver a pulsar *"Abrir Mapa"* en P-04 para retomar la vista de conducción sin perder telemetría ni ruta. |
| **Permisos de GPS, Micrófono o Cámara QR revocados** | Modo degradado sin bloqueo total de la app (`GPS`: mantiene mapa en planificación; `Mic`: solo Widget táctil; `Cámara`: permite unirse por Deep Link/WhatsApp). | Banner no bloqueante en P-04 / P-06 con CTA directo *"Abrir Ajustes"* del SO (`Linking.openSettings()`). |

---

## 5. Registro de Resoluciones Aplicadas (`OPEN-01` a `OPEN-07`)

| ID | Resolución aplicada (v1.1) | Justificación técnica / de producto |
| :--- | :--- | :--- |
| **OPEN-01** | **Idempotencia:** `Idempotency-Key` (UUID v4) obligatorio en `trip-complete` y `client_proposal_id` único en `stop_proposals`. | Evita cierres de viaje o propuestas de parada duplicadas ante reintentos automáticos en zonas con mala cobertura. |
| **OPEN-02** | **Backoff `SyncEngine` (`outbox`):** `2s → 4s → 8s → 16s → 32s` (máx. `5` intentos + *jitter*). Tras 5 fallos, pasa a `paused` y reintenta al recuperar red. | Protege batería y datos móviles en carretera sin perder eventos críticos (bitácora, `trip-complete`). |
| **OPEN-03** | **UX de `account-delete` y `login`:** El borrado de cuenta limpia SQLite/MMKV **solo tras `200 OK` remoto**; el error de login usa copy explícito inline sin tocar datos locales. | Evita pérdida accidental de datos locales si falla la red durante el borrado o el login. |
| **OPEN-04** | **Sesión anónima purgada (`> 90 días`):** Conserva SQLite intacto, crea nuevo `uid` anónimo en segundo plano y avisa discretamente solo si se abre un grupo remoto expirado. | Preserva la promesa *Anonymous-First* sin bloquear al usuario ni borrar su historial/moto local. |
| **OPEN-05** | **Límite de *Snooze*:** Confirmado en **máx. `3` posposiciones** (`+15 km` o `+15 min`). Luego deshabilita *"Posponer"*. | Equilibra flexibilidad en ruta con seguridad vial (evita ignorar indefinidamente alertas de combustible/fatiga). |
| **OPEN-06** | **Pérdida de GPS en marcha:** Mantiene el **último estado seguro (`IS_DRIVING = true`)** hasta recuperar lectura válida o permanecer `< 5 km/h` por `> 10 s`. | Evita desbloqueos accidentales de pantalla dentro de túneles o zonas con pérdida momentánea de señal GNSS. |
| **OPEN-07** | **Permisos revocados (GPS / Mic / Cámara):** Modo degradado funcional (sin crash ni bloqueo) + banner con CTA directo a `Linking.openSettings()`. | Permite seguir usando el Widget táctil espejo sin micrófono o unirse por Deep Link sin permiso de cámara. |