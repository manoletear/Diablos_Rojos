import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { money } from "@/lib/pagos";
import { PedirProducto, type OpcionTalla } from "./pedir-producto";

type Item = { id: string; talla: string; precio: number | string; stock: number };
type Variante = { id: string; nombre: string; catalogo_items_inventario: Item[] | null };
type Producto = {
  id: string;
  nombre: string;
  codigo: string | null;
  descripcion: string | null;
  imagen_url: string | null;
  catalogo_variantes: Variante[] | null;
};

type PedidoItem = {
  cantidad: number;
  precio_unitario: number | string;
  alumnos: { nombre: string; apellido: string } | null;
  catalogo_items_inventario: {
    talla: string;
    catalogo_variantes: { nombre: string; catalogo_productos: { nombre: string } | null } | null;
  } | null;
};
type Pedido = {
  id: string;
  estado: string;
  monto_total: number | string;
  created_at: string;
  catalogo_pedido_items: PedidoItem[] | null;
};

const ESTADO_PEDIDO_LABEL: Record<string, string> = {
  pendiente_pago: "Pendiente de pago",
  pago_confirmado: "Pago confirmado",
  pedido: "Pedido al proveedor",
  listo_retiro: "Listo para retiro",
  entregado: "Entregado",
  cancelado: "Cancelado",
};
const ESTADO_PEDIDO_STYLE: Record<string, string> = {
  pendiente_pago: "bg-warning-bg text-warning",
  pago_confirmado: "bg-info-bg text-info",
  pedido: "bg-purple-50 text-purple-700",
  listo_retiro: "bg-success-bg text-success",
  entregado: "bg-neutral-100 text-neutral-600",
  cancelado: "bg-error-bg text-error",
};

function opcionesDe(p: Producto): OpcionTalla[] {
  const variantes = p.catalogo_variantes ?? [];
  return variantes.flatMap((v) =>
    (v.catalogo_items_inventario ?? []).map((i) => ({
      id: i.id,
      etiqueta: variantes.length > 1 ? `${v.nombre} · ${i.talla}` : i.talla,
      precio: Number(i.precio),
    }))
  );
}

export default async function TiendaPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const [{ data: productosData }, { data: apoderado }, { data: pedidosData }] = await Promise.all([
    supabase
      .from("catalogo_productos")
      .select("id, nombre, codigo, descripcion, imagen_url, catalogo_variantes(id, nombre, catalogo_items_inventario(id, talla, precio, stock))")
      .order("nombre"),
    supabase.from("apoderados").select("id").eq("profile_id", user?.id ?? "").maybeSingle(),
    // RLS (apoderado_read_catalogo_pedidos, migración 0069) limita a los pedidos propios.
    supabase
      .from("catalogo_pedidos")
      .select(
        "id, estado, monto_total, created_at, catalogo_pedido_items(cantidad, precio_unitario, alumnos(nombre, apellido), catalogo_items_inventario(talla, catalogo_variantes(nombre, catalogo_productos(nombre))))"
      )
      .order("created_at", { ascending: false })
      .limit(20),
  ]);

  let hijos: { id: string; nombre: string; apellido: string }[] = [];
  if (apoderado) {
    const { data: vinculos } = await supabase.from("apoderado_alumno").select("alumnos(id, nombre, apellido)").eq("apoderado_id", apoderado.id);
    hijos = (vinculos ?? [])
      .map((v) => v.alumnos as unknown as { id: string; nombre: string; apellido: string } | null)
      .filter((a): a is NonNullable<typeof a> => !!a);
  }

  // Solo productos con al menos una talla con precio cargado.
  const productos = ((productosData ?? []) as unknown as Producto[])
    .map((p) => ({ producto: p, opciones: opcionesDe(p) }))
    .filter((x) => x.opciones.length > 0);
  const pedidos = (pedidosData ?? []) as unknown as Pedido[];

  return (
    <div className="p-6">
      <Link href="/dashboard/mis-hijos" className="text-sm text-primary-600 hover:underline">
        ← Volver a Mis Hijos
      </Link>
      <h1 className="mt-2 text-2xl font-bold text-neutral-900">Tienda</h1>
      <p className="text-sm text-neutral-500">Uniformes y productos de la academia. El pago se coordina con la academia (sin pago en línea).</p>

      {productos.length === 0 ? (
        <div className="mt-6 rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
          No hay productos disponibles en este momento.
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {productos.map(({ producto: p, opciones }) => {
            const precios = opciones.map((o) => o.precio);
            const min = Math.min(...precios);
            const max = Math.max(...precios);
            return (
              <div key={p.id} className="flex flex-col rounded-xl border border-neutral-200 bg-white p-5">
                {p.imagen_url && (
                  <div className="mb-3 aspect-square overflow-hidden rounded-lg bg-neutral-100">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.imagen_url} alt={p.nombre} className="h-full w-full object-cover" />
                  </div>
                )}
                <div className="font-semibold text-neutral-900">{p.nombre}</div>
                <div className="text-sm text-neutral-700">{min === max ? money(min) : `${money(min)} – ${money(max)}`}</div>
                {p.descripcion && <div className="mt-1 text-sm text-neutral-500">{p.descripcion}</div>}
                <div className="mt-auto pt-3">
                  <PedirProducto productoNombre={p.nombre} opciones={opciones} hijos={hijos} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      <h2 className="mt-8 text-lg font-semibold text-neutral-900">Mis pedidos</h2>
      <div className="mt-3 space-y-2">
        {pedidos.length === 0 && <div className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-400">Todavía no has hecho pedidos.</div>}
        {pedidos.map((pe) => (
          <div key={pe.id} className="rounded-xl border border-neutral-200 bg-white p-4 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-neutral-500">{new Date(pe.created_at).toLocaleDateString("es-CL", { timeZone: "America/Santiago" })}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_PEDIDO_STYLE[pe.estado] ?? "bg-neutral-100 text-neutral-600"}`}>
                {ESTADO_PEDIDO_LABEL[pe.estado] ?? pe.estado}
              </span>
            </div>
            <ul className="mt-2 space-y-1">
              {(pe.catalogo_pedido_items ?? []).map((it, i) => {
                const inv = it.catalogo_items_inventario;
                const nombre = inv?.catalogo_variantes?.catalogo_productos?.nombre ?? "Producto";
                return (
                  <li key={i} className="flex justify-between text-neutral-700">
                    <span>
                      {it.cantidad} × {nombre} {inv ? `(${inv.talla})` : ""}
                      {it.alumnos ? <span className="text-neutral-400"> · {it.alumnos.nombre}</span> : null}
                    </span>
                    <span>{money(Number(it.precio_unitario) * it.cantidad)}</span>
                  </li>
                );
              })}
            </ul>
            <div className="mt-2 text-right font-medium text-neutral-900">Total {money(Number(pe.monto_total))}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
