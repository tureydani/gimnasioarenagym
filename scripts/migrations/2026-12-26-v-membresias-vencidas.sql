-- Vista de membresías vencidas: para cada cliente, su último registro de
-- membresía no anulado, cuando ese último registro ya venció (es decir,
-- el cliente no tiene una membresía vigente). Complementa a
-- v_membresias_vigentes para la pantalla de Inscripciones.
CREATE VIEW v_membresias_vencidas AS
SELECT r.id_registro, r.id_cliente, c.nombre, c.apellido, c.telefono,
       m.nombre AS plan, r.fecha_inicio, r.fecha_fin,
       (r.fecha_fin - hoy_bolivia()) AS dias_restantes,
       r.limite_asistencias,
       (SELECT count(*) FROM asistencias a WHERE a.id_registro = r.id_registro AND NOT a.anulado) AS asistencias_usadas
  FROM (
    SELECT DISTINCT ON (id_cliente) *
      FROM registro_membresias
     WHERE NOT anulado
     ORDER BY id_cliente, fecha_fin DESC
  ) r
  JOIN clientes c    ON c.id_cliente = r.id_cliente AND c.activo
  JOIN membresias m  ON m.id_membresia = r.id_membresia
 WHERE r.fecha_fin < hoy_bolivia();
