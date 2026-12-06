-- Partidos en vivo (hallazgo #8 del diagnóstico de María José).
--
-- eventos_partido existía (0003/0018) pero nada lo usaba: el marcador en vivo
-- se sumaba con botones sin autor (read-then-write, se podían perder goles si
-- llegaban dos a la vez) y las estadísticas por jugador se tipeaban a mano.
-- Ahora cada gol/tarjeta/cambio es un evento con jugador y minuto, y el
-- marcador y las estadísticas se derivan de los eventos en una sola
-- transacción.
alter table eventos_partido add column if not exists periodo smallint check (periodo in (1, 2));
-- gol: quien asistió · cambio: quien sale (alumno_id = quien entra)
alter table eventos_partido add column if not exists alumno_relacionado_id uuid references alumnos(id) on delete set null;
alter table eventos_partido add column if not exists nota text;
alter table eventos_partido add column if not exists registrado_por uuid references profiles(id) on delete set null default auth.uid();
alter table eventos_partido drop constraint if exists eventos_partido_jugador_requerido;
alter table eventos_partido add constraint eventos_partido_jugador_requerido
  check (tipo = 'gol_rival' or alumno_id is not null);
alter table eventos_partido drop constraint if exists eventos_partido_minuto_valido;
alter table eventos_partido add constraint eventos_partido_minuto_valido
  check (minuto is null or minuto between 0 and 200);

-- Estadísticas del partido desde los eventos activos. Crea la fila de
-- minutaje de cualquier jugador que aparezca en un evento.
create or replace function recalcular_stats_partido(p_partido_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  insert into minutajes_partido (partido_id, alumno_id)
  select distinct p_partido_id, x.alumno_id
  from (
    select alumno_id from eventos_partido where partido_id = p_partido_id and not eliminado and alumno_id is not null
    union
    select alumno_relacionado_id from eventos_partido where partido_id = p_partido_id and not eliminado and alumno_relacionado_id is not null
  ) x
  on conflict (partido_id, alumno_id) do nothing;

  update minutajes_partido m set
    goles = (select count(*) from eventos_partido e where e.partido_id = p_partido_id and not e.eliminado and e.tipo = 'gol' and e.alumno_id = m.alumno_id),
    asistencias = (select count(*) from eventos_partido e where e.partido_id = p_partido_id and not e.eliminado and e.tipo = 'gol' and e.alumno_relacionado_id = m.alumno_id),
    amarillas = (select count(*) from eventos_partido e where e.partido_id = p_partido_id and not e.eliminado and e.tipo = 'amarilla' and e.alumno_id = m.alumno_id),
    rojas = (select count(*) from eventos_partido e where e.partido_id = p_partido_id and not e.eliminado and e.tipo = 'roja' and e.alumno_id = m.alumno_id),
    updated_at = now()
  where m.partido_id = p_partido_id;
end;
$$;

-- security invoker: corre con los permisos de quien llama, así que RLS sigue
-- mandando (director/admin, o el profesor de esa categoría). Un apoderado no
-- puede registrar nada.
create or replace function registrar_evento_partido(
  p_partido_id uuid,
  p_tipo tipo_evento_partido,
  p_minuto int,
  p_periodo smallint,
  p_alumno_id uuid,
  p_relacionado_id uuid,
  p_nota text
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into eventos_partido (partido_id, tipo, minuto, periodo, alumno_id, alumno_relacionado_id, nota)
  values (p_partido_id, p_tipo, p_minuto, p_periodo, p_alumno_id, p_relacionado_id, nullif(trim(p_nota), ''))
  returning id into v_id;

  -- resultado_local = goles de la academia (siempre), resultado_rival = del rival.
  if p_tipo = 'gol' then
    update partidos set resultado_local = coalesce(resultado_local, 0) + 1 where id = p_partido_id;
  elsif p_tipo = 'gol_rival' then
    update partidos set resultado_rival = coalesce(resultado_rival, 0) + 1 where id = p_partido_id;
  end if;

  perform recalcular_stats_partido(p_partido_id);
  return v_id;
end;
$$;

create or replace function anular_evento_partido(p_evento_id uuid, p_motivo text)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tipo tipo_evento_partido;
  v_partido uuid;
begin
  update eventos_partido
  set eliminado = true, eliminado_por = auth.uid(), eliminado_en = now(), motivo_eliminacion = nullif(trim(p_motivo), '')
  where id = p_evento_id and not eliminado
  returning tipo, partido_id into v_tipo, v_partido;
  if not found then
    raise exception 'Evento no encontrado o ya anulado' using errcode = 'P0002';
  end if;

  if v_tipo = 'gol' then
    update partidos set resultado_local = greatest(coalesce(resultado_local, 0) - 1, 0) where id = v_partido;
  elsif v_tipo = 'gol_rival' then
    update partidos set resultado_rival = greatest(coalesce(resultado_rival, 0) - 1, 0) where id = v_partido;
  end if;

  perform recalcular_stats_partido(v_partido);
end;
$$;

revoke execute on function recalcular_stats_partido(uuid) from public, anon;
revoke execute on function registrar_evento_partido(uuid, tipo_evento_partido, int, smallint, uuid, uuid, text) from public, anon;
revoke execute on function anular_evento_partido(uuid, text) from public, anon;
grant execute on function recalcular_stats_partido(uuid) to authenticated;
grant execute on function registrar_evento_partido(uuid, tipo_evento_partido, int, smallint, uuid, uuid, text) to authenticated;
grant execute on function anular_evento_partido(uuid, text) to authenticated;
