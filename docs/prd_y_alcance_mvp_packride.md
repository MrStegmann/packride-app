# PRD: Alcance y Definición de MVP — PackRide (v1.0)

**Producto:** PackRide — La App para Viajeros  
**Plataforma:** iOS y Android (Aplicación Móvil Multiplataforma)  
**Fuente de Verdad:** Documento de Diseño de Producto y Arquitectura (PRD / SDD) v1.7 + Decisiones de Alcance v1  
**Estado:** Definición de Alcance MVP (v1) — Ambigüedades y Casos Borde Actualizados

---

## 1. Resumen Ejecutivo y Problema

### Contexto y Problema
Los grupos de viajeros que se desplazan en múltiples vehículos hacia un destino común —con foco inicial en rutas en moto— sufren una fragmentación operativa y de seguridad al depender de navegadores individuales y apps de mensajería. En carretera, cualquier cambio de destino o parada imprevista rompe la coordinación del grupo; los registros obligatorios antes de salir ("la prueba de la gasolinera") generan abandono inmediato; manipular la pantalla en marcha resulta peligroso; los mapas convencionales saturan la vista con información irrelevante (incluyendo gasolineras en sentido contrario); y la falta de cobertura o desconocimiento de la autonomía restante de los vehículos provoca separaciones y paradas forzadas.

### Propuesta de Valor
**PackRide** es una aplicación móvil *Local-First* y *Anonymous-First* que sincroniza en tiempo real a grupos de viajeros en moto bajo una única ruta liderada, combinando un mapa de conducción limpio (con *culling* trasero, caché offline y filtro anti-desvío de gasolineras), control manos libres por voz compatible con intercomunicadores Bluetooth, consenso ágil de paradas y telemetría básica de autonomía, todo ello con entrada instantánea sin registro obligatorio.

---

## 2. Usuario Objetivo

Basado estrictamente en los roles y entorno operativo definidos en el documento de diseño (sin asumir datos demográficos no especificados), el MVP atiende a tres perfiles funcionales dentro de un grupo de viajeros en moto:

### 2.1. Creador / Líder del Grupo
* **Entorno de uso:** Planificación previa en parado (antes de arrancar o en paradas) y conducción en cabeza del grupo con intercomunicador Bluetooth.
* **Jobs-to-be-Done (JTBD):**
  * Crear una sala e incorporar al grupo en segundos (incluso pre-registrando compañeros antes de que entren).
  * Definir y modificar el destino y las paradas una sola vez para que se sincronicen automáticamente en todos los dispositivos.
  * Mantener visibilidad de la autonomía del grupo y actuar como árbitro ante propuestas sin consenso o desvíos prolongados sin soltar el manillar.
* **Fricciones actuales:** Retrasos antes de salir por procesos de registro, tener que detener el convoy para reprogramar destinos en cada dispositivo y sobrecarga mental gestionando rezagados o desviados.

### 2.2. Integrante del Grupo (Conductor)
* **Entorno de uso:** Conducción de motocicleta con guantes, teléfono montado en soporte o guardado, audio por intercomunicador Bluetooth (HFP) y posibles tramos sin cobertura móvil.
* **Jobs-to-be-Done (JTBD):**
  * Unirse a una ruta activa mediante QR o enlace sin crear cuenta.
  * Seguir al grupo visualizando únicamente a los compañeros que van por delante y las próximas gasolineras accesibles en su sentido de marcha.
  * Proponer paradas, votar propuestas, posponer recordatorios y consultar su autonomía o distancia al líder usando solo la voz o un toque mínimo.
* **Fricciones actuales:** Apps que bloquean el acceso pidiendo registro en el punto de encuentro, mapas saturados de iconos o compañeros que van detrás, desvíos absurdos hacia gasolineras del sentido contrario e imposibilidad de interactuar de forma segura en movimiento.

### 2.3. Copiloto (Pasajero — máximo 1 por vehículo)
* **Entorno de uso:** Viaja en el mismo vehículo que un conductor, con capacidad de manipular la pantalla libremente mientras el vehículo está en movimiento.
* **Jobs-to-be-Done (JTBD):**
  * Apoyar la logística del viaje en marcha (explorar alojamientos en destino vía *In-App Browser*, revisar ajustes o proponer paradas) sin verse bloqueado por las restricciones de seguridad del conductor.
* **Fricciones actuales:** Bloqueos de interfaz por velocidad diseñados para el conductor que impiden al acompañante ayudar durante el trayecto.

---

## 3. Alcance MVP (v1) y Flujos Clave

El MVP incluye únicamente los módulos necesarios para validar el ciclo completo de una ruta grupal sincronizada (*Crear/Unirse $\rightarrow$ Configurar en Lobby $\rightarrow$ Planificar $\rightarrow$ Conducir sincronizado y manos libres $\rightarrow$ Parar por consenso / Alojarse $\rightarrow$ Registrar bitácora*).

### 3.1. Módulos Incluidos en v1
1. **Identidad Anonymous-First y Persistencia Local-First:** Acceso anónimo transparente (`signInAnonymously`), persistencia individual en SQLite (moto, preferencias, bitácora) operable incluso en un primer arranque sin cobertura antes de obtener el `uid` remoto, registro opcional con Email + Contraseña desde Perfil/Configuración, respaldo/restauración en nube y eliminación de cuenta/datos.
2. **Navegación Estricta (4 vistas):**
   * *Inicio:* Listado de grupos (activos/históricos), *Crear nuevo grupo*, *Escanear QR* y acceso discreto a *Perfil/Configuración*. **Regla crítica:** Prohibido acceder al mapa desde Inicio; prohibido mostrar pantallas bloqueantes de login.
   * *Perfil y Configuración:* Cuenta (opcional), ficha técnica de moto, preferencias de mapa/Top 3, *snooze* y voz.
   * *Lobby del Grupo:* Gestión de miembros (`unclaimed`/`claimed`), asignación de Líder (en parado) y Copiloto (máx. 1 por vehículo), panel de telemetría grupal, reglas de consenso y presupuesto orientativo, invitaciones (WhatsApp, Deep Link, QR), *Abrir Mapa* y *Salir del grupo*.
   * *Vista de Mapa:* Modo Planificación y Modo Conducción, con botón *Volver al Lobby* sin interrumpir GPS ni audio.
