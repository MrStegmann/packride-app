# FEAT-009: Voz Offline y Widget Táctil Espejo

## Encabezado, scope y contexto

### Identificación y metadatos

- **Identificador:** `FEAT-009`
- **Slug:** `voz-offline-y-widget-espejo`
- **Destino:** `docs/features/09-voz-offline-y-widget-espejo-feature.md`
- **Ámbito:** MVP v1 — Paquete `@packride/voice-intents`, `VoiceService` (Vosk offline + STT/TTS nativo + Bluetooth HFP) y Widget flotante no invasivo espejo (`P-07`)
- **Prioridad:** P0 (seguridad vial en marcha y diferenciador manos libres)

### Propósito

Permitir a los motociclistas proponer paradas, votar, posponer recordatorios y realizar consultas rápidas sin soltar el manillar, mediante un motor de voz 100% local, offline y determinista (latencia p95 `< 100 ms`), garantizando paridad exacta 1:1 con botones táctiles grandes en el Widget espejo.

### Alcance incluido y excluido

- **Incluido en esta *feature*:**
  - Paquete compartido `@packride/voice-intents` con diccionario de sinónimos en español y parser determinista para las 9 intenciones de `VoiceIntent`.
  - `VoiceService` en `apps/mobile` combinando **STT/TTS nativo del SO** + **Vosk** (modelo compacto *open source* en español empaquetado localmente, coste €0, sin *AccessKey*) para *Wake Word* (*"Oye PackRide"*).
  - Triple activación: botón físico **Bluetooth HFP** del intercomunicador, *Wake Word* local o ventana automática de escucha de **`8 s`** tras leer una alerta por TTS.
  - Consultas informativas respondidas exclusivamente por TTS sin alterar ni tapar el mapa (`QUERY_FUEL_AUTONOMY`, `QUERY_LEADER_DISTANCE`, `QUERY_ETA`).
  - Widget flotante no invasivo (`P-07`, overlay en `P-06`) con botones táctiles grandes espejo 1:1 (`Sí`, `No`, `Posponer`).
  - Modo degradado si el permiso de micrófono está revocado (mantiene Widget táctil espejo operativo + banner no bloqueante con CTA a `Linking.openSettings()`).
- **Excluido de esta *feature* / No-Scope v1:**
  - Modelos LLM o STT en la nube en el bucle de conducción (prohibido por `CONST-AI-001`).
  - Envío de audio crudo al backend (prohibido por `CONST-AI-001` y privacidad).
  - **Porcupine (Picovoice)**: descartado explícitamente en `ADR-012` (`Q-05`) frente a Vosk por coste/licencias.
  - Chat de voz o Walkie-Talkie / VoIP grupal (No-Scope v1).

### Contexto de negocio y técnico

Manipular la pantalla en moto con guantes es peligroso. A alta velocidad, el ruido aerodinámico en casco puede degradar el reconocimiento por voz; por eso `ADR-012` impone triple activación y paridad exacta 1:1 con el Widget táctil espejo.

### Constitución y ADRs aplicables

- **Constitución:** `CONST-ARCH-001`, `CONST-AI-001`, `CONST-SEC-004`, `CONST-QA-002`, `CONST-QA-005`.
- **ADRs:** `ADR-001` (`@packride/voice-intents`), `ADR-012` (Vosk offline + STT/TTS nativo + Bluetooth HFP, `Q-05`).

## Flujos, reglas de negocio y user stories

### Recorrido principal

1. En Modo Conducción (`P-06`), `VoiceService` gestiona el foco de audio Bluetooth HFP y mantiene la escucha local (Vosk *Wake Word* o botón HFP).
2. Al recibir una alerta (propuesta de parada, recordatorio o desvío), se muestra el Widget flotante (`P-07`), se lee por TTS y se abre automáticamente una ventana de escucha de `8 s`.
3. El usuario responde por voz o pulsando el botón espejo en `P-07` (`Sí`, `No`, `Posponer`).
4. `@packride/voice-intents` resuelve la intención en `< 100 ms` (p95) de forma 100% local y despacha la misma acción que el botón táctil espejo.
5. Para consultas informativas (`"¿Cuánta gasolina me queda?"`, `"¿Dónde está el líder?"`, `"¿Cuánto queda?"`), el sistema responde solo por TTS sin alterar la pantalla.

### Estados, transiciones y concurrencia

- **Widget (`P-07`):** Oculto -> Visible (`AlertShown` / `ProposalPending`) -> Cierre inmediato tras voto/respuesta o transición terminal de `stop_proposals`.
- **Ruido aerodinámico / transcripción no reconocida:** Sin cambio de estado y sin ejecutar acciones erróneas; el usuario puede usar botón HFP o Widget táctil espejo.

### Reglas de negocio e invariantes

- Procesamiento de voz 100% local y offline; latencia p95 `< 100 ms` (`CONST-AI-001`).
- Paridad exacta 1:1 entre toda acción crítica por voz y el botón táctil espejo en `P-07`.
- Prohibido enviar audio crudo al backend o registrar transcripciones crudas de voz en logs (`CONST-SEC-004`).

### User stories trazables

- **US-10:** Control por voz offline y Widget táctil espejo (`AC-10.1`, `AC-10.2`, `AC-10.3`).

## Contratos, schemas y dependencias

### Endpoints, eventos y transporte

Esta *feature* no introduce endpoints HTTP ni eventos Realtime nuevos. Opera 100% en cliente y delega las acciones resultantes en los módulos de consenso (`FEAT-008`), recordatorios (`FEAT-007`) y protocolo de desvío (`FEAT-010`).

### DTOs, schemas y errores

