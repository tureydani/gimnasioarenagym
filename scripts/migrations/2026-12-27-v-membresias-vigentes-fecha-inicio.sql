-- v_membresias_vigentes consideraba vigente cualquier registro no anulado
-- con fecha_fin >= hoy, sin mirar fecha_inicio: una membresía agendada para
-- empezar en el futuro (p. ej. una renovación registrada mientras el plan
-- anterior seguía activo) aparecía como vigente de inmediato en asistencias,
-- el perfil del cliente y la app.
CREATE OR REPLACE VIEW v_membresias_vigentes AS
SELECT r.id_registro, r.id_cliente, c.nombre, c.apellido, c.telefono,
       m.nombre AS plan, r.fecha_inicio, r.fecha_fin,
       (r.fecha_fin - hoy_bolivia()) AS dias_restantes,
       r.limite_asistencias,
       (SELECT count(*) FROM asistencias a WHERE a.id_registro = r.id_registro AND NOT a.anulado) AS asistencias_usadas
  FROM registro_membresias r
  JOIN clientes c    ON c.id_cliente = r.id_cliente AND c.activo
  JOIN membresias m  ON m.id_membresia = r.id_membresia
 WHERE NOT r.anulado AND r.fecha_inicio <= hoy_bolivia() AND r.fecha_fin >= hoy_bolivia();
