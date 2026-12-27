import { describe, it, expect, afterAll } from 'vitest';
import { GET as personalGET, POST as personalPOST } from '@/app/api/personal/route';
import { PATCH as personalPATCH } from '@/app/api/personal/[id]/route';
import { POST as loginPOST } from '@/app/api/personal/login/route';
import { Personal } from '@/lib/db/models';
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
  if (idsCreados.length) await Personal.destroy({ where: { id_personal: idsCreados } });
});

describe('GET /api/personal', () => {
  it('ADMIN ve la lista paginada', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await personalGET(reqGet('http://x/api/personal', token));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
  });

  it('RECEPCION no tiene permiso para ver personal', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await personalGET(reqGet('http://x/api/personal', token));
    expect(res.status).toBe(403);
  });

  it('sin token: 403', async () => {
    const res = await personalGET(reqGet('http://x/api/personal'));
    expect(res.status).toBe(403);
  });
});

describe('POST /api/personal', () => {
  it('ADMIN crea personal nuevo (201)', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const usuario = `test.personal.${Date.now()}`;
    const res = await personalPOST(
      reqBody('http://x/api/personal', 'POST', token, {
        nombre: 'Nuevo',
        apellido: 'Empleado',
        usuario,
        password: 'clave123',
        telefono: '70011122',
        roles: ['RECEPCION'],
      })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.usuario).toBe(usuario);
    expect(body.password_hash).toBeUndefined();
    idsCreados.push(body.id_personal);
  });

  it('rechaza con 400 si faltan campos obligatorios', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await personalPOST(
      reqBody('http://x/api/personal', 'POST', token, { nombre: 'Incompleto' })
    );
    expect(res.status).toBe(400);
  });

  it('rechaza con 409 un usuario duplicado', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const usuario = `test.personal.dup.${Date.now()}`;
    const primero = await personalPOST(
      reqBody('http://x/api/personal', 'POST', token, {
        nombre: 'Uno',
        apellido: 'Dup',
        usuario,
        password: 'clave123',
        roles: ['RECEPCION'],
      })
    );
    const { id_personal } = await primero.json();
    idsCreados.push(id_personal);

    const segundo = await personalPOST(
      reqBody('http://x/api/personal', 'POST', token, {
        nombre: 'Dos',
        apellido: 'Dup',
        usuario,
        password: 'otraClave',
        roles: ['ENTRENADOR'],
      })
    );
    expect(segundo.status).toBe(409);
  });

  it('RECEPCION no tiene permiso para crear personal', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await personalPOST(
      reqBody('http://x/api/personal', 'POST', token, {
        nombre: 'X',
        apellido: 'Y',
        usuario: `bloqueado.${Date.now()}`,
        password: 'clave123',
        roles: ['ADMIN'],
      })
    );
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/personal/[id]', () => {
  it('ADMIN edita nombre, roles y da de baja (activo=false)', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const creado = await personalPOST(
      reqBody('http://x/api/personal', 'POST', token, {
        nombre: 'Editar',
        apellido: 'Me',
        usuario: `test.editar.${Date.now()}`,
        password: 'clave123',
        roles: ['ENTRENADOR'],
      })
    );
    const { id_personal } = await creado.json();
    idsCreados.push(id_personal);

    const res = await personalPATCH(
      reqBody(`http://x/api/personal/${id_personal}`, 'PATCH', token, {
        nombre: 'Editado',
        roles: ['RECEPCION'],
        activo: false,
      }),
      { params: Promise.resolve({ id: String(id_personal) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.nombre).toBe('Editado');
    expect(body.roles).toEqual(['RECEPCION']);
    expect(body.activo).toBe(false);
  });

  it('404 si el id no existe', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await personalPATCH(
      reqBody('http://x/api/personal/999999', 'PATCH', token, { nombre: 'Nadie' }),
      { params: Promise.resolve({ id: '999999' }) }
    );
    expect(res.status).toBe(404);
  });

  it('ENTRENADOR no tiene permiso para editar personal', async () => {
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await personalPATCH(
      reqBody('http://x/api/personal/1', 'PATCH', token, { nombre: 'No' }),
      { params: Promise.resolve({ id: '1' }) }
    );
    expect(res.status).toBe(403);
  });
});

describe('POST /api/personal/login', () => {
  it('rechaza con 400 si falta usuario o password', async () => {
    const res = await loginPOST(
      new Request('http://x/api/personal/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ usuario: 'admin1' }),
      })
    );
    expect(res.status).toBe(400);
  });

  it('rechaza credenciales inválidas (401) y no filtra si el usuario existe', async () => {
    const res = await loginPOST(
      new Request('http://x/api/personal/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ usuario: 'admin1', password: 'clave-incorrecta' }),
      })
    );
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBeTruthy();
  });

  it('rechaza un usuario inexistente con el mismo 401 genérico', async () => {
    const res = await loginPOST(
      new Request('http://x/api/personal/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ usuario: `no-existe-${Date.now()}`, password: 'lo-que-sea' }),
      })
    );
    expect(res.status).toBe(401);
  });

  it('un usuario dado de baja (activo=false) no puede loguearse aunque la clave sea correcta', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const usuario = `test.baja.${Date.now()}`;
    const creado = await personalPOST(
      reqBody('http://x/api/personal', 'POST', token, {
        nombre: 'Baja',
        apellido: 'Logica',
        usuario,
        password: 'clave123',
        roles: ['RECEPCION'],
      })
    );
    const { id_personal } = await creado.json();
    idsCreados.push(id_personal);

    await personalPATCH(
      reqBody(`http://x/api/personal/${id_personal}`, 'PATCH', token, { activo: false }),
      { params: Promise.resolve({ id: String(id_personal) }) }
    );

    const res = await loginPOST(
      new Request('http://x/api/personal/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ usuario, password: 'clave123' }),
      })
    );
    expect(res.status).toBe(401);
  });
});