3. **Mapa Interactivo y Conducción:** Planificación pre-viaje (buscador/pulsación larga, exclusiones de peajes/autopistas/autovías desactivadas por defecto, *waypoints*), renderizado con 1 icono de moto en 9 colores, *culling* trasero ($s_{\text{integrante}} > s_{\text{usuario}}$), jerarquía z-index (propia posición $100\%$ siempre visible, Líder con corona/halo, resto al $75\%$ configurable), indicador de rezagados, 5 categorías de POIs con herencia grupo/usuario, destacado de gasolineras ($1.25\times$), Widget *Top 3* con filtro anti-desvío ($\Delta d \le 1.5\text{ km}$, $\Delta t \le 3\text{ min}$), límite de velocidad vs. GNSS, cámara 3D *heading-up* ($45^\circ$–$55^\circ$) con auto-zoom y recentrado automático ($10\text{ s}$), caché offline del corredor ($\pm 2\text{ km}$) y *Dead Reckoning* sin cobertura.
4. **Seguridad en Marcha y Protocolo de Desvío:** Detección `IS_DRIVING` ($> 15\text{ km/h}$ durante $> 5\text{ s}$; liberación $< 5\text{ km/h}$ durante $> 10\text{ s}$), bloqueo de cambio de Líder y de exploración web de alojamientos para conductores (exento para Copilotos), aviso temporal de desvío ($> 150\text{ m}$ durante máx. $30\text{ s}$) y escalado exclusivo al Líder ($> X\text{ km}$) para ocultar visibilidad **sin expulsar jamás**.
5. **Consenso de Paradas, Recordatorios y Control Manos Libres:** Propuestas por voz o toque en POI, aprobación por mayoría ($\ge 75\%$) de conductores `claimed` activos con rol de **juez/árbitro** para el Líder cuando no exista consenso (sin veto dictatorial) y ventana de expiración de $10\text{ s}$ (resolución por defecto **Sí** en paradas de descanso y repostaje), recordatorios de distancia con aprobación obligatoria previa y *snooze*, motor de voz offline (STT/TTS nativo + parser determinista, latencia $< 100\text{ ms}$) activable por botón Bluetooth HFP, *Wake Word* (*"Oye PackRide"*) o ventana post-TTS ($8\text{ s}$), y Widget flotante espejo (**Sí**, **No**, **Posponer**).
6. **Vehículo, Alojamiento y Bitácora:** Catálogo JSON local de motos o entrada manual, consulta de alojamientos por proximidad al destino (POIs OSM) y reserva externa vía *In-App Browser* con fijación en mapa al regresar (excluyendo en v1 el filtrado automático por precios y valoraciones), y registro automático del viaje en bitácora local.

### 3.2. Decisiones Cerradas sobre Ambigüedades y Casos Borde (v1)
Las ambigüedades detectadas en el Documento de Diseño v1.7 quedan resueltas para la v1 con las siguientes reglas vinculantes:

1. **Cálculo del Quórum ($\ge 75\%$) y Expiración de Votaciones (RESUELTO):**
   * **Denominador:** Incluye únicamente a los **conductores con plaza reclamada (`claimed`) activos en la ruta**, excluyendo perfiles pre-registrados (`unclaimed`) y copilotos (evitando doble voto por vehículo).
   * **Tiempo límite de votación:** **$10\text{ segundos}$**.
   * **Resolución por defecto al expirar:** Para paradas de **descanso y repostaje**, si no hay resolución previa, los votos no emitidos (o el cierre por expiración) se resuelven a favor del **valor positivo ("Sí")**, priorizando la seguridad y el bien común del grupo frente a forzar la marcha. *(Nota: Para paradas no críticas como restaurantes, se mantiene `[TBD]` si el timeout resuelve en negativo).*
2. **Rol de Juez/Árbitro del Líder en Votaciones (RESUELTO):**
   * El Líder tiene **mayor peso decisorio como juez/árbitro**, pero su rol **no es dictatorial**.
   * **Si existe consenso del grupo** ($\ge 75\%$ de los conductores `claimed` activos votan en el mismo sentido), **prevalece el consenso** (el Líder no puede vetar unilateralmente una parada aprobada por $\ge 75\%$ del grupo).
   * **Si NO existe consenso** (votación dividida o sin alcanzar el umbral de quórum), **el voto del Líder ("Sí" o "No") se superpone al del resto** y resuelve la cuestión.
3. **Primer Arranque 100% Offline (RESUELTO):**
   * Si el usuario abre la aplicación por primera vez sin conexión a internet, **se permite acceder y configurar sus datos locales** (ficha técnica de la moto y preferencias en SQLite/MMKV) antes de obtener el `uid` anónimo de Supabase. Cuando el dispositivo recupere conectividad, se ejecutará `signInAnonymously()` en segundo plano para habilitar funciones de grupo sin pérdida de la configuración local.
4. **Permisos Exactos del Copiloto (RESUELTO):**
   * El Copiloto está exento de los bloqueos de `IS_DRIVING` para **proponer paradas**, **explorar alojamientos en marcha** y revisar ajustes, pero **no puede editar ni aprobar unilateralmente la ruta del grupo** (autoridad exclusiva del Líder o del quórum de consenso).
5. **Fuente de Precios y Valoraciones ($> 4.3\text{ estrellas}$) en Alojamientos (RESUELTO — EXCLUIDO DE v1):**
   * El filtrado automático por horquilla de precios en tiempo real y valoraciones ($> 4.3\text{ estrellas}$) queda **excluido de la v1** (movido a No-Scope / v2). En v1, el mapa muestra alojamientos por proximidad (OSM) y el usuario explora precios/reseñas directamente en la plataforma externa mediante el *In-App Browser*, pudiendo fijar el alojamiento elegido en el mapa al regresar.
