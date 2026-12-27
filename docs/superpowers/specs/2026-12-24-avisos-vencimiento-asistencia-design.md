# Avisos de vencimiento, asistencia e inscripción

## Intención y por qué

La app cliente (`apkarenagym`) tiene una bandeja de "Avisos" (`notificaciones`)
funcional, pero de los 3 tipos definidos en el schema solo `RUTINA_ASIGNADA`
se genera realmente. El schema documenta que `VENCIMIENTO_PROXIMO` y
`MEMBRESIA_VENCIDA` las crea "el cron de vencimientos", pero ese cron nunca
se implementó: no hay ruta `api/cron`, ni `vercel.json` con cron configurado.
Resultado: el cliente nunca recibe aviso de que su membresía está por vencer
o ya venció. Tampoco hay aviso al registrar una asistencia (accesos
restantes) ni al darse de alta/renovar una membresía (confirmación).

## Objetivos

- El cliente recibe un aviso 3 días antes de que venza su membresía, y otro
  el día después de que venció, sin intervención manual (cron diario).
- El cliente recibe un aviso cuando le queda 1 acceso o alcanza el límite
  de su plan (solo planes con `limite_asistencias`; los ilimitados no
  generan aviso).
- El cliente recibe una confirmación cada vez que recepción le registra una
  membresía (alta o renovación).
- Ningún aviso se duplica si el proceso que lo genera se reintenta
  (idempotencia vía `clave_dedup`).

## No-objetivos

- No se agregan avisos por cada asistencia registrada (solo al llegar al
  límite).
- No se cambia el mecanismo de entrega (sigue siendo polling desde la app,
  vía `GET /cliente/notificaciones`); no se agregan push/sonido.
- No se toca `RUTINA_ASIGNADA`, que ya funciona.

## Restricciones del esquema actual

- `notificaciones.tipo` tiene un CHECK inline con 3 valores
  (`VENCIMIENTO_PROXIMO`, `MEMBRESIA_VENCIDA`, `RUTINA_ASIGNADA`); hay que
  ampliarlo con una migración antes de insertar los tipos nuevos.
- `v_membresias_vigentes` ya expone `dias_restantes`, `limite_asistencias`
  y `asistencias_usadas` por registro — no hace falta tocar la vista.
- `v_membresias_vigentes` filtra `fecha_fin >= hoy_bolivia()`, así que una
  membresía ya vencida no aparece ahí: el aviso `MEMBRESIA_VENCIDA` debe
  consultar `registro_membresias` directamente.
- `crearAsistencia()` (`src/lib/db/crearAsistencia.js`) es el único punto de
  entrada para registrar asistencias (lo usan tanto el registro manual como
  el QR) — el aviso de límite se agrega ahí una sola vez.
- `POST /api/registro-membresias` ya hace todo dentro de una transacción
  Sequelize; el aviso de inscripción se inserta dentro de esa misma
  transacción.

## Decisiones (confirmadas con el usuario)

1. **Umbral de vencimiento próximo:** 3 días antes (coincide con el ejemplo
   ya documentado en el schema, `VENC-3D-<id_registro>`).
2. **Aviso de asistencia:** solo cuando quedan pocos accesos (1 restante o
   límite alcanzado), solo para planes con `limite_asistencias` no nulo.
3. **Aviso de inscripción:** confirmación en cada alta/renovación de
   membresía.

## Diseño

### 1. Migración `scripts/migrations/2026-12-24-notificaciones-nuevos-tipos.sql`

Agrega `MEMBRESIA_REGISTRADA` y `ASISTENCIA_LIMITE` al CHECK de
`notificaciones.tipo` (el constraint se llama `notificaciones_tipo_check`,
nombre por defecto de Postgres para un CHECK inline sin nombre explícito).

### 2. Cron de vencimientos — `GET /api/cron/vencimientos`

Protegido comparando `Authorization: Bearer <token>` contra
`process.env.CRON_SECRET` (mismo patrón que
`src/app/api/telegram/webhook/route.js` usa con `TELEGRAM_WEBHOOK_SECRET`,
pero con header estándar `Authorization`, que es el que Vercel Cron Jobs
envía automáticamente cuando el proyecto tiene definida la variable
`CRON_SECRET`). Sin ese header correcto, responde 401 y no toca la BD.

Dentro de la ruta, dos pasadas, cada una idempotente vía `findOrCreate`
sobre `clave_dedup`:

- `v_membresias_vigentes` donde `dias_restantes = 3` → `VENCIMIENTO_PROXIMO`,
  `clave_dedup = 'VENC-3D-<id_registro>'`.
- `registro_membresias` donde `NOT anulado AND fecha_fin = hoy_bolivia() - 1`
  → `MEMBRESIA_VENCIDA`, `clave_dedup = 'VENCIDA-<id_registro>'` (incluye el
  nombre del plan vía el alias `membresia` ya definido en
  `models/index.js`).

Se registra en `vercel.json` con `"schedule": "0 10 * * *"` (10:00 UTC ≈
06:00 en Bolivia, antes de que abra el gimnasio).

### 3. Aviso de asistencia — `src/lib/db/crearAsistencia.js`

Después de crear la `Asistencia`, si `vigente.limite_asistencias` no es
nulo, calcula `restantes = vigente.limite_asistencias - (vigente.asistencias_usadas + 1)`
(el `+1` es la asistencia recién creada, no contada aún en
`asistencias_usadas`). Si `restantes` es `0` o `1`, inserta
`ASISTENCIA_LIMITE` con `clave_dedup = 'ASIST-LIM-<restantes>-<id_registro>'`.
Si `restantes > 1`, no inserta nada.

### 4. Aviso de inscripción — `src/app/api/registro-membresias/route.js`

Dentro de la transacción existente, después de crear `registro`, inserta
`MEMBRESIA_REGISTRADA` con `clave_dedup = 'INSCRIPCION-<id_registro>'`,
usando el nombre del plan (ya se tiene `id_membresia`; se consulta
`Membresia` dentro de la misma transacción) y `registro.fecha_fin` (ya
calculado por el trigger `fn_registro_membresia_snapshot`).

## Anti-objetivos

- Que el cron falle silenciosamente: cualquier error en una pasada no debe
  impedir la otra (se capturan por separado) y la ruta responde conteos
  (`{ proximos, vencidas }`) para poder verificar en logs de Vercel.
- Que un reintento de Vercel Cron duplique avisos: por eso todo pasa por
  `clave_dedup` + `findOrCreate`, nunca `create` directo.
