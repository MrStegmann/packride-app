# FEAT-006: Perfil de Vehículo y Cálculo de Autonomía

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-006`
- **Slug:** `perfil-vehiculo-y-autonomia`
- **Destino:** `docs/features/06-perfil-vehiculo-y-autonomia-feature.md`
- **Ámbito:** MVP v1 — Ficha técnica de moto (catálogo offline o manual), preferencias personales de mapa/voz/snooze (`P-02`) y cálculo de autonomía restante
- **Prioridad:** P1 (soporta telemetría grupal y recordatorios de repostaje)

### Propósito

Permitir a cada conductor configurar su motocicleta y preferencias personales de forma 100% offline (desde el catálogo embebido o entrada manual) para calcular con precisión determinista su autonomía estimada en ruta y alimentarla al Lobby y a los recordatorios de repostaje.

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - Paquete `@packride/vehicle-catalog` con JSON embebido offline (coste €0) de modelos habituales (depósito en `L` y consumo medio en `L/100 km`).
  - Formulario manual en `P-02` Perfil y Configuración: modelo, `fuel_type` (enum cerrado v1), capacidad de depósito (`L`), consumo medio (`L/100 km`) y nivel inicial (`%`).
  - Persistencia *Local-First* en SQLite con `is_active = true` (1 único vehículo activo en v1) y respaldo opcional asíncrono LWW en Supabase (`vehicles`) si el usuario está registrado.
  - Preferencias personales ligeras en `MMKV`: opacidad de integrantes, layout *Top 3* (`separated | unified`), intervalos de *snooze* y ajustes de voz.
  - Cálculo puro en `@packride/geo-core` de autonomía restante estimada (`estimated_range_km`).
  - Estado válido sin ficha técnica: el panel grupal muestra consumo como *"No configurado"*, manteniendo velocidad media y km recorridos.
- **Excluido de esta *feature* / No-Scope v1:**
  - Gestión UX multi-moto activa en v1 (el esquema prepara `is_active` para v2, pero v1 opera con 1 único vehículo activo — `GAP-05`).
  - Integración con hardware de la moto (OBD-II, CAN-Bus, TPMS) — No-Scope v1.
  - Tipos de combustible fuera del enum cerrado (`gasolina_95`, `gasolina_98`, `diesel`, `electrico`).

### Contexto de negocio y técnico

En rutas de moto en grupo, la moto con menor autonomía suele marcar las paradas de repostaje. Como la cobertura puede fallar al salir, la ficha técnica debe guardarse en SQLite sin requerir `uid` ni red. El catálogo vive en `packages/vehicle-catalog` para reutilizarse directamente en pruebas y app sin duplicación.

### Constitución y ADRs aplicables

- **Constitución:** `CONST-ARCH-001`, `CONST-ARCH-003`, `CONST-CTR-001`, `CONST-CTR-002`.
- **ADRs:** `ADR-001` (Monorepo y `@packride/vehicle-catalog`), `ADR-004` (SQLite + MMKV + LWW).

## Flujos, reglas de negocio y user stories

### Recorrido principal

1. El usuario abre `P-02` Perfil y Configuración desde el icono superior en `P-01` (si es conductor y `IS_DRIVING = true`, el acceso queda bloqueado; libre para Copiloto).
2. Elige un modelo desde `@packride/vehicle-catalog` o introduce los campos manualmente.
3. La app valida rangos con Zod, genera `id` (UUID v4) y `updated_at` (ISO-8601 UTC), y persiste en SQLite (`is_active = true`).
4. Si el usuario está en sesión registrada, `SyncEngine` encola respaldo asíncrono LWW hacia `vehicles` en Supabase.
5. Durante la ruta, `@packride/geo-core` calcula `estimated_range_km` para telemetría en vivo (`telemetry_frame`) y panel de telemetría del Lobby.

### Estados, transiciones y concurrencia

- **Estados en `P-02`:** `EditingVehicle` -> `SavedLocal` (con respaldo opcional en cola `outbox` si `Registered`).
- **Concurrencia:** Sincronización `Last-Write-Wins` usando `updated_at` ISO-8601 UTC.
- **Seguridad vial:** Edición bloqueada para conductores mientras `IS_DRIVING = true`; permitida para Copiloto.

### Reglas de negocio e invariantes

- En v1, solo **1** vehículo activo (`is_active = true`) por usuario (`GAP-05`).
- `fuel_type` restringido estrictamente al enum cerrado alineado con la API del Ministerio de España (`GAP-02`).
- `tank_capacity_l > 0`, `avg_consumption_l_100km > 0`, `0 <= initial_fuel_pct <= 100`.
- `owner_id` es `null` cuando se crea antes de obtener un `uid` anónimo (primer arranque offline).
- Sin ficha técnica configurada, el usuario puede seguir rodando normalmente y el grupo muestra consumo/autonomía como *"No configurado"*.

### User stories trazables

- **US-01:** `AC-01.3`, `AC-01.4` (persistencia local de vehículo sin cuenta ni red).
- **US-03:** `AC-03.3` (consumo *"No configurado"* en panel de telemetría grupal).
- **US-11:** `AC-11.1` (alta de vehículo por catálogo o manual).

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

Esta *feature* no introduce Edge Functions nuevas. Reutiliza:
- Sincronización asíncrona PostgREST sobre tabla `vehicles` (bajo RLS por `owner_id`) cuando el usuario está registrado.
- Campo `estimated_range_km` emitido en `telemetry_frame` (Realtime Broadcast, definido en `FEAT-005`).

### DTOs, schemas y errores

- **`VehicleProfileDTO` (`@packride/shared-types`):**

| Campo | Tipo | Obligatorio | Restricciones / Formato | Notas |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `uuid` | Sí | UUID v4 | Generado en cliente (*offline-safe*). |
| `owner_id` | `uuid \| null` | No | UUID v4 | `null` antes de obtener `uid` anónimo. |
| `is_active` | `boolean` | Sí | Default `true` | Solo 1 vehículo activo en v1 (`GAP-05`). |
| `source` | `'catalog' \| 'manual'` | Sí | Enum | Origen de la ficha. |
| `model_name` | `string` | Sí | Min 1 char | Ej. `"Yamaha MT-07"`. |
| `fuel_type` | `FuelType` | Sí | `gasolina_95 \| gasolina_98 \| diesel \| electrico` | Enum cerrado (`GAP-02`). |
| `tank_capacity_l` | `number` | Sí | `> 0` | Capacidad en litros (`L`). |
| `avg_consumption_l_100km` | `number` | Sí | `> 0` | Consumo medio (`L/100 km`). |
| `initial_fuel_pct` | `number` | Sí | `0 <= x <= 100` | Nivel inicial en porcentaje. |
| `updated_at` | `string` | Sí | ISO-8601 UTC | Usado para *Last-Write-Wins*. |

- **Errores:** `VALIDATION_ERROR` (`422`) si algún campo incumple las restricciones Zod.

### Dependencias upstream y downstream

- **Upstream:** `FEAT-001` (`@packride/shared-types`, `@packride/vehicle-catalog`, `@packride/geo-core`), `FEAT-002` (SQLite/MMKV, `SyncEngine` y `uid` opcional).
- **Downstream:** `FEAT-003` (panel de telemetría en Lobby), `FEAT-005` (`estimated_range_km` en `telemetry_frame`), `FEAT-007` (alertas de repostaje/autonomía), `FEAT-009` (consulta de voz `QUERY_FUEL_AUTONOMY`).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Alta desde catálogo offline):**
  - **Dado** el usuario en `P-02` sin conexión a internet,
  - **Cuando** selecciona un modelo del catálogo JSON embebido e indica `initial_fuel_pct`,
  - **Entonces** el registro se guarda en SQLite con `source = 'catalog'`, `is_active = true` y `updated_at` UTC válido.
- **AC-02 (Alta manual y validación de rangos):**
  - **Dado** el formulario manual de vehículo en `P-02`,
  - **Cuando** el usuario introduce valores inválidos (`tank_capacity_l <= 0`, `avg_consumption_l_100km <= 0` o `initial_fuel_pct > 100`),
  - **Entonces** la UI marca los campos erróneos y no persiste ni sobrescribe el registro válido anterior.
- **AC-03 (Cálculo de autonomía en `@packride/geo-core`):**
  - **Dado** un `VehicleProfileDTO` válido y kilómetros recorridos acumulados,
  - **Cuando** se calcula la autonomía restante,
  - **Entonces** la función pura devuelve un resultado determinista acorde a depósito, nivel inicial y consumo medio.
- **AC-04 (Operación sin ficha técnica):**
  - **Dado** un conductor que no ha configurado su vehículo,
  - **Cuando** participa en un grupo,
  - **Entonces** el panel del Lobby muestra velocidad media y km recorridos con consumo/autonomía marcado como *"No configurado"*.

### Casos borde

- Vehículo creado con `fuel_type = 'electrico'` mientras los campos base se denominan `tank_capacity_l` y `avg_consumption_l_100km` (ver preguntas abiertas).
- Usuario que guarda moto en primer arranque sin red (`owner_id = null`) y luego obtiene `uid` anónimo: debe asignarse `owner_id` sin duplicar el vehículo.

### Definition of Done (DoD)

- [ ] Cobertura `>= 85%` (líneas y ramas) en funciones puras de cálculo de autonomía en `@packride/geo-core`.
- [ ] Validación de conformidad Zod para `VehicleProfileDTO` y *fixtures* de `@packride/vehicle-catalog` en `Vitest`.
- [ ] Test de integración SQLite offline y respaldo LWW (`updated_at`) en verde.
- [ ] `ESLint` y `tsc --noEmit` en verde; 0 reintentos en tests unitarios/contrato.

## Trazabilidad y preguntas abiertas

### Trazabilidad con fuentes de verdad

- `constitution.md` (`CONST-ARCH-001`, `CONST-ARCH-003`, `CONST-CTR-001`).
- `docs/contratos_de_datos_y_api_packride_v1.md` (`§1.1`, `§1.2`, `§1.3 #9`, `§2.1`, `§2.2`, `GAP-02`, `GAP-05`).
- `docs/matriz_de_flujos_y_estados_packride_v1_0.md` (`P-02`, `§2`, `§4`).
- `docs/prd_y_alcance_mvp_packride.md` (`US-01`, `US-03`, `US-11`).
- `docs/documento_de_dise_o_packride_prd_sdd.md` (`§7.1`).

### Preguntas abiertas y supuestos bloqueantes

- `[TBD]` **Semántica de unidades para `fuel_type = 'electrico'`**: el contrato incluye `'electrico'` en `FuelType`, pero `VehicleProfileDTO` solo expone `tank_capacity_l` y `avg_consumption_l_100km`. Confirmar en `/speckit-plan` si en v1 el catálogo solo incluye motos de combustión o cómo se mapean kWh / kWh/100 km.
- `[TBD]` **Lista inicial de modelos y valores de `@packride/vehicle-catalog`**: el contenido exacto del JSON embebido no está especificado en `docs/`.
- `[SUPUESTO]` **Preferencias de usuario almacenadas en `MMKV`** (opacidad inicial `75%`, layout `Top3Layout`, ajustes de voz): las claves exactas y sus defaults se concretarán en `/speckit-plan`.