6. **Umbrales Parametrizados sin Valor por Defecto ("$X\text{ km}$") (RESUELTO — ENFOQUE CONSERVADOR v1):**
   * Todos los umbrales parametrizables (desvío prolongado al Líder $> X\text{ km}$, rezagados $> X\text{ km}$, frecuencia de paradas y límite máximo de *snooze*) se implementan como parámetros configurables en el Lobby/Configuración con valores por defecto conservadores (`[SUPUESTO]` calibrables en pruebas de campo antes del lanzamiento).

---

## 4. User Stories y Criterios de Aceptación

### Épica 1: Identidad Anonymous-First y Sincronización Local-First

#### US-01: Acceso inmediato sin registro obligatorio
> **Como** viajero que abre la app por primera vez,  
> **quiero** acceder directamente a la gestión de grupos y a mi configuración local sin crear una cuenta,  
> **para** configurar mi moto o unirme a una ruta en segundos sin retrasar la salida.

* **AC-01.1 (Inicio anónimo transparente):**
  * **Dado** que el usuario instala y abre PackRide por primera vez con conexión a internet,
  * **Cuando** se inicializa la aplicación,
  * **Entonces** el sistema ejecuta `signInAnonymously()` en segundo plano obteniendo un `uid` y JWT válidos, y muestra directamente la **Pantalla de Inicio** sin ninguna pantalla bloqueante de login.
* **AC-01.2 (Restricción de navegación en Inicio):**
  * **Dado** que el usuario está en la Pantalla de Inicio,
  * **Cuando** visualiza las acciones disponibles,
  * **Entonces** ve su lista de grupos (activos/históricos), los botones **Crear nuevo grupo** y **Escanear código QR**, y el icono de **Perfil / Configuración**, sin ningún acceso directo al Mapa.
* **AC-01.3 (Operación 100% local sin cuenta):**
  * **Dado** un usuario en sesión anónima,
  * **Cuando** configura su ficha técnica de moto, preferencias o consulta su bitácora,
  * **Entonces** los datos se persisten en SQLite/MMKV local y funcionan con o sin conexión a internet.
* **AC-01.4 (Caso borde — Primer arranque sin conexión a internet):**
  * **Dado** que el usuario abre PackRide por primera vez **sin cobertura móvil ni Wi-Fi** (por lo que `signInAnonymously()` no puede obtener aún un `uid` de Supabase),
  * **Cuando** entra en la aplicación y accede a **Perfil / Configuración**,
  * **Entonces** la app no bloquea el acceso y permite configurar y guardar en local (SQLite/MMKV) su ficha técnica de moto y preferencias; en cuanto el dispositivo recupere conexión, el sistema obtendrá el `uid` anónimo en segundo plano conservando intactos los datos locales previos.

#### US-02: Registro opcional, respaldo y resolución de conflictos
> **Como** usuario anónimo recurrente,  
> **quiero** poder crear una cuenta con email y contraseña o iniciar sesión desde Configuración,  
> **para** respaldar o restaurar mi vehículo, preferencias e historial sin perder mis datos.

* **AC-02.1 (Vinculación de cuenta preservando `uid`):**
  * **Dado** un usuario anónimo con datos locales y/o grupos activos en **Perfil / Configuración**,
  * **Cuando** completa *"Crear cuenta"* con email y contraseña,
  * **Entonces** la cuenta queda vinculada conservando exactamente el mismo `uid`, los datos locales permanecen intactos y se sube una copia de respaldo a la nube en segundo plano.
* **AC-02.2 (Inicio de sesión en dispositivo vacío):**
  * **Dado** un usuario registrado que inicia sesión en un móvil sin datos locales previos,
  * **Cuando** la autenticación es exitosa,
  * **Entonces** el sistema descarga el respaldo de la nube y puebla SQLite local (moto, preferencias y bitácora).
* **AC-02.3 (Caso borde — Inicio de sesión con datos locales previos):**
  * **Dado** un dispositivo que ya contiene datos locales (moto, preferencias o bitácora),
  * **Cuando** el usuario inicia sesión con una cuenta existente que tiene respaldo en la nube,
  * **Entonces** el sistema **no sobrescribe en silencio** y muestra un diálogo explícito con las opciones: **Restaurar nube**, **Fusionar** o **Mantener local**.
* **AC-02.4 (Eliminación de cuenta y cumplimiento de tiendas):**
  * **Dado** un usuario registrado en **Perfil / Configuración**,
  * **Cuando** pulsa **"Eliminar mi cuenta y datos"** y confirma la acción,
  * **Entonces** se elimina su perfil de autenticación y sus respaldos en la nube.

---

### Épica 2: Lobby del Grupo, Roles y Seguridad en Marcha

#### US-03: Creación de grupo, pre-registro e invitaciones
> **Como** creador de un grupo,  
> **quiero** configurar la sala, pre-registrar compañeros e invitarlos por QR, enlace o WhatsApp,  
> **para** organizar el grupo rápidamente antes de arrancar.

* **AC-03.1 (Rol inicial y reglas del Lobby):**
  * **Dado** que el usuario pulsa **Crear nuevo grupo** desde Inicio,
  * **Cuando** se crea la sala,
  * **Entonces** queda asignado automáticamente como **Líder** y puede configurar en el Lobby: frecuencia de paradas programadas (cada $X\text{ km}$), checkbox *"Buscar gasolinera más cercana al alcanzar el límite"*, categorías de POIs visibles por defecto y horquilla de presupuesto orientativo para el grupo.
* **AC-03.2 (Invitaciones y reclamación de plazas pre-registradas):**
  * **Dado** un Lobby activo donde el creador ha dado de alta perfiles pre-registrados (`unclaimed`),
  * **Cuando** un invitado escanea el **código QR** desde la app o abre el **Deep Link** (compartido por WhatsApp o copiado),
  * **Entonces** entra directamente al Lobby (sin login) y puede elegir su alias o reclamar una plaza `unclaimed` (pasando a estado `claimed`).
* **AC-03.3 (Panel de telemetría grupal en Lobby):**
  * **Dado** que existen miembros en el Lobby,
  * **Cuando** cualquier integrante consulta el panel de telemetría grupal,
  * **Entonces** visualiza la velocidad media, los km recorridos y el consumo/autonomía estimada de cada miembro (mostrando *"No configurado"* en consumo si el miembro no ha cargado su ficha de vehículo).

