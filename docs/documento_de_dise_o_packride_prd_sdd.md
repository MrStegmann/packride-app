# Documento de Diseño de Producto y Arquitectura (PRD / SDD)

**Nombre del Proyecto:** PackRide

**Plataforma:** iOS y Android (Aplicación Móvil Multiplataforma)

**Versión del Documento:** 1.7 (Consolidación MVP + Identidad Local-First + Arquitectura Monorepo y Sistema)

## 1. Resumen Ejecutivo y Propósito

**PackRide** es una aplicación móvil diseñada para coordinar grupos de viajeros (con foco inicial en rutas en moto) que se desplazan en múltiples vehículos hacia un destino común. La aplicación resuelve la fragmentación de la comunicación en carretera sincronizando en tiempo real la ubicación de los integrantes, la ruta compartida, las paradas técnicas (gasolineras, áreas de descanso, restaurantes, alojamientos y puntos turísticos) y la telemetría básica, ofreciendo una experiencia de mapa limpia estilo Google Maps enriquecida con un *power-up* de ruta y control manos libres por voz.

## 2. Objetivos Principales (Alcance MVP)

1. **Sincronización Total del Grupo:** Mantener a todos los vehículos alineados hacia un mismo destino común gestionado por el líder.

2. **Entrada sin Fricción (Anonymous-First):** Permitir crear o unirse a un grupo mediante QR/enlace al instante sin obligar a registrarse, manteniendo respaldo en la nube opcional mediante registro simple.

3. **Conducción Segura Manos Libres:** Permitir la interacción crítica (proponer paradas, votar, posponer alertas y responder avisos del líder) mediante comandos de voz compatibles con intercomunicadores Bluetooth y un widget táctil espejo no invasivo.

4. **Liderazgo Fijo y Seguro:** Garantizar una única autoridad de ruta (el Líder) bloqueando cambios de liderazgo mientras el grupo está en movimiento.

5. **Consenso Ágil de Paradas:** Facilitar la adición automática de paradas en ruta mediante aprobación del líder o mayoría del grupo ($\ge 75\%$).

6. **Telemetría y Recordatorios Inteligentes:** Calcular autonomía y consumo estimado a partir del perfil técnico del vehículo y lanzar alertas de parada con aprobación previa y opción de posponer (*snooze*).

7. **Mapa Optimizado para Conducción:** Renderizado eficiente (*culling* trasero), destacado de gasolineras en ruta sin desvíos absurdos, cámara 3D dinámica, caché offline del corredor y alertas discretas de desvío.

8. **Planificación de Alojamiento y Bitácora:** Recomendar alojamientos ajustados al presupuesto del grupo, sincronizar la ubicación reservada y registrar automáticamente el histórico del viaje.

## 3. Identidad, Autenticación y Sincronización Local-First

Para evitar fricción antes de salir a rodar ("la prueba de la gasolinera") y no introducir bloqueantes en el MVP con proveedores OAuth externos (como la obligatoriedad de *Sign in with Apple*), PackRide implementa un modelo **Anonymous-First + Registro Simple (Email y Contraseña)** con arquitectura **Local-First**.

### 3.1. Ciclo de Vida de la Identidad

* **Acceso Anónimo Transparente:** Al abrir la aplicación por primera vez, el cliente ejecuta `signInAnonymously()` en segundo plano. El usuario recibe un `uid` y un JWT válidos para operar con seguridad (*Row Level Security*) sin ver ninguna pantalla de login. Solo elige su alias o reclama su plaza pre-registrada en el Lobby.
* **Registro Simple Opcional (Email + Contraseña):** Ubicado exclusivamente dentro del apartado de **Configuración / Perfil** (*"Crear cuenta"* e *"Iniciar sesión"*). Al crear cuenta desde una sesión anónima, se vincula el correo y contraseña conservando el mismo `uid` para no perder grupos activos ni datos locales.
* **Cumplimiento de Tiendas (App Store / Google Play):** El apartado de cuenta incluye un botón accesible de **"Eliminar mi cuenta y datos"** para borrar el perfil de autenticación y sus respaldos en la nube.
* **Limpieza de Anónimos Huérfanos:** Una tarea programada en el backend (`pg_cron`) purga automáticamente los usuarios anónimos sin actividad durante más de $90\text{ días}$.

### 3.2. Modelo de Datos Local-First con Respaldo Opcional

