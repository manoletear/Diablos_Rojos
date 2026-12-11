-- Ids de Telar para que scripts/import-telar-api.js sea repetible: cada
-- corrida actualiza lo mismo en vez de duplicar. Nulos en todo lo creado en
-- TAKTIK.

alter table alumnos add column if not exists telar_id text unique;
alter table pagos add column if not exists telar_id text unique;
alter table pagos_transacciones add column if not exists telar_id text unique;
alter table registros_asistencia add column if not exists telar_id text unique;
alter table temporadas add column if not exists telar_id text unique;
