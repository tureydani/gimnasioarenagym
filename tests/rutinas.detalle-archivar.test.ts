import { describe, it, expect, afterAll } from 'vitest';
import { GET as rutinaGET, PATCH as rutinaPATCH } from '@/app/api/rutinas/[id]/route';
import { PATCH as archivarPATCH } from '@/app/api/rutinas/[id]/archivar/route';
import { Cliente, Notificacion } from '@/lib/db/models';
import { tokenPara } from './helpers/auth';
import { crearRutinaDePrueba, limpiarRutinaDePrueba } from './helpers/rutina';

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
const rutinasCreadas: number[] = [];

afterAll(async () => {
  for (const idRutina of rutinasCreadas) await limpiarRutinaDePrueba(idRutina);
  // asignarRutina() notifica al cliente al crear la rutina (RUTINA_ASIGNADA);
  // hay que limpiar esa notificación antes de poder borrar el cliente (FK).
  for (const c of clientesCreados) await Notificacion.destroy({ where: { id_cliente: c.id_cliente } });
  for (const c of clientesCreados) await c.destroy();
});

async function crearClienteDePrueba(sufijo: string) {
  const cliente = await Cliente.create({
    nombre: 'Rutina',
    apellido: sufijo,
    telefono: `7004${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`,
    fecha_nacimiento: '1990-01-01',
    registrado_por: ID_ADMIN,
  });
  clientesCreados.push(cliente);
  return cliente;
}

describe('GET /api/rutinas/[id]', () => {
  it('devuelve la rutina con cliente, entrenador y ejercicios (200)', async () => {
    const cliente = await crearClienteDePrueba('Detalle');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const { id_rutina } = await crearRutinaDePrueba(cliente.id_cliente, token);
    rutinasCreadas.push(id_rutina);

    const res = await rutinaGET(reqGet(`http://x/api/rutinas/${id_rutina}`, token), {
      params: Promise.resolve({ id: String(id_rutina) }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.cliente.nombre).toBe('Rutina');
    expect(body.ejercicios).toHaveLength(1);
    expect(body.ejercicios[0].maquina.nombre).toBeTruthy();
  });

  it('404 si el id no existe', async () => {
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await rutinaGET(reqGet('http://x/api/rutinas/999999', token), {
      params: Promise.resolve({ id: '999999' }),
    });
    expect(res.status).toBe(404);
  });

  it('RECEPCION no tiene permiso para ver rutinas', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await rutinaGET(reqGet('http://x/api/rutinas/1', token), {
      params: Promise.resolve({ id: '1' }),
    });
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/rutinas/[id]', () => {
  it('ADMIN edita nombre y objetivo', async () => {
    const cliente = await crearClienteDePrueba('Editar');
    const token = await tokenPara(['ADMIN'], ID_ADMIN);
    const { id_rutina } = await crearRutinaDePrueba(cliente.id_cliente, token);
    rutinasCreadas.push(id_rutina);

    const res = await rutinaPATCH(
      reqBody(`http://x/api/rutinas/${id_rutina}`, 'PATCH', token, { nombre: 'Plan editado', objetivo: 'Fuerza' }),
      { params: Promise.resolve({ id: String(id_rutina) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.nombre).toBe('Plan editado');
    expect(body.objetivo).toBe('Fuerza');
  });

  it('rechaza con 400 un nombre vacío', async () => {
    const cliente = await crearClienteDePrueba('NombreVacio');
    const token = await tokenPara(['ADMIN'], ID_ADMIN);
    const { id_rutina } = await crearRutinaDePrueba(cliente.id_cliente, token);
    rutinasCreadas.push(id_rutina);

    const res = await rutinaPATCH(
      reqBody(`http://x/api/rutinas/${id_rutina}`, 'PATCH', token, { nombre: '   ' }),
      { params: Promise.resolve({ id: String(id_rutina) }) }
    );
    expect(res.status).toBe(400);
  });

  it('404 si el id no existe', async () => {
    const token = await tokenPara(['ADMIN'], ID_ADMIN);
    const res = await rutinaPATCH(
      reqBody('http://x/api/rutinas/999999', 'PATCH', token, { nombre: 'Nadie' }),
      { params: Promise.resolve({ id: '999999' }) }
    );
    expect(res.status).toBe(404);
  });

  it('RECEPCION no tiene permiso para editar rutinas', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await rutinaPATCH(
      reqBody('http://x/api/rutinas/1', 'PATCH', token, { nombre: 'No' }),
      { params: Promise.resolve({ id: '1' }) }
    );
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/rutinas/[id]/archivar', () => {
  it('archiva una rutina ACTIVA y le pone fecha_fin (200)', async () => {
    const cliente = await crearClienteDePrueba('Archivar');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const { id_rutina } = await crearRutinaDePrueba(cliente.id_cliente, token);
    rutinasCreadas.push(id_rutina);

    const res = await archivarPATCH(
      reqBody(`http://x/api/rutinas/${id_rutina}/archivar`, 'PATCH', token, {}),
      { params: Promise.resolve({ id: String(id_rutina) }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.estado).toBe('ARCHIVADA');
    expect(body.fecha_fin).toBeTruthy();
  });

  it('archivar una rutina ya archivada da 404', async () => {
    const cliente = await crearClienteDePrueba('DobleArchivar');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const { id_rutina } = await crearRutinaDePrueba(cliente.id_cliente, token);
    rutinasCreadas.push(id_rutina);

    await archivarPATCH(reqBody(`http://x/api/rutinas/${id_rutina}/archivar`, 'PATCH', token, {}), {
      params: Promise.resolve({ id: String(id_rutina) }),
    });
    const segunda = await archivarPATCH(
      reqBody(`http://x/api/rutinas/${id_rutina}/archivar`, 'PATCH', token, {}),
      { params: Promise.resolve({ id: String(id_rutina) }) }
    );
    expect(segunda.status).toBe(404);
  });

  it('404 si el id no existe', async () => {
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await archivarPATCH(
      reqBody('http://x/api/rutinas/999999/archivar', 'PATCH', token, {}),
      { params: Promise.resolve({ id: '999999' }) }
    );
    expect(res.status).toBe(404);
  });

  it('RECEPCION no tiene permiso para archivar rutinas', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await archivarPATCH(
      reqBody('http://x/api/rutinas/1/archivar', 'PATCH', token, {}),
      { params: Promise.resolve({ id: '1' }) }
    );
    expect(res.status).toBe(403);
  });
});