* **Datos Individuales (Fuente de verdad: SQLite local):** Ficha técnica de la moto, preferencias de mapa/alertas y bitácora personal. Permanecen siempre en local para respuesta instantánea y uso 100% offline. Solo se respaldan en la nube si el usuario decide registrarse.
* **Datos de Grupo (Fuente de verdad: Backend Real-Time + caché SQLite):** Sala/Lobby, miembros, ruta activa, votaciones y telemetría en vivo. Se sincronizan en la nube incluso para usuarios anónimos.

| Escenario | Dirección de Sincronización | Comportamiento Técnico |
| --- | --- | --- |
| **Crear cuenta (Sign Up)** desde anónimo | Local $\rightarrow$ Nube (Respaldo) | Los datos locales permanecen intactos; se sube una copia de respaldo a la nube en segundo plano. |
| **Uso diario** (usuario registrado) | Local $\leftrightarrow$ Nube (Asíncrono) | Se escribe primero en SQLite; con conexión se respalda usando `updated_at` (*Last-Write-Wins*). |
| **Iniciar sesión (Log In)** en móvil vacío | Nube $\rightarrow$ Local (Restauración) | Descarga el respaldo de la nube y puebla SQLite local (moto, preferencias e historial). |
| **Iniciar sesión (Log In)** con datos locales previos | Resolución explícita | Muestra diálogo para elegir: *Restaurar nube*, *Fusionar* o *Mantener local* (nunca sobreescribe en silencio). |

## 4. Roles, Permisos y Reglas de Seguridad

### 4.1. Roles en el Grupo

* **Creador / Administrador de Sala:** Inicia el grupo, configura las reglas iniciales de consenso y presupuesto, y **es el Líder por defecto**. Puede pre-registrar integrantes manualmente antes de que se unan.

* **Líder del Grupo (Rol Fijo):**
  * Es el único con permiso para **modificar el destino final o la ruta**, sincronizándose automáticamente en los dispositivos de todos los integrantes sin que estos deban editar nada.
  * Su voto positivo (*"Sí"*) en una propuesta de parada la aprueba de forma inmediata para todo el grupo.
  * Recibe las alertas de desvío prolongado de integrantes para decidir si se mantiene o se oculta su visibilidad en el mapa (sin expulsar jamás a nadie del grupo).
  * Su marcador en el mapa lleva un distintivo de corona/halo.

* **Integrante del Grupo (Conductor):**
  * Comparte su ubicación y telemetría, propone paradas y participa en votaciones.
  * Puede reclamar un perfil pre-registrado por el creador al unirse a la sala.

* **Copiloto (Máximo 1 por vehículo):**
  * Rol vinculable de forma independiente a cada vehículo del grupo.
  * **Excepción de seguridad:** Los copilotos **no tienen activados los bloqueos de conducción en marcha**, pudiendo interactuar libremente con la pantalla (buscar alojamientos, gestionar paradas o revisar ajustes) mientras el vehículo circula.

### 4.2. Bloqueos de Seguridad en Marcha

* **Detección de movimiento (`IS_DRIVING`):** Se activa cuando la velocidad GPS supera los $15\text{ km/h}$ de forma sostenida durante $> 5\text{ segundos}$ y se libera al permanecer por debajo de $5\text{ km/h}$ durante $> 10\text{ segundos}$.
* **Restricciones activas para conductores:**
  * **Cambio de líder bloqueado:** El líder no puede ser cambiado mientras el sistema detecte que el grupo está conduciendo; solo puede reasignarse desde el Lobby en parado.
  * **Exploración web de alojamientos bloqueada:** Solo se permite consulta auditiva por voz en marcha (excepto para usuarios con rol de Copiloto).

## 5. Arquitectura de Navegación y Pantallas

La navegación sigue una jerarquía estricta para separar la gestión administrativa de la conducción:

1. **Pantalla de Inicio (Gestión de Grupos — Limpia y Anónima):**
   * Listado de grupos creados o a los que se pertenece (activos e históricos).
   * Acciones principales: **Crear nuevo grupo** y **Escanear código QR** para unirse a una sala.
   * Icono discreto de **Perfil / Configuración** en la esquina superior.
   * *Regla estricta:* **No se puede acceder al mapa desde la pantalla de inicio** y no existen pantallas bloqueantes de login.