- **Enum `VoiceIntent` (`@packride/shared-types` / `@packride/voice-intents`):**

```typescript
export type VoiceIntent =
  | 'PROPOSE_FUEL'
  | 'PROPOSE_REST'
  | 'PROPOSE_RESTAURANT'
  | 'VOTE_YES'
  | 'VOTE_NO'
  | 'SNOOZE_REMINDER'
  | 'QUERY_FUEL_AUTONOMY'
  | 'QUERY_LEADER_DISTANCE'
  | 'QUERY_ETA';
```

- **Mapeo de comandos y botones espejo:**

| Intención | Frases de referencia | Botón espejo `P-07` |
| :--- | :--- | :--- |
| `PROPOSE_FUEL` | *"Sugiere gasolinera"*, *"Necesito gasolina"*, *"Sugiere la próxima gasolinera más cercana"* | (Toque en Top 3 / mapa) |
| `PROPOSE_REST` / `PROPOSE_RESTAURANT` | *"Sugiere descanso"*, *"Sugiere restaurante"* | (Toque en POI) |
| `VOTE_YES` | *"Sí"*, *"Aceptar"*, *"Voy"* | **`Sí`** |
| `VOTE_NO` | *"No"*, *"Rechazar"*, *"Sigo"* | **`No`** |
| `SNOOZE_REMINDER` | *"Posponer"*, *"Más tarde"* | **`Posponer`** |
| `QUERY_*` | *"¿Cuánta gasolina me queda?"*, *"¿Dónde está el líder?"*, *"¿Cuánto queda?"* | (Solo respuesta TTS) |

### Dependencias upstream y downstream

- **Upstream:** `FEAT-001` (`@packride/voice-intents`, `@packride/shared-types`), `FEAT-006` (autonomía para `QUERY_FUEL_AUTONOMY`), `FEAT-005` (posición del líder y ETA para `QUERY_*`).
- **Downstream / integración:** `FEAT-007` (recordatorios/*snooze*), `FEAT-008` (propuestas y votos de paradas), `FEAT-010` (respuesta `Sí`/`No` del Líder en desvío prolongado).

## Criterios de aceptación (AC) y Definition of Done (DoD)

### Criterios de aceptación

- **AC-01 (Latencia y operación 100% offline):**
  - **Dado** un dispositivo en modo avión con el modelo Vosk español embebido,
  - **Cuando** el usuario pronuncia un comando válido mediante *Wake Word*, botón Bluetooth HFP o ventana post-TTS (`8 s`),
  - **Entonces** `@packride/voice-intents` resuelve la intención offline con latencia p95 `< 100 ms` y cero llamadas de red.
- **AC-02 (Paridad exacta 1:1 con Widget espejo):**
  - **Dado** una alerta activa en `P-07`,
  - **Cuando** se compara la acción ejecutada por voz (`VOTE_YES`, `VOTE_NO`, `SNOOZE_REMINDER`) frente al toque en `Sí`, `No` o `Posponer`,
  - **Entonces** ambas producen exactamente el mismo efecto en el estado y en los servicios de destino.
- **AC-03 (Consultas auditivas sin alterar pantalla):**
  - **Dado** un usuario en Modo Conducción (`P-06`),
  - **Cuando** emite `QUERY_FUEL_AUTONOMY`, `QUERY_LEADER_DISTANCE` o `QUERY_ETA`,
  - **Entonces** el sistema responde exclusivamente por TTS sin tapar ni alterar el mapa.

### Casos borde

- Permiso de micrófono revocado: la app no falla; el Widget táctil espejo permanece operativo y aparece banner con CTA *"Abrir Ajustes"*.
- Frase ambigua o ruido aerodinámico: no ejecuta ninguna acción destructiva ni voto accidental.

### Definition of Done (DoD)

- [ ] Cobertura `>= 85%` (líneas y ramas) en `Vitest` para `@packride/voice-intents` verificando latencia `< 100 ms` y paridad de las 9 intenciones.
- [ ] Prueba de humo física (`Maestro` + verificación manual) en al menos **1 dispositivo físico iOS y 1 Android** con Bluetooth HFP en modo avión.
- [ ] Verificación de ausencia de llamadas a LLM/STT en nube y cero logs de audio/transcripciones crudas.
- [ ] `ESLint` y `tsc --noEmit` en verde; 0 reintentos en tests unitarios.

## Trazabilidad y preguntas abiertas

### Trazabilidad con fuentes de verdad

- `constitution.md` (`CONST-AI-001`, `CONST-SEC-004`, `CONST-QA-002`, `CONST-QA-005`).
- `docs/contratos_de_datos_y_api_packride_v1.md` (`§2.1`).
- `docs/matriz_de_flujos_y_estados_packride_v1_0.md` (`P-07`, `§2`, `§4`, `OPEN-07`).
- `docs/architecture_decision_records_adr_packride_v1.md` (`ADR-012`, `Q-05`).
- `docs/prd_y_alcance_mvp_packride.md` (`US-10`).
- `docs/documento_de_dise_o_packride_prd_sdd.md` (`§7.4`).

### Preguntas abiertas y supuestos bloqueantes

- `[TBD]` **Nombre exacto, tamaño máximo (MB) y empaquetado del modelo Vosk español** en `apps/mobile/ios` y `android` (bundle vs descarga inicial controlada): no especificado en `docs/`; definir en `/speckit-plan`.
- `[SUPUESTO]` **Lista definitiva de sinónimos en español** en `@packride/voice-intents`: las fuentes dan ejemplos representativos (tabla anterior); el diccionario completo se ampliará y validará con tests unitarios en `/speckit-specify`.
