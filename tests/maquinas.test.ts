import { describe, it, expect, afterAll } from 'vitest';
import { GET as maquinasGET, POST as maquinasPOST } from '@/app/api/maquinas/route';
import { PATCH as maquinasPATCH } from '@/app/api/maquinas/[id]/route';
import { Maquina } from '@/lib/db/models';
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
  if (idsCreados.length) await Maquina.destroy({ where: { id_maquina: idsCreados } });
});

describe('GET /api/maquinas', () => {
  it('ENTRENADOR puede ver el catálogo', async () => {
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await maquinasGET(reqGet('http://x/api/maquinas', token));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
  });

  it('RECEPCION no tiene permiso para ver máquinas', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await maquinasGET(reqGet('http://x/api/maquinas', token));
    expect(res.status).toBe(403);
  });
});

describe('POST /api/maquinas', () => {
  it('ADMIN crea una máquina (201)', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const nombre = `Máquina de prueba ${Date.now()}`;
    const res = await maquinasPOST(
      reqBody('http://x/api/maquinas', 'POST', token, { nombre, grupo_muscular: 'Pecho' })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.nombre).toBe(nombre);
    expect(body.activo).toBe(true);
    expect(body.operativa).toBe(true);
    idsCreados.push(body.id_maquina);
  });

  it('rechaza con 400 si falta grupo_muscular', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await maquinasPOST(
      reqBody('http://x/api/maquinas', 'POST', token, { nombre: `Sin grupo ${Date.now()}` })
    );
    expect(res.status).toBe(400);
  });

  it('rechaza con 409 un nombre duplicado', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const nombre = `Máquina duplicada ${Date.now()}`;
    const primera = await maquinasPOST(
      reqBody('http://x/api/maquinas', 'POST', token, { nombre, grupo_muscular: 'Espalda' })
    );
    const { id_maquina } = await primera.json();
    idsCreados.push(id_maquina);

    const segunda = await maquinasPOST(
      reqBody('http://x/api/maquinas', 'POST', token, { nombre, grupo_muscular: 'Espalda' })
    );
    expect(segunda.status).toBe(409);
  });

  it('ENTRENADOR no tiene permiso para crear máquinas', async () => {
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await maquinasPOST(
      reqBody('http://x/api/maquinas', 'POST', token, { nombre: `Bloqueada ${Date.now()}`, grupo_muscular: 'Pierna' })
    );
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/maquinas/[id]', () => {
  it('ADMIN edita campos y da de baja (activo=false)', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const creada = await maquinasPOST(
      reqBody('http://x/api/maquinas', 'POST', token, {
        nombre: `Editar ${Date.now()}`,
        grupo_muscular: 'Pierna',
      })
    );
    const { id_maquina } = await creada.json();
    idsCreados.push(id_maquina);

    const res = await maquinasPATCH(
      reqBody(`http://x/api/maquinas/${id_maquina}`, 'PATCH', token, {
        descripcion: 'Actualizada',
        operativa: false,
        activo: false,
      }),
      { params: Promise.resolve({ id: String(id_maquina) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.descripcion).toBe('Actualizada');
    expect(body.operativa).toBe(false);
    expect(body.activo).toBe(false);
  });

  it('404 si el id no existe', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await maquinasPATCH(
      reqBody('http://x/api/maquinas/999999', 'PATCH', token, { nombre: 'Nadie' }),
      { params: Promise.resolve({ id: '999999' }) }
    );
    expect(res.status).toBe(404);
  });

  it('ENTRENADOR no tiene permiso para editar máquinas', async () => {
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await maquinasPATCH(
      reqBody('http://x/api/maquinas/1', 'PATCH', token, { nombre: 'No' }),
      { params: Promise.resolve({ id: '1' }) }
    );
    expect(res.status).toBe(403);
  });
});
