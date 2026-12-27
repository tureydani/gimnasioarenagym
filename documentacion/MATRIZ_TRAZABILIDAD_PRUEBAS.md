# Matriz de trazabilidad de pruebas

Estado de la cobertura de pruebas automatizadas (Vitest) por módulo, a partir
de la corrida `vitest run --coverage` del 2026-12-23 (247 pruebas, 46
archivos, 0 fallos). Sirve para documentar en la defensa qué está probado,
qué falta, y con qué prioridad se va a cerrar.

**Prioridad**: Alta = ruta de negocio sin ningún test (0% cobertura). Media =
tiene tests pero cubre una fracción baja del archivo. Baja = ya cubierta
bien, o de bajo riesgo (trivial / solo UI).

## Módulo 1 — Gestión administrativa

| Ruta / archivo | Cobertura actual | Criterio de aceptación a cubrir | Test que lo cubre hoy | Prioridad |
|---|---|---|---|---|
| `api/personal`, `api/personal/[id]` | 0% | Alta/edición/baja de personal; un rol no puede escalar sus propios permisos | — | **Alta** |
| `api/personal/login` | 0% | Login válido, rechazo de clave incorrecta, bloqueo tras intentos fallidos | — | **Alta** |
| `api/maquinas`, `api/maquinas/[id]` | 0% | Alta/edición de máquina; dar de baja (`activo=false`) la excluye del catálogo de la IA (ver commit `b35f887`) | — | **Alta** |
| `api/membresias`, `api/membresias/[id]` | 0% | Alta/edición de plan de membresía; no se puede borrar un plan con registros vigentes | — | **Alta** |
| `api/productos` | 0% | Alta de producto, control de stock no negativo | — | **Alta** |
| `api/registro-membresias` | 0% | Registrar membresía a un cliente; vencimiento calculado correctamente | — | **Alta** |
| `api/clientes/[id]` | 0% | GET/PATCH de un cliente puntual, 404 si no existe | `clientes.*.test.ts` solo cubre la colección | **Alta** |
| `api/clientes/[id]/consentimiento` | 0% | Registrar/revocar consentimiento de datos de un cliente admin-side | — | **Alta** |
| `api/asistencias`, `api/asistencias/[id]/anular` | 0% | Registrar asistencia manual; anular una asistencia | `asistencias.qr.test.ts` solo cubre el QR | **Alta** |
| `api/jornadas-caja/[id]/reporte.pdf` | 47% | El PDF generado refleja el resumen de la jornada | `reporteCaja.pdf.test.ts` (parcial) | **Media** |
| `api/jornadas-caja/[id]/cerrar` | 86% | Rechazo si ya está cerrada; cálculo de diferencia | `criterios-aceptacion.test.ts` | Baja |
| `api/jornadas-caja`, `api/ventas`, `api/pagos`, `api/movimientos-caja`, `api/auditoria` | 85–98% | — | `jornadas-caja.*`, `ventas.test.ts`, `pagos.test.ts`, `movimientosUnificados.test.ts`, `auditoria.test.ts` | Baja |

## Módulo 2 — Seguimiento de rutinas

| Ruta / archivo | Cobertura actual | Criterio de aceptación a cubrir | Test que lo cubre hoy | Prioridad |
|---|---|---|---|---|
| `api/rutinas/[id]` | 0% | GET/PATCH de una rutina puntual; 404 si no existe | `rutinas.asignacion.test.ts` solo cubre POST colección | **Alta** |
| `api/rutinas/[id]/archivar` | 0% | Archivar una rutina activa; no se puede archivar una ya archivada | — | **Alta** |
| `api/metas`, `api/metas/[id]` | 0% | Alta de meta; actualizar avance; 404 en meta inexistente | `cliente.evaluaciones-metas.test.ts` cubre el lado cliente, no el admin | **Alta** |
| `api/evaluaciones` | 0% | Registrar evaluación física; vincularla a la meta correspondiente | — | **Alta** |
| `api/registros-cumplimiento`, `.../[id]` | 0% | Registrar cumplimiento de rutina; editar/anular un registro | `cliente.rutina-cumplimiento.test.ts` cubre el lado cliente | **Alta** |
| `src/lib/gemini/sugerirRutina.js` | 50% | La IA sugiere una rutina coherente con el perfil/metas del cliente | parcial, vía `propuestas-rutina.test.ts` | **Media** |
| `api/propuestas-rutina`, `.../[id]`, `.../[id]/revisar` | 81–95% | — | `propuestas-rutina.test.ts` | Baja |
| `api/cliente/rutina-activa`, `api/cliente/rutinas` | 100% (líneas) pero branch bajo (33–50%) | Casos borde: cliente sin rutina asignada | `cliente.rutina-cumplimiento.test.ts` | Media |

## Módulo 3 — Atención al cliente (Telegram + IA)

| Ruta / archivo | Cobertura actual | Criterio de aceptación a cubrir | Test que lo cubre hoy | Prioridad |
|---|---|---|---|---|
| `src/lib/gemini/atencionCliente/agent.js` | 31% statements | Manejo de function-calling con Gemini, reintentos ante timeout/error de la API, construcción correcta del turno `function response` (ver commits `c1c3a0f`, `0abef8b`, `f8b706d`) | `atencion-cliente.agente.test.ts` (cubre una fracción) | **Alta** |
| `api/telegram/webhook` | 86% | Mensaje de texto, callback query, y rama de error cuando Gemini falla | `atencion-cliente.webhook.test.ts`, `telegram-client.test.ts` | Media |
| `api/atencion-cliente/[id]/cerrar` | 76% | Cerrar conversación ya tomada; rechazo si no está tomada | `atencion-cliente.ciclo-vida.test.ts` | Media |
| `api/atencion-cliente` (listar, filtrar), `[id]/tomar`, `[id]/devolver-ia`, `[id]/mensajes` | 97–100% | — | `atencion-cliente.listar.test.ts`, `.filtrar-conversaciones`, `.ciclo-vida`, `.api` | Baja |
| `lib/gemini/atencionCliente/tools/*` | 97–100% | — | `atencion-cliente.herramientas.test.ts` | Baja |
| Bot real en Telegram (end-to-end) | No automatizado (y no debe estarlo: tocaría datos reales) | Conversación real: horarios, cancelar membresía, mensaje ambiguo, derivar a humano | **Checklist manual contra el bot desplegado** (ver abajo) | **Alta** (evidencia para la defensa) |

## Fuera de alcance de Vitest (validar manualmente)

| Área | Por qué no entra en Vitest | Cómo se valida |
|---|---|---|
| `src/app/dashboard/**` (componentes React) | Vitest acá corre en Node, sin DOM/navegador | Checklist manual de UI por pantalla (alta, edición, paginación, búsqueda) |
| `api/health` | Trivial, bajo riesgo | Smoke test manual post-deploy |
| Flujo conversacional real de Telegram | No se debe automatizar contra producción | Checklist manual de 5-8 casos contra el bot desplegado, con capturas como evidencia |

## Próximos pasos sugeridos

1. Cerrar los ítems **Alta** del Módulo 1 y Módulo 2 (son CRUDs: copiar el
   patrón de `clientes.*.test.ts` / `propuestas-rutina.test.ts`).
2. Ampliar `atencion-cliente.agente.test.ts` para cubrir las ramas de
   `agent.js` que hoy quedan sin testear (reintentos, function-calling,
   mensaje de error final al usuario).
3. Documentar el checklist manual de Telegram como evidencia de aceptación
   (capturas + fecha + resultado), ya que ese flujo no se automatiza.
