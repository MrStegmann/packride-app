# FEAT-005: Conducción en Vivo, Mapa 3D y Telemetría

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-005`
- **Slug:** `conduccion-en-vivo-mapa-3d-y-telemetria`
- **Destino:** `docs/features/05-conduccion-en-vivo-mapa-3d-y-telemetria-feature.md`
- **Ámbito:** MVP v1 — Vista de Mapa en Modo Conducción (`P-06`), `LocationService` GPS adaptativo, `IS_DRIVING`, cámara 3D, *culling* trasero, canal Realtime Broadcast privado (`telemetry_frame`), *Dead Reckoning* y telemetría vial
- **Prioridad:** P0 (experiencia principal de conducción y rendimiento a 60 FPS)

### Propósito

Ofrecer un HUD de conducción limpio, fluido y resiliente sin cobertura que sincronice la posición GPS del grupo en canales efímeros (cero escrituras en disco en Postgres), renderice únicamente a los compañeros que van por delante sin tapar la propia posición, y estime posiciones cuando un integrante pierde señal.

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - `LocationService` (*Foreground Service* GPS) con muestreo adaptativo: **`2 s`** ciudad/cruces, **`5 s`** autopista (`> 80 km/h`), **`30 s`** detenido.
  - Detección `IS_DRIVING`: activa si velocidad GPS `> 15 km/h` durante `> 5 s`; libera solo si `< 5 km/h` durante `> 10 s`. Ante pérdida de señal GPS en marcha, mantiene el último estado seguro (`IS_DRIVING = true`).
  - Cámara 3D *heading-up* (`pitch: 45°–55°`), posición del usuario en el tercio inferior, auto-zoom por velocidad y botón *"Recentrar"* con retorno automático tras **`10 s`** sin interacción.
  - Actualización de fuentes GeoJSON en **MapLibre GL Native** mediante referencias directas desacopladas de React (`useDrivingStore` en Zustand).
  - Iconografía fija (`vehicle_icon = 'moto'`) con `MARKER_COLOR_PALETTE` (9 colores hex).
  - Referenciación lineal `s` (en `@packride/geo-core`), *culling* trasero (solo renderizar `s_integrante > s_usuario`) y jerarquía `z-index`: 1) propia posición (`100%`), 2) Líder (corona/halo), 3) resto (`75%` configurable).
  - Indicador periférico de rezagados (`> 2 km` o detenido `> 2 min`, configurable en `GroupSettingsDTO`).
  - Señal de límite de velocidad (`maxspeed` OSM/Valhalla con *fallback* legal) vs. velocidad GNSS suavizada (ámbar/rojo si excede `+5 km/h`).
  - Telemetría efímera en canal privado **Supabase Realtime Broadcast** `group:{id}:telemetry` (RLS en `realtime.messages`) con entero monotónico `seq` (`seq <= last_seq[member_id]` se descarta).
  - *Dead Reckoning* ante pérdida de red (proyección sobre polilínea con velocidad media del grupo o `v_ref`, marcador semitransparente *"Posición estimada (Sin señal)"*) y recuperación suave al reconectar.
  - Botón *Volver al Lobby* sin detener GPS ni audio en segundo plano.
  - Modo degradado si el permiso GPS está revocado (mantiene mapa en planificación + banner a `Linking.openSettings()`).
- **Excluido de esta *feature* / No-Scope v1:**
  - Múltiples iconos de vehículos, avatares 3D o fotos en el mapa (v2).
  - Persistencia punto a punto de paquetes GPS en PostgreSQL (prohibido por `CONST-ARCH-004`).
  - Apple CarPlay / Android Auto (v2).

### Contexto de negocio y técnico

En carretera, re-renderizar el árbol React en cada paquete GPS degradaría FPS y batería. Asimismo, persistir coordenadas cada 2–5 s agotaría la capa gratuita de Supabase. La combinación de refs GeoJSON + canal Broadcast efímero + *culling* trasero mantiene el mapa claro, seguro y a coste €0.

### Constitución y ADRs aplicables

- **Constitución:** `CONST-ARCH-002`, `CONST-ARCH-004`, `CONST-CTR-002`, `CONST-SEC-002`, `CONST-SEC-004`, `CONST-QA-002`.
- **ADRs:** `ADR-003` (Zustand + refs GeoJSON), `ADR-007` (Broadcast efímero vs Postgres Changes), `ADR-011` (GPS adaptativo, *Dead Reckoning*, umbrales Q-07).

## Flujos, reglas de negocio y user stories

### Recorrido principal

1. Tras iniciar viaje (`FEAT-004`), `P-06` activa `LocationService` (`Foreground Service`) y suscribe el canal privado `group:{id}:telemetry`.
2. Cada paquete GNSS actualiza `s`, velocidad suavizada e `IS_DRIVING`, y emite un `TelemetryFrameDTO` con `seq` incremental por Broadcast.
3. Al recibir paquetes remotos, el cliente descarta cualquiera con `seq <= last_seq[member_id]`, ejecuta el *culling* trasero (`s_integrante > s_usuario`) y actualiza las capas GeoJSON vía refs.
4. Si un integrante deja de emitir por falta de señal, entra en *Dead Reckoning* proyectando su avance sobre la polilínea con etiqueta *"Posición estimada (Sin señal)"*.
5. Si el usuario vuelve al Lobby (`P-04`), GPS y audio siguen corriendo en segundo plano hasta pulsar *Finalizar viaje* (`FEAT-011`).

### Estados, transiciones y concurrencia

- **Estado de movimiento:** `Idle / Stationary` (`IS_DRIVING = false`) <-> `IS_DRIVING = true` (con histéresis: `> 15 km/h` por `> 5 s` para activar; `< 5 km/h` por `> 10 s` para liberar).
- **Pérdida de GPS en marcha (`OPEN-06`):** Mantiene `IS_DRIVING = true` hasta recuperar lectura válida o cumplir `< 5 km/h` por `> 10 s`.
- **Conectividad:** `DrivingOnline` <-> `DeadReckoning`.
- **Concurrencia de red:** Paquetes Broadcast fuera de orden se descartan por `seq <= last_seq[member_id]`.

### Reglas de negocio e invariantes

- Cero `INSERT` en PostgreSQL por paquetes de telemetría GPS (`CONST-ARCH-004`).
- Canal `group:{id}:telemetry` protegido por RLS en `realtime.messages` (solo miembros activos del `group_id`).
- Prohibido registrar coordenadas GPS exactas vinculadas a `uid`/email en logs (`CONST-SEC-004`).
- La propia posición (`100%` opacidad) nunca puede quedar tapada por otro marcador.
- `marker_color` restringido a los 9 colores de `MARKER_COLOR_PALETTE` (`GAP-01`).

### User stories trazables

- **US-04:** `AC-04.1` (activación y liberación de `IS_DRIVING`).
- **US-05:** `AC-05.3` (recentrado `10 s`), `AC-05.4` (volver al Lobby sin detener GPS/audio).
- **US-06:** `AC-06.1`, `AC-06.2`, `AC-06.3` (*culling* trasero, z-index/opacidad, rezagados).
- **US-08:** `AC-08.1`, `AC-08.2`, `AC-08.3` (límite de velocidad, continuidad offline, *Dead Reckoning*).

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

| Operación | Transporte / Canal | Auth / RLS | Persistencia | Notas |
| :--- | :--- | :--- | :--- | :--- |
| Telemetría GPS en vivo | Realtime Broadcast `group:{id}:telemetry` | JWT miembro (RLS `realtime.messages`) | Ninguna (efímero) | `seq` monotónico (`GAP-07`); `2 s`/`5 s`/`30 s`. |

### DTOs, schemas y errores

- **`TelemetryFrameDTO` (`@packride/shared-types`):**

```json
{
  "member_id": "880e8400-e29b-41d4-a716-446655440003",
  "seq": 1042,
  "lat": 36.5512,
  "lng": -4.6110,
  "heading_deg": 42.5,
  "speed_kmh": 78.4,
  "progress_s_m": 1420.5,
  "is_driving": true,
  "is_off_route": false,
  "is_estimated_dead_reckoning": false,
  "estimated_range_km": 185.0,
  "ts": "2026-12-30T12:05:10.250Z"
}
```

- **Store cliente:** `useDrivingStore` (Zustand).
- **Paleta cerrada:** `MARKER_COLOR_PALETTE` (`color_1`..`color_9` en `@packride/shared-types`).

### Dependencias upstream y downstream

- **Upstream:** `FEAT-001` (`@packride/geo-core`, `@packride/shared-types`), `FEAT-006` (`estimated_range_km`), `FEAT-003` (`group_members`, colores, `GroupSettingsDTO`), `FEAT-004` (`group_routes`, polilínea y caché offline).
- **Downstream:** `FEAT-007` (progreso `s` para Top 3 y recordatorios), `FEAT-009` (consultas de voz `QUERY_LEADER_DISTANCE`/`QUERY_ETA`), `FEAT-010` (detección *off-route* sobre `s`), `FEAT-011` (registro de km/estadísticas en `trip_logs`).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Cero escritura en Postgres y canal privado):**
  - **Dado** un grupo en conducción emitiendo paquetes `telemetry_frame`,
  - **Cuando** un no-miembro intenta suscribirse a `group:{id}:telemetry`,
  - **Entonces** RLS en `realtime.messages` deniega el acceso; para miembros válidos se reciben los paquetes con **0 `INSERT`** en PostgreSQL.
- **AC-02 (Descarte de paquetes fuera de orden):**
  - **Dado** un cliente que ya procesó `seq = 10` de un `member_id`,
  - **Cuando** recibe `seq = 9` o `seq = 10` del mismo `member_id`,
  - **Entonces** el paquete se descarta sin mover el marcador hacia atrás.
- **AC-03 (*Culling* trasero, z-index y rezagados):**
  - **Dado** compañeros delante y detrás sobre la polilínea activa,
  - **Cuando** el mapa renderiza marcadores,
  - **Entonces** solo dibuja `s_integrante > s_usuario`, mantiene propia posición al `100%` nunca tapada, Líder con corona/halo, resto al `75%` configurable, y muestra pastilla de rezagado si el último queda `> 2 km` o detenido `> 2 min`.
- **AC-04 (`IS_DRIVING` y retención segura ante pérdida GPS):**
  - **Dado** un conductor en movimiento (`> 15 km/h` por `> 5 s`),
  - **Cuando** entra en un túnel y pierde señal GNSS temporalmente,
  - **Entonces** `IS_DRIVING` permanece `true` hasta recuperar lectura válida `< 5 km/h` durante `> 10 s`.
- **AC-05 (*Dead Reckoning* y recuperación):**
  - **Dado** un compañero por delante que pierde cobertura móvil,
  - **Cuando** deja de llegar telemetría en vivo,
  - **Entonces** su marcador se proyecta sobre la polilínea como semitransparente con etiqueta *"Posición estimada (Sin señal)"* y se interpola suavemente al volver la señal.

### Casos borde

- Velocidad GNSS supera `maxspeed + 5 km/h`: indicador cambia a ámbar/rojo discreto.
- Navegación atrás desde `P-06` a `P-04`: el viaje no finaliza; GPS y audio continúan activos.
- Permiso de GPS revocado: no crash; muestra banner no bloqueante con CTA *"Abrir Ajustes"* (`Linking.openSettings()`).

### Definition of Done (DoD)

- [ ] Cobertura `>= 85%` en `@packride/geo-core` (proyección `s`, *culling*, *dead reckoning*, histéresis `IS_DRIVING`, descarte por `seq`).
- [ ] Cobertura `>= 70%` en `useDrivingStore`.
- [ ] Tests de integración RLS de canal privado `realtime.messages` y verificación de cero `INSERT` en DB.
- [ ] Prueba de humo física en 1 iOS + 1 Android validando GPS en segundo plano, cámara 3D y caché offline del corredor `± 2 km`.
- [ ] `ESLint`, `tsc --noEmit` y revisión adicional de seguridad/backend por políticas RLS de Realtime.

## Trazabilidad y preguntas abiertas

### Trazabilidad con fuentes de verdad

- `constitution.md` (`CONST-ARCH-002`, `CONST-ARCH-004`, `CONST-CTR-002`, `CONST-SEC-002`, `CONST-SEC-004`, `CONST-QA-002`).
- `docs/contratos_de_datos_y_api_packride_v1.md` (`§1.1`, `§1.3 #2/#8`, `§2.1`–`§2.2`, `§3.1`, `GAP-01`, `GAP-07`).
- `docs/matriz_de_flujos_y_estados_packride_v1_0.md` (`P-06`, `§2`, `§4`, `OPEN-06`, `OPEN-07`).
- `docs/architecture_decision_records_adr_packride_v1.md` (`ADR-003`, `ADR-007`, `ADR-011`, `Q-07`).
- `docs/prd_y_alcance_mvp_packride.md` (`US-04`, `US-05`, `US-06`, `US-08`).
- `docs/threat_model_y_requisitos_de_seguridad_y_privacidad_packride_v1.md` (`T-06`).

### Preguntas abiertas y supuestos bloqueantes

- `[TBD]` **Fórmula exacta de `Dead Reckoning` (`v_ref`) y ventana de inactividad para entrar en modo estimado**: los documentos indican usar la velocidad media del grupo o `v_ref`, pero no fijan cuántos segundos sin paquetes activan `is_estimated_dead_reckoning = true`; definir en `/speckit-plan`.
- `[TBD]` **Tabla de velocidades legales de *fallback*** por tipo de vía en España cuando falta `maxspeed` de OSM/Valhalla: definir en `/speckit-plan`.
- `[SUPUESTO]` **Suavizado GNSS** (filtro de media móvil/Kalman ligero) y distancia de *offset* para no tapar el marcador propio: no especificados numéricamente en `docs/`.
