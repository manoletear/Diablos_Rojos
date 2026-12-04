-- Normaliza los vínculos importados de Telar (ver 0054).
--
-- parentesco era texto libre importado ("parent", "principal", "padre",
-- "madre" o vacío) y la UI mostraba/filtraba ESO, mientras los formularios
-- escriben relacion (enum). Desde ahora relacion es la única fuente de
-- verdad; parentesco queda como dato histórico, sin tocarse.
--
-- "principal" en Telar no era un parentesco sino el titular: se pasa a
-- es_principal. Los 'tutor' que vienen de import sin dato real (parentesco
-- vacío, "parent" o "principal") pasan a 'sin_dato' para poder filtrarlos
-- y completarlos, en vez de aparecer como tutores que no son.
-- Solo si el alumno no tiene ya un titular (idx_apoderado_alumno_un_titular
-- permite uno por alumno).
update apoderado_alumno aa
set es_principal = true
where aa.parentesco = 'principal'
  and aa.es_principal = false
  and not exists (
    select 1 from apoderado_alumno otro
    where otro.alumno_id = aa.alumno_id and otro.es_principal
  );

update apoderado_alumno
set relacion = 'sin_dato'
where relacion = 'tutor'
  and (parentesco is null or parentesco in ('parent', 'principal'));

alter table apoderado_alumno alter column relacion set default 'sin_dato';
