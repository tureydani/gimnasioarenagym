# Propuestas de IA desde la ventana de Rutinas — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En el dashboard web, desde la ventana de Rutinas, permitir generar una propuesta de rutina con IA para el cliente de cada fila, ver las propuestas ya generadas, y revisarlas (aceptar/rechazar) con el mismo flujo que ya existe en la app móvil — sin tocar el backend.

**Architecture:** Cambio puramente de frontend sobre `src/app/dashboard/rutinas/PageClient.tsx`, reutilizando los endpoints ya existentes y ya probados: `GET /evaluaciones?id_cliente=`, `POST /propuestas-rutina`, `GET /propuestas-rutina?id_cliente=`, `PATCH /propuestas-rutina/{id}/revisar`. Tres modales nuevos se añaden a la página, encadenados: elegir evaluación → generar propuesta; listar propuestas del cliente; revisar una propuesta puntual (aceptar/rechazar). Al aceptar, se recarga la tabla de rutinas, que ya muestra la fila `ACTIVA` recién creada; la vista de Cumplimiento ya lista rutinas `ACTIVA` sin cambios.

**Tech Stack:** Next.js (App Router) + React + TypeScript, Tailwind vía variables CSS del proyecto, Sequelize/Postgres en el backend (sin cambios), Vitest para el único test nuevo (backend, de integración).

**Spec:** Diseño corto acordado y aprobado inline en esta conversación (no se generó un archivo de spec aparte: el cambio es de un solo archivo de frontend, sin tocar backend, y la skill de brainstorming permite eso para un cambio chico).

## Global Constraints

- No se modifica ningún archivo bajo `src/app/api/**` ni `src/lib/db/**`: todo el comportamiento de propuestas/rutinas ya existe y ya está probado en `tests/propuestas-rutina.test.ts` y `tests/rutinas.asignacion.test.ts`.
- El flujo de aceptar/rechazar replica exactamente el de la app móvil (`apkarenagym/lib/screens/entrenador/revisar_propuesta_screen.dart`): sin edición de ejercicios (no se implementa la decisión `MODIFICAR`), con checkbox opcional "Cumple la rúbrica de calidad", y motivo de rechazo obligatorio.
- Todo el texto de la UI va en español, con el mismo tono y componentes (`Modal`, `FormField`, `inputClass`, `Button`, `RowActionButton`, `ConfirmDialog`, `useToast`) que ya usa el resto de `PageClient.tsx` y de `src/app/dashboard/clientes/PageClient.tsx`.
- No hay entorno de test de componentes React en este repo (`vitest.config.mts` corre en `environment: 'node'`, sin jsdom/Testing Library). La verificación de la UI es manual en el navegador (Task 7), no un test automatizado nuevo de React.

## Review Focus

- Cliente sin evaluaciones registradas: el modal de "Generar propuesta con IA" debe mostrar un mensaje claro en vez de una lista vacía silenciosa o un botón que falle al enviar `id_evaluacion` inválido.
- Propuesta en estado `ERROR_IA`: el modal de revisión debe mostrar el mensaje de error de la IA y ofrecer solo "Rechazar" (no debe intentar renderizar `ejercicios`, que no existe en ese caso).
- Rechazar una propuesta sin motivo: el botón de confirmar debe seguir deshabilitado hasta que el motivo tenga texto (ya es el comportamiento de `ConfirmDialog` con `pedirMotivo`), y si el PATCH igual devuelve 400 el error debe mostrarse como toast, no perderse en silencio.
- Un `id_maquina` en `respuesta_ia.ejercicios` que ya no esté en el catálogo cargado en el cliente (p. ej. máquina desactivada después de generarse la propuesta): el modal de revisión debe mostrar un texto de reserva (`Máquina #{id}`) en vez de romper el render.
- Aceptar una propuesta cuando la tabla de Rutinas tiene cargada una fila de la rutina `ACTIVA` anterior del mismo cliente: tras aceptar, `recargar()` debe dejar la tabla reflejando que esa fila vieja ahora aparece `ARCHIVADA` y existe una nueva fila `ACTIVA` — cubierto por el test de integración de la Task 1, que ejercita justo esa transición vista desde `GET /rutinas`.

