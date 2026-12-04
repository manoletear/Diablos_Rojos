-- SEGURIDAD: apoderado_confirma_su_convocatoria (0051) valida que la fila
-- final sea de su hijo y de un partido futuro, pero no qué columnas cambia:
-- un apoderado podía mover la fila de su hijo a OTRA convocatoria futura
-- (cambiando convocatoria_id) y así auto-convocarlo a un partido al que el
-- entrenador no lo citó. El apoderado solo responde: estado, motivo y quién/
-- cuándo confirmó.
create or replace function convocatoria_apoderado_solo_responde()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth_rol() = 'apoderado'::user_role then
    if new.convocatoria_id is distinct from old.convocatoria_id
       or new.alumno_id is distinct from old.alumno_id
       or new.rechazada is distinct from old.rechazada then
      raise exception 'El apoderado solo puede confirmar o rechazar la citación'
        using errcode = '42501';
    end if;
    new.confirmado_por := auth.uid();
    new.confirmado_en := now();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_convocatoria_apoderado_solo_responde on convocatoria_jugadores;
create trigger trg_convocatoria_apoderado_solo_responde
  before update on convocatoria_jugadores
  for each row execute function convocatoria_apoderado_solo_responde();