2. **Pantalla de Perfil y Configuración:**
   * **Bloque de Cuenta:** Opciones de *"Crear cuenta"* (email + contraseña) e *"Iniciar sesión"* si el usuario es anónimo; o estado del respaldo en la nube, *"Cerrar sesión"* y *"Eliminar cuenta"* si está registrado.
   * **Configuración Personal:** Ficha técnica del vehículo (catálogo o manual), preferencias visuales del mapa (opacidad), intervalos de *snooze* y ajustes de voz.

3. **Lobby del Grupo (Sala de Operaciones):**
   * **Administración de miembros:** Lista de integrantes, alta manual de miembros pre-registrados (`unclaimed`/`claimed`), asignación del Líder (en parado) y asignación de 1 Copiloto por vehículo.
   * **Panel de Telemetría Grupal:** Visualización de velocidad media, consumo estimado (si el integrante añadió su ficha técnica) y autonomía restante de cada miembro.
   * **Configuración de Consenso del Grupo:** Frecuencia de paradas programadas (ej. cada $X\text{ km}$), checkbox *"Buscar gasolinera más cercana al alcanzar el límite"*, visibilidad por defecto de categorías en el mapa y horquilla de presupuesto para alojamiento.
   * **Invitaciones:** Compartir vía **WhatsApp**, **Copiar enlace de invitación** (Deep Link) o **Generar código QR** escaneable desde la propia app.
   * **Navegación:** Botón para **Abrir Mapa** (ventana independiente) y botón para **Salir del grupo** (volver a Inicio).

4. **Vista de Mapa (Ventana de Conducción y Planificación):**
   * Opera en **Modo Planificación** antes de arrancar y transiciona a **Modo Conducción** al pulsar *"Iniciar viaje"*.
   * Botón accesible para **Volver al Lobby** sin interrumpir el registro GPS ni el audio en segundo plano.

## 6. Módulo del Mapa Interactivo (Especificación Detallada)

### 6.1. Modo Planificación Pre-Viaje

Antes de iniciar la marcha, el mapa ofrece una experiencia inspirada en Google Maps (con sincronización grupal controlada por el Líder):

* **Selección de destino:** Buscador superior con autocompletado y sugerencias rápidas (*Photon/Pelias* sobre OSM), o pulsación larga directamente sobre el mapa.
* **Opciones de ruta (todas desactivadas por defecto):** `[ ] Evitar peajes`, `[ ] Evitar autopistas`, `[ ] Evitar autovías`.
* **Edición de itinerario:** Previsualización de la ruta óptima, distancia total y ETA, permitiendo añadir y reordenar puntos de parada intermedios (*waypoints*) antes de arrancar.
* **Botón "Iniciar viaje":** Sincroniza el trazado definitivo con todo el grupo, inicia el `Foreground Service` de GPS, descarga la caché offline del corredor de ruta y activa el Modo Conducción.

### 6.2. Renderizado de Integrantes, *Culling* y Jerarquía Visual

* **Iconos y Colores (MVP):** 1 único icono de **moto** y una paleta cerrada de **9 colores predefinidos** de alto contraste, visibles para todos los integrantes.
* ***Culling* por posición en ruta (solo renderizar los de delante):** Mediante referenciación lineal sobre la polilínea activa (progreso $s$ en metros), solo se renderizan los integrantes con $s_{\text{integrante}} > s_{\text{usuario}}$. Quienes van por detrás ($s_{\text{integrante}} \le s_{\text{usuario}}$) no se dibujan, manteniéndose sus datos activos en segundo plano.
* **Opacidad y Capas (`z-index`):**
  1. **Capa superior absoluta:** Tu propia posición ($100\%$ de opacidad). Ningún otro marcador puede taparla (se aplica desplazamiento *offset* o atenuación si hay proximidad).
  2. **Segunda capa:** Líder del grupo (si va por delante, con corona/halo sutil).
  3. **Tercera capa:** Resto de integrantes por delante, renderizados con **opacidad inicial del $75\%$** (configurable).
* **Indicador Periférico de Rezagados:** Si el último miembro del grupo se queda atrás más de $X\text{ km}$ (ej. $> 2\text{ km}$) o detenido $> 2\text{ min}$, aparece una pastilla discreta en el borde inferior (ej. `▼ Carlos - 2.4 km atrás`).

### 6.3. Capas de POIs, Destacado en Conducción y Widget de "Próxima Parada Más Cercana"