---

### Task 1: Test de integración del flujo propuesta → aceptar/rechazar visto desde `GET /rutinas`

**Files:**
- Test: `tests/rutinas.propuesta-ia-flujo.test.ts`

**Interfaces:**
- Consumes: `GET /api/evaluaciones` (`GET` export de `src/app/api/evaluaciones/route.js`), `POST`/`GET /api/propuestas-rutina` (`src/app/api/propuestas-rutina/route.js`), `PATCH /api/propuestas-rutina/{id}/revisar` (`src/app/api/propuestas-rutina/[id]/revisar/route.js`), `GET /api/rutinas` (`src/app/api/rutinas/route.js`), `tokenPara` (`tests/helpers/auth.ts`), `crearRutinaDePrueba`/`limpiarRutinaDePrueba` (`tests/helpers/rutina.ts`).
- Produces: nada que otras tasks consuman (test independiente); confirma que la secuencia de llamadas que hará la UI nueva funciona end-to-end sobre el backend ya existente.

- [ ] **Step 1: Escribir el test**

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { GET as evaluacionesGET } from '@/app/api/evaluaciones/route';
import { GET as propuestasGET, POST as propuestasPOST } from '@/app/api/propuestas-rutina/route';
import { PATCH as revisarPATCH } from '@/app/api/propuestas-rutina/[id]/revisar/route';
import { GET as rutinasGET } from '@/app/api/rutinas/route';
import { Cliente, Evaluacion, PropuestaRutina, Rutina, RutinaEjercicio, Notificacion } from '@/lib/db/models';
import { tokenPara } from './helpers/auth';
import { crearRutinaDePrueba, limpiarRutinaDePrueba } from './helpers/rutina';

const ID_ENTRENADOR = 4;

