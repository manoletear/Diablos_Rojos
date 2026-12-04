-- SEGURIDAD: escalada de privilegios.
--
-- profiles_self_update (using id = auth.uid(), sin with_check ni límite de
-- columnas) + GRANT UPDATE de tabla completa a authenticated permitía que
-- cualquier usuario logueado — un apoderado, por ejemplo — hiciera
--   update profiles set rol = 'director' where id = auth.uid()
-- directo contra la API REST con su propio token, y pasar a ver/editar todo
-- (finanzas, fichas médicas, usuarios). Confirmado en una transacción con
-- rollback antes de este fix.
--
-- La app nunca escribe profiles desde el cliente. Desde ahora el usuario solo
-- puede cambiar su propio nombre; rol/email/id solo los cambia el service
-- role (server actions de Usuarios) o el trigger de alta.
revoke update on table profiles from authenticated, anon;
revoke insert, delete, truncate on table profiles from authenticated, anon;
grant update (nombre) on table profiles to authenticated;
