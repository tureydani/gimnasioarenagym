# Avisos de vencimiento, asistencia e inscripción — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generate the three notification types the schema anticipates but the code never produces: `VENCIMIENTO_PROXIMO`/`MEMBRESIA_VENCIDA` (daily cron) and two new types, `MEMBRESIA_REGISTRADA` (on enrollment) and `ASISTENCIA_LIMITE` (on check-in near the plan's visit limit).

**Architecture:** A new cron route (`GET /api/cron/vencimientos`) scans `v_membresias_vigentes` and `registro_membresias` once a day and inserts notifications idempotently via `clave_dedup`. The two event-driven notifications are inserted at the exact point the triggering event already happens in code: inside `crearAsistencia()` (shared by manual and QR check-in) and inside the existing transaction in `POST /api/registro-membresias`.

**Tech Stack:** Next.js App Router route handlers, Sequelize (Postgres/Supabase), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-avisos-vencimiento-asistencia-design.md`

## Global Constraints

- `tipo` values and wording are exact: `MEMBRESIA_REGISTRADA`, `ASISTENCIA_LIMITE` (new); `VENCIMIENTO_PROXIMO`, `MEMBRESIA_VENCIDA` (existing, now actually produced).
- Threshold for `VENCIMIENTO_PROXIMO`: `dias_restantes = 3` exactly (not "≤ 3").
- `MEMBRESIA_VENCIDA` fires once, the day after `fecha_fin` (i.e. `fecha_fin = hoy_bolivia() - 1`), not on every day it stays expired.
- `ASISTENCIA_LIMITE` only for registros with `limite_asistencias` not null; never for unlimited plans.
- Every insert goes through `clave_dedup` (`findOrCreate`, never a bare `create`) so retries/reruns never duplicate a notification.
- Cron route reads the shared secret from `process.env.CRON_SECRET` and follows the same optional-secret pattern already used by `src/app/api/telegram/webhook/route.js` (`TELEGRAM_WEBHOOK_SECRET`): if the env var is unset, no check is enforced; if set, the request must carry `Authorization: Bearer <value>` or get a 401.

## Review Focus

- A Vercel Cron retry, or the cron running twice the same day, must not create a second `VENCIMIENTO_PROXIMO`/`MEMBRESIA_VENCIDA` row for the same `id_registro` (idempotency via `clave_dedup`).
- A cancelled registration (`anulado = true`) must never produce `VENCIMIENTO_PROXIMO` or `MEMBRESIA_VENCIDA` even if its dates would otherwise match.
- A plan with `limite_asistencias = NULL` (unlimited) must never produce `ASISTENCIA_LIMITE`, no matter how many visits accumulate.
- When a client who already reached their visit limit tries to check in again, `crearAsistencia` throws its existing 409 *before* creating the `Asistencia` row — no new notification should appear from that rejected attempt.
- When `POST /api/registro-membresias` rolls back (e.g. 409 for no open `JornadaCaja` when a payment is included), no `MEMBRESIA_REGISTRADA` notification should be left behind, since it is inserted in the same transaction as the registration.

---

## Task 1: Migration — new `notificaciones.tipo` values

**Files:**
- Create: `scripts/migrations/2026-12-24-notificaciones-nuevos-tipos.sql`
- Modify: `arena_gym_schema.sql:398` (keep the documented CHECK in sync)
- Test: `tests/migrations/notificaciones-tipos.test.ts`

**Interfaces:**
- Produces: the DB accepts `Notificacion.create({ tipo: 'MEMBRESIA_REGISTRADA' | 'ASISTENCIA_LIMITE', ... })` in addition to the 3 existing values. Tasks 2–4 depend on this.

- [ ] **Step 1: Write the failing test**

```ts
// tests/migrations/notificaciones-tipos.test.ts
import { describe, it, expect } from 'vitest';
import { Cliente, Notificacion } from '@/lib/db/models';

