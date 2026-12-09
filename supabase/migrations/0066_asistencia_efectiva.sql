-- Asistencia efectiva = entrenamientos (pasar lista) + partidos jugados en
-- horario de entrenamiento. Regla de la dirección (2026-12-09): un partido
-- cuenta como asistencia solo si cae de lunes a viernes (hora Chile); los de
-- fin de semana no. Dentro de esos partidos:
--   convocado y confirmado -> presente
--   convocado y rechazó    -> justificada (el apoderado avisó; corta la racha
--                             de ausencias igual que en entrenamientos)
-- Los no convocados no suman ni restan.
-- security_invoker: cada rol ve solo lo que ya ve por RLS en las tablas base.

create or replace view sesiones_asistencia with (security_invoker = true) as
  select s.id, s.categoria_id, s.fecha, s.temporada_id,
         'entrenamiento'::text as origen, null::text as detalle
  from sesiones_entrenamiento s
  union all
  select p.id, p.categoria_id, (p.fecha_hora at time zone 'America/Santiago')::date, p.temporada_id,
         'partido', 'vs ' || p.rival
  from partidos p
  where p.estado = 'completado'
    and extract(isodow from (p.fecha_hora at time zone 'America/Santiago')) between 1 and 5;

create or replace view asistencia_efectiva with (security_invoker = true) as
  select r.alumno_id, r.sesion_id, r.estado::text as estado,
         s.fecha, s.categoria_id, s.temporada_id, 'entrenamiento'::text as origen, null::text as detalle
  from registros_asistencia r
  join sesiones_entrenamiento s on s.id = r.sesion_id
  union all
  select cj.alumno_id, p.id,
         case when cj.rechazada then 'justificada' else 'presente' end,
         (p.fecha_hora at time zone 'America/Santiago')::date, p.categoria_id, p.temporada_id,
         'partido', 'vs ' || p.rival
  from convocatoria_jugadores cj
  join convocatorias c on c.id = cj.convocatoria_id
  join partidos p on p.id = c.partido_id
  where p.estado = 'completado'
    and extract(isodow from (p.fecha_hora at time zone 'America/Santiago')) between 1 and 5
    -- El apoderado ve el plantel convocado (policy apoderado_read_plantel_
    -- convocatoria), pero la asistencia es dato de cada niño: solo sus hijos.
    and (auth_rol() is distinct from 'apoderado' or cj.alumno_id in (
      select aa.alumno_id from apoderado_alumno aa join apoderados a on a.id = aa.apoderado_id
      where a.profile_id = auth.uid()));

revoke all on sesiones_asistencia, asistencia_efectiva from anon;
grant select on sesiones_asistencia, asistencia_efectiva to authenticated;
