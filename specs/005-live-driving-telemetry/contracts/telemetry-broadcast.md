# Contract: Supabase Realtime Broadcast — Telemetría en Vivo

**Feature Branch**: `005-live-driving-telemetry` | **Date**: 2026-12-30

## 1. Canal y Transporte

| Propiedad | Valor |
| :--- | :--- |
| Transporte | Supabase Realtime Broadcast (efímero, **0 escrituras en PostgreSQL**) |
| Nombre del canal | `group:{group_id}:telemetry` (`group_id` debe ser UUID v4) |
| Privado | `true` (`config: { private: true, broadcast: { self: false, ack: false } }`) |
| Evento | `telemetry_frame` |
| Autorización | JWT válido + RLS en `realtime.messages` (`public.is_group_member(group_id)`) |

## 2. Esquema del Payload (`telemetry_frame`)

Validado en recepción (y antes de emisión) con `TelemetryFrameDTOSchema` de `@packride/shared-types`:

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

### Reglas de contrato en emisor

- `seq` inicia en `1` al iniciar la sesión de conducción y crece estrictamente (`+1`) por cada paquete emitido.
- `ts` siempre en formato ISO-8601 UTC (`new Date().toISOString()`).
- `estimated_range_km` puede ser `null` o estar omitido si `FEAT-006` aún no provee autonomía.
- Frecuencia adaptativa de emisión alineada con `LocationService`:
  - `2 s` en ciudad/cruces (`5 km/h <= speed <= 80 km/h` o `!isDriving && speed > 0`)
  - `5 s` en autopista (`speed > 80 km/h`)
  - `30 s` detenido (`!isDriving && speed < 5 km/h`)

### Reglas de contrato en receptor

1. Validar el payload con `TelemetryFrameDTOSchema.safeParse(payload)`. Si falla, descartar silenciosamente e incrementar contador de métrica (sin loguear coordenadas).
2. Consultar `lastSeq = lastSeqByMember.get(frame.member_id) ?? 0`.
3. Si `frame.seq <= lastSeq`, **descartar silenciosamente** (`FR-009`).
4. Actualizar `lastSeqByMember.set(frame.member_id, frame.seq)` y actualizar el `LiveMemberTrack` en `TelemetryMapController`.
5. No ejecutar ningún `INSERT`/`UPDATE` en PostgreSQL por este evento.

## 3. Contrato RLS (`realtime.messages`)

- **Acceso permitido**: usuario autenticado (`authenticated`) con fila `claim_status = 'claimed'` y `user_id = auth.uid()` en `public.group_members` para el `group_id` del canal.
- **Acceso denegado**:
  - Usuario no miembro del grupo (IDOR) → suscripción y publicación denegadas.
  - Usuario no autenticado (`anon` sin JWT) → denegado.
  - Topic con formato distinto a `group:{uuid-v4}:telemetry` → denegado sin excepción SQL.