* **5 Categorías de POIs en el mapa:** Gasolineras (`amenity=fuel`), Zonas de paradas / Áreas de descanso (`highway=rest_area`, `services`), Zonas para dormir (`tourism=hotel`, `hostel`, `motel`, `guest_house`), Zonas para comer (`amenity=restaurant`, `cafe`, `fast_food`) y Lugares de interés turístico (`tourism=viewpoint`, `attraction`, `monument`).
* **Destacado dinámico en conducción:** Al iniciar el viaje, las **gasolineras visibles en pantalla** aumentan de escala (`1.25x`) y contraste sobre el resto de POIs (`0.85x`, $65\%$ opacidad).
* **Widget de "Próxima Parada Más Cercana" y Algoritmo Anti-Desvío** *(sustituye al antiguo Top 3 para reducir consumo de recursos y mejorar rendimiento)*:
  * Ubicado en una esquina sin interferir con el eje visual de la carretera.
  * **1 parada más cercana por tipo** con **distancia determinista desde el conductor** (sin métricas comparativas) y botón de añadir parada:
    * Próxima **gasolinera** más cercana (`fuel`). Al estar a **$\le 5.0\text{ km}$** o **$\le 4\text{ min}$ de ETA**, se añade un **segundo botón** con la **siguiente gasolinera más cercana** mostrando siempre su **distancia absoluta desde el conductor** (histéresis de ocultación en $> 5.5\text{ km}$ / $> 4.5\text{ min}$, pre-calentamiento de matriz en $\le 6.0\text{ km}$ y resaltado ámbar opcional si supera la autonomía restante).
    * Próximo **restaurante** más cercano (`restaurant`).
    * Próxima **zona de descanso** más cercana (puede ser cualquier zona donde se pueda parar, sin prioridad sobre paradas específicas; su botón independiente se activa solo cuando la parada es **puramente de descanso**).
  * **Unificación de iconos:** si una zona de descanso coincide o está próxima a otra parada (ej. `rest_area` + `fuel`, o `fuel` + `restaurant`), se unifican en **un único botón** mostrando juntos los iconos aplicables.
  * **Formato de distancia:** Siempre determinista desde el conductor; en kilómetros con 1 decimal si $\ge 1\text{ km}$ (`4.2 km`) y en metros redondeados a 50 m si $< 1\text{ km}$ (`650 m`).
  * **Filtro anti-desvío:** Descarta paradas en el sentido contrario de autovías (`oneway=yes`) y valida mediante matriz de routing que el desvío real no supere $\Delta d \le 1.5\text{ km}$ ni $\Delta t \le 3\text{ min}$.
  * **Expulsión al pasar la salida:** En cuanto $s_{\text{usuario}} > s_{\text{salida}} + 30\text{ m}$, la parada se elimina automáticamente y sube la siguiente válida.
* **Configuración Grupo vs. Individual:** Herencia con *override* (el grupo define las categorías activas por defecto y cada usuario puede activarlas o desactivarlas individualmente). El selector de layout `separated` / `unified` del antiguo Top 3 queda obsoleto.

### 6.4. Telemetría Vial, Cámara 3D y Caché Offline

* **Límite de velocidad y velocidad real:** Muestra la señal de velocidad límite (`maxspeed` de OSM/Valhalla con fallback legal por tipo de vía) junto a la velocidad exacta GNSS suavizada (cambiando a ámbar/rojo discreto si supera el límite en $+5\text{ km/h}$).
* **Cámara dinámica 3D + Auto-Zoom:** Rumbo arriba (*heading-up*), inclinación 3D (`pitch: 45°–55°`), posición en el tercio inferior y zoom adaptativo por velocidad.
* **Botón "Recentrar" automático:** Si se desplaza el mapa manualmente, aparece *"Recentrar"* y retorna automáticamente tras $10\text{ s}$ sin interacción en movimiento.
* **Caché offline del corredor:** Al iniciar el viaje, MapLibre descarga en segundo plano las teselas vectoriales del corredor ($\pm 2\text{ km}$).

### 6.5. Protocolo de Desvío (*Off-Route*) sin Expulsión

