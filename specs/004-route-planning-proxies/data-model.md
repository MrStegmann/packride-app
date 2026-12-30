# Data Model: Planificación de Rutas y Proxies Externos (`004-route-planning-proxies`)

**Feature Branch**: `004-route-planning-proxies`  
**Date**: 2026-12-30  
**Spec**: [spec.md](./spec.md)

## 1. Entities & Tables (PostgreSQL / Supabase)

### 1.1 `public.group_routes`

Almacena la ruta planificada o en ejecución de cada grupo. Mantiene como máximo **1** ruta activa (`planning` o `driving`) por grupo; las rutas `completed` permanecen como historial inmutable.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` | UUID v4 |
| `group_id` | `uuid` | `NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE` | Grupo propietario |
| `status` | `text` | `NOT NULL DEFAULT 'planning' CHECK (status IN ('planning', 'driving', 'completed'))` | Máquina de estados `trip_status` |
| `options` | `jsonb` | `NOT NULL DEFAULT '{"avoid_tolls":false,"avoid_highways":false,"avoid_expressways":false}'::jsonb` | Exclusiones de vía (siempre `false` por defecto) |
| `origin` | `jsonb` | `NOT NULL` | `{ lat, lng, label }` |
| `destination` | `jsonb` | `NOT NULL` | `{ lat, lng, label }` |
| `waypoints` | `jsonb` | `NOT NULL DEFAULT '[]'::jsonb` | Array ordenado de `RouteWaypointDTO` |
| `polyline` | `text` | `NOT NULL` | Geometría codificada `polyline6` |
| `distance_m` | `integer` | `NOT NULL CHECK (distance_m >= 0)` | Distancia total en metros |
| `eta_sec` | `integer` | `NOT NULL CHECK (eta_sec >= 0)` | Tiempo estimado en segundos |
| `degraded` | `boolean` | `NOT NULL DEFAULT false` | `true` si el cálculo usó proveedor de respaldo con degradación |
| `unapplied_exclusions` | `text[]` | `NOT NULL DEFAULT '{}'::text[]` | Exclusiones solicitadas no aplicadas por el respaldo |
| `provider` | `text` | `NOT NULL DEFAULT 'valhalla' CHECK (provider IN ('valhalla', 'osrm'))` | Proveedor que generó el trazado |
| `updated_by` | `uuid` | `NOT NULL REFERENCES public.profiles(id)` | Usuario (`leader`) de la última mutación |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | ISO-8601 UTC |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` | ISO-8601 UTC |

**Indexes**:
- `group_routes_one_active_per_group_idx` (`UNIQUE`, parcial): `ON public.group_routes (group_id) WHERE status IN ('planning', 'driving')` — garantiza máximo 1 ruta activa simultánea por grupo (`FR-006`).
- `group_routes_group_id_status_idx`: `ON public.group_routes (group_id, status, updated_at DESC)` — consultas rápidas de ruta activa e historial.

**Realtime**:
- Incluida en la publicación `supabase_realtime` (**Postgres Changes**), filtrada por cliente con `group_id=eq.{id}` (`CONST-ARCH-004`).

**RLS Policies** (`CONST-SEC-002`):
- `ENABLE ROW LEVEL SECURITY` obligatorio.
- `SELECT`: `public.is_group_member(group_id)` (miembros `claimed` del grupo).
- `INSERT`: `public.is_group_leader(group_id) AND status = 'planning' AND updated_by = (SELECT auth.uid())`.
- `UPDATE`: `USING (public.is_group_leader(group_id))` / `WITH CHECK (public.is_group_leader(group_id) AND updated_by = (SELECT auth.uid()))`.
- `DELETE`: sin política (denegado por defecto; el historial no se borra desde clientes).

**Validation & Transition Trigger (`trg_group_routes_before_write`)**:
- En `INSERT`:
  - `status` debe ser `'planning'`; cualquier otro valor lanza `INVALID_ROUTE_TRANSITION`.
  - Si ya existe otra ruta con `status IN ('planning', 'driving')` para `group_id`, la restricción única o el trigger rechaza con `INVALID_ROUTE_TRANSITION` (`409`).
- En `UPDATE`:
  - `group_id` y `created_at` son inmutables (`VALIDATION_ERROR`).
  - Si `OLD.status = 'completed'`: cualquier actualización es rechazada con `INVALID_ROUTE_TRANSITION` (`409`).
  - Si `OLD.status = 'driving'` y `NEW.status = 'planning'`: rechazado con `INVALID_ROUTE_TRANSITION` (`409`).
  - Si `OLD.status = 'driving'` y `NEW.status = 'completed'`: permitido solo desde contexto RPC `packride.in_trip_complete_rpc = '1'` (reservado a `FEAT-011`).
  - Si `OLD.status = 'planning'` y `NEW.status = 'driving'`: permitido **exclusivamente** desde la RPC atómica `start_group_route` (`packride.in_group_rpc = '1'`), que valida destino/polilínea y actualiza `public.groups.status` a `'driving'` en la misma transacción. Un `PATCH` directo de cliente intentando pasar a `'driving'` se rechaza con `409 INVALID_ROUTE_TRANSITION`.
  - Actualiza `NEW.updated_at := now()`.

---

### 1.2 `public.proxy_cache`

Caché temporal compartida (TTL `15 min`) para respuestas de `routing-proxy` y `geocoding-proxy`.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `cache_key` | `text` | `PRIMARY KEY` | Hash SHA-256 (`<endpoint>:<hex>`); nunca contiene `q` en claro |
| `endpoint` | `text` | `NOT NULL CHECK (endpoint IN ('routing', 'geocoding'))` | Origen de la entrada |
| `payload` | `jsonb` | `NOT NULL` | Respuesta JSON saneada por Zod |
| `expires_at` | `timestamptz` | `NOT NULL` | `now() + interval '15 minutes'` |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Marca de creación UTC |

