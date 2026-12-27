import { describe, it, expect, afterAll } from 'vitest';
import { GET as productosGET, POST as productosPOST } from '@/app/api/productos/route';
import { PATCH as productosPATCH } from '@/app/api/productos/[id]/route';
import { Producto } from '@/lib/db/models';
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
  if (idsCreados.length) await Producto.destroy({ where: { id_producto: idsCreados } });
});

describe('GET /api/productos', () => {
  it('RECEPCION puede ver el catálogo', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await productosGET(reqGet('http://x/api/productos', token));
    expect(res.status).toBe(200);
  });

  it('ENTRENADOR no tiene permiso para ver productos', async () => {
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await productosGET(reqGet('http://x/api/productos', token));
    expect(res.status).toBe(403);
  });
});

describe('POST /api/productos', () => {
  it('ADMIN crea un producto (201)', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const nombre = `Producto de prueba ${Date.now()}`;
    const res = await productosPOST(
      reqBody('http://x/api/productos', 'POST', token, { nombre, precio: 15, stock: 10 })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.nombre).toBe(nombre);
    idsCreados.push(body.id_producto);
  });

  it('rechaza con 400 un precio negativo', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await productosPOST(
      reqBody('http://x/api/productos', 'POST', token, { nombre: `Negativo ${Date.now()}`, precio: -5 })
    );
    expect(res.status).toBe(400);
  });

  it('rechaza con 400 si se manda precio_mayoreo sin cantidad_mayoreo', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await productosPOST(
      reqBody('http://x/api/productos', 'POST', token, {
        nombre: `Mayoreo incompleto ${Date.now()}`,
        precio: 20,
        precio_mayoreo: 15,
      })
    );
    expect(res.status).toBe(400);
  });

  it('rechaza con 400 si el precio de mayoreo no es menor al precio normal', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await productosPOST(
      reqBody('http://x/api/productos', 'POST', token, {
        nombre: `Mayoreo inválido ${Date.now()}`,
        precio: 20,
        precio_mayoreo: 25,
        cantidad_mayoreo: 3,
      })
    );
    expect(res.status).toBe(400);
  });

  it('acepta un mayoreo válido', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await productosPOST(
      reqBody('http://x/api/productos', 'POST', token, {
        nombre: `Mayoreo válido ${Date.now()}`,
        precio: 20,
        precio_mayoreo: 15,
        cantidad_mayoreo: 3,
      })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    idsCreados.push(body.id_producto);
  });

  it('rechaza con 409 un nombre duplicado', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const nombre = `Producto duplicado ${Date.now()}`;
    const primero = await productosPOST(
      reqBody('http://x/api/productos', 'POST', token, { nombre, precio: 10 })
    );
    const { id_producto } = await primero.json();
    idsCreados.push(id_producto);

    const segundo = await productosPOST(
      reqBody('http://x/api/productos', 'POST', token, { nombre, precio: 12 })
    );
    expect(segundo.status).toBe(409);
  });

  it('RECEPCION no tiene permiso para crear productos', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await productosPOST(
      reqBody('http://x/api/productos', 'POST', token, { nombre: `Bloqueado ${Date.now()}`, precio: 10 })
    );
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/productos/[id]', () => {
  it('ADMIN edita stock y da de baja (activo=false)', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const creado = await productosPOST(
      reqBody('http://x/api/productos', 'POST', token, { nombre: `Editar ${Date.now()}`, precio: 10, stock: 5 })
    );
    const { id_producto } = await creado.json();
    idsCreados.push(id_producto);

    const res = await productosPATCH(
      reqBody(`http://x/api/productos/${id_producto}`, 'PATCH', token, { stock: 20, activo: false }),
      { params: Promise.resolve({ id: String(id_producto) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.stock).toBe(20);
    expect(body.activo).toBe(false);
  });

  it('rechaza con 400 si el precio editado queda negativo', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const creado = await productosPOST(
      reqBody('http://x/api/productos', 'POST', token, { nombre: `Precio editar ${Date.now()}`, precio: 10 })
    );
    const { id_producto } = await creado.json();
    idsCreados.push(id_producto);

    const res = await productosPATCH(
      reqBody(`http://x/api/productos/${id_producto}`, 'PATCH', token, { precio: -1 }),
      { params: Promise.resolve({ id: String(id_producto) }) }
    );
    expect(res.status).toBe(400);
  });

  it('404 si el id no existe', async () => {
    const token = await tokenPara(['ADMIN'], 2);
    const res = await productosPATCH(
      reqBody('http://x/api/productos/999999', 'PATCH', token, { stock: 1 }),
      { params: Promise.resolve({ id: '999999' }) }
    );
    expect(res.status).toBe(404);
  });

  it('ENTRENADOR no tiene permiso para editar productos', async () => {
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await productosPATCH(
      reqBody('http://x/api/productos/1', 'PATCH', token, { stock: 1 }),
      { params: Promise.resolve({ id: '1' }) }
    );
    expect(res.status).toBe(403);
  });
});
