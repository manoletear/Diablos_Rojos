-- Tienda para apoderados: pedir productos del catálogo para sus hijos.
--
-- El pedido se crea con una función SECURITY DEFINER en vez de policies
-- de INSERT directas porque:
--  1. El precio sale de catalogo_items_inventario en el servidor; el
--     cliente nunca lo envía (no se puede pedir a $0).
--  2. Pedido + item se crean en una sola transacción: no quedan pedidos
--     huérfanos sin items si falla el segundo insert.
--  3. Un INSERT ... RETURNING sobre catalogo_pedidos necesitaría una
--     policy SELECT que el pedido recién creado todavía no cumple.
--
-- No crea la cuota en `pagos`: el pedido queda 'pendiente_pago' y el
-- staff lo gestiona (precio, stock, cobro) desde administración.

-- Lectura: el apoderado ve los pedidos que pidió o que incluyen a un hijo suyo.
create policy apoderado_read_catalogo_pedidos on catalogo_pedidos for select using (
  auth_rol() = 'apoderado' and (
    solicitado_por = auth.uid()
    or id in (
      select ci.pedido_id from catalogo_pedido_items ci
      where ci.alumno_id in (
        select aa.alumno_id from apoderado_alumno aa
        join apoderados a on a.id = aa.apoderado_id
        where a.profile_id = auth.uid()
      )
    )
  )
);

create or replace function crear_pedido_catalogo(
  p_alumno_id uuid,
  p_item_inventario_id uuid,
  p_cantidad int
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_precio numeric(12,2);
  v_pedido_id uuid;
begin
  if auth.uid() is null or auth_rol() is distinct from 'apoderado' then
    raise exception 'Solo apoderados pueden crear pedidos' using errcode = '42501';
  end if;

  if p_cantidad is null or p_cantidad < 1 or p_cantidad > 10 then
    raise exception 'Cantidad inválida (1 a 10)' using errcode = '22023';
  end if;

  if not exists (
    select 1 from apoderado_alumno aa
    join apoderados a on a.id = aa.apoderado_id
    where a.profile_id = auth.uid() and aa.alumno_id = p_alumno_id
  ) then
    raise exception 'El alumno no está vinculado a tu cuenta' using errcode = '42501';
  end if;

  select precio into v_precio from catalogo_items_inventario where id = p_item_inventario_id;
  if v_precio is null then
    raise exception 'Producto o talla no disponible' using errcode = 'P0002';
  end if;

  insert into catalogo_pedidos (solicitado_por, monto_total)
  values (auth.uid(), v_precio * p_cantidad)
  returning id into v_pedido_id;

  insert into catalogo_pedido_items (pedido_id, alumno_id, item_inventario_id, cantidad, precio_unitario)
  values (v_pedido_id, p_alumno_id, p_item_inventario_id, p_cantidad, v_precio);

  return v_pedido_id;
end;
$$;

revoke all on function crear_pedido_catalogo(uuid, uuid, int) from public;
grant execute on function crear_pedido_catalogo(uuid, uuid, int) to authenticated;
-- Supabase da EXECUTE a anon por defecto en funciones nuevas; revoke from public no lo quita.
revoke execute on function crear_pedido_catalogo(uuid, uuid, int) from anon;