#### US-04: Gestión de roles (Líder y Copiloto) y bloqueos en marcha
> **Como** sistema de seguridad vial,  
> **quiero** bloquear acciones críticas de pantalla cuando el vehículo está en movimiento (excepto para copilotos),  
> **para** evitar distracciones al conductor.

* **AC-04.1 (Activación y liberación de `IS_DRIVING`):**
  * **Dado** un dispositivo con GPS activo en ruta,
  * **Cuando** la velocidad GPS supera los $15\text{ km/h}$ de forma sostenida durante $> 5\text{ segundos}$,
  * **Entonces** se activa el estado `IS_DRIVING`; y solo se libera cuando la velocidad permanece $< 5\text{ km/h}$ durante $> 10\text{ segundos}$.
* **AC-04.2 (Bloqueo de cambio de Líder en movimiento):**
  * **Dado** que el grupo tiene `IS_DRIVING` activo,
  * **Cuando** el Líder o creador intenta reasignar el liderazgo,
  * **Entonces** la acción permanece bloqueada; el cambio de Líder solo está permitido desde el Lobby en parado.
* **AC-04.3 (Asignación, excepción y límites de permiso del Copiloto):**
  * **Dado** el Lobby de un grupo,
  * **Cuando** se vincula un usuario como **Copiloto** a un vehículo (con un máximo estricto de **1 Copiloto por vehículo**),
  * **Entonces** durante el viaje ese usuario queda exento de los bloqueos de `IS_DRIVING` para **proponer paradas**, **explorar alojamientos en web** y revisar ajustes, pero **no puede editar ni aprobar unilateralmente la ruta del grupo** ni votar en el quórum de conductores.
* **Caso borde (Intento de vincular un segundo copiloto al mismo vehículo):**
  * **Dado** un vehículo que ya tiene 1 Copiloto vinculado,
  * **Cuando** se intenta asignar un segundo Copiloto al mismo vehículo,
  * **Entonces** el sistema impide la acción hasta desvincular al Copiloto actual.

---

### Épica 3: Mapa Interactivo, Planificación y Modo Conducción

#### US-05: Planificación pre-viaje sincronizada e inicio de ruta
> **Como** Líder del grupo,  
> **quiero** definir el destino, opciones de vía y paradas intermedias antes de arrancar y sincronizarlo al iniciar el viaje,  
> **para** que todos los compañeros sigan exactamente el mismo trazado sin configurar sus GPS.

* **AC-05.1 (Autoridad exclusiva de edición de ruta):**
  * **Dado** el mapa en **Modo Planificación**,
  * **Cuando** el **Líder** busca un destino (autocompletado o pulsación larga), configura exclusiones (*Evitar peajes*, *Evitar autopistas*, *Evitar autovías* — todas desactivadas por defecto) o añade/reordena *waypoints*,
  * **Entonces** se previsualiza la ruta óptima, distancia total y ETA. Ningún otro rol (integrante conductor ni copiloto) puede modificar ni aprobar unilateralmente el destino o la ruta.
* **AC-05.2 (Transición a Modo Conducción y caché offline):**
  * **Dado** una ruta planificada por el Líder,
  * **Cuando** el Líder pulsa **"Iniciar viaje"**,
  * **Entonces** el trazado se sincroniza con todos los dispositivos del grupo, se activa el *Foreground Service* de GPS (frecuencia adaptativa: $2\text{ s}$ ciudad, $5\text{ s}$ autopista $> 80\text{ km/h}$, $30\text{ s}$ detenido), se inicia la descarga en segundo plano de las teselas vectoriales del corredor ($\pm 2\text{ km}$) y el mapa pasa a **Modo Conducción** (cámara 3D *heading-up*, inclinación $45^\circ$–$55^\circ$, posición en tercio inferior y auto-zoom por velocidad).
* **AC-05.3 (Recentrado automático):**
  * **Dado** que el usuario está en Modo Conducción y desplaza el mapa manualmente,
  * **Cuando** suelta la pantalla,
  * **Entonces** aparece el botón **"Recentrar"** y, si pasan $10\text{ segundos}$ sin interacción en movimiento, la cámara regresa automáticamente a la posición del usuario.
* **AC-05.4 (Volver al Lobby sin perder seguimiento):**
  * **Dado** un usuario en la Vista de Mapa con viaje activo,
  * **Cuando** pulsa **Volver al Lobby**,
  * **Entonces** regresa a la pantalla del Lobby sin detener el registro GPS ni el servicio de audio/voz en segundo plano.

#### US-06: Visualización limpia del grupo (*culling* trasero y jerarquía visual)
> **Como** conductor en marcha,  
> **quiero** ver únicamente a los compañeros que van por delante de mí sin que nada tape mi posición,  
> **para** leer el mapa de un vistazo sin saturación visual.

* **AC-06.1 (Iconografía y *culling* trasero):**
  * **Dado** un grupo en Modo Conducción sobre una polilínea activa con progreso lineal $s$ (en metros),
  * **Cuando** se renderizan los marcadores de los integrantes,
  * **Entonces** todos usan el icono único de moto con su color asignado (de la paleta cerrada de 9 colores) y **solo se dibujan los integrantes con $s_{\text{integrante}} > s_{\text{usuario}}$**; los que van detrás ($s_{\text{integrante}} \le s_{\text{usuario}}$) no se renderizan (aunque sus datos sigan activos en segundo plano).
* **AC-06.2 (Jerarquía de capas z-index y opacidad):**
  * **Dado** varios vehículos próximos en pantalla,
  * **Cuando** se superponen marcadores,
  * **Entonces** se respeta estrictamente el orden: 1) Propia posición ($100\%$ opacidad, nunca tapada — aplicando *offset* o atenuación a otros si hay proximidad), 2) Líder si va delante (con corona/halo sutil), 3) Resto de integrantes delante (opacidad inicial $75\%$, configurable por el usuario).
