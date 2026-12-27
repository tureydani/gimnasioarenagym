import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { Conversacion } from '@/lib/db/models';
import { procesarMensaje } from '@/lib/gemini/atencionCliente/agent';
import { crearConversacionDePrueba, limpiarConversacionesDePrueba } from './helpers/conversacion';

// Estos tests cubren el modo real del agente (llamarGemini por REST a la
// API de Gemini), que la suite normal nunca ejerce porque corre siempre
// con NODE_ENV=test (ver agent.js: procesarMensaje usa el modo
// determinístico por palabras clave cuando NODE_ENV==='test'). Acá se
// fuerza el modo real con vi.stubEnv y se mockea fetch, igual que ya hace
// tests/telegram-client.test.ts con la API de Telegram.

function respuestaTexto(texto: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text: texto }] } }] }),
  };
}

function respuestaFunctionCall(name: string, args: Record<string, unknown> = {}) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ content: { parts: [{ functionCall: { name, args } }] } }],
    }),
  };
}

function respuestaError(status: number, cuerpo = 'detalle del error') {
  return { ok: false, status, text: async () => cuerpo };
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('GEMINI_API_KEY', 'clave-de-prueba');
  vi.stubEnv('GEMINI_MODEL', 'gemini-test');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

afterAll(async () => {
  await limpiarConversacionesDePrueba();
});

describe('agente de atencion al cliente (modo real, Gemini por REST)', () => {
  it('sin function call: devuelve el texto del modelo y no deriva', async () => {
    const fetchMock = vi.fn(async () => respuestaTexto('Hola! En que te ayudo?'));
    vi.stubGlobal('fetch', fetchMock);

    const conversacion = await crearConversacionDePrueba({ estado: 'IA_ACTIVA' });
    const resultado = await procesarMensaje({
      idConversacion: conversacion.get('id_conversacion') as number,
      historial: [],
      mensaje: 'hola',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(resultado).toEqual({ respuesta: 'Hola! En que te ayudo?', derivadoHumano: false });
  });

  it('con function call: ejecuta la herramienta, reenvia el resultado y responde con el texto final', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(respuestaFunctionCall('consultar_planes'))
      .mockResolvedValueOnce(respuestaTexto('Estos son nuestros planes...'));
    vi.stubGlobal('fetch', fetchMock);

    const conversacion = await crearConversacionDePrueba({ estado: 'IA_ACTIVA' });
    const resultado = await procesarMensaje({
      idConversacion: conversacion.get('id_conversacion') as number,
      historial: [],
      mensaje: 'cuales son sus planes?',
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(resultado).toEqual({ respuesta: 'Estos son nuestros planes...', derivadoHumano: false });

    // El segundo pedido a Gemini debe llevar el turno del modelo (functionCall)
    // y el functionResponse envuelto en un objeto, con role "user".
    const segundoBody = JSON.parse((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as string);
    const contents = segundoBody.contents as Array<{ role: string; parts: unknown[] }>;
    expect(contents.at(-2)).toEqual({ role: 'model', parts: [{ functionCall: { name: 'consultar_planes', args: {} } }] });
    expect(contents.at(-1).role).toBe('user');
    expect(contents.at(-1).parts[0]).toHaveProperty('functionResponse');
  });

  it('function call a derivar_humano marca derivadoHumano true y cambia el estado de la conversacion', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(respuestaFunctionCall('derivar_humano', { motivo: 'quiere hablar con alguien' }))
      .mockResolvedValueOnce(respuestaTexto('Listo, te conecto con el equipo.'));
    vi.stubGlobal('fetch', fetchMock);

    const conversacion = await crearConversacionDePrueba({ estado: 'IA_ACTIVA' });
    const idConversacion = conversacion.get('id_conversacion') as number;

    const resultado = await procesarMensaje({ idConversacion, historial: [], mensaje: 'quiero hablar con alguien' });

    expect(resultado.derivadoHumano).toBe(true);
    const actualizada = await Conversacion.findByPk(idConversacion);
    expect(actualizada!.get('estado')).toBe('PENDIENTE_RECEPCION');
  });

  it('reintenta ante un 503 y responde con el segundo intento', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(respuestaError(503, 'modelo sobrecargado'))
      .mockResolvedValueOnce(respuestaTexto('Listo, ya respondi.'));
    vi.stubGlobal('fetch', fetchMock);

    const conversacion = await crearConversacionDePrueba({ estado: 'IA_ACTIVA' });
    const promesa = procesarMensaje({
      idConversacion: conversacion.get('id_conversacion') as number,
      historial: [],
      mensaje: 'hola',
    });

    await vi.advanceTimersByTimeAsync(2000);
    const resultado = await promesa;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(resultado).toEqual({ respuesta: 'Listo, ya respondi.', derivadoHumano: false });
  });

  it('un error no reintentable (400) se propaga sin reintentar', async () => {
    const fetchMock = vi.fn(async () => respuestaError(400, 'solicitud invalida'));
    vi.stubGlobal('fetch', fetchMock);

    const conversacion = await crearConversacionDePrueba({ estado: 'IA_ACTIVA' });
    await expect(
      procesarMensaje({ idConversacion: conversacion.get('id_conversacion') as number, historial: [], mensaje: 'hola' })
    ).rejects.toThrow('Gemini respondió 400');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('si el modelo encadena function calls sin parar, al agotar los pasos deriva con el mensaje de respaldo', async () => {
    const fetchMock = vi.fn(async () => respuestaFunctionCall('consultar_planes'));
    vi.stubGlobal('fetch', fetchMock);

    const conversacion = await crearConversacionDePrueba({ estado: 'IA_ACTIVA' });
    const resultado = await procesarMensaje({
      idConversacion: conversacion.get('id_conversacion') as number,
      historial: [],
      mensaje: 'cuales son sus planes?',
    });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(resultado).toEqual({
      respuesta: 'Dejame conectarte con el equipo de recepcion para resolver esto mejor.',
      derivadoHumano: false,
    });
  });

  it('fusiona turnos consecutivos del mismo rol en el historial antes de mandarlos a Gemini', async () => {
    const fetchMock = vi.fn(async () => respuestaTexto('ok'));
    vi.stubGlobal('fetch', fetchMock);

    const conversacion = await crearConversacionDePrueba({ estado: 'IA_ACTIVA' });
    await procesarMensaje({
      idConversacion: conversacion.get('id_conversacion') as number,
      historial: [
        { emisor: 'CLIENTE', contenido: 'hola' },
        { emisor: 'CLIENTE', contenido: 'estas ahi?' },
      ],
      mensaje: 'buenas',
    });

    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    // Los dos mensajes del cliente mas el mensaje actual quedan en un solo
    // turno "user" (mismo rol seguido se fusiona), no en tres turnos.
    expect(body.contents).toHaveLength(1);
    expect(body.contents[0].role).toBe('user');
    expect(body.contents[0].parts[0].text).toBe('hola\nestas ahi?\nbuenas');
  });
});
