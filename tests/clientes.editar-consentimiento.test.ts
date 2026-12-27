import { describe, it, expect, afterAll } from 'vitest';
import { PATCH as clientePATCH } from '@/app/api/clientes/[id]/route';
import { PATCH as consentimientoPATCH } from '@/app/api/clientes/[id]/consentimiento/route';
import { Cliente } from '@/lib/db/models';
import { tokenPara } from './helpers/auth';

const ID_RECEPCION = 3;
const ID_ENTRENADOR = 4;

function reqBody(url: string, method: string, token: string, body: unknown) {
  return new Request(url, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const clientesCreados: Cliente[] = [];

afterAll(async () => {
  for (const c of clientesCreados) await c.destroy();
});

async function crearCliente(sufijo: string) {
  const cliente = await Cliente.create({
    nombre: 'Editar',
    apellido: sufijo,
    telefono: `7001${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`,
    fecha_nacimiento: '1990-01-01',
    registrado_por: 2,
  });
  clientesCreados.push(cliente);
  return cliente;
}

describe('PATCH /api/clientes/[id]', () => {
  it('ADMIN edita campos básicos', async () => {
    const cliente = await crearCliente('Basico');
    const token = await tokenPara(['ADMIN'], 2);
    const res = await clientePATCH(
      reqBody(`http://x/api/clientes/${cliente.id_cliente}`, 'PATCH', token, {
        telefono: '79999999',
        email: 'nuevo@test.com',
      }),
      { params: Promise.resolve({ id: String(cliente.id_cliente) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.telefono).toBe('79999999');
    expect(body.email).toBe('nuevo@test.com');
  });

  it('404 si el id no existe', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await clientePATCH(
      reqBody('http://x/api/clientes/999999', 'PATCH', token, { telefono: '7000' }),
      { params: Promise.resolve({ id: '999999' }) }
    );
    expect(res.status).toBe(404);
  });

  it('ENTRENADOR no tiene permiso para editar clientes', async () => {
    const cliente = await crearCliente('Bloqueado');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await clientePATCH(
      reqBody(`http://x/api/clientes/${cliente.id_cliente}`, 'PATCH', token, { telefono: '7000' }),
      { params: Promise.resolve({ id: String(cliente.id_cliente) }) }
    );
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/clientes/[id]/consentimiento', () => {
  it('OTORGAR sin version: 400', async () => {
    const cliente = await crearCliente('SinVersion');
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await consentimientoPATCH(
      reqBody(`http://x/api/clientes/${cliente.id_cliente}/consentimiento`, 'PATCH', token, {
        accion: 'OTORGAR',
      }),
      { params: Promise.resolve({ id: String(cliente.id_cliente) }) }
    );
    expect(res.status).toBe(400);
  });

  it('OTORGAR con version: 200 y queda vigente', async () => {
    const cliente = await crearCliente('Otorgar');
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await consentimientoPATCH(
      reqBody(`http://x/api/clientes/${cliente.id_cliente}/consentimiento`, 'PATCH', token, {
        accion: 'OTORGAR',
        version: 'v1.0',
      }),
      { params: Promise.resolve({ id: String(cliente.id_cliente) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.consentimiento_version).toBe('v1.0');
    expect(body.consentimiento_revocado_at).toBeNull();
  });

  it('REVOCAR sin consentimiento vigente: 409', async () => {
    const cliente = await crearCliente('SinVigente');
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await consentimientoPATCH(
      reqBody(`http://x/api/clientes/${cliente.id_cliente}/consentimiento`, 'PATCH', token, {
        accion: 'REVOCAR',
      }),
      { params: Promise.resolve({ id: String(cliente.id_cliente) }) }
    );
    expect(res.status).toBe(409);
  });

  it('OTORGAR y luego REVOCAR: 200 y queda revocado', async () => {
    const cliente = await crearCliente('Ciclo');
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    await consentimientoPATCH(
      reqBody(`http://x/api/clientes/${cliente.id_cliente}/consentimiento`, 'PATCH', token, {
        accion: 'OTORGAR',
        version: 'v1.0',
      }),
      { params: Promise.resolve({ id: String(cliente.id_cliente) }) }
    );

    const res = await consentimientoPATCH(
      reqBody(`http://x/api/clientes/${cliente.id_cliente}/consentimiento`, 'PATCH', token, {
        accion: 'REVOCAR',
      }),
      { params: Promise.resolve({ id: String(cliente.id_cliente) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.consentimiento_revocado_at).toBeTruthy();
    expect(body.consentimiento_at).toBeTruthy();
  });

  it('acción inválida: 400', async () => {
    const cliente = await crearCliente('AccionInvalida');
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await consentimientoPATCH(
      reqBody(`http://x/api/clientes/${cliente.id_cliente}/consentimiento`, 'PATCH', token, {
        accion: 'BORRAR',
      }),
      { params: Promise.resolve({ id: String(cliente.id_cliente) }) }
    );
    expect(res.status).toBe(400);
  });

  it('ENTRENADOR también puede otorgar/revocar consentimiento', async () => {
    const cliente = await crearCliente('Entrenador');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await consentimientoPATCH(
      reqBody(`http://x/api/clientes/${cliente.id_cliente}/consentimiento`, 'PATCH', token, {
        accion: 'OTORGAR',
        version: 'v1.0',
      }),
      { params: Promise.resolve({ id: String(cliente.id_cliente) }) }
    );
    expect(res.status).toBe(200);
  });
});
