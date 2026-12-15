"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

const RUTA = "/dashboard/finanzas/catalogo";

const ESTADOS_PEDIDO = ["pendiente_pago", "pago_confirmado", "pedido", "listo_retiro", "entregado", "cancelado"] as const;

// RLS (staff_all_catalogo_*, staff_all_pagos) ya bloquea a no-staff; este
// chequeo es para devolver un mensaje claro en vez de un error de Postgres.
async function clienteStaff() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  if (perfil?.rol !== "director" && perfil?.rol !== "admin") volver("Solo dirección y administración pueden gestionar el catálogo.", true);
  return supabase;
}

function volver(msg: string, error = false): never {
  revalidatePath(RUTA);
  redirect(`${RUTA}?${error ? "error" : "ok"}=${encodeURIComponent(msg)}`);
}

function texto(fd: FormData, k: string) {
  return String(fd.get(k) ?? "").trim();
}

function entero(fd: FormData, k: string): number | null {
  const v = texto(fd, k).replace(/[.$\s]/g, "");
  if (!/^\d+$/.test(v)) return null;
  return Number(v);
}

export async function crearProducto(fd: FormData) {
  const supabase = await clienteStaff();
  const nombre = texto(fd, "nombre");
  if (!nombre) volver("El producto necesita un nombre.", true);
  const { data: prod, error } = await supabase
    .from("catalogo_productos")
    .insert({ nombre, descripcion: texto(fd, "descripcion") || null, imagen_url: texto(fd, "imagen_url") || null })
    .select("id")
    .single();
  if (error || !prod) volver(`No se pudo crear el producto: ${error?.message ?? ""}`, true);
  // Variante por defecto: la mayoría de los productos tiene un solo modelo.
  const { error: errVar } = await supabase.from("catalogo_variantes").insert({ producto_id: prod.id, nombre: "Única" });
  if (errVar) volver(`Producto creado, pero falló la variante: ${errVar.message}`, true);
  volver(`Producto "${nombre}" creado. Agrega sus tallas y precios.`);
}

export async function crearVariante(fd: FormData) {
  const supabase = await clienteStaff();
  const producto_id = texto(fd, "producto_id");
  const nombre = texto(fd, "nombre");
  if (!producto_id || !nombre) volver("Indica el nombre del modelo/color.", true);
  const { error } = await supabase.from("catalogo_variantes").insert({ producto_id, nombre });
  if (error) volver(`No se pudo agregar: ${error.message}`, true);
  volver(`Modelo "${nombre}" agregado.`);
}

export async function guardarTalla(fd: FormData) {
  const supabase = await clienteStaff();
  const variante_id = texto(fd, "variante_id");
  const talla = texto(fd, "talla").toUpperCase();
  const precio = entero(fd, "precio");
  const stock = entero(fd, "stock") ?? 0;
  if (!variante_id || !talla || precio === null || precio <= 0) volver("Talla y precio (mayor a 0) son obligatorios.", true);
  // unique (variante_id, talla): si existe, actualiza precio y stock.
  const { error } = await supabase
    .from("catalogo_items_inventario")
    .upsert({ variante_id, talla, precio, stock }, { onConflict: "variante_id,talla" });
  if (error) volver(`No se pudo guardar la talla: ${error.message}`, true);
  volver(`Talla ${talla} guardada.`);
}

export async function eliminarTalla(fd: FormData) {
  const supabase = await clienteStaff();
  const id = texto(fd, "id");
  const { error } = await supabase.from("catalogo_items_inventario").delete().eq("id", id);
  // on delete restrict: no se puede borrar una talla que ya tiene pedidos.
  if (error) volver(error.code === "23503" ? "Esa talla ya tiene pedidos; no se puede eliminar." : `No se pudo eliminar: ${error.message}`, true);
  volver("Talla eliminada.");
}

export async function cambiarEstadoPedido(fd: FormData) {
  const supabase = await clienteStaff();
  const id = texto(fd, "id");
  const estado = texto(fd, "estado");
  if (!ESTADOS_PEDIDO.includes(estado as (typeof ESTADOS_PEDIDO)[number])) volver("Estado inválido.", true);
  const { error } = await supabase.from("catalogo_pedidos").update({ estado }).eq("id", id);
  if (error) volver(`No se pudo actualizar: ${error.message}`, true);
  volver("Estado del pedido actualizado.");
}

type ItemPedido = {
  id: string;
  alumno_id: string | null;
  cantidad: number;
  precio_unitario: number | string;
  pago_id: string | null;
  catalogo_items_inventario: { talla: string; catalogo_variantes: { nombre: string; catalogo_productos: { nombre: string } | null } | null } | null;
};

// Crea una cuota (pagos tipo "catalogo") por cada item del pedido que aún
// no tenga una. Idempotente: volver a apretar no duplica cuotas.
export async function generarCuotasPedido(fd: FormData) {
  const supabase = await clienteStaff();
  const id = texto(fd, "id");
  const { data, error } = await supabase
    .from("catalogo_pedido_items")
    .select("id, alumno_id, cantidad, precio_unitario, pago_id, catalogo_items_inventario(talla, catalogo_variantes(nombre, catalogo_productos(nombre)))")
    .eq("pedido_id", id);
  if (error) volver(`No se pudo leer el pedido: ${error.message}`, true);
  const items = ((data ?? []) as unknown as ItemPedido[]).filter((i) => !i.pago_id && i.alumno_id);
  if (items.length === 0) volver("Este pedido ya tiene sus cuotas generadas.", true);

  let creadas = 0;
  for (const it of items) {
    const inv = it.catalogo_items_inventario;
    const variante = inv?.catalogo_variantes;
    const producto = variante?.catalogo_productos?.nombre ?? "Producto";
    const modelo = variante && variante.nombre !== "Única" ? ` ${variante.nombre}` : "";
    const cant = it.cantidad > 1 ? `${it.cantidad} × ` : "";
    const { data: pago, error: errPago } = await supabase
      .from("pagos")
      .insert({
        alumno_id: it.alumno_id,
        tipo: "catalogo",
        monto_total: Number(it.precio_unitario) * it.cantidad,
        descripcion: `Compra catálogo: ${cant}${producto}${modelo} (${inv?.talla ?? "—"})`,
      })
      .select("id")
      .single();
    if (errPago || !pago) volver(`Se crearon ${creadas} cuota(s); falló la siguiente: ${errPago?.message ?? ""}`, true);
    const { error: errLink } = await supabase.from("catalogo_pedido_items").update({ pago_id: pago.id }).eq("id", it.id);
    if (errLink) volver(`Cuota creada pero no quedó vinculada al pedido (${errLink.message}). Revisa antes de reintentar.`, true);
    creadas++;
  }
  volver(`${creadas} cuota(s) generada(s). El apoderado ya las ve en Pagos.`);
}
