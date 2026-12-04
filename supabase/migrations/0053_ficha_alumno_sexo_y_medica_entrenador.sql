-- Ficha del alumno (diagnóstico María José, hallazgos #5 y #6).
--
-- 1. sexo: calcular_percentil_oms() y oms_tablas_referencia lo necesitan
--    ('M'/'F'); sin esta columna no hay alerta de IMC posible. Nullable:
--    los 400 alumnos existentes no lo tienen y no se inventa.
alter table alumnos add column if not exists sexo text check (sexo in ('M', 'F'));

-- 2. Entrenador no podía leer fichas_medicas: en cancha no veía alergias ni
--    condiciones de sus propios jugadores. Solo lectura, solo alumnos de sus
--    categorías — mismo criterio que entrenador_all_mediciones. alumnos no
--    tiene policies que lean fichas_medicas, así que no abre ciclo de RLS
--    (ver 0047/0051/0052).
drop policy if exists entrenador_read_fichas on fichas_medicas;
create policy entrenador_read_fichas on fichas_medicas for select
  using (
    auth_rol() = 'entrenador'::user_role
    and alumno_id in (
      select al.id
      from alumnos al
      join entrenador_categorias ec on ec.categoria_id = al.categoria_id
      join entrenadores e on e.id = ec.entrenador_id
      where e.profile_id = auth.uid()
    )
  );
