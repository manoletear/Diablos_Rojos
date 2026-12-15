import { createClient } from "@/lib/supabase/server";
import { money } from "@/lib/pagos";
import { cambiarEstadoPedido, crearProducto, crearVariante, eliminarTalla, generarCuotasPedido, guardarTalla } from "./actions";

type Item = { id: string; talla: string; precio: number | string; stock: number };
type Variante = { id: string; nombre: string; catalogo_items_inventario: Item[] | null };
type Producto = { id: string; nombre: string; descripcion: string | null; catalogo_variantes: Variante[] | null };

type PedidoItem = {
  cantidad: number;
  precio_unitario: number | string;
  pago_id: string | null;
  alumnos: { nombre: string; apellido: string } | null;
  catalogo_items_inventario: { talla: string; catalogo_variantes: { nombre: string; catalogo_productos: { nombre: string } | null } | null } | null;
};
type Pedido = {
  id: string;
  estado: string;
  monto_total: number | string;
  created_at: string;
  profiles: { nombre: string | null; email: string | null } | null;
  catalogo_pedido_items: PedidoItem[] | null;
};

const ESTADOS = [
  { value: "pendiente_pago", label: "Pendiente de pago" },
  { value: "pago_confirmado", label: "Pago confirmado" },
  { value: "pedido", label: "Pedido al proveedor" },
  { value: "listo_retiro", label: "Listo para retiro" },
  { value: "entregado", label: "Entregado" },
  { value: "cancelado", label: "Cancelado" },
];

const input = "rounded-md border border-neutral-300 px-2 py-1.5 text-sm";
const btn = "rounded-md bg-primary-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-600";

