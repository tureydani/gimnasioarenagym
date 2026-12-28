-- Membresías "en cola": registros no anulados que todavía no empezaron
-- (fecha_inicio > hoy), típicamente porque el cliente renovó mientras su
-- plan anterior seguía vigente y la nueva arranca cuando esa termine.
-- Sin esta vista esas inscripciones no aparecían ni en vigentes (no
-- empezaron) ni en vencidas (no vencieron): quedaban invisibles en el
-- panel aunque ya estaban pagadas y registradas.
CREATE VIEW v_membresias_en_cola AS
SELECT r.id_registro, r.id_cliente, c.nombre, c.apellido, c.telefono,
       m.nombre AS plan, r.fecha_inicio, r.fecha_fin,
       (r.fecha_inicio - hoy_bolivia()) AS dias_restantes,
       r.limite_asistencias,
       0 AS asistencias_usadas
  FROM registro_membresias r
  JOIN clientes c    ON c.id_cliente = r.id_cliente AND c.activo
  JOIN membresias m  ON m.id_membresia = r.id_membresia
 WHERE NOT r.anulado AND r.fecha_inicio > hoy_bolivia();
