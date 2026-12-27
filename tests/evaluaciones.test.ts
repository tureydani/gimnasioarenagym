import { describe, it, expect, afterAll } from 'vitest';
import { GET as evaluacionesGET, POST as evaluacionesPOST } from '@/app/api/evaluaciones/route';
import { Cliente, Evaluacion } from '@/lib/db/models';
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
const evaluacionesCreadas: number[] = [];

afterAll(async () => {
  if (evaluacionesCreadas.length) await Evaluacion.destroy({ where: { id_evaluacion: evaluacionesCreadas } });
  for (const c of clientesCreados) await c.destroy();
});

async function crearClienteConConsentimiento(sufijo: string) {
  const cliente = await Cliente.create({
    nombre: 'Evaluacion',
    apellido: sufijo,
    telefono: `7006${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`,
    fecha_nacimiento: '1990-01-01',
    registrado_por: ID_ADMIN,
    consentimiento_at: new Date(),
    consentimiento_version: '1.0',
  });
  clientesCreados.push(cliente);
  return cliente;
}

describe('GET /api/evaluaciones', () => {
  it('ENTRENADOR ve el listado', async () => {
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await evaluacionesGET(reqGet('http://x/api/evaluaciones', token));
    expect(res.status).toBe(200);
  });

  it('RECEPCION no tiene permiso para ver evaluaciones', async () => {
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await evaluacionesGET(reqGet('http://x/api/evaluaciones', token));
    expect(res.status).toBe(403);
  });
});

describe('POST /api/evaluaciones', () => {
  it('ENTRENADOR crea una evaluación con al menos una medida (201)', async () => {
    const cliente = await crearClienteConConsentimiento('Crear');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await evaluacionesPOST(
      reqBody('http://x/api/evaluaciones', 'POST', token, {
        id_cliente: cliente.id_cliente,
        peso_kg: 75.5,
        enfoque: 'HIPERTROFIA',
        dias_disponibles: 4,
        minutos_por_sesion: 60,
      })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(Number(body.peso_kg)).toBe(75.5);
    evaluacionesCreadas.push(body.id_evaluacion);
  });

  it('rechaza con 400 si no se manda ninguna medida', async () => {
    const cliente = await crearClienteConConsentimiento('SinMedidas');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await evaluacionesPOST(
      reqBody('http://x/api/evaluaciones', 'POST', token, { id_cliente: cliente.id_cliente })
    );
    expect(res.status).toBe(400);
  });

  it('rechaza con 400 un enfoque inválido', async () => {
    const cliente = await crearClienteConConsentimiento('EnfoqueInvalido');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await evaluacionesPOST(
      reqBody('http://x/api/evaluaciones', 'POST', token, {
        id_cliente: cliente.id_cliente,
        peso_kg: 70,
        enfoque: 'ESTETICA',
      })
    );
    expect(res.status).toBe(400);
  });

  it('rechaza con 400 dias_disponibles fuera de 1-7', async () => {
    const cliente = await crearClienteConConsentimiento('DiasInvalidos');
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await evaluacionesPOST(
      reqBody('http://x/api/evaluaciones', 'POST', token, {
        id_cliente: cliente.id_cliente,
        peso_kg: 70,
        dias_disponibles: 8,
      })
    );
    expect(res.status).toBe(400);
  });

  it('rechaza con 422 si el cliente no tiene consentimiento vigente (trigger de la BD)', async () => {
    const sinConsentimiento = await Cliente.create({
      nombre: 'Sin',
      apellido: 'Consentimiento',
      telefono: `7006${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`,
      fecha_nacimiento: '1990-01-01',
      registrado_por: ID_ADMIN,
    });
    clientesCreados.push(sinConsentimiento);
    const token = await tokenPara(['ENTRENADOR'], ID_ENTRENADOR);
    const res = await evaluacionesPOST(
      reqBody('http://x/api/evaluaciones', 'POST', token, {
        id_cliente: sinConsentimiento.id_cliente,
        peso_kg: 70,
      })
    );
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toContain('consentimiento informado vigente');
  });

  it('RECEPCION no tiene permiso para crear evaluaciones', async () => {
    const cliente = await crearClienteConConsentimiento('Bloqueado');
    const token = await tokenPara(['RECEPCION'], ID_RECEPCION);
    const res = await evaluacionesPOST(
      reqBody('http://x/api/evaluaciones', 'POST', token, { id_cliente: cliente.id_cliente, peso_kg: 70 })
    );
    expect(res.status).toBe(403);
  });
});
