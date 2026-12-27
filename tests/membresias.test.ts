import { describe, it, expect, afterAll } from 'vitest';
import { GET as membresiasGET, POST as membresiasPOST } from '@/app/api/membresias/route';
import { PATCH as membresiasPATCH } from '@/app/api/membresias/[id]/route';
import { Membresia } from '@/lib/db/models';
import { tokenPara } from './helpers/auth';

const ID_RECEPCION = 3;
const ID_ENTRENADOR = 4;

function reqGet(url: string, token?: string) {
  return new Request(url, { headers: token ? { authorization: `Bearer ${token}` } : {} });
}

function reqBody(url: string, method: string, token: string, body: unknown) {
  return new Request(url, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const idsCreados: number[] = [];

afterAll(async () => {
  if (idsCreados.length) await Membresia.destroy({ where: { id_membresia: idsCreados } });
});

describe('GET /api/membresias', () => {
  it('RECEPCION puede ver los planes', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await membresiasGET(reqGet('http://x/api/membresias', token));
    expect(res.status).toBe(200);
  });

  it('ENTRENADOR no tiene permiso para ver membresías', async () => {
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await membresiasGET(reqGet('http://x/api/membresias', token));
    expect(res.status).toBe(403);
  });
});

describe('POST /api/membresias', () => {
  it('ADMIN crea un plan (201)', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const nombre = `Plan de prueba ${Date.now()}`;
    const res = await membresiasPOST(
      reqBody('http://x/api/membresias', 'POST', token, {
        nombre,
        descripcion: 'Plan mensual',
        duracion_dias: 30,
        precio: 150,
        limite_asistencias: 20,
      })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.nombre).toBe(nombre);
    idsCreados.push(body.id_membresia);
  });

  it('rechaza con 400 si falta precio o duracion_dias', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await membresiasPOST(
      reqBody('http://x/api/membresias', 'POST', token, { nombre: `Incompleto ${Date.now()}` })
    );
    expect(res.status).toBe(400);
  });

  it('rechaza con 409 un nombre de plan duplicado', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const nombre = `Plan duplicado ${Date.now()}`;
    const primero = await membresiasPOST(
      reqBody('http://x/api/membresias', 'POST', token, { nombre, duracion_dias: 30, precio: 100 })
    );
    const { id_membresia } = await primero.json();
    idsCreados.push(id_membresia);

    const segundo = await membresiasPOST(
      reqBody('http://x/api/membresias', 'POST', token, { nombre, duracion_dias: 60, precio: 200 })
    );
    expect(segundo.status).toBe(409);
  });

  it('RECEPCION no tiene permiso para crear planes', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await membresiasPOST(
      reqBody('http://x/api/membresias', 'POST', token, {
        nombre: `Bloqueado ${Date.now()}`,
        duracion_dias: 30,
        precio: 100,
      })
    );
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/membresias/[id]', () => {
  it('ADMIN edita precio y da de baja (activo=false)', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const creado = await membresiasPOST(
      reqBody('http://x/api/membresias', 'POST', token, {
        nombre: `Editar ${Date.now()}`,
        duracion_dias: 30,
        precio: 100,
      })
    );
    const { id_membresia } = await creado.json();
    idsCreados.push(id_membresia);

    const res = await membresiasPATCH(
      reqBody(`http://x/api/membresias/${id_membresia}`, 'PATCH', token, { precio: 120, activo: false }),
      { params: Promise.resolve({ id: String(id_membresia) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Number(body.precio)).toBe(120);
    expect(body.activo).toBe(false);
  });

  it('404 si el id no existe', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await membresiasPATCH(
      reqBody('http://x/api/membresias/999999', 'PATCH', token, { precio: 10 }),
      { params: Promise.resolve({ id: '999999' }) }
    );
    expect(res.status).toBe(404);
  });

  it('RECEPCION no tiene permiso para editar planes', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await membresiasPATCH(
      reqBody('http://x/api/membresias/1', 'PATCH', token, { precio: 10 }),
      { params: Promise.resolve({ id: '1' }) }
    );
    expect(res.status).toBe(403);
  });
});