1. **Aviso visual discreto temporal:** Si un integrante que va por delante se desvía $> 150\text{ m}$ de la polilínea, su icono muestra un contorno ámbar discreto que **se detiene automáticamente tras $30\text{ segundos}$** para no distraer.
2. **Escalado al Líder por desvío prolongado:** Si no recupera la ruta y se aleja $> X\text{ km}$ del itinerario, se lanza una alerta únicamente al **Líder**: *"[Nombre] se ha alejado del itinerario > X km. ¿Continúa la ruta con vosotros?"* (`Sí` / `No`).
3. **Efecto:** `Sí` mantiene su visibilidad; `No` oculta su marcador del mapa (reactivable desde el Lobby). **Nunca se expulsa a ningún integrante del grupo jamás.**

## 7. Módulos Funcionales Complementarios

### 7.1. Configuración Personal del Vehículo

* **Catálogo por defecto:** JSON local embebido (offline, coste €0) con modelos habituales (depósito en $\text{L}$ y consumo medio $\text{L}/100\text{ km}$).
* **Entrada manual:** Modelo, tipo de combustible, depósito, consumo medio y nivel inicial (%). Sin ficha técnica, el grupo muestra velocidad media y km recorridos con el consumo marcado como *"No configurado"*.

### 7.2. Recordatorios con Posponer (*Snooze*) y Aprobación Previa

* Al alcanzar el umbral configurado (ej. cada $100\text{ km}$), salta un aviso visual y auditivo (TTS).
* **Aprobación obligatoria:** Si está activo el checkbox de gasolinera, la app pregunta primero y solo tras recibir el **"Sí"** añade el *waypoint* a la ruta.
* **Posponer (*Snooze*):** Aplaza la alerta un intervalo configurable (ej. $+15\text{ km}$ o $+15\text{ min}$) hasta un límite máximo de posposiciones.

### 7.3. Sistema de Consenso de Paradas

1. Un integrante propone una parada por voz o pulsando un POI.
2. Todos reciben la alerta visual y auditiva (TTS).
3. **Aprobación automática:** Si el **Líder** responde **"Sí"**, o si al menos **3/4 ($\ge 75\%$) de los miembros** responden **"Sí"**, la parada se añade automáticamente a la ruta sincronizada de todo el grupo.

### 7.4. Widget No Invasivo de Alertas + Comandos de Voz Manos Libres

* **Widget No Invasivo de Alertas (UI):** Tarjeta flotante compacta con botones táctiles grandes **exactamente espejo de los comandos de voz** (`Sí`, `No`, `Posponer`).
* **Motor de Voz (MVP):** STT nativo offline + parser determinista de intenciones + TTS nativo (latencia $< 100\text{ ms}$, coste €0, sin sobrecalentamiento térmico).
* **Activación:** Botón Bluetooth del intercomunicador (HFP), *Wake Word* local (*"Oye PackRide"*) o escucha contextual automática de $8\text{ s}$ tras leer una alerta por TTS.

| Categoría | Comandos de Voz Soportados | Botones Espejo en Widget | Acción Ejecutada |
| --- | --- | --- | --- |
| **Proponer parada** | *"Sugiere la próxima gasolinera más cercana"*, *"Sugiere gasolinera"*, *"Necesito gasolina"* | *(Iniciado por voz o toque en Top 3)* | Busca gasolinera válida en ruta y lanza votación al grupo. |
| **Otras paradas** | *"Sugiere descanso"*, *"Sugiere restaurante"* | *(Iniciado por voz o toque en POI)* | Lanza propuesta de parada en área de descanso/restaurante. |
| **Aprobar / Votar Sí** | *"Sí"* / *"Aceptar"* / *"Voy"* | **`Sí`** | Aprueba parada, confirma recordatorio o mantiene visibilidad de miembro desviado. |
| **Rechazar / Votar No** | *"No"* / *"Rechazar"* / *"Sigo"* | **`No`** | Rechaza parada, descarta aviso u oculta visibilidad de miembro desviado. |
| **Posponer** | *"Posponer"* / *"Más tarde"* | **`Posponer`** | Aplaza el recordatorio según intervalo y límite configurado. |
| **Consultas (TTS)** | *"¿Cuánta gasolina me queda?"*, *"¿Dónde está el líder?"*, *"¿Cuánto queda?"* | *(Solo respuesta auditiva)* | Lee autonomía, distancia al líder o ETA sin alterar la pantalla. |

### 7.5. Alojamiento en Destino

* Filtrado por proximidad, horquilla de precios del Lobby y valoración ($> 4.3\text{ estrellas}$).
* Reserva externa mediante *In-App Browser* y modal de confirmación al regresar para fijar el alojamiento en el mapa (y opcionalmente como destino final del grupo).

