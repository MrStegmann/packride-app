# Quickstart Validation Guide: Conducción en Vivo, Mapa 3D y Telemetría

**Feature Branch**: `005-live-driving-telemetry` | **Date**: 2026-12-30

## 1. Prerrequisitos

- Dependencias del monorepo instaladas (`pnpm install`).
- Docker activo (para tests `pgTAP` de RLS sobre Supabase local efímero).
- Para pruebas en dispositivo físico: dev client iOS/Android compilado con permisos de ubicación (`expo-location`).

## 2. Validación Automatizada (CI / Local)

```powershell
# 1. Typecheck y lint en los paquetes afectados
pnpm turbo typecheck lint

# 2. Tests unitarios y cobertura de @packride/shared-types, @packride/geo-core y @packride/mobile
pnpm --filter @packride/shared-types test
pnpm --filter @packride/geo-core test:coverage
pnpm --filter @packride/mobile test:coverage

# 3. Migración SQL limpia y tests pgTAP de RLS en realtime.messages
npx supabase db reset
npx supabase test db
```

### Resultados esperados

- `@packride/geo-core`: cobertura `≥ 85%` en líneas y ramas (proyección `s`, histéresis `IS_DRIVING`, intervalos `2/5/30 s`, *culling* trasero, rezagados, *Dead Reckoning*, suavizado GNSS y límites de velocidad).
- `@packride/mobile` (`useDrivingStore` y utilidades de telemetría): cobertura `≥ 70%`.
- `pgTAP`:
  - Usuario no miembro del grupo recibe denegación en `SELECT` e `INSERT` sobre `realtime.messages` para `group:{id}:telemetry`.
  - Miembro `claimed` del grupo puede suscribirse y publicar en `group:{id}:telemetry`.
  - Ninguna escritura persistente en tablas de PostgreSQL al emitir paquetes `telemetry_frame`.

## 3. Validación End-to-End en Dispositivos / Emulador

1. **Mapa 3D y cámara (`US-01`)**:
   - Abrir un viaje iniciado en un grupo con ruta activa.
   - Verificar perspectiva 3D (`pitch` `45°–55°`), orientación *heading-up* y marcador propio en el tercio inferior.
   - Desplazar manualmente el mapa → aparece botón *"Recentrar"*; esperar `10 s` sin tocar → vuelve automáticamente al seguimiento centrado.
   - Simular velocidad `> maxspeed + 5 km/h` → el indicador cambia a ámbar discreto.
2. **Telemetría efímera y descarte por `seq` (`US-02`)**:
   - Con dos miembros activos en el mismo grupo, verificar movimiento mutuo en tiempo real sin nuevas filas en PostgreSQL.
   - Inyectar un paquete con `seq <= last_seq` → el marcador no retrocede.
   - Revisar logs de consola → no aparecen coordenadas GPS exactas vinculadas a `uid`/email.
3. **Culling trasero, jerarquía y rezagados (`US-03`)**:
   - Situar al Líder y a compañeros delante y detrás de `self` sobre la polilínea: solo se muestran los que tienen `s > s_self` (incluido el Líder).
   - Activar `is_off_route = true` en un compañero visible → se renderiza en su GPS real sin *culling* por `s`.
   - Activar `is_hidden_on_map = true` → desaparece del mapa y no dispara alerta de rezagados.
   - Alejar al último conductor visible `> 2 km` del Líder (o detenerlo `> 2 min`) → aparece la pastilla periférica de rezagado.
4. **Histéresis `IS_DRIVING`, túnel y *Dead Reckoning* (`US-04`)**:
   - Simular `> 15 km/h` por `> 5 s` → `IS_DRIVING = true`; pérdida de GPS → permanece `true`; `< 5 km/h` por `> 10 s` → `false`.
   - Detener emisión de un compañero por delante:
     - A los `15 s`: aparece semitransparente con *"Posición estimada (Sin señal)"* proyectando su avance.
     - A los `120 s`: deja de proyectar y queda congelado como *"Sin señal"*.
     - Al reconectar: interpola suavemente hacia su posición real sin salto brusco.
5. **Volver al Lobby y permiso revocado (`US-05`)**:
   - Pulsar *"Volver al Lobby"* → el viaje sigue activo y el GPS continúa emitiendo en segundo plano.
   - Revocar permiso de ubicación desde ajustes del SO → la app no crashea, muestra mapa en modo planificación y banner *"Abrir Ajustes"* (`Linking.openSettings()`).

## 4. Referencias

- Modelo de datos y transiciones: [data-model.md](./data-model.md)
- Contrato Broadcast y RLS: [contracts/telemetry-broadcast.md](./contracts/telemetry-broadcast.md)
- API pura de geometría y cálculo: [contracts/geo-core-api.md](./contracts/geo-core-api.md)
- Decisiones técnicas: [research.md](./research.md)
