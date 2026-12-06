-- Reglas de cobro administrables (pedido de Manuel): descuentos y recargos
-- como reglas de negocio que el administrador edita sin programador.
--
-- Tipos:
--   hermano      descuento al N° hermano (posicion_hermano: 2 = 2°, 3 = 3° y más)
--   periodo      descuento a las mensualidades cuyo mes cae entre vigente_desde y vigente_hasta
--   convenio     descuento a los alumnos asignados (reglas_cobro_alumnos)
--   pronto_pago  descuento si se paga hasta `dias` antes del vencimiento
--   mora         recargo si sigue impago `dias` después del vencimiento
--
-- Todas pueden limitarse a una categoría. prioridad ordena la aplicación;
-- una regla no acumulable solo aplica si no hubo otro descuento antes y
-- corta las siguientes. La beca del alumno va siempre primero y no cuenta
-- para el tope (es una decisión deliberada de la dirección).
create type tipo_regla_cobro as enum ('hermano', 'periodo', 'convenio', 'pronto_pago', 'mora');

create table reglas_cobro (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(trim(nombre)) > 0),
  tipo tipo_regla_cobro not null,
  activa boolean not null default true,
  modo text not null default 'porcentaje' check (modo in ('porcentaje', 'monto')),
  valor numeric(12, 2) not null default 0 check (valor >= 0),
  posicion_hermano int check (posicion_hermano >= 2),
  vigente_desde date,
  vigente_hasta date,
  dias int check (dias >= 0),
  categoria_id uuid references categorias(id) on delete cascade,
  acumulable boolean not null default true,
  prioridad int not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not activa or valor > 0),
  check (modo <> 'porcentaje' or valor <= 100),
  check (tipo <> 'hermano' or posicion_hermano is not null),
  check (tipo <> 'periodo' or (vigente_desde is not null and vigente_hasta is not null and vigente_hasta >= vigente_desde)),
  check (tipo not in ('pronto_pago', 'mora') or dias is not null)
);

create table reglas_cobro_alumnos (
  regla_id uuid not null references reglas_cobro(id) on delete cascade,
  alumno_id uuid not null references alumnos(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (regla_id, alumno_id)
);

alter table reglas_cobro enable row level security;
alter table reglas_cobro_alumnos enable row level security;

create policy staff_all_reglas_cobro on reglas_cobro for all
  using (auth_rol() = any (array['director'::user_role, 'admin'::user_role]))
  with check (auth_rol() = any (array['director'::user_role, 'admin'::user_role]));
create policy staff_all_reglas_cobro_alumnos on reglas_cobro_alumnos for all
  using (auth_rol() = any (array['director'::user_role, 'admin'::user_role]))
  with check (auth_rol() = any (array['director'::user_role, 'admin'::user_role]));

-- Pronto pago y mora quedan escritos en cada cuota al generarla / aplicarla.
alter table pagos add column if not exists pronto_pago_hasta date;
alter table pagos add column if not exists pronto_pago_descuento numeric(12, 2) not null default 0 check (pronto_pago_descuento >= 0);
alter table pagos add column if not exists recargo_monto numeric(12, 2) not null default 0 check (recargo_monto >= 0);
alter table pagos add column if not exists recargo_motivo text;

-- Tope de descuentos por reglas (no incluye beca). Null = sin tope.
alter table configuracion_financiera
  add column if not exists descuento_maximo_pct numeric(5, 2) check (descuento_maximo_pct between 0 and 100);

-- El descuento por hermano pasa de dos columnas fijas a reglas. Las columnas
-- descuento_hermano_*_pct quedan sin uso (no se borran para no perder el
-- histórico de configuración).
insert into reglas_cobro (nombre, tipo, activa, valor, posicion_hermano, prioridad)
select '2° hermano', 'hermano'::tipo_regla_cobro, descuento_hermano_2_pct > 0, descuento_hermano_2_pct, 2, 20 from configuracion_financiera
union all
select '3° hermano y más', 'hermano'::tipo_regla_cobro, descuento_hermano_3_pct > 0, descuento_hermano_3_pct, 3, 20 from configuracion_financiera;