**Indexes**:
- `proxy_cache_expires_at_idx`: `ON public.proxy_cache (expires_at)` — purga eficiente vía `pg_cron`.

**RLS Policies**:
- `ENABLE ROW LEVEL SECURITY` con **0 políticas** para `anon` / `authenticated`. Acceso exclusivo desde Edge Functions con `service_role` / RPCs `SECURITY DEFINER`.

---

### 1.3 `public.proxy_rate_limits`

Contadores de ventana fija de `1 min` por usuario autenticado y endpoint.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `user_id` | `uuid` | `NOT NULL` | `uid` del JWT verificado |
| `endpoint` | `text` | `NOT NULL CHECK (endpoint IN ('routing', 'geocoding'))` | Servicio limitado |
| `window_start` | `timestamptz` | `NOT NULL` | `date_trunc('minute', now())` |
| `request_count` | `integer` | `NOT NULL DEFAULT 1 CHECK (request_count >= 1)` | Peticiones acumuladas en el minuto |
| `PRIMARY KEY` | `(user_id, endpoint, window_start)` | | Unicidad por ventana |

**Indexes**:
- `proxy_rate_limits_window_start_idx`: `ON public.proxy_rate_limits (window_start)` — purga periódica `pg_cron` (retención `10 min`).

**RLS Policies**:
- `ENABLE ROW LEVEL SECURITY` con **0 políticas** para `anon` / `authenticated`.

---

### 1.4 Atomic RPCs (`SECURITY DEFINER`)

- `public.start_group_route(p_route_id uuid) -> jsonb`:
  - Verifica `auth.uid()` y rol `leader` (`403 FORBIDDEN_NOT_LEADER`).
  - Bloquea la fila `group_routes` (`FOR UPDATE`).
  - Exige `status = 'planning'`; si ya está `driving` o `completed` lanza `INVALID_ROUTE_TRANSITION` (`409`).
  - Pasa `group_routes.status` a `'driving'` y `groups.status` a `'driving'` atómicamente (activando `set_config('packride.in_group_rpc', '1', true)`).
- `public.check_and_increment_proxy_rate_limit(p_user_id uuid, p_endpoint text, p_limit integer) -> jsonb`:
  - Solo ejecutable por `service_role`.
  - Hace `INSERT ... ON CONFLICT (user_id, endpoint, window_start) DO UPDATE SET request_count = proxy_rate_limits.request_count + 1 RETURNING request_count`.
  - Devuelve `{ allowed: boolean, current_count: integer, limit: integer, retry_after_sec: integer }`.
- `public.get_proxy_cache(p_cache_key text) -> jsonb`:
  - Solo ejecutable por `service_role`. Devuelve `payload` solo si `expires_at > now()`, o `NULL`.
- `public.set_proxy_cache(p_cache_key text, p_endpoint text, p_payload jsonb, p_ttl_seconds integer default 900) -> void`:
  - Solo ejecutable por `service_role`. Hace `UPSERT` en `proxy_cache`.

### 1.5 Purga `pg_cron`

- Job cada 15 minutos: `DELETE FROM public.proxy_cache WHERE expires_at <= now();`
- Job cada 15 minutos: `DELETE FROM public.proxy_rate_limits WHERE window_start < now() - interval '10 minutes';`

---

## 2. State Machine (`group_routes.status`)

```mermaid
stateDiagram-v2
    [*] --> planning: Leader crea ruta (sin otra activa en el grupo)
    planning --> planning: Auto-guardado tras recálculo exitoso (solo leader)
    planning --> driving: Leader pulsa "Iniciar viaje" (start_group_route)
    driving --> completed: trip-complete (FEAT-011)
    completed --> [*]
```

Transiciones explícitamente rechazadas (`409 INVALID_ROUTE_TRANSITION`):
- `driving -> planning`
- `completed -> driving`
- `completed -> planning`
- Crear nueva ruta `planning` cuando ya existe otra `planning` o `driving` en el mismo grupo.

---

## 3. Shared Zod DTOs (`@packride/shared-types`)

Nuevos esquemas en `packages/shared-types/src/route.ts` (exportados en `index.ts`):
- `RouteOptionsSchema`: `{ avoid_tolls: boolean (default false), avoid_highways: boolean (default false), avoid_expressways: boolean (default false) }`
- `RoutePointSchema`: `{ lat: number (-90..90), lng: number (-180..180), label: string (1..160) }`
- `RouteWaypointDTOSchema`: `{ id: string, order: int >= 1, lat, lng, label, category?: PoiCategory, exit_s_m?: number >= 0 }`
- `RoutingProviderSchema`: `z.enum(["valhalla", "osrm"])`
- `ExclusionKeySchema`: `z.enum(["avoid_tolls", "avoid_highways", "avoid_expressways"])`
- `GroupRouteDTOSchema`: entidad completa alineada con `public.group_routes`
- `RoutingProxyRequestSchema` (con `waypoints?: RoutePointSchema[]`, máx. `20`) / `RoutingProxyResponseSchema`
- `GeocodingProxyQuerySchema` / `GeocodingSuggestionSchema` / `GeocodingProxyResponseSchema`

Actualización en `packages/shared-types/src/errors.ts`:
- Añadir `RATE_LIMITED: 429` a `ERROR_HTTP_STATUS` y `ErrorCodeSchema`.
