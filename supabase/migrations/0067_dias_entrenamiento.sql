-- Días de entrenamiento configurables (hoy martes y jueves, según dirección
-- 2026-12-10). Un partido cuenta como asistencia solo si cae en uno de estos
-- días (ISO: 1=lunes ... 7=domingo, hora Chile).

create table configuracion_asistencia (
  id smallint primary key default 1 check (id = 1),
  dias_entrenamiento smallint[] not null default '{2,4}'
    check (dias_entrenamiento <@ '{1,2,3,4,5,6,7}'::smallint[]),
  updated_at timestamptz not null default now()
);
insert into configuracion_asistencia (id) values (1);
alter table configuracion_asistencia enable row level security;
create policy read_config_asistencia on configuracion_asistencia for select to authenticated using (true);
create policy staff_update_config_asistencia on configuracion_asistencia for update
  using (auth_rol() in ('director','admin')) with check (auth_rol() in ('director','admin'));

create or replace function dias_entrenamiento() returns smallint[]
language sql stable security definer set search_path = public as $$
  select dias_entrenamiento from configuracion_asistencia where id = 1
$$;

create or replace view sesiones_asistencia with (security_invoker = true) as
  select s.id, s.categoria_id, s.fecha, s.temporada_id,
         'entrenamiento'::text as origen, null::text as detalle
  from sesiones_entrenamiento s
  union all
  select p.id, p.categoria_id, (p.fecha_hora at time zone 'America/Santiago')::date, p.temporada_id,
         'partido', 'vs ' || p.rival
  from partidos p
  where p.estado = 'completado'
    and extract(isodow from (p.fecha_hora at time zone 'America/Santiago'))::smallint = any (dias_entrenamiento());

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
    and extract(isodow from (p.fecha_hora at time zone 'America/Santiago'))::smallint = any (dias_entrenamiento())
    and (auth_rol() is distinct from 'apoderado' or cj.alumno_id in (
      select aa.alumno_id from apoderado_alumno aa join apoderados a on a.id = aa.apoderado_id
      where a.profile_id = auth.uid()));