* **AC-06.3 (Indicador periférico de rezagados):**
  * **Dado** un grupo en marcha,
  * **Cuando** el último miembro del grupo queda rezagado $> X\text{ km}$ (configurable; valor por defecto conservador `[SUPUESTO]`: $> 2\text{ km}$) o detenido $> 2\text{ minutos}$,
  * **Entonces** aparece una pastilla discreta en el borde inferior indicando nombre y distancia (ej. `▼ Carlos - 2.4 km atrás`).

#### US-07: Capas de POIs, destacado de gasolineras y Widget de "Próxima Parada Más Cercana" anti-desvío
> **Como** conductor en ruta,  
> **quiero** ver únicamente la próxima gasolinera, restaurante y zona de descanso más cercana accesible en mi sentido de marcha (y la siguiente gasolinera al estar a $\le 5\text{ km}$),  
> **para** planificar paradas sin rodeos innecesarios y con menor carga de recursos en el dispositivo.

* **AC-07.1 (Categorías de POIs y herencia grupo/usuario):**
  * **Dado** el mapa con soporte para 5 categorías (Gasolineras, Áreas de descanso, Alojamiento, Restaurantes y Lugares turísticos),
  * **Cuando** un usuario visualiza el mapa,
  * **Entonces** hereda la selección por defecto definida en el Lobby del grupo y puede activar/desactivar categorías individualmente (*override*). *(El selector de layout del antiguo Top 3 queda eliminado.)*
* **AC-07.2 (Destacado de gasolineras en conducción):**
  * **Dado** que el viaje pasa a Modo Conducción,
  * **Cuando** hay POIs visibles en el mapa,
  * **Entonces** las gasolineras se renderizan a escala $1.25\times$ con mayor contraste, mientras el resto de POIs se atenúan a escala $0.85\times$ y $65\%$ de opacidad.
* **AC-07.3 (Parada más cercana por tipo, umbral de $5\text{ km}$ en gasolineras, anti-desvío y expulsión tras salida):**
  * **Dado** el Widget de "Próxima Parada Más Cercana" activo en conducción,
  * **Cuando** calcula y muestra los próximos POIs relevantes,
  * **Entonces**:
    1. Descarta POIs situados en sentido contrario de autovías (`oneway=yes`) y aquellos cuyo desvío real supere $\Delta d > 1.5\text{ km}$ o $\Delta t > 3\text{ min}$.
    2. Muestra **únicamente 1 parada más cercana por tipo** con **distancia determinista desde el conductor** (sin métricas comparativas) y botón de añadir parada: gasolinera (`fuel`), restaurante (`restaurant`) y zona de descanso únicamente si es **puramente de descanso** (no tiene prioridad sobre paradas específicas). Si una zona de descanso coincide o está próxima a otra parada (ej. `rest_area` + `fuel`, o `fuel` + `restaurant`), se unifican en **un único botón con todos sus iconos juntos**.
    3. Cuando la gasolinera mostrada esté a **$\le 5.0\text{ km}$** (o **$\le 4\text{ min}$ de ETA**), añade un **segundo botón** con la siguiente gasolinera más cercana mostrando siempre su **distancia absoluta desde el conductor** (histéresis de ocultación en $> 5.5\text{ km}$ / $> 4.5\text{ min}$, pre-calentamiento de matriz en $\le 6.0\text{ km}$ y resaltado ámbar opcional si supera la autonomía restante).
    4. Muestra la distancia en km con 1 decimal si $\ge 1\text{ km}$ (ej. `4.2 km`) y en metros redondeados a $50\text{ m}$ si $< 1\text{ km}$ (ej. `650 m`).
    5. En cuanto $s_{\text{usuario}} > s_{\text{salida}} + 30\text{ m}$, elimina automáticamente ese POI del widget y asciende el siguiente válido.

#### US-08: Telemetría vial y resiliencia Offline (*Dead Reckoning*)
> **Como** conductor que atraviesa zonas sin cobertura móvil,  
> **quiero** seguir viendo el límite de velocidad, el mapa y que el grupo tenga una estimación de mi avance,  
> **para** no perder orientación ni registros durante el viaje.

* **AC-08.1 (Límite de velocidad vs. velocidad GNSS):**
  * **Dado** un usuario en Modo Conducción,
  * **Cuando** circula por una vía con `maxspeed` disponible (o *fallback* legal por tipo de vía),
  * **Entonces** visualiza la señal de límite junto a su velocidad GNSS suavizada; si la velocidad real supera el límite en $+5\text{ km/h}$, el indicador cambia a ámbar/rojo discreto.
* **AC-08.2 (Continuidad local sin cobertura):**
  * **Dado** un dispositivo que pierde la señal móvil durante el viaje,
  * **Cuando** el usuario sigue conduciendo,
  * **Entonces** el mapa sigue mostrando el corredor cacheado ($\pm 2\text{ km}$), SQLite continúa registrando ruta/km/consumo y los comandos de voz offline siguen operativos.
* **AC-08.3 (Estimación *Dead Reckoning* en el resto del grupo y recuperación):**
  * **Dado** un integrante sin señal en una ruta activa,
  * **Cuando** el resto del grupo visualiza el mapa (si dicho integrante iba delante),
  * **Entonces** su posición se proyecta sobre la polilínea usando la velocidad media del grupo ($\bar{v}_{\text{grupo}}$) o la del líder ($v_{\text{ref}}$), con marcador semitransparente y etiqueta *"Posición estimada (Sin señal)"*; al recuperar cobertura, se sincroniza el historial y el marcador se interpola suavemente a la coordenada GPS real.

---

### Épica 4: Manos Libres (Voz + Widget Espejo) y Consenso de Paradas

#### US-09: Propuesta y consenso automático de paradas
> **Como** integrante del grupo (conductor o copiloto),  
> **quiero** proponer una parada (gasolinera, descanso o restaurante) por voz o toque y que se añada automáticamente si hay consenso o resolución arbitral del Líder,  
> **para** coordinar paradas de forma justa y ágil sin detener al grupo.

