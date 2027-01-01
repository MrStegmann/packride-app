# Quickstart Validation Guide: POIs, Top 3 Anti-Desvío y Recordatorios

**Feature**: `007-pois-top3-reminders` | **Date**: 2027-01-01 | **Spec**: [spec.md](./spec.md)

## Prerequisites

- Node.js `>= 20.19`, `pnpm 10.11.0`, Deno (para tests de Edge Functions) y Supabase CLI (opcional para migraciones/`pgTAP` locales).
- Dependencias instaladas en el monorepo (`pnpm install`).

## Setup & Sync Commands

```powershell
# Sincronizar paquetes compartidos hacia supabase/functions/_shared
pnpm sync:edge-shared

# Verificar que no haya divergencias
pnpm sync:edge-shared:check
```

## Validation Commands

```powershell
# 1. Typecheck y lint en todo el monorepo
pnpm typecheck
pnpm lint

# 2. Tests unitarios y cobertura (meta >= 85% en geo-core y voice-intents, >= 70% en mobile)
pnpm --filter @packride/shared-types test
pnpm --filter @packride/geo-core test:coverage
pnpm --filter @packride/voice-intents test:coverage
pnpm --filter @packride/mobile test:coverage

# 3. Tests de Edge Function pois-proxy con mocks TB-3 (sin llamadas reales a OSM ni Ministerio)
deno test --allow-env --allow-net supabase/functions/pois-proxy/pois-proxy.test.ts
```

## End-to-End Validation Scenarios

1. **Capas y destacado de gasolineras (`US-1`)**:
   - Abrir Modo Conducción (`P-06`) en un grupo con `default_poi_categories = ["fuel", "rest_area"]`.
   - Verificar herencia inicial, activar *override* local añadiendo `restaurant` y confirmar que `fuel` se renderiza a `1.25x` con mayor contraste y el resto a `0.85x` / `65%` opacidad.
2. **Widget *Top 3* anti-desvío (`US-2`)**:
   - Con candidatos sintéticos (uno `oneway_opposite = true`, uno con `Δd = 1800 m`, uno con `Δt = 240 s`, y cuatro válidos), verificar que solo aparecen los 3 válidos en orden de salida.
   - Comprobar formato `650 m` (`< 1 km`, múltiplo de `50 m`) y `4.2 km` (`>= 1 km`, 1 decimal).
   - Avanzar `s_usuario > s_salida + 30 m` y comprobar expulsión inmediata del POI superado.
   - Alternar entre `separated` (2 secciones de hasta 3) y `unified` (1 lista mezclada de hasta 3).
3. **Proxy seguro, caché y cobertura España (`US-3`)**:
   - Invocar `GET /functions/v1/pois-proxy` (ver [contracts/pois-proxy.md](./contracts/pois-proxy.md)) dentro de España → devuelve POIs y precios (`12 h` caché precios, `7 d` caché OSM por celda `0.1°`).
   - Invocar con coordenadas fuera de España (`prices_only=true`) → `422 GEO_OUT_OF_COVERAGE`.
   - Enviar 16 peticiones en el mismo minuto → la 16.ª responde `429 RATE_LIMITED`.
   - Confirmar en código móvil cero URLs directas a Overpass/OSM o API del Ministerio.
4. **Recordatorios, consolidación, *snooze* y repostaje (`US-4`)**:
   - Simular alcance de `stop_frequency_km` (`100 km`) y/o autonomía (`<= 20%` o `<= 50 km`).
   - Verificar consolidación con prioridad a combustible cuando coinciden ambos.
   - Verificar timeout de `30 s` (se oculta sin consumir snooze ni modificar ruta).
   - Pulsar/decir **Posponer** 3 veces (`+15 km` o `+15 min`); al 4.º aviso confirmar que **Posponer** está deshabilitado.
   - Pulsar **No** → descarta, reinicia ciclo y `snoozes = 0`.
   - Pulsar **Sí** → propone candidato n.º 1 válido del *Top 3* al flujo de propuestas de grupo.
   - Simular estancia `<= 100 m` de gasolinera a `< 10 km/h` durante `>= 15 s` tras parada aceptada → aparece «¿Has repostado?» (aviso y Lobby) con **Tanque lleno**, **Litros** y **Precio total** opcional, persistiendo en `refuel_logs` local (SQLite).
