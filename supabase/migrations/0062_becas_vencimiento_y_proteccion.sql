-- Becas con motivo y vencimiento. Hasta ahora beca_pct era indefinida y sin
-- explicación (41 matriculados becados, 27 al 100%), y nadie la revisaba.
-- beca_hasta: último día cubierto; las mensualidades de meses posteriores
-- se cobran completas.
alter table alumnos add column if not exists beca_motivo text;
alter table alumnos add column if not exists beca_hasta date;

-- SEGURIDAD: entrenador_update_alumnos deja al profesor editar cualquier
-- columna de sus alumnos, incluidas beca_pct y cuota_personalizada: podía
-- darle beca 100% a un jugador por la API. Precio y beca son decisión de
-- dirección: solo director/admin (o el service role) los cambian.
create or replace function alumnos_proteger_cobro()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and coalesce(auth_rol()::text, '') not in ('director', 'admin')
     and (new.beca_pct is distinct from old.beca_pct
          or new.cuota_personalizada is distinct from old.cuota_personalizada
          or new.beca_motivo is distinct from old.beca_motivo
          or new.beca_hasta is distinct from old.beca_hasta) then
    raise exception 'Solo dirección puede cambiar beca o cuota del alumno' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_alumnos_proteger_cobro on alumnos;
create trigger trg_alumnos_proteger_cobro
  before update on alumnos
  for each row execute function alumnos_proteger_cobro();
