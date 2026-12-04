-- Evaluaciones de cancha (pedido de María José): lo que el profesor ve en
-- cancha y lo que el alumno debe mejorar. Distinto de mediciones físicas.
-- Diseño acordado: solo texto, visible al apoderado de inmediato (sin paso de
-- aprobación); el profesor evalúa solo alumnos de sus categorías.
create table if not exists evaluaciones_cancha (
  id uuid primary key default gen_random_uuid(),
  alumno_id uuid not null references alumnos(id) on delete cascade,
  autor_id uuid references profiles(id) on delete set null default auth.uid(),
  -- Desnormalizado: el apoderado no puede leer profiles ajenos (RLS), y
  -- tiene que ver quién lo evaluó.
  autor_nombre text,
  fecha date not null default current_date,
  observaciones text not null check (length(trim(observaciones)) > 0),
  fortalezas text,
  areas_mejora text,
  created_at timestamptz not null default now()
);
create index if not exists idx_evaluaciones_cancha_alumno on evaluaciones_cancha(alumno_id, fecha desc);

alter table evaluaciones_cancha enable row level security;

drop policy if exists staff_all_evaluaciones_cancha on evaluaciones_cancha;
create policy staff_all_evaluaciones_cancha on evaluaciones_cancha for all
  using (auth_rol() = any (array['director'::user_role, 'admin'::user_role]))
  with check (auth_rol() = any (array['director'::user_role, 'admin'::user_role]));

drop policy if exists entrenador_read_evaluaciones_cancha on evaluaciones_cancha;
create policy entrenador_read_evaluaciones_cancha on evaluaciones_cancha for select
  using (
    auth_rol() = 'entrenador'::user_role
    and alumno_id in (
      select al.id from alumnos al
      join entrenador_categorias ec on ec.categoria_id = al.categoria_id
      join entrenadores e on e.id = ec.entrenador_id
      where e.profile_id = auth.uid()
    )
  );

drop policy if exists entrenador_insert_evaluaciones_cancha on evaluaciones_cancha;
create policy entrenador_insert_evaluaciones_cancha on evaluaciones_cancha for insert
  with check (
    auth_rol() = 'entrenador'::user_role
    and autor_id = auth.uid()
    and alumno_id in (
      select al.id from alumnos al
      join entrenador_categorias ec on ec.categoria_id = al.categoria_id
      join entrenadores e on e.id = ec.entrenador_id
      where e.profile_id = auth.uid()
    )
  );

-- El profesor solo corrige o borra lo que él mismo escribió.
drop policy if exists entrenador_own_update_evaluaciones_cancha on evaluaciones_cancha;
create policy entrenador_own_update_evaluaciones_cancha on evaluaciones_cancha for update
  using (auth_rol() = 'entrenador'::user_role and autor_id = auth.uid())
  with check (auth_rol() = 'entrenador'::user_role and autor_id = auth.uid());

drop policy if exists entrenador_own_delete_evaluaciones_cancha on evaluaciones_cancha;
create policy entrenador_own_delete_evaluaciones_cancha on evaluaciones_cancha for delete
  using (auth_rol() = 'entrenador'::user_role and autor_id = auth.uid());

drop policy if exists apoderado_read_evaluaciones_cancha on evaluaciones_cancha;
create policy apoderado_read_evaluaciones_cancha on evaluaciones_cancha for select
  using (
    auth_rol() = 'apoderado'::user_role
    and alumno_id in (
      select aa.alumno_id from apoderado_alumno aa
      join apoderados a on a.id = aa.apoderado_id
      where a.profile_id = auth.uid()
    )
  );

-- Mismo criterio que 0057: autor y alumno no se reasignan desde el cliente;
-- solo se corrige el contenido.
revoke update on evaluaciones_cancha from authenticated, anon;
grant update (fecha, observaciones, fortalezas, areas_mejora) on evaluaciones_cancha to authenticated;

-- Autor siempre = quien inserta, con su nombre real (no el que mande el
-- cliente).
create or replace function evaluaciones_cancha_fijar_autor()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null then
    new.autor_id := auth.uid();
    new.autor_nombre := (select coalesce(nombre, email) from profiles where id = auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists trg_evaluaciones_cancha_autor on evaluaciones_cancha;
create trigger trg_evaluaciones_cancha_autor
  before insert on evaluaciones_cancha
  for each row execute function evaluaciones_cancha_fijar_autor();