* **AC-09.1 (Emisión de propuesta):**
  * **Dado** un viaje activo,
  * **Cuando** un integrante o copiloto dice un comando de propuesta (*"Sugiere gasolinera"*, *"Necesito gasolina"*, *"Sugiere la próxima gasolinera más cercana"*, *"Sugiere descanso"*, *"Sugiere restaurante"*) o toca un POI en el Top 3/mapa,
  * **Entonces** el sistema valida un POI accesible en ruta, abre una ventana de votación de **$10\text{ segundos}$** y envía una notificación visual (Widget flotante) y auditiva (TTS) a todos los miembros.
* **AC-09.2 (Resolución por consenso grupal $\ge 75\%$ — Prevalece sobre el voto individual):**
  * **Dado** una propuesta de parada abierta sobre el denominador de **conductores con plaza reclamada (`claimed`) activos en la ruta** (excluyendo `unclaimed` y copilotos),
  * **Cuando** al menos el $\ge 75\%$ ($3/4$) responde **"Sí"** (o alcanza consenso explícito de rechazo $\ge 75\%$ **"No"**),
  * **Entonces** el consenso del grupo **prevalece** y el backend inserta atómicamente el POI como *waypoint* en la ruta sincronizada (si fue aprobado) o descarta la propuesta (si fue rechazada por consenso).
* **AC-09.3 (Caso borde — Rol de Juez/Árbitro del Líder sin veto dictatorial):**
  * **Dado** una propuesta de parada donde el Líder emite su voto ("Sí" o "No"),
  * **Cuando** el grupo alcanza un consenso de $\ge 75\%$ en sentido contrario al Líder, **Entonces** el Líder **no puede vetar dictatorialmente** dicho consenso y prevalece la mayoría cualificada del grupo.
  * **Cuando** al cerrar la votación (o al haber votos divididos) **no existe consenso** del $\ge 75\%$ en ningún sentido, **Entonces** el Líder actúa como **juez/árbitro** y su voto ("Sí" o "No") se superpone al del resto para resolver definitivamente la propuesta.
* **AC-09.4 (Expiración a los $10\text{ s}$ sin consenso ni voto del Líder — Resolución positiva en descanso y repostaje):**
  * **Dado** una propuesta de parada de **repostaje (gasolinera)** o **descanso** cuya ventana de votación alcanza los **$10\text{ segundos}$** sin consenso explícito ni voto resolutivo del Líder,
  * **Cuando** expira el temporizador,
  * **Entonces** los conductores que no hayan votado (o el cierre por expiración) se resuelven a favor del **valor positivo ("Sí")**, aprobando e insertando la parada en la ruta para priorizar la seguridad y el bien común del grupo.

#### US-10: Control por voz offline y Widget táctil espejo
> **Como** motociclista con intercomunicador Bluetooth,  
> **quiero** responder alertas y hacer consultas rápidas por voz (o con un toque grande equivalente),  
> **para** mantener las manos en el manillar y la vista en la carretera.

* **AC-10.1 (Activación y latencia del motor offline):**
  * **Dado** el servicio de voz activo en Modo Conducción,
  * **Cuando** el usuario pulsa el botón Bluetooth HFP del intercomunicador, pronuncia el *Wake Word* (*"Oye PackRide"*) o responde durante la ventana de escucha automática de $8\text{ s}$ tras una alerta TTS,
  * **Entonces** el STT nativo + parser determinista procesa la intención offline con una latencia $< 100\text{ ms}$.
* **AC-10.2 (Paridad exacta entre Voz y Widget táctil):**
  * **Dado** una alerta activa en pantalla (propuesta de parada, recordatorio o aviso de desvío),
  * **Cuando** se muestra el Widget flotante no invasivo,
  * **Entonces** presenta botones táctiles grandes que replican exactamente las acciones de voz: **Sí** (*"Sí"* / *"Aceptar"* / *"Voy"*), **No** (*"No"* / *"Rechazar"* / *"Sigo"*) y **Posponer** (*"Posponer"* / *"Más tarde"* cuando aplique).
* **AC-10.3 (Consultas informativas solo auditivas):**
  * **Dado** un usuario en Modo Conducción,
  * **Cuando** pregunta por voz *"¿Cuánta gasolina me queda?"*, *"¿Dónde está el líder?"* o *"¿Cuánto queda?"*,
  * **Entonces** el sistema responde exclusivamente por TTS (autonomía, distancia al líder o ETA) sin alterar ni tapar el mapa.

---

### Épica 5: Vehículo, Recordatorios y Protocolo de Desvío

#### US-11: Configuración del vehículo y recordatorios con *Snooze*
> **Como** conductor,  
> **quiero** cargar los datos de mi moto y recibir recordatorios de parada con opción de aprobar o posponer,  
> **para** controlar mi autonomía y descansos sin modificaciones involuntarias de ruta.

* **AC-11.1 (Alta de vehículo por catálogo o manual):**
  * **Dado** el usuario en **Perfil / Configuración**,
  * **Cuando** selecciona una moto del catálogo JSON offline embebido o introduce manualmente modelo, tipo de combustible, depósito ($\text{L}$), consumo medio ($\text{L}/100\text{ km}$) y nivel inicial ($\%$),
  * **Entonces** los datos se guardan en SQLite local y se utilizan para calcular su autonomía restante durante la ruta.
* **AC-11.2 (Recordatorio con aprobación previa obligatoria):**
  * **Dado** un grupo con frecuencia de paradas configurada (cada $X\text{ km}$; configurable en Lobby) y el checkbox *"Buscar gasolinera más cercana al alcanzar el límite"* activo,
  * **Cuando** se alcanza el umbral de distancia,
  * **Entonces** salta un aviso visual y auditivo (TTS) preguntando si se desea añadir la gasolinera; **solo tras recibir "Sí"** se añade el *waypoint* a la ruta.
* **AC-11.3 (Posponer / *Snooze* con límite):**
  * **Dado** un recordatorio activo,
  * **Cuando** el usuario responde **"Posponer"** (voz o Widget),
  * **Entonces** el aviso se aplaza según el intervalo configurado (ej. $+15\text{ km}$ o $+15\text{ min}$) hasta alcanzar el límite máximo de posposiciones configurado en el sistema (valor conservador `[SUPUESTO]`: máx. 3 veces).

