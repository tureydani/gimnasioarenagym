import { describe, it, expect, afterAll } from 'vitest';
import { GET as metasGET, POST as metasPOST } from '@/app/api/metas/route';
import { PATCH as metaPATCH } from '@/app/api/metas/[id]/route';
import { Cliente, Meta } from '@/lib/db/models';
import { tokenPara } from './helpers/auth';

const ID_ADMIN = 2;
const ID_RECEPCION = 3;
const ID_ENTRENADOR = 4;

function reqGet(url: string, token: string) {
  return new Request(url, { headers: { authorization: `Bearer ${token}` } });
}

function reqBody(url: string, method: string, token: string, body: unknown) {
  return new Request(url, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const clientesCreados: Cliente[] = [];
const metasCreadas: number[] = [];

afterAll(async () => {
  if (metasCreadas.length) await Meta.destroy({ where: { id_meta: metasCreadas } });
  for (const c of clientesCreados) await c.destroy();
});

async function crearClienteDePrueba(sufijo: string) {
  const cliente = await Cliente.create({
    nombre: 'Meta',
    apellido: sufijo,
    telefono: `7005${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`,
    fecha_nacimiento: '1990-01-01',
    registrado_por: ID_ADMIN,
  });
  clientesCreados.push(cliente);
  return cliente;
}

describe('GET /api/metas', () => {
  it('ENTRENADOR ve el listado', async () => {
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await metasGET(reqGet('http://x/api/metas', token));
    expect(res.status).toBe(200);
  });

  it('RECEPCION no tiene permiso para ver metas', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await metasGET(reqGet('http://x/api/metas', token));
    expect(res.status).toBe(403);
  });
});

describe('POST /api/metas', () => {
  it('ENTRENADOR crea una meta (201), con valor_actual = valor_inicial', async () => {
    const cliente = await crearClienteDePrueba('Crear');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await metasPOST(
      reqBody('http://x/api/metas', 'POST', token, {
        id_cliente: cliente.id_cliente,
        tipo_medida: 'PESO',
        valor_inicial: 80,
        valor_objetivo: 70,
      })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(Number(body.valor_actual)).toBe(80);
    expect(body.estado).toBe('ACTIVA');
    metasCreadas.push(body.id_meta);
  });

  it('rechaza con 400 un tipo_medida inválido', async () => {
    const cliente = await crearClienteDePrueba('TipoInvalido');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await metasPOST(
      reqBody('http://x/api/metas', 'POST', token, {
        id_cliente: cliente.id_cliente,
        tipo_medida: 'ALTURA',
        valor_inicial: 80,
        valor_objetivo: 70,
      })
    );
    expect(res.status).toBe(400);
  });

  it('rechaza con 400 si valor_inicial es igual a valor_objetivo', async () => {
    const cliente = await crearClienteDePrueba('Iguales');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await metasPOST(
      reqBody('http://x/api/metas', 'POST', token, {
        id_cliente: cliente.id_cliente,
        tipo_medida: 'CINTURA',
        valor_inicial: 80,
        valor_objetivo: 80,
      })
    );
    expect(res.status).toBe(400);
  });

  it('rechaza con 400 un valor <= 0', async () => {
    const cliente = await crearClienteDePrueba('Cero');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await metasPOST(
      reqBody('http://x/api/metas', 'POST', token, {
        id_cliente: cliente.id_cliente,
        tipo_medida: 'CINTURA',
        valor_inicial: 0,
        valor_objetivo: 80,
      })
    );
    expect(res.status).toBe(400);
  });

  it('rechaza con 409 una segunda meta activa para la misma medida del mismo cliente', async () => {
    const cliente = await crearClienteDePrueba('Duplicada');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const primera = await metasPOST(
      reqBody('http://x/api/metas', 'POST', token, {
        id_cliente: cliente.id_cliente,
        tipo_medida: 'BRAZO',
        valor_inicial: 30,
        valor_objetivo: 35,
      })
    );
    const { id_meta } = await primera.json();
    metasCreadas.push(id_meta);

    const segunda = await metasPOST(
      reqBody('http://x/api/metas', 'POST', token, {
        id_cliente: cliente.id_cliente,
        tipo_medida: 'BRAZO',
        valor_inicial: 31,
        valor_objetivo: 36,
      })
    );
    expect(segunda.status).toBe(409);
  });

  it('RECEPCION no tiene permiso para crear metas', async () => {
    const cliente = await crearClienteDePrueba('Bloqueado');
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await metasPOST(
      reqBody('http://x/api/metas', 'POST', token, {
        id_cliente: cliente.id_cliente,
        tipo_medida: 'PESO',
        valor_inicial: 80,
        valor_objetivo: 70,
      })
    );
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/metas/[id]', () => {
  it('ENTRENADOR actualiza el avance (valor_actual)', async () => {
    const cliente = await crearClienteDePrueba('Avance');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const creada = await metasPOST(
      reqBody('http://x/api/metas', 'POST', token, {
        id_cliente: cliente.id_cliente,
        tipo_medida: 'MUSLO',
        valor_inicial: 60,
        valor_objetivo: 55,
      })
    );
    const { id_meta } = await creada.json();
    metasCreadas.push(id_meta);

    const res = await metaPATCH(
      reqBody(`http://x/api/metas/${id_meta}`, 'PATCH', token, { valor_actual: 58 }),
      { params: Promise.resolve({ id: String(id_meta) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Number(body.valor_actual)).toBe(58);
  });

  it('marca la meta como CUMPLIDA cambiando el estado', async () => {
    const cliente = await crearClienteDePrueba('Cumplida');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const creada = await metasPOST(
      reqBody('http://x/api/metas', 'POST', token, {
        id_cliente: cliente.id_cliente,
        tipo_medida: 'PECHO',
        valor_inicial: 90,
        valor_objetivo: 95,
      })
    );
    const { id_meta } = await creada.json();
    metasCreadas.push(id_meta);

    const res = await metaPATCH(
      reqBody(`http://x/api/metas/${id_meta}`, 'PATCH', token, { estado: 'CUMPLIDA', valor_actual: 95 }),
      { params: Promise.resolve({ id: String(id_meta) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.estado).toBe('CUMPLIDA');
  });

  it('rechaza con 400 un estado inválido', async () => {
    const cliente = await crearClienteDePrueba('EstadoInvalido');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const creada = await metasPOST(
      reqBody('http://x/api/metas', 'POST', token, {
        id_cliente: cliente.id_cliente,
        tipo_medida: 'CADERA',
        valor_inicial: 100,
        valor_objetivo: 95,
      })
    );
    const { id_meta } = await creada.json();
    metasCreadas.push(id_meta);

    const res = await metaPATCH(
      reqBody(`http://x/api/metas/${id_meta}`, 'PATCH', token, { estado: 'PAUSADA' }),
      { params: Promise.resolve({ id: String(id_meta) }) }
    );
    expect(res.status).toBe(400);
  });

  it('404 si el id no existe', async () => {
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await metaPATCH(
      reqBody('http://x/api/metas/999999', 'PATCH', token, { valor_actual: 10 }),
      { params: Promise.resolve({ id: '999999' }) }
    );
    expect(res.status).toBe(404);
  });

  it('RECEPCION no tiene permiso para editar metas', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await metaPATCH(
      reqBody('http://x/api/metas/1', 'PATCH', token, { valor_actual: 10 }),
      { params: Promise.resolve({ id: '1' }) }
    );
    expect(res.status).toBe(403);
  });
});