export default async function CatalogoAdminPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  if (perfil?.rol !== "director" && perfil?.rol !== "admin") {
    return <div className="p-6 text-sm text-neutral-500">Esta sección es solo para dirección y administración.</div>;
  }

  const [{ data: productosData }, { data: pedidosData }] = await Promise.all([
    supabase
      .from("catalogo_productos")
      .select("id, nombre, descripcion, catalogo_variantes(id, nombre, catalogo_items_inventario(id, talla, precio, stock))")
      .order("nombre"),
    supabase
      .from("catalogo_pedidos")
      .select(
        "id, estado, monto_total, created_at, profiles(nombre, email), catalogo_pedido_items(cantidad, precio_unitario, pago_id, alumnos(nombre, apellido), catalogo_items_inventario(talla, catalogo_variantes(nombre, catalogo_productos(nombre))))"
      )
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  const productos = (productosData ?? []) as unknown as Producto[];
  const pedidos = (pedidosData ?? []) as unknown as Pedido[];

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold text-neutral-900">Catálogo y pedidos</h1>
      <p className="text-sm text-neutral-500">Productos que los apoderados ven en la Tienda, y sus pedidos.</p>

      {sp.ok && <div className="mt-4 rounded-md bg-success-bg px-3 py-2 text-sm text-success">{sp.ok}</div>}
      {sp.error && <div className="mt-4 rounded-md bg-error-bg px-3 py-2 text-sm text-error">{sp.error}</div>}

      <h2 className="mt-6 text-lg font-semibold text-neutral-900">Pedidos ({pedidos.length})</h2>
      <div className="mt-3 space-y-3">
        {pedidos.length === 0 && <div className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-400">Sin pedidos todavía.</div>}
        {pedidos.map((pe) => {
          const items = pe.catalogo_pedido_items ?? [];
          const sinCuota = items.filter((i) => !i.pago_id).length;
          return (
            <div key={pe.id} className="rounded-xl border border-neutral-200 bg-white p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium text-neutral-900">{pe.profiles?.nombre ?? pe.profiles?.email ?? "—"}</span>
                  <span className="ml-2 text-neutral-400">{new Date(pe.created_at).toLocaleDateString("es-CL", { timeZone: "America/Santiago" })}</span>
                </div>
                <form action={cambiarEstadoPedido} className="flex items-center gap-2">
                  <input type="hidden" name="id" value={pe.id} />
                  <select name="estado" defaultValue={pe.estado} className={input}>
                    {ESTADOS.map((e) => (
                      <option key={e.value} value={e.value}>
                        {e.label}
                      </option>
                    ))}
                  </select>
                  <button className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-50">Guardar</button>
                </form>
              </div>
              <ul className="mt-2 space-y-1 text-neutral-700">
                {items.map((it, i) => {
                  const inv = it.catalogo_items_inventario;
                  return (
                    <li key={i} className="flex justify-between">
                      <span>
                        {it.cantidad} × {inv?.catalogo_variantes?.catalogo_productos?.nombre ?? "Producto"}
                        {inv?.catalogo_variantes && inv.catalogo_variantes.nombre !== "Única" ? ` ${inv.catalogo_variantes.nombre}` : ""} ({inv?.talla ?? "—"})
                        {it.alumnos && <span className="text-neutral-400"> · {it.alumnos.nombre} {it.alumnos.apellido}</span>}
                      </span>
                      <span>
                        {money(Number(it.precio_unitario) * it.cantidad)}
                        {it.pago_id ? <span className="ml-2 text-xs text-success">cuota creada</span> : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-2 flex items-center justify-between">
                <span className="font-medium text-neutral-900">Total {money(Number(pe.monto_total))}</span>
                {sinCuota > 0 && pe.estado !== "cancelado" && (
                  <form action={generarCuotasPedido}>
                    <input type="hidden" name="id" value={pe.id} />
                    <button className={btn}>Generar cuota de cobro</button>
                  </form>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <h2 className="mt-8 text-lg font-semibold text-neutral-900">Productos</h2>
      <form action={crearProducto} className="mt-3 flex flex-wrap items-end gap-2 rounded-xl border border-neutral-200 bg-white p-4">
        <label className="text-xs text-neutral-500">
          Nombre
          <input name="nombre" required placeholder="Polerón DR Canguro" className={`mt-0.5 block ${input}`} />
        </label>
        <label className="text-xs text-neutral-500">
          Descripción (opcional)
          <input name="descripcion" className={`mt-0.5 block ${input}`} />
        </label>
        <label className="text-xs text-neutral-500">
          URL de imagen (opcional)
          <input name="imagen_url" type="url" className={`mt-0.5 block ${input}`} />
        </label>
        <button className={btn}>+ Crear producto</button>
      </form>

      <div className="mt-4 space-y-4">
        {productos.length === 0 && <div className="text-sm text-neutral-400">Sin productos. Crea el primero arriba.</div>}
        {productos.map((p) => (
          <div key={p.id} className="rounded-xl border border-neutral-200 bg-white p-4">
            <div className="font-semibold text-neutral-900">{p.nombre}</div>
            {p.descripcion && <div className="text-sm text-neutral-500">{p.descripcion}</div>}
            {(p.catalogo_variantes ?? []).map((v) => (
              <div key={v.id} className="mt-3 rounded-md bg-neutral-50 p-3">
                <div className="text-sm font-medium text-neutral-700">Modelo: {v.nombre}</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(v.catalogo_items_inventario ?? [])
                    .sort((a, b) => a.talla.localeCompare(b.talla, "es", { numeric: true }))
                    .map((it) => (
                      <form key={it.id} action={eliminarTalla} className="flex items-center gap-1 rounded border border-neutral-300 bg-white px-2 py-1 text-xs">
                        <input type="hidden" name="id" value={it.id} />
                        <span className="font-medium">{it.talla}</span> · {money(Number(it.precio))} · stock {it.stock}
                        <button title="Eliminar talla" className="ml-1 text-error hover:underline">✕</button>
                      </form>
                    ))}
                  {(v.catalogo_items_inventario ?? []).length === 0 && <span className="text-xs text-warning">Sin tallas: no aparece en la Tienda.</span>}
                </div>
                <form action={guardarTalla} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="variante_id" value={v.id} />
                  <input name="talla" required placeholder="Talla (ej. 12, M)" className={`w-32 ${input}`} />
                  <input name="precio" required inputMode="numeric" placeholder="Precio CLP" className={`w-32 ${input}`} />
                  <input name="stock" inputMode="numeric" placeholder="Stock" className={`w-24 ${input}`} />
                  <button className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-100">Guardar talla</button>
                </form>
                <p className="mt-1 text-xs text-neutral-400">Si la talla ya existe, se actualizan precio y stock.</p>
              </div>
            ))}
            <form action={crearVariante} className="mt-3 flex items-end gap-2">
              <input type="hidden" name="producto_id" value={p.id} />
              <input name="nombre" required placeholder="Otro modelo / color" className={`w-48 ${input}`} />
              <button className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-50">+ Modelo</button>
            </form>
          </div>
        ))}
      </div>
    </div>
  );
}