## 8. Arquitectura Monorepo

Para compartir contratos de tipos, esquemas de validación, catálogo de motos y lógica matemática (referenciación lineal, cálculo de autonomía, parser de comandos de voz) entre el cliente móvil y las funciones del backend sin duplicar código, se adopta un **Monorepo gestionado con `pnpm workspaces` + `Turborepo`**.

```text
packride/
├── apps/
│   └── mobile/                     # App React Native (Expo + Prebuild / Development Builds)
│       ├── app/                    # Rutas (Expo Router): Inicio, Lobby, Mapa, Configuración
│       ├── src/
│       │   ├── features/           # Módulos por dominio (groups, map, voice, vehicle, auth)
│       │   ├── services/           # GPS Foreground, Bluetooth HFP, SQLite, Sync Engine
│       │   └── ui/                 # Componentes de diseño, HUD de conducción, Widget Alertas
│       ├── ios/                    # Proyecto nativo generado (Prebuild)
│       └── android/                # Proyecto nativo generado (Prebuild)
├── packages/
│   ├── shared-types/               # Tipos TypeScript, DTOs y esquemas Zod (DB, Realtime, API)
│   ├── geo-core/                   # Lógica pura: proyección en polilínea (s), culling,
│   │                               # dead reckoning, filtro anti-desvío y cálculo de autonomía
│   ├── voice-intents/              # Diccionario de sinónimos y parser determinista de comandos
│   └── vehicle-catalog/            # JSON embebido del catálogo de motos por defecto
├── supabase/                       # Backend as Code (Postgres + Realtime + Edge Functions)
│   ├── migrations/                 # Esquema SQL, índices y políticas Row Level Security (RLS)
│   ├── functions/                  # Edge Functions (Deno/TS): proxy routing/POIs, quórum paradas
│   └── config.toml                 # Configuración local de Supabase CLI
├── package.json
├── pnpm-workspace.yaml
└── turbo.json
```

## 9. Arquitectura de la Aplicación Móvil y del Backend

### 9.1. Arquitectura de la Aplicación Móvil (`apps/mobile`)

La app sigue una **Arquitectura Modular por Capas (Feature-First + Local-First)** para aislar la interfaz de conducción de los procesos nativos de alta frecuencia (GPS y audio):

1. **Capa de Presentación (UI / HUD):**
   * Pantallas desacopladas de la lógica de red.
   * El **Mapa (`MapLibre GL Native`)** se actualiza mediante referencias directas/fuentes GeoJSON para evitar re-renders de React en cada paquete GPS.
2. **Capa de Estado en Memoria (`Zustand`):**
   * Stores ligeros y segmentados: `useAuthStore`, `useGroupStore`, `useDrivingStore` (velocidad, `IS_DRIVING`, próximas paradas activas, alerta en curso).
3. **Capa de Servicios Nativos y Dominio:**
   * **`LocationService`:** `Foreground Service` con frecuencia adaptativa ($2\text{ s}$ ciudad / $5\text{ s}$ autopista / $30\text{ s}$ detenido), cálculo de `IS_DRIVING` y motor *Dead Reckoning*.
   * **`VoiceService`:** Gestión de foco de audio Bluetooth HFP, *Wake Word*, STT/TTS nativo y puente con `@packride/voice-intents`.
   * **`SyncEngine`:** Orquestador Local-First que escribe siempre en SQLite primero y sincroniza en segundo plano con el backend cuando hay red y el usuario está registrado.
4. **Capa de Persistencia Local (`SQLite` + `MMKV`):**
   * `SQLite`: Bitácoras de viaje, caché de grupo activo, catálogo de motos y cola de eventos offline (*outbox*).
   * `MMKV`: Lectura síncrona ultrarrápida para preferencias ligeras (opacidad, estado de sesión).

### 9.2. Arquitectura del Backend (`supabase/`)

Backend orientado a eventos sobre **Supabase** (compatible con capa gratuita en MVP y escalable sin reescritura):

1. **Autenticación (`Supabase Auth`):**
   * Emisión de JWT para sesiones anónimas (`signInAnonymously`) y vinculación a cuentas permanentes mediante email y contraseña.