describe('Notificacion model: new tipo values', () => {
  it('accepts MEMBRESIA_REGISTRADA and ASISTENCIA_LIMITE', async () => {
    const cliente = await Cliente.create({
      nombre: 'Migracion', apellido: 'Notificaciones', telefono: '70009001',
      fecha_nacimiento: '1990-01-01', registrado_por: 2,
    });
    const a = await Notificacion.create({
      id_cliente: cliente.id_cliente, tipo: 'MEMBRESIA_REGISTRADA',
      titulo: 't', mensaje: 'm', clave_dedup: 'TEST-MIG-A',
    });
    const b = await Notificacion.create({
      id_cliente: cliente.id_cliente, tipo: 'ASISTENCIA_LIMITE',
      titulo: 't', mensaje: 'm', clave_dedup: 'TEST-MIG-B',
    });
    expect(a.get('tipo')).toBe('MEMBRESIA_REGISTRADA');
    expect(b.get('tipo')).toBe('ASISTENCIA_LIMITE');
    await Notificacion.destroy({ where: { id_cliente: cliente.id_cliente } });
    await cliente.destroy();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/migrations/notificaciones-tipos.test.ts`
Expected: FAIL — Postgres error `new row for relation "notificaciones" violates check constraint "notificaciones_tipo_check"`.

- [ ] **Step 3: Write the migration**

```sql
-- scripts/migrations/2026-12-24-notificaciones-nuevos-tipos.sql
-- Nuevos tipos de notificación: confirmación de alta/renovación de
-- membresía y aviso de accesos restantes. Ver
-- docs/superpowers/specs/2026-12-24-avisos-vencimiento-asistencia-design.md.
ALTER TABLE notificaciones DROP CONSTRAINT notificaciones_tipo_check;
ALTER TABLE notificaciones ADD CONSTRAINT notificaciones_tipo_check
  CHECK (tipo IN ('VENCIMIENTO_PROXIMO','MEMBRESIA_VENCIDA','RUTINA_ASIGNADA','MEMBRESIA_REGISTRADA','ASISTENCIA_LIMITE'));
```

Apply it: `node --env-file=.env.local -e "require('./src/lib/db/sequelize.js').default.query(require('fs').readFileSync('scripts/migrations/2026-12-24-notificaciones-nuevos-tipos.sql','utf8')).then(()=>process.exit(0))"`

Then update `arena_gym_schema.sql:398`'s CHECK list to match (same 5 values), so the schema file stays the source of truth for a fresh DB.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/migrations/notificaciones-tipos.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add scripts/migrations/2026-12-24-notificaciones-nuevos-tipos.sql arena_gym_schema.sql tests/migrations/notificaciones-tipos.test.ts
git commit -m "feat: add MEMBRESIA_REGISTRADA and ASISTENCIA_LIMITE notification types"
```

---

## Task 2: Aviso de asistencia (`ASISTENCIA_LIMITE`)

**Files:**
- Modify: `src/lib/db/crearAsistencia.js`
- Test: `tests/asistencias.manual.test.ts` (add a new `describe` block)

**Interfaces:**
- Consumes: Task 1's widened `tipo` CHECK. `Notificacion.findOrCreate` (Sequelize model, from `@/lib/db/models`).
- Produces: no new exports — `crearAsistencia({ id_cliente, metodo, id_personal })` keeps its existing signature and return value (the created `Asistencia`); it now has a side effect of inserting a `Notificacion` row when the threshold is hit.

- [ ] **Step 1: Write the failing tests**

```ts
// append to tests/asistencias.manual.test.ts, inside a new describe block
describe('POST /api/asistencias — aviso de límite de accesos', () => {
  it('crea ASISTENCIA_LIMITE cuando queda 1 acceso', async () => {
    const membresia = await Membresia.create({
      nombre: 'Pase 2', duracion_dias: 30, precio: 50, limite_asistencias: 2, activo: true,
    });
    const cliente = await Cliente.create({
      nombre: 'Asistencia', apellido: 'Limite1', telefono: `7004${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`,
      fecha_nacimiento: '1990-01-01', registrado_por: 2,
    });
    const registro = await RegistroMembresia.create({ id_cliente: cliente.id_cliente, id_membresia: membresia.id_membresia, registrado_por: 2 });
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);

    const res = await asistenciasPOST(
      reqBody('http://x/api/asistencias', 'POST', token, { id_cliente: cliente.id_cliente, metodo: 'MANUAL' })
    );
    expect(res.status).toBe(201);

    const notif = await Notificacion.findOne({ where: { id_cliente: cliente.id_cliente, tipo: 'ASISTENCIA_LIMITE' } });
    expect(notif).toBeTruthy();
    expect(notif!.get('clave_dedup')).toBe(`ASIST-LIM-1-${registro.id_registro}`);

    await Notificacion.destroy({ where: { id_cliente: cliente.id_cliente } });
    await Asistencia.destroy({ where: { id_cliente: cliente.id_cliente } });
    await registro.destroy();
    await cliente.destroy();
    await membresia.destroy();
  });

  it('crea ASISTENCIA_LIMITE cuando se alcanza el límite (0 restantes)', async () => {
    const membresia = await Membresia.create({
      nombre: 'Pase 1', duracion_dias: 30, precio: 30, limite_asistencias: 1, activo: true,
    });
    const cliente = await Cliente.create({
      nombre: 'Asistencia', apellido: 'Limite0', telefono: `7005${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`,
      fecha_nacimiento: '1990-01-01', registrado_por: 2,
    });
    const registro = await RegistroMembresia.create({ id_cliente: cliente.id_cliente, id_membresia: membresia.id_membresia, registrado_por: 2 });
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);

    await asistenciasPOST(
      reqBody('http://x/api/asistencias', 'POST', token, { id_cliente: cliente.id_cliente, metodo: 'MANUAL' })
    );

    const notif = await Notificacion.findOne({ where: { id_cliente: cliente.id_cliente, tipo: 'ASISTENCIA_LIMITE' } });
    expect(notif!.get('clave_dedup')).toBe(`ASIST-LIM-0-${registro.id_registro}`);

    await Notificacion.destroy({ where: { id_cliente: cliente.id_cliente } });
    await Asistencia.destroy({ where: { id_cliente: cliente.id_cliente } });
    await registro.destroy();
    await cliente.destroy();
    await membresia.destroy();
  });

  it('NO crea aviso en un plan ilimitado', async () => {
    const cliente = await crearClienteConMembresia('Ilimitado'); // existing helper, id_membresia: 1 (limite NULL)
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    await asistenciasPOST(
      reqBody('http://x/api/asistencias', 'POST', token, { id_cliente: cliente.id_cliente, metodo: 'MANUAL' })
    );
    const notif = await Notificacion.findOne({ where: { id_cliente: cliente.id_cliente, tipo: 'ASISTENCIA_LIMITE' } });
    expect(notif).toBeNull();
  });

  it('un intento ya sin accesos disponibles da 409 y no crea ninguna notificación', async () => {
    const membresia = await Membresia.create({
      nombre: 'Pase agotado', duracion_dias: 30, precio: 30, limite_asistencias: 1, activo: true,
    });
    const cliente = await Cliente.create({
      nombre: 'Asistencia', apellido: 'Agotado', telefono: `7007${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`,
      fecha_nacimiento: '1990-01-01', registrado_por: 2,
    });
    const registro = await RegistroMembresia.create({ id_cliente: cliente.id_cliente, id_membresia: membresia.id_membresia, registrado_por: 2 });
    // Asistencia de "ayer" creada directamente (sin pasar por la ruta) para dejar el límite ya consumido.
    const ayer = new Date(); ayer.setUTCDate(ayer.getUTCDate() - 1);
    await Asistencia.create({ id_cliente: cliente.id_cliente, id_registro: registro.id_registro, fecha_hora: ayer, metodo: 'MANUAL', id_personal: 2 });

    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await asistenciasPOST(
      reqBody('http://x/api/asistencias', 'POST', token, { id_cliente: cliente.id_cliente, metodo: 'MANUAL' })
    );
    expect(res.status).toBe(409);
    const notif = await Notificacion.findOne({ where: { id_cliente: cliente.id_cliente, tipo: 'ASISTENCIA_LIMITE' } });
    expect(notif).toBeNull();

    await Asistencia.destroy({ where: { id_cliente: cliente.id_cliente } });
    await registro.destroy();
    await cliente.destroy();
    await membresia.destroy();
  });
});
```

Add `Membresia, Notificacion` to the existing `import { Cliente, RegistroMembresia, Asistencia } from '@/lib/db/models';` line.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/asistencias.manual.test.ts`
Expected: the two new `ASISTENCIA_LIMITE` assertions FAIL (notif is `null`); the "plan ilimitado" test passes already (nothing to break).

- [ ] **Step 3: Implement the notification insert in `crearAsistencia`**

In `src/lib/db/crearAsistencia.js`, import `Notificacion` from `./models`. After `const asistencia = await Asistencia.create({...})` succeeds (inside the existing `try`, before `return asistencia`):

```js
if (vigente.limite_asistencias) {
  const restantes = vigente.limite_asistencias - (vigente.asistencias_usadas + 1);
  if (restantes === 0 || restantes === 1) {
    await Notificacion.findOrCreate({
      where: { clave_dedup: `ASIST-LIM-${restantes}-${vigente.id_registro}` },
      defaults: {
        id_cliente,
        tipo: 'ASISTENCIA_LIMITE',
        titulo: restantes === 0 ? 'Alcanzaste el límite de tu plan' : 'Te queda 1 acceso',
        mensaje: restantes === 0
          ? 'Usaste todos los accesos de tu plan. Renueva para seguir entrenando.'
          : 'Te queda 1 acceso en tu plan. Después de usarlo, renueva para seguir entrenando.',
        clave_dedup: `ASIST-LIM-${restantes}-${vigente.id_registro}`,
      },
    });
  }
}
return asistencia;
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/asistencias.manual.test.ts`
Expected: PASS (all tests in the file, including the pre-existing ones).

- [ ] **Step 5: Commit**

```bash
git add src/lib/db/crearAsistencia.js tests/asistencias.manual.test.ts
git commit -m "feat: notify client when nearing or hitting their attendance limit"
```

---

## Task 3: Aviso de inscripción (`MEMBRESIA_REGISTRADA`)

**Files:**
- Modify: `src/app/api/registro-membresias/route.js`
- Test: `tests/registro-membresias.test.ts` (add test cases)

**Interfaces:**
- Consumes: Task 1's widened `tipo` CHECK; `Membresia`, `Notificacion` models (add to the existing import from `@/lib/db/models`).
- Produces: no change to the route's response shape (`{ registro, pago }`, status 201/400/409) — purely an added side effect inside the existing transaction.

- [ ] **Step 1: Write the failing tests**

```ts
// add inside describe('POST /api/registro-membresias', ...) in tests/registro-membresias.test.ts
it('crea un aviso MEMBRESIA_REGISTRADA al dar de alta la membresía', async () => {
  const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
  const cliente = await crearCliente('ConAviso');
  const res = await registroPOST(
    reqBody('http://x/api/registro-membresias', 'POST', token, {
      id_cliente: cliente.id_cliente,
      id_membresia: ID_MEMBRESIA,
    })
  );
  const body = await res.json();
  registrosCreados.push(body.registro.id_registro);

  const notif = await Notificacion.findOne({ where: { id_cliente: cliente.id_cliente, tipo: 'MEMBRESIA_REGISTRADA' } });
  expect(notif).toBeTruthy();
  expect(notif!.get('clave_dedup')).toBe(`INSCRIPCION-${body.registro.id_registro}`);
});

it('con pago y sin jornada abierta (409): no deja un aviso MEMBRESIA_REGISTRADA huérfano', async () => {
  const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
  const cliente = await crearCliente('SinJornadaAviso');
  await registroPOST(
    reqBody('http://x/api/registro-membresias', 'POST', token, {
      id_cliente: cliente.id_cliente,
      id_membresia: ID_MEMBRESIA,
      pago: { monto: 100, canal_cobro: 'EFECTIVO' },
    })
  );
  const notif = await Notificacion.findOne({ where: { id_cliente: cliente.id_cliente, tipo: 'MEMBRESIA_REGISTRADA' } });
  expect(notif).toBeNull();
});
```

Add `Notificacion` to the test file's import from `@/lib/db/models`, and add an `afterAll` cleanup: `await Notificacion.destroy({ where: { id_cliente: clientesCreados.map((c) => c.id_cliente) } });` (run before destroying clients).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/registro-membresias.test.ts`
Expected: the new "crea un aviso" test FAILS (`notif` is `null`); the rollback test passes already.

- [ ] **Step 3: Implement the notification insert in the route**

In `src/app/api/registro-membresias/route.js`, add `Membresia, Notificacion` to the import from `@/lib/db/models`. Inside the `sequelize.transaction(async (t) => { ... })` callback, after `const registro = await RegistroMembresia.create(...)` and before the `let pagoCreado = null;` block:

```js
const plan = await Membresia.findByPk(id_membresia, { transaction: t });
await Notificacion.findOrCreate({
  where: { clave_dedup: `INSCRIPCION-${registro.id_registro}` },
  defaults: {
    id_cliente,
    tipo: 'MEMBRESIA_REGISTRADA',
    titulo: '¡Membresía registrada!',
    mensaje: `Tu plan ${plan.nombre} quedó activo hasta el ${registro.fecha_fin}.`,
    clave_dedup: `INSCRIPCION-${registro.id_registro}`,
  },
  transaction: t,
});
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/registro-membresias.test.ts`
Expected: PASS (all tests in the file).

- [ ] **Step 5: Commit**

```bash
git add src/app/api/registro-membresias/route.js tests/registro-membresias.test.ts
git commit -m "feat: notify client when a membership is registered"
```

---

## Task 4: Cron de vencimientos

**Files:**
- Create: `src/app/api/cron/vencimientos/route.js`
- Create: `vercel.json`
- Test: `tests/cron.vencimientos.test.ts`

**Interfaces:**
- Consumes: `VMembresiasVigentes`, `RegistroMembresia` (with its `membresia` association already defined in `models/index.js`), `Notificacion`, all from `@/lib/db/models`; `sequelize` default export and `QueryTypes` from `@/lib/db/sequelize` / `sequelize` package.
- Produces: `export async function GET(request)` returning `NextResponse.json({ proximos: number, vencidas: number })` on success, or `NextResponse.json({ error: 'No autorizado' }, { status: 401 })` when `CRON_SECRET` is set and the header doesn't match.

- [ ] **Step 1: Write the failing tests**

```ts
// tests/cron.vencimientos.test.ts
import { describe, it, expect, afterEach } from 'vitest';
import { GET as cronGET } from '@/app/api/cron/vencimientos/route';
import { Cliente, Membresia, RegistroMembresia, Notificacion } from '@/lib/db/models';

function req(headers: Record<string, string> = {}) {
  return new Request('http://x/api/cron/vencimientos', { headers });
}

async function crearClienteConRegistro(sufijo: string, diasFinDesdeHoy: number) {
  const cliente = await Cliente.create({
    nombre: 'Cron', apellido: sufijo, telefono: `7006${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`,
    fecha_nacimiento: '1990-01-01', registrado_por: 2,
  });
  const membresia = await Membresia.create({ nombre: `Plan ${sufijo}`, duracion_dias: 30, precio: 50, activo: true });
  const hoy = new Date();
  const fechaInicio = new Date(hoy); fechaInicio.setUTCDate(hoy.getUTCDate() - (30 - diasFinDesdeHoy) - 1);
  const registro = await RegistroMembresia.create({
    id_cliente: cliente.id_cliente, id_membresia: membresia.id_membresia, registrado_por: 2,
    fecha_inicio: fechaInicio.toISOString().slice(0, 10),
  });
  return { cliente, membresia, registro };
}

describe('GET /api/cron/vencimientos', () => {
  afterEach(async () => {
    delete process.env.CRON_SECRET;
  });

  it('crea VENCIMIENTO_PROXIMO para registros con 3 días restantes', async () => {
    const { cliente, membresia, registro } = await crearClienteConRegistro('Proximo', 3);
    try {
      const res = await cronGET(req());
      expect(res.status).toBe(200);
      const notif = await Notificacion.findOne({ where: { id_cliente: cliente.id_cliente, tipo: 'VENCIMIENTO_PROXIMO' } });
      expect(notif!.get('clave_dedup')).toBe(`VENC-3D-${registro.id_registro}`);
    } finally {
      await Notificacion.destroy({ where: { id_cliente: cliente.id_cliente } });
      await registro.destroy(); await membresia.destroy(); await cliente.destroy();
    }
  });

  it('crea MEMBRESIA_VENCIDA para registros vencidos ayer, pero no para uno anulado', async () => {
    const { cliente, membresia, registro } = await crearClienteConRegistro('Vencida', -1);
    const anulado = await crearClienteConRegistro('VencidaAnulada', -1);
    await anulado.registro.update({ anulado: true, motivo_anulacion: 'x', anulado_por: 2, anulado_at: new Date() });
    try {
      await cronGET(req());
      const notif = await Notificacion.findOne({ where: { id_cliente: cliente.id_cliente, tipo: 'MEMBRESIA_VENCIDA' } });
      expect(notif!.get('clave_dedup')).toBe(`VENCIDA-${registro.id_registro}`);
      const notifAnulada = await Notificacion.findOne({ where: { id_cliente: anulado.cliente.id_cliente, tipo: 'MEMBRESIA_VENCIDA' } });
      expect(notifAnulada).toBeNull();
    } finally {
      await Notificacion.destroy({ where: { id_cliente: [cliente.id_cliente, anulado.cliente.id_cliente] } });
      await registro.destroy(); await membresia.destroy(); await cliente.destroy();
      await anulado.registro.destroy(); await anulado.membresia.destroy(); await anulado.cliente.destroy();
    }
  });

  it('no duplica avisos si se ejecuta dos veces', async () => {
    const { cliente, membresia, registro } = await crearClienteConRegistro('Doble', 3);
    try {
      await cronGET(req());
      await cronGET(req());
      const total = await Notificacion.count({ where: { id_cliente: cliente.id_cliente, tipo: 'VENCIMIENTO_PROXIMO' } });
      expect(total).toBe(1);
    } finally {
      await Notificacion.destroy({ where: { id_cliente: cliente.id_cliente } });
      await registro.destroy(); await membresia.destroy(); await cliente.destroy();
    }
  });

  it('con CRON_SECRET configurado, rechaza sin el header correcto (401) y acepta con él (200)', async () => {
    process.env.CRON_SECRET = 'secreto-de-prueba';
    const sinHeader = await cronGET(req());
    expect(sinHeader.status).toBe(401);
    const conHeader = await cronGET(req({ authorization: 'Bearer secreto-de-prueba' }));
    expect(conHeader.status).toBe(200);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/cron.vencimientos.test.ts`
Expected: FAIL — `Cannot find module '@/app/api/cron/vencimientos/route'`.

- [ ] **Step 3: Implement the route**

```js
// src/app/api/cron/vencimientos/route.js
import { NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import sequelize from '@/lib/db/sequelize';
import { VMembresiasVigentes, RegistroMembresia, Notificacion } from '@/lib/db/models';

const DIAS_AVISO_PROXIMO = 3;

function autorizado(request) {
  const secreto = process.env.CRON_SECRET;
  if (!secreto) return true;
  return request.headers.get('authorization') === `Bearer ${secreto}`;
}

function restarUnDia(fechaIso) {
  const d = new Date(`${fechaIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export async function GET(request) {
  if (!autorizado(request)) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const [{ hoy }] = await sequelize.query('SELECT hoy_bolivia() AS hoy', { type: QueryTypes.SELECT });
  const ayer = restarUnDia(String(hoy));

  let proximos = 0;
  const porVencer = await VMembresiasVigentes.findAll({ where: { dias_restantes: DIAS_AVISO_PROXIMO } });
  for (const m of porVencer) {
    const clave_dedup = `VENC-${DIAS_AVISO_PROXIMO}D-${m.id_registro}`;
    const [, creado] = await Notificacion.findOrCreate({
      where: { clave_dedup },
      defaults: {
        id_cliente: m.id_cliente,
        tipo: 'VENCIMIENTO_PROXIMO',
        titulo: 'Tu membresía está por vencer',
        mensaje: `Tu plan ${m.plan} vence el ${m.fecha_fin}. Renueva para no perder tu acceso.`,
        clave_dedup,
      },
    });
    if (creado) proximos += 1;
  }

  let vencidas = 0;
  const vencidasAyer = await RegistroMembresia.findAll({
    where: { anulado: false, fecha_fin: ayer },
    include: [{ association: 'membresia' }],
  });
  for (const r of vencidasAyer) {
    const clave_dedup = `VENCIDA-${r.id_registro}`;
    const [, creado] = await Notificacion.findOrCreate({
      where: { clave_dedup },
      defaults: {
        id_cliente: r.id_cliente,
        tipo: 'MEMBRESIA_VENCIDA',
        titulo: 'Tu membresía venció',
        mensaje: `Tu plan ${r.membresia.nombre} venció el ${r.fecha_fin}. Visítanos para renovarlo.`,
        clave_dedup,
      },
    });
    if (creado) vencidas += 1;
  }

  return NextResponse.json({ proximos, vencidas });
}
```

Also create `vercel.json` at the project root:

```json
{
  "crons": [
    { "path": "/api/cron/vencimientos", "schedule": "0 10 * * *" }
  ]
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/cron.vencimientos.test.ts`
Expected: PASS. Then run the full suite once: `npx vitest run` — expected: PASS (no regressions).

- [ ] **Step 5: Commit**

```bash
git add src/app/api/cron/vencimientos/route.js vercel.json tests/cron.vencimientos.test.ts
git commit -m "feat: add daily cron for membership expiry notifications"
```

After merging, set `CRON_SECRET` as an environment variable in the Vercel project (Settings → Environment Variables) so Vercel Cron's automatic `Authorization: Bearer $CRON_SECRET` header is required in production; it's optional for local/dev use, matching the existing `TELEGRAM_WEBHOOK_SECRET` convention.
