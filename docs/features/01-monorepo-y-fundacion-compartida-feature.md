# FEAT-001: Monorepo y Fundación Compartida

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-001`
- **Slug:** `monorepo-y-fundacion-compartida`
- **Destino:** `docs/features/01-monorepo-y-fundacion-compartida-feature.md`
- **Ámbito:** MVP v1 — Infraestructura base del repositorio (`pnpm` + `Turborepo`) y contratos compartidos
- **Prioridad:** Fundacional (bloqueante para el resto de *features*)

### Propósito

Establecer la estructura de monorepo como fuente única de verdad para tipos, esquemas Zod, lógica pura de dominio y migraciones de base de datos, evitando duplicación entre `apps/mobile` y `supabase/functions` y habilitando los *gates* estáticos y de prueba desde el primer PR.

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - Estructura `pnpm` workspaces + `Turborepo` (`apps/mobile`, `packages/shared-types`, `packages/geo-core`, `packages/voice-intents`, `packages/vehicle-catalog`, `supabase/`).
  - Cliente móvil configurado con React Native (Expo + Prebuild / *Development Builds*) generando `ios/` y `android/` bajo control de versiones.
  - Exportación centralizada de tipos TypeScript, esquemas Zod y catálogo de errores normalizado en `@packride/shared-types`.
  - Configuración de `ESLint`, `tsc --noEmit`, `Vitest`, `Deno Test`, `pgTAP` (Supabase CLI local efímero) y escaneo de secretos en CI (`GitHub Actions`).
- **Excluido de esta *feature* / No-Scope v1:**
  - Implementación funcional de pantallas de UI, servicios GPS/voz o lógica específica de negocio (cubierta en `FEAT-002` a `FEAT-012`).
  - Entorno de *staging* permanente en la nube (excluido en v1 por coste €0; se usa Supabase local efímero en CI).
  - Aplicaciones web o de escritorio (No-Scope v1).

### Contexto de negocio y técnico

PackRide coordina grupos de motoristas combinando una app móvil con lógica nativa (GPS, MapLibre, Bluetooth HFP, Vosk) y un backend serverless en Supabase (Deno/TS + PostgreSQL/PostGIS). Compartir contratos Zod y matemática pura (proyección lineal `s`, *culling*, *dead reckoning*, parser de voz) elimina divergencias entre cliente y servidor.

### Constitución y ADRs aplicables

- **Constitución:** `CONST-ARCH-001`, `CONST-CTR-001`, `CONST-CTR-002`, `CONST-SEC-003`, `CONST-SEC-004`, `CONST-QA-001`, `CONST-QA-002`, `CONST-QA-003`, `CONST-QA-004`.
- **ADRs:** `ADR-001` (Monorepo `pnpm` + `Turborepo`), `ADR-002` (React Native Expo + Prebuild), `ADR-006` (Supabase Postgres + PostGIS + RLS).

## Flujos, reglas de negocio y user stories

### Recorrido principal

1. Un desarrollador ejecuta `pnpm install --frozen-lockfile` en la raíz del repositorio.
2. Los paquetes `packages/*` compilan de forma incremental mediante `Turborepo` y exponen tipos/esquemas a `apps/mobile` y `supabase/functions`.
3. En cada Pull Request, `GitHub Actions` ejecuta `ESLint`, `tsc --noEmit`, `Vitest` (con reporte de cobertura), escaneo de secretos y aplica `supabase/migrations/` desde cero en una instancia Supabase local efímera junto con `pgTAP` y `Deno Test`.

### Estados, transiciones y concurrencia

No aplica máquina de estados de negocio ni concurrencia de usuario en esta *feature* (alcance estrictamente estructural y de *pipeline* de compilación/verificación).

### Reglas de negocio e invariantes

- Prohibido duplicar tipos DTO, esquemas Zod, catálogo de errores o lógica pura de dominio entre `apps/mobile` y `supabase/functions`.
- Todo cambio incompatible en contratos compartidos debe actualizar en el mismo PR sus *fixtures* y *mocks*.
- Cero secretos o PII real en el repositorio, *fixtures* o configuración de CI; los *fixtures* de rutas deben ser sintéticos dentro de España.
- Ningún paquete compartido en `packages/*` puede depender de APIs nativas de React Native ni de Deno.

### User stories trazables

No aplica una *User Story* directa de producto en el PRD (`US-01`–`US-13`). Es una *feature* habilitadora derivada de `ADR-001`, `ADR-002`, `SDD §8` y `Estrategia de Pruebas y DoD v1.1`.

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

Esta *feature* no introduce endpoints HTTP ni canales Realtime. Define únicamente la infraestructura base de `packages/shared-types` y las utilidades comunes de serialización/error que consumen las demás *features*.

### DTOs, schemas y errores

- **Convenciones globales obligatorias:**
  - Identificadores (`id`, `group_id`, `owner_id`): UUID v4.
  - Timestamps (`updated_at`, `ts`): ISO-8601 UTC.
  - Estructura estándar de error en todas las Edge Functions:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Payload inválido.",
    "details": {}
  }
}
```

- **Catálogo de errores base (`@packride/shared-types`):** `UNAUTHORIZED` (`401`), `FORBIDDEN_NOT_LEADER` (`403`), `FORBIDDEN_COPILOT_VOTE` (`403`), `LEADER_CHANGE_BLOCKED_DRIVING` (`409`), `PROPOSAL_ALREADY_CLOSED` (`409`), `INVALID_ROUTE_TRANSITION` (`409`), `VALIDATION_ERROR` (`422`), `GEO_OUT_OF_COVERAGE` (`422`), `UPSTREAM_ROUTING_ERROR` (`502`), `UPSTREAM_TIMEOUT` (`504`).
- **Enums compartidos base:** `PoiCategory`, `MemberRole`, `ClaimStatus`, `FuelType` (`gasolina_95 | gasolina_98 | diesel | electrico`), `MARKER_COLOR_PALETTE` (9 colores hex), `Top3Layout`, `TripStatus`, `ProposalStatus`, `VoteValue`, `VoiceIntent`.

### Dependencias upstream y downstream

- **Upstream:** Ninguna (es la base del repositorio).
- **Downstream:** Todas las *features* de producto (`FEAT-002` a `FEAT-012`).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Instalación y resolución de paquetes):**
  - **Dado** un entorno limpio con `pnpm` y `Node.js`,
  - **Cuando** se ejecuta `pnpm install --frozen-lockfile` y la tarea de compilación/typecheck en `Turborepo`,
  - **Entonces** todos los paquetes en `packages/*`, `apps/mobile` y los módulos compartidos importados por `supabase/functions` compilan sin errores ni importaciones cruzadas indebidas.
- **AC-02 (Validación de catálogo de errores y enums):**
  - **Dado** los esquemas Zod exportados por `@packride/shared-types`,
  - **Cuando** se valida un error HTTP o un enum fuera del catálogo permitido (ej. un color fuera de `MARKER_COLOR_PALETTE` o un combustible distinto de `FuelType`),
  - **Entonces** la validación Zod rechaza el *payload* con error estructurado.
- **AC-03 (Gates bloqueantes en CI):**
  - **Dado** un PR que introduce un error de lint, fallo de tipos, migración SQL rota o un secreto simulado,
  - **Cuando** se ejecuta `GitHub Actions`,
  - **Entonces** el *pipeline* falla y bloquea el merge.

### Casos borde

- Resolución dual de módulos TypeScript entre **Metro** (`apps/mobile`) y **Deno** (`supabase/functions`) para evitar fallos de importación con o sin extensión `.ts`.
- Ejecución paralela de suites en CI sin colisiones de IDs ni llamadas reales a APIs externas en la frontera TB-3.

### Definition of Done (DoD)

- [ ] Estructura `pnpm-workspace.yaml`, `turbo.json`, `apps/mobile`, `packages/*` y `supabase/` creada y compilando.
- [ ] `ESLint` y `tsc --noEmit` en verde en todos los paquetes del monorepo.
- [ ] `Vitest` con **0 reintentos** y *mocks* deterministas en frontera TB-3.
- [ ] Migraciones base (`supabase/migrations/`) aplicables limpiamente desde cero en Supabase CLI local efímero.
- [ ] Escaneo automatizado de secretos (`Gitleaks` o *GitHub Secret Scanning* nativo) activo en CI.
- [ ] Revisión por pares aprobada (mínimo 1 aprobación; revisión adicional de seguridad/backend para migraciones y `supabase/functions/`).

## Trazabilidad y preguntas abiertas

### Trazabilidad con fuentes de verdad

- `constitution.md` (`CONST-ARCH-001`, `CONST-CTR-001`, `CONST-CTR-002`, `CONST-SEC-003`, `CONST-SEC-004`, `CONST-QA-001`–`004`).
- `docs/architecture_decision_records_adr_packride_v1.md` (`ADR-001`, `ADR-002`, `ADR-006`).
- `docs/contratos_de_datos_y_api_packride_v1.md` (`§2.1`, `§3.2`).
- `docs/estrategia_de_pruebas_y_definition_of_done_packride_v1.md` (`§1`–`§4`).
- `docs/documento_de_dise_o_packride_prd_sdd.md` (`§8`).

### Preguntas abiertas y supuestos bloqueantes

- `[TBD]` **Versiones exactas de toolchain** (Node.js, `pnpm`, Expo SDK, React Native, TypeScript, Deno y Supabase CLI): no están fijadas en `docs/` y deben decidirse en `/speckit-plan`.
- `[TBD]` **Estrategia de importación compartida entre Metro y Deno** (path aliases, `jsr:`/import map o build ESM): requiere definición técnica en `/speckit-plan` (`ADR-001`).
- `[SUPUESTO]` **Herramienta concreta de escaneo de secretos en CI**: la constitución (`GOV-04`) permite `Gitleaks` *open source* o *GitHub Secret Scanning* nativo; se elegirá en la configuración inicial de CI.
