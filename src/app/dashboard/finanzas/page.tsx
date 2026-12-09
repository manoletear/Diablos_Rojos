import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fetchTodasLasFilas } from "@/lib/supabase/paginar";
import { TIPOS_PAGO, conceptoPago, estadoEfectivo, filtrarPorEstadoEfectivo, hoyChile, money } from "@/lib/pagos";

const PAGE_SIZE = 50;

const ESTADO_STYLE: Record<string, string> = {
  pendiente: "bg-warning-bg text-warning",
  parcial: "bg-info-bg text-info",
  por_comprobar: "bg-purple-50 text-purple-700",
  pagado: "bg-success-bg text-success",
  vencido: "bg-error-bg text-error",
  becado: "bg-neutral-100 text-neutral-600",
};

export default async function FinanzasPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    categoria?: string;
    periodo?: string;
    tipo?: string;
    estado?: string;
    page?: string;
  }>;
}) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? 1));
  const offset = (page - 1) * PAGE_SIZE;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  const esStaff = perfil?.rol === "director" || perfil?.rol === "admin";

  const [{ data: categorias }, { data: periodosRaw }] = await Promise.all([
    supabase.from("categorias").select("id, nombre").order("nombre"),
    supabase.from("pagos").select("periodo").not("periodo", "is", null),
  ]);
  const periodos = Array.from(new Set((periodosRaw ?? []).map((p) => p.periodo).filter(Boolean))) as string[];

  let alumnoIdsPorCategoria: string[] | null = null;
  if (sp.categoria) {
    const { data } = await supabase.from("alumnos").select("id").eq("categoria_id", sp.categoria);
    alumnoIdsPorCategoria = (data ?? []).map((a) => a.id);
  }

  let query = supabase
    .from("pagos")
    .select("id, tipo, periodo, descripcion, monto_total, monto_pagado, descuento_motivo, estado, fecha_vencimiento, fecha_registro, alumnos!inner(nombre, apellido)", { count: "exact" })
    .order("fecha_registro", { ascending: false })
    .range(offset, offset + PAGE_SIZE - 1);

  if (sp.periodo) query = query.eq("periodo", sp.periodo);
  if (sp.tipo) query = query.eq("tipo", sp.tipo);
  const hoy = hoyChile();
  if (sp.estado) query = filtrarPorEstadoEfectivo(query, sp.estado, hoy);
  // Búsqueda en la base, antes de paginar: antes filtraba en memoria solo
  // los 50 cobros de la página visible.
  if (sp.q) {
    const t = sp.q.replace(/[,()]/g, " ");
    query = query.or(`nombre.ilike.%${t}%,apellido.ilike.%${t}%`, { referencedTable: "alumnos" });
  }
  if (alumnoIdsPorCategoria) query = query.in("alumno_id", alumnoIdsPorCategoria.length > 0 ? alumnoIdsPorCategoria : ["00000000-0000-0000-0000-000000000000"]);

  const { data: pagos, count, error } = await query;

  // Paginado: con más de 1000 cobros PostgREST truncaría y los totales
  // saldrían mal sin aviso.
  const resumenRaw = await fetchTodasLasFilas<{ estado: string; fecha_vencimiento: string | null; monto_total: number; monto_pagado: number }>(
    supabase,
    "pagos",
    "estado, fecha_vencimiento, monto_total, monto_pagado"
  );

  const resumen = resumenRaw.reduce(
    (acc, p) => {
      const e = estadoEfectivo(p, hoy);
      acc[e] = (acc[e] ?? 0) + 1;
      acc.totalGenerado += Number(p.monto_total);
      acc.totalRecaudado += Number(p.monto_pagado);
      return acc;
    },
    { pendiente: 0, parcial: 0, por_comprobar: 0, pagado: 0, vencido: 0, becado: 0, totalGenerado: 0, totalRecaudado: 0 } as Record<string, number>
  );

  const cards = [
    { label: "Total Generado", value: money(resumen.totalGenerado) },
    { label: "Total Recaudado", value: money(resumen.totalRecaudado) },
    { label: "Balance Pendiente", value: money(resumen.totalGenerado - resumen.totalRecaudado) },
  ];

  const totalPaginas = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));

  function hrefCon(params: Record<string, string | undefined>) {
    const usp = new URLSearchParams();
    const merged = { q: sp.q, categoria: sp.categoria, periodo: sp.periodo, tipo: sp.tipo, estado: sp.estado, page: String(page), ...params };
    for (const [k, v] of Object.entries(merged)) if (v) usp.set(k, v);
    return `/dashboard/finanzas?${usp.toString()}`;
  }

  return (
    <div className="p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900">Finanzas</h1>
          <p className="text-sm text-neutral-500">Gestión de cuotas y pagos</p>
        </div>
        {esStaff && (
          <div className="flex flex-wrap gap-2">
            <Link href="/dashboard/finanzas/reglas" className="rounded-md border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50">
              Reglas de cobro
            </Link>
            <Link href="/dashboard/finanzas/familias" className="rounded-md border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50">
              Cobro por familia
            </Link>
            <Link href="/dashboard/finanzas/generar" className="rounded-md border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50">
              Generar mensualidades
            </Link>
            <Link href="/dashboard/finanzas/nuevo" className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white hover:bg-primary-600">
              + Nuevo cobro
            </Link>
          </div>
        )}
      </div>

      {error && <div className="mt-4 rounded-md bg-error-bg px-3 py-2 text-sm text-error">{error.message}</div>}

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {cards.map((c) => (
          <div key={c.label} className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
            <div className="text-sm text-neutral-500">{c.label}</div>
            <div className="mt-1 text-2xl font-bold text-neutral-900">{c.value}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {(["pendiente", "parcial", "por_comprobar", "pagado", "vencido", "becado"] as const).map((estado) => (
          <span key={estado} className={`rounded-full px-3 py-1 text-xs font-medium ${ESTADO_STYLE[estado]}`}>
            {estado}: {resumen[estado]}
          </span>
        ))}
      </div>

      <form method="get" className="mt-6 flex flex-wrap gap-2 rounded-xl border border-neutral-200 bg-white p-4">
        <input
          type="text"
          name="q"
          defaultValue={sp.q ?? ""}
          placeholder="Buscar por estudiante..."
          className="min-w-[220px] flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
        />
        <select name="categoria" defaultValue={sp.categoria ?? ""} className="rounded-md border border-neutral-300 px-3 py-2 text-sm">
          <option value="">Categorías</option>
          {categorias?.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
        <select name="periodo" defaultValue={sp.periodo ?? ""} className="rounded-md border border-neutral-300 px-3 py-2 text-sm">
          <option value="">Todos los meses</option>
          {periodos.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <select name="estado" defaultValue={sp.estado ?? ""} className="rounded-md border border-neutral-300 px-3 py-2 text-sm">
          <option value="">Todos los pagos</option>
          {Object.keys(ESTADO_STYLE).map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
        <select name="tipo" defaultValue={sp.tipo ?? ""} className="rounded-md border border-neutral-300 px-3 py-2 text-sm">
          <option value="">Todos los tipos</option>
          {TIPOS_PAGO.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <button type="submit" className="rounded-md bg-dr-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-dr-neutral-800">
          Filtrar
        </button>
        {esStaff && (
          <a href={`/dashboard/finanzas/csv?${new URLSearchParams(Object.entries({ categoria: sp.categoria, periodo: sp.periodo, tipo: sp.tipo, estado: sp.estado }).filter(([, v]) => v) as [string, string][]).toString()}`} className="rounded-md border border-neutral-300 px-4 py-2 text-sm text-neutral-600 hover:bg-neutral-50">
            Exportar CSV
          </a>
        )}
      </form>

      <div className="mt-4 overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500">
            <tr>
              <th className="px-4 py-3">Alumno</th>
              <th className="px-4 py-3">Concepto</th>
              <th className="px-4 py-3">Total</th>
              <th className="px-4 py-3">Pagado</th>
              <th className="px-4 py-3">Estado</th>
              <th className="px-4 py-3">Vencimiento</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {pagos && pagos.length > 0 ? (
              pagos.map((p) => {
                const alumno = p.alumnos as unknown as { nombre: string; apellido: string } | null;
                return (
                  <tr key={p.id} className="cursor-pointer hover:bg-neutral-50">
                    <td className="px-4 py-3 font-medium text-neutral-900">
                      <Link href={`/dashboard/finanzas/${p.id}`} className="hover:text-primary-600 hover:underline">
                        {alumno?.nombre} {alumno?.apellido}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-neutral-600">
                      {conceptoPago(p)}
                      {p.descuento_motivo && <div className="text-xs text-neutral-400">Desc.: {p.descuento_motivo}</div>}
                    </td>
                    <td className="px-4 py-3 text-neutral-600">{money(Number(p.monto_total))}</td>
                    <td className="px-4 py-3 text-neutral-600">{money(Number(p.monto_pagado))}</td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_STYLE[estadoEfectivo(p, hoy)]}`}>{estadoEfectivo(p, hoy)}</span>
                    </td>
                    <td className="px-4 py-3 text-neutral-600">{p.fecha_vencimiento}</td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-neutral-400">Sin pagos que coincidan con los filtros.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex items-center justify-between text-sm text-neutral-500">
        <span>Mostrando {pagos?.length ?? 0} de {count ?? 0} pagos</span>
        <div className="flex items-center gap-2">
          <a href={hrefCon({ page: String(Math.max(1, page - 1)) })} className={`rounded-md border border-neutral-300 px-3 py-1.5 ${page <= 1 ? "pointer-events-none opacity-40" : "hover:bg-neutral-50"}`}>Anterior</a>
          <span>Página {page} de {totalPaginas}</span>
          <a href={hrefCon({ page: String(Math.min(totalPaginas, page + 1)) })} className={`rounded-md border border-neutral-300 px-3 py-1.5 ${page >= totalPaginas ? "pointer-events-none opacity-40" : "hover:bg-neutral-50"}`}>Siguiente</a>
        </div>
      </div>
    </div>
  );
}