function req(method: string, url: string, token: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

describe('Ventana de Rutinas: generar propuesta IA y aceptarla/rechazarla', () => {
  let token: string;
  let cliente: Cliente;
  let evaluacion: Evaluacion;
  let rutinaVieja: { id_rutina: number };
  let propuestaAceptada: number;
  let propuestaRechazada: number;
  let rutinaNueva: number | null = null;

  beforeAll(async () => {
    token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    cliente = await Cliente.create({
      nombre: 'Flujo', apellido: 'Rutinas', telefono: '70000150', fecha_nacimiento: '1990-01-01',
      registrado_por: 2, consentimiento_at: new Date(), consentimiento_version: '1.0',
    });
    rutinaVieja = await crearRutinaDePrueba(cliente.id_cliente, token);
    evaluacion = await Evaluacion.create({ id_cliente: cliente.id_cliente, id_entrenador: ID_ENTRENADOR, peso_kg: 70, dias_disponibles: 3 });
  });

  afterAll(async () => {
    if (rutinaNueva) {
      await RutinaEjercicio.destroy({ where: { id_rutina: rutinaNueva } });
      await Rutina.destroy({ where: { id_rutina: rutinaNueva } });
    }
    await Notificacion.destroy({ where: { id_cliente: cliente.id_cliente } });
    await limpiarRutinaDePrueba(rutinaVieja.id_rutina);
    await PropuestaRutina.destroy({ where: { id_cliente: cliente.id_cliente } });
    await evaluacion.destroy();
    await cliente.destroy();
  });

  it('lista la evaluación del cliente (paso 1 del modal "Generar propuesta IA")', async () => {
    const res = await evaluacionesGET(req('GET', `http://x/api/evaluaciones?id_cliente=${cliente.id_cliente}&limit=50`, token));
    const body = await res.json();
    expect(body.data.some((e: { id_evaluacion: number }) => e.id_evaluacion === evaluacion.id_evaluacion)).toBe(true);
  });

  it('genera dos propuestas PENDIENTE para el cliente', async () => {
    const r1 = await propuestasPOST(req('POST', 'http://x/api/propuestas-rutina', token, { id_evaluacion: evaluacion.id_evaluacion }));
    const r2 = await propuestasPOST(req('POST', 'http://x/api/propuestas-rutina', token, { id_evaluacion: evaluacion.id_evaluacion }));
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    propuestaAceptada = (await r1.json()).id_propuesta;
    propuestaRechazada = (await r2.json()).id_propuesta;
  });

  it('GET /propuestas-rutina?id_cliente= devuelve solo las de este cliente (paso del modal "Ver propuestas IA")', async () => {
    const res = await propuestasGET(req('GET', `http://x/api/propuestas-rutina?id_cliente=${cliente.id_cliente}`, token));
    const body = await res.json();
    expect(body.every((p: { id_cliente: number }) => p.id_cliente === cliente.id_cliente)).toBe(true);
    expect(body.map((p: { id_propuesta: number }) => p.id_propuesta)).toEqual(
      expect.arrayContaining([propuestaAceptada, propuestaRechazada])
    );
  });

  it('rechazar una propuesta no toca las rutinas del cliente', async () => {
    const res = await revisarPATCH(
      req('PATCH', `http://x/api/propuestas-rutina/${propuestaRechazada}/revisar`, token, { decision: 'RECHAZAR', motivo_rechazo: 'No aplica para este cliente' }),
      { params: Promise.resolve({ id: String(propuestaRechazada) }) }
    );
    expect(res.status).toBe(200);
    const activa = await Rutina.findOne({ where: { id_cliente: cliente.id_cliente, estado: 'ACTIVA' } });
    expect(activa!.id_rutina).toBe(rutinaVieja.id_rutina);
  });

  it('aceptar la otra propuesta archiva la rutina vieja y GET /rutinas?estado=ACTIVA refleja solo la nueva', async () => {
    const res = await revisarPATCH(
      req('PATCH', `http://x/api/propuestas-rutina/${propuestaAceptada}/revisar`, token, { decision: 'ACEPTAR', cumple_rubrica: true }),
      { params: Promise.resolve({ id: String(propuestaAceptada) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    rutinaNueva = body.rutina.id_rutina;

    const listaActivas = await rutinasGET(req('GET', 'http://x/api/rutinas?estado=ACTIVA&limit=100', token));
    const activas = (await listaActivas.json()).data as { id_rutina: number; id_cliente: number }[];
    const delCliente = activas.filter((r) => r.id_cliente === cliente.id_cliente);
    expect(delCliente).toHaveLength(1);
    expect(delCliente[0].id_rutina).toBe(rutinaNueva);
  });
});
```

- [ ] **Step 2: Correr el test**

Run: `npx vitest run tests/rutinas.propuesta-ia-flujo.test.ts`
Expected: PASS (el backend ya implementa todo esto; este test documenta y fija la secuencia exacta que usará la UI nueva).

- [ ] **Step 3: Commit**

```bash
git add tests/rutinas.propuesta-ia-flujo.test.ts
git commit -m "test: cubrir el flujo de propuestas IA visto desde la ventana de Rutinas"
```

---

### Task 2: Ícono de "propuesta IA"

**Files:**
- Modify: `src/components/ui/icons.tsx`

**Interfaces:**
- Produces: `IconSparkles()` — componente sin props, mismo patrón que `IconEye`/`IconClock` (SVG 16×16, `viewBox="0 0 24 24"`, `stroke="currentColor"`, `strokeWidth="2"`).

- [ ] **Step 1: Agregar el ícono**

Agregar al final de `src/components/ui/icons.tsx`:

```tsx
export function IconSparkles() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path
        d="M12 3l1.8 4.6L18 9.5l-4.2 1.9L12 16l-1.8-4.6L6 9.5l4.2-1.9L12 3Z"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
```

- [ ] **Step 2: Verificar que compila**

Run: `npx tsc --noEmit -p .`
Expected: sin errores nuevos relacionados a `icons.tsx`.

- [ ] **Step 3: Commit**

```bash
git add src/components/ui/icons.tsx
git commit -m "feat: agregar IconSparkles para acciones de IA"
```

---

### Task 3: Bases de datos/tipos en la página de Rutinas

**Files:**
- Modify: `src/app/dashboard/rutinas/PageClient.tsx`

**Interfaces:**
- Consumes: nada nuevo (mismo `api` util, mismo `useCrudResource`).
- Produces: el tipo `Rutina` ahora expone `id_cliente: number` (ya viene en la respuesta real de `GET /rutinas`, solo faltaba en el tipo TS); nuevos tipos `EvaluacionOpcion`, `EjercicioPropuesto`, `Propuesta` que las Tasks 4–6 consumen; `maquinas: OpcionMaquina[]` queda disponible para toda la página, no solo para el modal de "Asignar rutina".

- [ ] **Step 1: Agregar `id_cliente` al tipo `Rutina`**

En `type Rutina = {...}`, agregar `id_cliente: number;` junto a los demás campos.

- [ ] **Step 2: Agregar los tipos nuevos**

Justo debajo de `type OpcionMaquina = ...`:

```ts
type EvaluacionOpcion = { id_evaluacion: number; fecha: string; enfoque: string | null };

type EjercicioPropuesto = {
  id_maquina: number;
  dia: number;
  orden: number;
  series: number;
  repeticiones: number;
  descanso_seg: number | null;
  notas: string | null;
};

type Propuesta = {
  id_propuesta: number;
  id_cliente: number;
  estado: 'PENDIENTE' | 'ACEPTADA' | 'MODIFICADA' | 'RECHAZADA' | 'ERROR_IA';
  respuesta_ia: { ejercicios?: EjercicioPropuesto[]; error?: string };
  fecha_solicitud: string;
};
```

- [ ] **Step 3: Mover la carga de máquinas fuera del `useEffect` atado a `modalAbierto`**

Separar el `useEffect` que hoy carga `clientes` y `maquinas` juntos (gateado por `modalAbierto`) en dos: el de `clientes` sigue gateado por `modalAbierto` (solo lo usa el modal de "Asignar rutina"); el de `maquinas` pasa a correr una sola vez al montar la página (`useEffect(..., [])`), porque desde la Task 6 el modal de revisión de propuestas también necesita resolver nombres de máquina y puede abrirse sin haber abierto antes "Asignar rutina".

- [ ] **Step 4: Verificar que compila**

Run: `npx tsc --noEmit -p .`
Expected: sin errores.

- [ ] **Step 5: Commit**

```bash
git add src/app/dashboard/rutinas/PageClient.tsx
git commit -m "refactor: exponer id_cliente en Rutina y precargar máquinas para los modales de IA"
```

---

### Task 4: Modal "Generar propuesta con IA"

**Files:**
- Modify: `src/app/dashboard/rutinas/PageClient.tsx`

**Interfaces:**
- Consumes: `api.get('/evaluaciones', { params: { id_cliente, limit: 50 } })` → `{ data: EvaluacionOpcion[] }`; `api.post('/propuestas-rutina', { id_evaluacion })`; `mensajeError(err)`, `mostrar(...)` (ya existen en el archivo).
- Produces: estado `generandoPara: Rutina | null` y función `abrirGenerarPropuesta(r: Rutina)`, que la Task 6 no necesita pero que el botón de fila de esta misma task sí usa.

- [ ] **Step 1: Agregar estado**

```ts
const [generandoPara, setGenerandoPara] = useState<Rutina | null>(null);
const [evaluacionesDisponibles, setEvaluacionesDisponibles] = useState<EvaluacionOpcion[]>([]);
const [cargandoEvaluaciones, setCargandoEvaluaciones] = useState(false);
const [solicitandoEvaluacionId, setSolicitandoEvaluacionId] = useState<number | null>(null);
```

- [ ] **Step 2: Agregar las funciones**

```ts
async function abrirGenerarPropuesta(r: Rutina) {
  setGenerandoPara(r);
  setCargandoEvaluaciones(true);
  try {
    const { data } = await api.get('/evaluaciones', { params: { id_cliente: r.id_cliente, limit: 50 } });
    setEvaluacionesDisponibles(data.data);
  } catch (err) {
    mostrar(mensajeError(err), 'error');
  } finally {
    setCargandoEvaluaciones(false);
  }
}

async function solicitarPropuesta(idEvaluacion: number) {
  setSolicitandoEvaluacionId(idEvaluacion);
  try {
    await api.post('/propuestas-rutina', { id_evaluacion: idEvaluacion });
    mostrar('Propuesta solicitada. Revísala en "Ver propuestas IA".');
    setGenerandoPara(null);
  } catch (err) {
    mostrar(mensajeError(err), 'error');
  } finally {
    setSolicitandoEvaluacionId(null);
  }
}
```

- [ ] **Step 3: Agregar la acción de fila**

En `acciones={(r) => (...)}`, antes de "Editar nombre/objetivo":

```tsx
<RowActionButton titulo="Generar propuesta con IA" onClick={() => abrirGenerarPropuesta(r)}>
  <IconSparkles />
</RowActionButton>
```

(Importar `IconSparkles` junto a los demás íconos.)

- [ ] **Step 4: Agregar el modal**

Junto a los demás modales de la página (después del de "Asignar rutina"):

```tsx
{generandoPara && (
  <Modal
    titulo={`Generar propuesta con IA — ${generandoPara.cliente.nombre} ${generandoPara.cliente.apellido}`}
    onClose={() => setGenerandoPara(null)}
    ancho="max-w-md"
  >
    {cargandoEvaluaciones ? (
      <p className="text-sm text-[var(--text-secondary)]">Cargando evaluaciones…</p>
    ) : evaluacionesDisponibles.length === 0 ? (
      <p className="text-sm text-[var(--text-secondary)]">
        Este cliente no tiene evaluaciones registradas. Crea una evaluación primero en la sección Evaluaciones.
      </p>
    ) : (
      <div className="flex flex-col gap-2">
        {evaluacionesDisponibles.map((ev) => (
          <div key={ev.id_evaluacion} className="flex items-center justify-between rounded-md border border-[var(--surface-border)] p-2">
            <span className="text-sm">
              {ev.fecha} {ev.enfoque ? `· ${ev.enfoque}` : ''}
            </span>
            <Button
              onClick={() => solicitarPropuesta(ev.id_evaluacion)}
              disabled={solicitandoEvaluacionId !== null}
            >
              {solicitandoEvaluacionId === ev.id_evaluacion ? 'Solicitando…' : 'Solicitar'}
            </Button>
          </div>
        ))}
      </div>
    )}
  </Modal>
)}
```

- [ ] **Step 5: Verificar que compila**

Run: `npx tsc --noEmit -p .`
Expected: sin errores.

- [ ] **Step 6: Commit**

```bash
git add src/app/dashboard/rutinas/PageClient.tsx
git commit -m "feat: generar propuesta de rutina con IA desde la ventana de Rutinas"
```

---

### Task 5: Modal "Ver propuestas IA"

**Files:**
- Modify: `src/app/dashboard/rutinas/PageClient.tsx`

**Interfaces:**
- Consumes: `api.get('/propuestas-rutina', { params: { id_cliente } })` → `Propuesta[]`.
- Produces: estado `viendoPropuestasDe: Rutina | null`, `propuestas: Propuesta[]`, función `abrirVerPropuestas(r: Rutina)` y `recargarPropuestas()` — esta última la reutiliza la Task 6 después de aceptar/rechazar para refrescar la lista sin cerrar este modal.

- [ ] **Step 1: Agregar estado**

```ts
const [viendoPropuestasDe, setViendoPropuestasDe] = useState<Rutina | null>(null);
const [propuestas, setPropuestas] = useState<Propuesta[]>([]);
const [cargandoPropuestas, setCargandoPropuestas] = useState(false);
```

- [ ] **Step 2: Agregar las funciones**

```ts
async function cargarPropuestas(idCliente: number) {
  setCargandoPropuestas(true);
  try {
    const { data } = await api.get('/propuestas-rutina', { params: { id_cliente: idCliente } });
    setPropuestas(data);
  } catch (err) {
    mostrar(mensajeError(err), 'error');
  } finally {
    setCargandoPropuestas(false);
  }
}

function abrirVerPropuestas(r: Rutina) {
  setViendoPropuestasDe(r);
  cargarPropuestas(r.id_cliente);
}
```

- [ ] **Step 3: Agregar la acción de fila**

Junto a la de la Task 4:

```tsx
<RowActionButton titulo="Ver propuestas IA" onClick={() => abrirVerPropuestas(r)}>
  <IconClock />
</RowActionButton>
```

(Importar `IconClock` junto a los demás íconos.)

- [ ] **Step 4: Agregar el modal**

Función auxiliar de badge (mismo patrón que `estadoConsentimiento`/columna "Consentimiento" de `clientes/PageClient.tsx`):

```ts
const ESTADO_PROPUESTA_LABEL: Record<Propuesta['estado'], string> = {
  PENDIENTE: 'Pendiente',
  ACEPTADA: 'Aceptada',
  MODIFICADA: 'Modificada',
  RECHAZADA: 'Rechazada',
  ERROR_IA: 'Error de IA',
};

const ESTADO_PROPUESTA_ESTILO: Record<Propuesta['estado'], string> = {
  PENDIENTE: 'bg-[var(--warning-bg)] text-[var(--warning)]',
  ACEPTADA: 'bg-[var(--success-bg)] text-[var(--success)]',
  MODIFICADA: 'bg-[var(--success-bg)] text-[var(--success)]',
  RECHAZADA: 'bg-[var(--danger-bg)] text-[var(--danger)]',
  ERROR_IA: 'bg-[var(--danger-bg)] text-[var(--danger)]',
};
```

```tsx
{viendoPropuestasDe && (
  <Modal
    titulo={`Propuestas IA — ${viendoPropuestasDe.cliente.nombre} ${viendoPropuestasDe.cliente.apellido}`}
    onClose={() => setViendoPropuestasDe(null)}
    ancho="max-w-lg"
  >
    {cargandoPropuestas ? (
      <p className="text-sm text-[var(--text-secondary)]">Cargando…</p>
    ) : propuestas.length === 0 ? (
      <p className="text-sm text-[var(--text-secondary)]">Este cliente no tiene propuestas generadas.</p>
    ) : (
      <div className="flex flex-col gap-2">
        {propuestas.map((p) => (
          <div key={p.id_propuesta} className="flex items-center justify-between rounded-md border border-[var(--surface-border)] p-2">
            <div>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_PROPUESTA_ESTILO[p.estado]}`}>
                {ESTADO_PROPUESTA_LABEL[p.estado]}
              </span>
              <span className="ml-2 text-sm text-[var(--text-secondary)]">{p.fecha_solicitud}</span>
            </div>
            {(p.estado === 'PENDIENTE' || p.estado === 'ERROR_IA') && (
              <Button variante="secondary" onClick={() => abrirRevisar(p)}>
                Revisar
              </Button>
            )}
          </div>
        ))}
      </div>
    )}
  </Modal>
)}
```

(`abrirRevisar` lo define la Task 6; esta task deja la llamada lista.)

- [ ] **Step 5: Verificar que compila**

Run: `npx tsc --noEmit -p .`
Expected: error esperado únicamente por `abrirRevisar` todavía no definida (se resuelve en la Task 6; si se prefiere, dejar un stub `function abrirRevisar(_p: Propuesta) {}` temporal en este mismo commit y que la Task 6 lo reemplace).

- [ ] **Step 6: Commit**

```bash
git add src/app/dashboard/rutinas/PageClient.tsx
git commit -m "feat: ver propuestas de IA de un cliente desde la ventana de Rutinas"
```

---

### Task 6: Modal "Revisar propuesta" (aceptar/rechazar)

**Files:**
- Modify: `src/app/dashboard/rutinas/PageClient.tsx`

**Interfaces:**
- Consumes: `maquinas: OpcionMaquina[]` (Task 3), `propuestas`/`cargarPropuestas` (Task 5), `ConfirmDialog` (ya importado en el archivo), `api.patch('/propuestas-rutina/{id}/revisar', {...})`, `recargar()` de `useCrudResource` (ya desestructurado al inicio del componente).
- Produces: función `abrirRevisar(p: Propuesta)` que reemplaza el stub de la Task 5.

- [ ] **Step 1: Agregar estado**

```ts
const [revisando, setRevisando] = useState<Propuesta | null>(null);
const [cumpleRubrica, setCumpleRubrica] = useState<boolean | null>(null);
const [procesandoRevision, setProcesandoRevision] = useState(false);
const [rechazandoPropuesta, setRechazandoPropuesta] = useState(false);
```

`cumpleRubrica` empieza en `null` (no evaluado) en vez de `false`, igual que `_cumpleRubrica` en `revisar_propuesta_screen.dart`: si el entrenador nunca toca el checkbox, se manda `null` (sin evaluar) y no `false` (no cumple), que tienen significados distintos para la rúbrica de calidad.

- [ ] **Step 2: Implementar `abrirRevisar` y las acciones**

```ts
function abrirRevisar(p: Propuesta) {
  setRevisando(p);
  setCumpleRubrica(null);
}

async function aceptarPropuesta() {
  if (!revisando) return;
  setProcesandoRevision(true);
  try {
    await api.patch(`/propuestas-rutina/${revisando.id_propuesta}/revisar`, {
      decision: 'ACEPTAR',
      cumple_rubrica: cumpleRubrica,
    });
    mostrar('Rutina asignada correctamente');
    setRevisando(null);
    setViendoPropuestasDe(null);
    await recargar();
  } catch (err) {
    mostrar(mensajeError(err), 'error');
  } finally {
    setProcesandoRevision(false);
  }
}

async function rechazarPropuesta(motivo?: string) {
  if (!revisando) return;
  try {
    await api.patch(`/propuestas-rutina/${revisando.id_propuesta}/revisar`, {
      decision: 'RECHAZAR',
      motivo_rechazo: motivo,
      cumple_rubrica: cumpleRubrica,
    });
    mostrar('Propuesta rechazada');
    const idCliente = revisando.id_cliente;
    setRevisando(null);
    await cargarPropuestas(idCliente);
  } catch (err) {
    mostrar(mensajeError(err), 'error');
  }
}
```

- [ ] **Step 3: Agregar el modal de revisión**

```tsx
{revisando && (() => {
  const esError = revisando.estado === 'ERROR_IA';
  const porDia = new Map<number, EjercicioPropuesto[]>();
  for (const ej of revisando.respuesta_ia.ejercicios ?? []) {
    porDia.set(ej.dia, [...(porDia.get(ej.dia) ?? []), ej]);
  }
  return (
    <Modal titulo={`Revisar propuesta #${revisando.id_propuesta}`} onClose={() => setRevisando(null)} ancho="max-w-lg">
      {esError ? (
        <p className="rounded-md bg-[var(--danger-bg)] p-3 text-sm text-[var(--danger)]">
          {revisando.respuesta_ia.error ?? 'La IA no pudo generar una propuesta válida.'}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {DIAS.filter((d) => porDia.has(d)).map((dia) => (
            <div key={dia}>
              <p className="text-sm font-medium">{DIAS_LABEL[dia]}</p>
              {porDia
                .get(dia)!
                .sort((a, b) => a.orden - b.orden)
                .map((ej, i) => (
                  <p key={i} className="text-sm text-[var(--text-secondary)]">
                    {ej.orden}. {maquinas.find((m) => m.id_maquina === ej.id_maquina)?.nombre ?? `Máquina #${ej.id_maquina}`} —{' '}
                    {ej.series}x{ej.repeticiones}
                  </p>
                ))}
            </div>
          ))}
        </div>
      )}

      {!esError && (
        <label className="mt-4 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={cumpleRubrica ?? false} onChange={(e) => setCumpleRubrica(e.target.checked)} />
          Cumple la rúbrica de calidad
        </label>
      )}

      <div className="mt-4 flex justify-end gap-2">
        <Button variante="secondary" onClick={() => setRechazandoPropuesta(true)}>
          Rechazar
        </Button>
        {!esError && (
          <Button onClick={aceptarPropuesta} disabled={procesandoRevision}>
            {procesandoRevision ? 'Asignando…' : 'Aceptar y asignar rutina'}
          </Button>
        )}
      </div>
    </Modal>
  );
})()}

{rechazandoPropuesta && (
  <ConfirmDialog
    titulo="Rechazar propuesta"
    descripcion="Indica el motivo del rechazo (obligatorio)."
    pedirMotivo
    tono="danger"
    onConfirm={(motivo) => rechazarPropuesta(motivo)}
    onClose={() => setRechazandoPropuesta(false)}
  />
)}
```

`Button` (`src/components/ui/Button.tsx`) solo acepta `variante: 'primary' | 'secondary'`, sin `tono`; por eso "Rechazar" usa `variante="secondary"` sin más, igual que el resto de la página — el color de peligro queda solo en el `ConfirmDialog`, que sí acepta `tono="danger"`.

- [ ] **Step 4: Verificar que compila**

Run: `npx tsc --noEmit -p .`
Expected: sin errores.

- [ ] **Step 5: Commit**

```bash
git add src/app/dashboard/rutinas/PageClient.tsx
git commit -m "feat: aceptar/rechazar propuestas de IA desde la ventana de Rutinas"
```

---

### Task 7: Verificación manual en el navegador

**Files:** ninguno (solo verificación; no hay entorno de test de componentes React en este repo).

- [ ] **Step 1: Levantar el servidor de desarrollo**

Run: `npm run dev` (o el comando que use este proyecto; confirmar en `package.json`).

- [ ] **Step 2: Entrar como ENTRENADOR o ADMIN y abrir la ventana de Rutinas**

Verificar visualmente:
- Con un cliente sin evaluaciones: "Generar propuesta con IA" muestra el mensaje de evaluaciones faltantes.
- Con un cliente con evaluación: "Solicitar" crea la propuesta y el toast lo confirma.
- "Ver propuestas IA" lista la propuesta como "Pendiente" con botón "Revisar".
- "Revisar" muestra los ejercicios agrupados por día con nombre de máquina.
- "Rechazar" pide motivo, lo exige, y al confirmar la propuesta pasa a "Rechazada" en la lista.
- Generar una segunda propuesta y "Aceptar y asignar rutina": toast de éxito, la tabla de Rutinas se recarga y muestra la nueva fila `ACTIVA` para ese cliente (y la anterior, si la había, aparece `Archivada`).
- Ir a la ventana de Cumplimiento y confirmar que la nueva rutina aparece como opción (prueba manual de "ver la rutina en el cumplimiento").

- [ ] **Step 3: Dejar constancia del resultado**

Si todo lo anterior se ve correcto, informar al usuario que la verificación manual fue exitosa antes de dar la tarea por terminada (no afirmar éxito sin haberlo hecho, por `superpowers:verification-before-completion`).