#### US-12: Protocolo de desvío (*Off-Route*) sin expulsión
> **Como** Líder del grupo,  
> **quiero** ser avisado solo ante desvíos prolongados de un compañero para decidir si ocultarlo del mapa,  
> **para** evitar distracciones sin expulsar nunca a ningún integrante de la sala.

* **AC-12.1 (Aviso visual temporal por desvío leve):**
  * **Dado** un integrante visible delante del usuario que se separa $> 150\text{ m}$ de la polilínea activa,
  * **Cuando** el sistema detecta el desvío,
  * **Entonces** su marcador muestra un contorno ámbar discreto durante un máximo de $30\text{ segundos}$ y luego vuelve a su estado visual normal para no distraer.
* **AC-12.2 (Escalado exclusivo al Líder por desvío prolongado):**
  * **Dado** que el integrante no regresa a la ruta y se aleja $> X\text{ km}$ (parámetro configurable; valor por defecto conservador `[SUPUESTO]`: $3\text{ km}$),
  * **Cuando** se supera el umbral,
  * **Entonces** se envía una alerta **únicamente al Líder**: *"[Nombre] se ha alejado del itinerario > X km. ¿Continúa la ruta con vosotros?"* (**Sí / No**).
* **AC-12.3 (Ocultación sin expulsión):**
  * **Dado** la alerta de desvío prolongado recibida por el Líder,
  * **Cuando** el Líder responde **No**,
  * **Entonces** se oculta el marcador del integrante en el mapa (pudiendo reactivarse desde el Lobby), **sin expulsar jamás** al integrante del grupo ni borrar su registro. Si responde **Sí**, su visibilidad se mantiene intacta.

---

### Épica 6: Alojamiento en Destino y Bitácora

#### US-13: Exploración de alojamiento, reserva externa y registro en bitácora
> **Como** viajero en parado (o Copiloto en marcha),  
> **quiero** consultar alojamientos cercanos al destino en plataformas externas y fijar el reservado en el mapa,  
> **para** que todos los vehículos naveguen directamente al alojamiento elegido y el viaje quede registrado.

* **AC-13.1 (Exploración por proximidad y bloqueo por rol en marcha):**
  * **Dado** un viaje con destino definido,
  * **Cuando** un usuario consulta alojamientos cercanos (capa OSM) o abre el *In-App Browser* para explorar disponibilidad y precios en una plataforma externa,
  * **Entonces** la acción se permite en parado y para **Copilotos** incluso con `IS_DRIVING` activo, pero la exploración web queda bloqueada para conductores en movimiento (permitiendo solo consulta auditiva). *(En v1 no se aplican filtros automáticos de valoración $> 4.3$ ni de tarifas en tiempo real dentro de la app).*
* **AC-13.2 (Fijación del alojamiento tras reserva externa):**
  * **Dado** que el usuario abre una plataforma de reserva externa en el *In-App Browser*,
  * **Cuando** cierra el navegador y regresa a PackRide,
  * **Entonces** aparece un modal preguntando si desea fijar ese alojamiento en el mapa (y, si es el Líder, opcionalmente establecerlo como destino final del grupo).
* **AC-13.3 (Guardado automático en bitácora local):**
  * **Dado** un viaje que finaliza (`[TBD]` criterio exacto de finalización: botón manual vs. llegada automática),
  * **Cuando** se cierra la sesión de conducción,
  * **Entonces** el trazado y las estadísticas básicas del viaje se guardan automáticamente en la bitácora local (SQLite) del usuario.

---

## 5. Métricas de Éxito (KPIs del MVP)

> **Nota de rigor:** El Documento de Diseño v1.7 solo establece umbrales técnicos de rendimiento (latencia de voz $< 100\text{ ms}$). Todos los objetivos numéricos de adopción, activación y retención listados a continuación son **`[ESTIMACIÓN / SUPUESTO]`** propuestos para validar el MVP durante los primeros 90 días y deben ser calibrados con el equipo antes del lanzamiento.

| Categoría | Métrica | Fórmula Operativa | Objetivo Tentativo `[ESTIMACIÓN]` | Método de Medición |
| :--- | :--- | :--- | :--- | :--- |
| **Resultado (North Star)** | **Rutas grupales completadas** | Conteo de sesiones de grupo con $\ge 2$ vehículos `claimed` que recorren $> 20\text{ km}$ sincronizados | $\ge 300\text{ rutas/mes}$ | Eventos `trip_started` y `trip_completed` en `trip_logs` / Supabase |
| **Activación (Fricción)** | **Time-to-Lobby (Prueba de la gasolinera)** | Mediana de $t_{\text{alta en group\_members}} - t_{\text{primera apertura app}}$ vía QR/Deep Link | $< 20\text{ segundos}$ | Timestamps locales anonimizados en cliente |
| **Adopción Manos Libres** | **Tasa de interacción por voz en marcha** | $\frac{\text{Comandos de voz ejecutados con IS\_DRIVING}}{\text{Total interacciones (voz + widget) con IS\_DRIVING}} \times 100$ | $\ge 35\%$ | Contadores agregados en `VoiceService` |
| **Adopción Consenso** | **Tasa de respuesta activa en votaciones ($10\text{ s}$)** | $\frac{\text{Propuestas resueltas por voto explícito antes del timeout de } 10\text{ s}}{\text{Total propuestas creadas}} \times 100$ | $\ge 65\%$ | Logs de tablas `stop_proposals` y `stop_votes` |
| **Rendimiento Técnico** | **Latencia del motor de voz offline** *(Definido en SDD)* | Percentil 95 de $t_{\text{intent resuelto}} - t_{\text{fin audio STT}}$ | $< 100\text{ ms}$ *(SDD v1.7)* | Telemetría interna de `@packride/voice-intents` |
| **Retención** | **Retención grupal a 30 días** | $\frac{\text{Usuarios (uid) con } \ge 2\text{ rutas en } 30\text{ días}}{\text{Usuarios (uid) con } \ge 1\text{ ruta en mes 0}} \times 100$ | $\ge 30\%$ | Cohortes sobre `uid` (anónimos y registrados) |
| **Conversión a Respaldo** | **Tasa de registro voluntario** | $\frac{\text{uid vinculados a email tras } \ge 2\text{ viajes}}{\text{uid anónimos con } \ge 2\text{ viajes}} \times 100$ | $\ge 20\%$ | Transición en `auth.users` (`is_anonymous: true` $\rightarrow$ `false`) |

