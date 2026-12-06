import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchTodasLasFilas } from "@/lib/supabase/paginar";
import { hoyChile, money } from "@/lib/pagos";
import { kpisCobranza, rachaAusencias, serieMensual, type AbonoKpi, type PagoKpi } from "@/lib/kpis";

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

function Tarjeta({ titulo, valor, detalle, alerta }: { titulo: string; valor: string; detalle?: string; alerta?: boolean }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <div className="text-xs text-neutral-500">{titulo}</div>
      <div className={`mt-1 text-2xl font-bold ${alerta ? "text-error" : "text-neutral-900"}`}>{valor}</div>
      {detalle && <div className="mt-0.5 text-xs text-neutral-400">{detalle}</div>}
    </div>
  );
}

// Vista para el comité semanal (diagnóstico de María José, "Lo que le falta
// frente a Telar"): cobranza, retención y alertas en una sola pantalla.
export default async function DashboardEjecutivoPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  if (perfil?.rol !== "director" && perfil?.rol !== "admin") notFound();

  const hoy = hoyChile();
  const mes = sp.mes && /^\d{4}-\d{2}$/.test(sp.mes) ? sp.mes : hoy.slice(0, 7);

  const [pagos, abonos, alumnos, sesiones, registros, { count: partidosSinCerrar }] = await Promise.all([
    fetchTodasLasFilas<PagoKpi>(supabase, "pagos", "id, alumno_id, estado, monto_total, monto_pagado, fecha_vencimiento, fecha_registro"),
    fetchTodasLasFilas<AbonoKpi>(supabase, "pagos_transacciones", "pago_id, monto, created_at, estado_aprobacion"),
    fetchTodasLasFilas<{ id: string; nombre: string; apellido: string; estado: string; beca_pct: number | null; beca_hasta: string | null; categorias: { nombre: string } | null }>(
      supabase,
      "alumnos",
      "id, nombre, apellido, estado, beca_pct, beca_hasta, categorias(nombre)"
    ),
    fetchTodasLasFilas<{ id: string; fecha: string }>(supabase, "sesiones_entrenamiento", "id, fecha"),
    fetchTodasLasFilas<{ alumno_id: string; sesion_id: string; estado: string }>(supabase, "registros_asistencia", "alumno_id, sesion_id, estado"),
    supabase
      .from("partidos")
      .select("id", { count: "exact", head: true })
      .in("estado", ["programado", "en_curso"])
      .lt("fecha_hora", new Date(`${hoy}T00:00:00-03:00`).toISOString()),
  ]);

  const activos = alumnos.filter((a) => a.estado === "matriculado");
  const enPrueba = alumnos.filter((a) => a.estado === "en_prueba").length;
  const k = kpisCobranza(pagos, abonos, activos.length, mes, hoy);
  const serie = serieMensual(pagos, abonos, mes, 6);
  const maxSerie = Math.max(1, ...serie.flatMap((x) => [x.generado, x.recaudado]));
  const nombre = new Map(alumnos.map((a) => [a.id, `${a.nombre} ${a.apellido}`]));
  const categoria = new Map(alumnos.map((a) => [a.id, a.categorias?.nombre ?? "—"]));

  const becados = activos.filter((a) => Number(a.beca_pct ?? 0) > 0);
  const becasSinFecha = becados.filter((a) => !a.beca_hasta).length;
  const becasVencidas = becados.filter((a) => a.beca_hasta && a.beca_hasta < hoy).length;

  const fechaSesion = new Map(sesiones.map((s) => [s.id, s.fecha]));
  const historial = new Map<string, { fecha: string; estado: string }[]>();
  for (const r of registros) {
    const fecha = fechaSesion.get(r.sesion_id);
    if (!fecha) continue;
    if (!historial.has(r.alumno_id)) historial.set(r.alumno_id, []);
    historial.get(r.alumno_id)!.push({ fecha, estado: r.estado });
  }
  const activosIds = new Set(activos.map((a) => a.id).concat(alumnos.filter((a) => a.estado === "en_prueba").map((a) => a.id)));
  const enRiesgo = [...historial.entries()]
    .filter(([id]) => activosIds.has(id))
    .map(([id, h]) => ({ id, racha: rachaAusencias(h) }))
    .filter((x) => x.racha >= 3)
    .sort((a, b) => b.racha - a.racha);

  const [anio, m] = mes.split("-").map(Number);
  const etiquetaMes = `${MESES[m - 1]} ${anio}`;

  return (
    <div className="p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900">Dashboard ejecutivo</h1>
          <p className="text-sm text-neutral-500">Cobranza, retención y alertas para el comité · {etiquetaMes}</p>
        </div>
        <form method="get" className="flex items-end gap-2">
          <input type="month" name="mes" defaultValue={mes} className="rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          <button className="rounded-md bg-dr-neutral-900 px-4 py-2 text-sm font-medium text-white">Ver</button>
        </form>
      </div>

      {!k.hayAbonos && (
        <div className="mt-4 rounded-md border border-warning bg-warning-bg px-4 py-3 text-sm text-warning">
          Todavía no hay ningún pago registrado en TAKTIK (se siguen anotando en Telar), así que la cobranza aparece en 0 y la
          cartera 100% vencida. Los indicadores de cobro se vuelven reales cuando los pagos se registren aquí (Finanzas →
          Cobro por familia).
        </div>
      )}

      <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tarjeta titulo="Ingreso promedio por alumno" valor={money(k.ingresoPromedioPorAlumno)} detalle={`Recaudado ${etiquetaMes} / ${activos.length} matriculados`} />
        <Tarjeta titulo="Tasa de cobro" valor={pct(k.tasaCobro)} detalle="Pagado de lo ya vencido" alerta={k.tasaCobro !== null && k.tasaCobro < 0.8} />
        <Tarjeta titulo="Cartera vencida" valor={pct(k.pctCarteraVencida)} detalle={`${money(k.carteraVencida)} de ${money(k.cartera)} por cobrar`} alerta={(k.pctCarteraVencida ?? 0) > 0.2} />
        <Tarjeta
          titulo="Días promedio de cobranza"
          valor={k.diasPromedioCobranza === null ? "—" : `${k.diasPromedioCobranza} días`}
          detalle={k.cuotasPagadasConDato ? `Sobre ${k.cuotasPagadasConDato} cuotas pagadas` : "Sin cuotas pagadas registradas"}
        />
        <Tarjeta titulo={`Facturado ${etiquetaMes}`} valor={money(k.generadoMes)} detalle={`${money(k.facturacionPromedioPorAlumno)} por alumno`} />
        <Tarjeta titulo={`Recaudado ${etiquetaMes}`} valor={money(k.recaudadoMes)} />
        <Tarjeta titulo="Alumnos" valor={String(activos.length)} detalle={`matriculados · ${enPrueba} en prueba`} />
        <Tarjeta
          titulo="Becas"
          valor={String(becados.length)}
          detalle={`${becasSinFecha} sin fecha · ${becasVencidas} vencidas`}
          alerta={becasSinFecha > 0 || becasVencidas > 0}
        />
      </div>

      <div className="mt-6 rounded-xl border border-neutral-200 bg-white p-5">
        <div className="font-semibold text-neutral-900">Facturado vs recaudado · últimos 6 meses</div>
        <p className="text-xs text-neutral-400">Facturado según mes de vencimiento de la cuota; recaudado según fecha del pago.</p>
        <div className="mt-4 flex h-40 items-end gap-4">
          {serie.map((x) => {
            const [a2, m2] = x.mes.split("-").map(Number);
            return (
              <div key={x.mes} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex h-32 w-full items-end justify-center gap-1">
                  <div className="w-1/3 rounded-t bg-neutral-300" style={{ height: `${(x.generado / maxSerie) * 100}%` }} title={`Facturado ${money(x.generado)}`} />
                  <div className="w-1/3 rounded-t bg-primary-500" style={{ height: `${(x.recaudado / maxSerie) * 100}%` }} title={`Recaudado ${money(x.recaudado)}`} />
                </div>
                <div className="text-xs text-neutral-500">{MESES[m2 - 1]} {String(a2).slice(2)}</div>
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex gap-4 text-xs text-neutral-500">
          <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-neutral-300" />Facturado</span>
          <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-primary-500" />Recaudado</span>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <div className="font-semibold text-neutral-900">Pagos vencidos hace más de 15 días</div>
            <Link href="/dashboard/finanzas/familias" className="text-xs text-primary-600 hover:underline">Cobrar por familia</Link>
          </div>
          <p className={`mt-1 text-sm ${k.vencidos15.cuotas ? "text-error" : "text-neutral-500"}`}>
            {k.vencidos15.cuotas} cuota(s) · {k.vencidos15.alumnos.length} alumno(s) · {money(k.vencidos15.monto)}
          </p>
          <div className="mt-2 max-h-64 overflow-y-auto text-sm">
            {k.vencidos15.alumnos.slice(0, 50).map((id) => (
              <Link key={id} href={`/dashboard/alumnos/${id}`} className="flex justify-between py-0.5 hover:underline">
                <span className="text-neutral-700">{nombre.get(id) ?? "—"}</span>
                <span className="text-xs text-neutral-400">{categoria.get(id)}</span>
              </Link>
            ))}
            {k.vencidos15.alumnos.length > 50 && <div className="pt-1 text-xs text-neutral-400">y {k.vencidos15.alumnos.length - 50} más…</div>}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <div className="font-semibold text-neutral-900">3 o más entrenamientos seguidos sin venir</div>
            <Link href="/dashboard/asistencias/reporte" className="text-xs text-primary-600 hover:underline">Reporte de asistencia</Link>
          </div>
          <p className={`mt-1 text-sm ${enRiesgo.length ? "text-warning" : "text-neutral-500"}`}>
            {enRiesgo.length} alumno(s) en riesgo de abandono
            {registros.length === 0 && " · todavía no se pasa lista en TAKTIK"}
          </p>
          <div className="mt-2 max-h-64 overflow-y-auto text-sm">
            {enRiesgo.map((r) => (
              <Link key={r.id} href={`/dashboard/alumnos/${r.id}`} className="flex justify-between py-0.5 hover:underline">
                <span className="text-neutral-700">{nombre.get(r.id) ?? "—"}</span>
                <span className="text-xs text-warning">{r.racha} seguidas</span>
              </Link>
            ))}
          </div>
        </div>
      </div>

      {(partidosSinCerrar ?? 0) > 0 && (
        <Link href="/dashboard/partidos/tablero" className="mt-4 block rounded-md border border-warning bg-warning-bg px-4 py-3 text-sm text-warning hover:underline">
          {partidosSinCerrar} partido(s) con fecha pasada siguen sin cerrar (programado o en curso) →
        </Link>
      )}
    </div>
  );
}
