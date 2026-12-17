"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type ResultadoPedido = { ok: boolean; msg: string };

// La validación real (dueño del alumno, precio, cantidad) ocurre en la
// función SQL crear_pedido_catalogo (migración 0069): el precio nunca
// viene del cliente.
export async function crearPedidoCatalogo(input: {
  alumnoId: string;
  itemInventarioId: string;
  cantidad: number;
}): Promise<ResultadoPedido> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, msg: "Tu sesión expiró. Vuelve a ingresar." };

  const cantidad = Math.trunc(Number(input.cantidad));
  if (!input.alumnoId || !input.itemInventarioId || !(cantidad >= 1 && cantidad <= 10)) {
    return { ok: false, msg: "Revisa hijo, talla y cantidad (1 a 10)." };
  }

  const { error } = await supabase.rpc("crear_pedido_catalogo", {
    p_alumno_id: input.alumnoId,
    p_item_inventario_id: input.itemInventarioId,
    p_cantidad: cantidad,
  });

  if (error) {
    if (error.code === "42501") return { ok: false, msg: "No puedes hacer pedidos para este alumno." };
    if (error.code === "P0002") return { ok: false, msg: "Ese producto o talla ya no está disponible." };
    if (error.code === "PGRST202") return { ok: false, msg: "La tienda todavía no está habilitada." };
    return { ok: false, msg: "No se pudo crear el pedido. Intenta de nuevo." };
  }

  revalidatePath("/dashboard/mis-hijos/tienda");
  return { ok: true, msg: "Pedido registrado. La academia te avisará cuando esté listo para pagar." };
}