---

## 6. No-Scope Explícito (Fuera de v1)

Todo elemento no indispensable para validar el flujo principal con coste de infraestructura $0\text{ €}$ queda explícitamente fuera de la v1:

| Ítem Excluido | Destino | Motivo de Aplazamiento / Exclusión |
| :--- | :--- | :--- |
| **Filtrado automático de alojamientos por precios y valoraciones ($> 4.3\text{ estrellas}$)** | v2 | OpenStreetMap no provee ratings ni tarifas en tiempo real; se excluye en v1 para mantener coste $0\text{ €}$ y se resuelve explorando en plataformas externas vía *In-App Browser*. |
| **Login OAuth (Apple, Google, Facebook, SMS/OTP)** | v2 / Descartado | Evita bloqueantes de revisión (ej. obligatoriedad de *Sign in with Apple*) y costes por SMS; el modelo *Anonymous-First* + Email/Password cubre el MVP. |
| **Múltiples iconos de vehículos, avatares 3D o fotos en mapa** | v2 | En v1 se fija **1 único icono de moto y 9 colores** para garantizar legibilidad en carretera y minimizar complejidad de renderizado. |
| **Chat de texto o audio VoIP / Walkie-Talkie grupal** | Descartado / v2 | PackRide no sustituye a WhatsApp ni a los intercomunicadores Bluetooth; añadir VoIP dispara costes de ancho de banda y batería. |
| **Asistente de voz basado en LLM (IA generativa)** | Descartado v1 | Introduciría latencia alta, dependencia de cobertura, costes por token y sobrecalentamiento frente al parser determinista offline ($< 100\text{ ms}$). |
| **Motor de reservas o pagos in-app de alojamientos** | Descartado v1 | Alta complejidad legal y técnica; en v1 se resuelve mediante redirección a plataformas externas vía *In-App Browser*. |
| **Cambio de Líder en movimiento (`IS_DRIVING`)** | Descartado (Seguridad) | Regla estricta de seguridad vial: el liderazgo solo puede reasignarse en parado desde el Lobby. |
| **Expulsión automática o manual por desvío** | Descartado (Regla de negocio) | Por diseño, nunca se expulsa a nadie del grupo; solo se oculta visibilidad en mapa bajo decisión del Líder. |
| **Apple CarPlay / Android Auto** | v2 | Requiere UI dedicada y certificaciones específicas de Apple/Google que retrasarían el MVP. |
| **Importación/exportación GPX avanzada y rutas "Curvy Roads"** | v2 | No es imprescindible para validar la sincronización grupal básica; v1 usa routing estándar (Valhalla/OSRM). |
| **Integración con hardware de moto (OBD-II, CAN-Bus, TPMS)** | v2 | En v1 la autonomía se estima matemáticamente mediante ficha técnica + GPS. |
| **Red social pública (feeds, rutas públicas, seguidores)** | v2 / Descartado | El foco v1 es la coordinación privada de grupos conocidos. |
| **App Web / Planificador de escritorio** | v2 | El MVP es exclusivamente móvil (iOS y Android). |

---

## 7. Supuestos, Dependencias y Preguntas Abiertas

### 7.1. Dependencias Críticas
1. **Proveedores de mapas, routing y POIs a coste $0\text{ €}$:** Disponibilidad y límites de tasa (*rate limits*) de OpenFreeMap (o capa gratuita MapTiler), instancias públicas/proxy de Valhalla/OSRM, Photon, OpenStreetMap y API de gasolineras del Ministerio (España).
2. **Hardware y SO móvil:** Comportamiento consistente de *Foreground Services* de GPS en iOS/Android y perfil Bluetooth HFP en distintos modelos de intercomunicadores de casco.
3. **Capa gratuita de Supabase:** Límites de conexiones concurrentes en Supabase Realtime (Broadcast y Postgres Changes) y cuotas de Edge Functions.

### 7.2. Preguntas Abiertas, Supuestos y Riesgos (`[TBD]` / `[SUPUESTO]`)
1. **`[TBD]` Expiración en paradas no críticas — Restaurantes (US-09):**
   * Para propuestas de **restaurante** (fuera de descanso/repostaje), si expira el temporizador de $10\text{ s}$ sin consenso ni voto del Líder, ¿se resuelve por defecto en **"No"** o también en **"Sí"**?
2. **`[SUPUESTO]` Calibración final de umbrales conservadores parametrizables (US-06, US-11, US-12):**
   * Se adoptan valores por defecto conservadores y configurables en Lobby/Configuración (ej. desvío prolongado al Líder: $3\text{ km}$; rezagados: $2\text{ km}$; límite de *snooze*: 3 posposiciones; frecuencia de parada por defecto: $100\text{ km}$), pendientes de ajuste fino tras las primeras pruebas en carretera.
3. **`[TBD]` Ciclo de vida de fin de viaje y abandono del Líder (US-13):**
   * ¿Cómo se marca exactamente el fin de un viaje para guardar la bitácora (botón manual *"Finalizar viaje"* del Líder, llegada a un radio $< 100\text{ m}$ del destino, o ambos)?
   * ¿Qué sucede si el Líder pulsa *"Salir del grupo"* o pierde batería permanentemente durante una ruta activa?
4. **`[SUPUESTO]` Cobertura geográfica de precios de combustible:** Al depender de la API oficial del Ministerio (España), se asume que en v1 los precios de combustible solo estarán disponibles en territorio español; fuera de España se mostrarán únicamente las gasolineras de OSM sin precio.
5. **`[RIESGO]` Reconocimiento de voz a alta velocidad:** El ruido aerodinámico en casco puede degradar el STT nativo. *Mitigación definida en diseño:* El Widget táctil espejo garantiza paridad funcional completa para responder alertas críticas.