2. **Base de Datos Relacional (`PostgreSQL` + `PostGIS` + `RLS`):**
   * Tablas principales: `profiles`, `vehicles` (respaldo opcional), `groups`, `group_members` (con estado `unclaimed`/`claimed`, rol `leader`/`member` y flag `is_copilot`), `group_routes`, `stop_proposals`, `stop_votes` y `trip_logs`.
   * **Seguridad (*Row Level Security*):** Un usuario solo puede leer/escribir en grupos donde figure como miembro activo; solo el `leader` puede ejecutar `UPDATE` sobre `group_routes`.
3. **Motor en Tiempo Real (`Supabase Realtime`):**
   * **Canales *Broadcast* (efímeros, sin escritura en disco):** Usados para la telemetría GPS en vivo (coordenadas, velocidad, progreso $s$), manteniendo latencia mínima y cero coste de IOPS en Postgres.
   * **Canales *Postgres Changes*:** Usados para eventos críticos persistentes (cambio de ruta por el líder, nueva propuesta de parada, aprobación por quórum, alertas de desvío y altas en el Lobby).
4. **Lógica de Servidor (`Supabase Edge Functions`):**
   * **Agregador de POIs y Routing:** Proxy ligero con caché hacia **Valhalla/OSRM**, **Photon**, **OSM** y la **API oficial de gasolineras del Ministerio (España)** para proteger claves, normalizar respuestas y ejecutar el *Detour Check* anti-desvío.
   * **Motor de Consenso de Paradas:** Valida de forma atómica si el voto entrante es del Líder o alcanza el quórum ($\ge 75\%$) para insertar el *waypoint* en la ruta sincronizada.
   * **Limpieza Programada (`pg_cron`):** Purga periódica de usuarios anónimos inactivos ($> 90\text{ días}$) y salas expiradas.

## 10. Stack Tecnológico Consolidado (Enfoque MVP Coste €0)

| Capa | Tecnología | Justificación |
| --- | --- | --- |
| **Monorepo** | **pnpm + Turborepo** | Código compartido (tipos, geo-core, parser de voz) entre móvil y backend. |
| **App Móvil** | **React Native (Expo + Prebuild)** | Desarrollo único iOS/Android con acceso nativo a GPS en segundo plano, Bluetooth HFP y QR. |
| **Motor de Mapa** | **MapLibre GL Native** | Coste €0, aceleración GPU, cámara 3D, caché offline de corredor y control de `z-index`. |
| **Teselas (Tiles)** | **OpenFreeMap** (o capa gratuita MapTiler) | Mapas vectoriales gratuitos sin fricción de facturación. |
| **Rutas y Geocoding** | **Valhalla / OSRM** + **Photon** | Exclusión de peajes/autovías, matriz anti-desvío y buscador a coste €0. |
| **POIs y Combustible** | **OpenStreetMap** + **API del Ministerio (España)** | 5 categorías de POIs y precios reales de combustible a coste €0. |
| **Voz (VUI)** | **STT/TTS Nativo** + **Porcupine/Vosk** + Parser determinista | Latencia $< 100\text{ ms}$, soporte offline y cero sobrecalentamiento térmico. |
| **Backend Real-Time** | **Supabase** (Auth, Postgres, Realtime, Edge Functions) | Anonymous-first, RLS, Broadcast GPS de baja latencia y respaldo en la nube. |
| **Persistencia Local** | **SQLite** + **MMKV** | Arquitectura Local-First, catálogo offline y bitácora resiliente. |

## 11. Flujo de Datos, Batería y Modo Offline (*Dead Reckoning*)

* **Frecuencia adaptativa de GPS:** Autopista ($> 80\text{ km/h}$): cada $5\text{ s}$; Ciudad/cruces: cada $2\text{ s}$; Detenido: cada $30\text{ s}$.
* **Resiliencia Offline:**
  * El dispositivo sin cobertura continúa registrando su ruta, km y consumo en SQLite local y mantiene operativos los comandos de voz esenciales y el mapa cacheado del corredor.
  * El resto del grupo proyecta la posición del miembro desconectado sobre la polilínea usando la velocidad media del grupo ($\bar{v}_{\text{grupo}}$) o la del líder ($v_{\text{ref}}$), mostrando su marcador semitransparente con la etiqueta *"Posición estimada (Sin señal)"*.
  * Al recuperar cobertura, sincroniza el historial acumulado e interpola suavemente su marcador hasta la coordenada GPS real.