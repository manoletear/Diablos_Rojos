import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { FormConResultado } from "@/components/form-con-resultado";
import { etiquetaRegla, type ReglaCobro } from "@/lib/mensualidades";
import { hoyChile, money } from "@/lib/pagos";
import { aplicarRecargosMora, asignarConvenio, contarRecargosMora, guardarConfiguracionFinanciera, quitarConvenio } from "../actions";
import ReglaForm from "./regla-form";

const NOMBRE_TIPO: Record<string, string> = {
  hermano: "Hermano",
  periodo: "Periodo",
  convenio: "Convenio",
  pronto_pago: "Pronto pago",
  mora: "Mora",
};

export default async function ReglasCobroPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  if (perfil?.rol !== "director" && perfil?.rol !== "admin") notFound();

  const [{ data: reglasRaw }, { data: categorias }, { data: asignaciones }, { data: alumnos }, { data: config }, mora, { data: becados }] = await Promise.all([
    supabase.from("reglas_cobro").select("*").order("tipo").order("prioridad"),
    supabase.from("categorias").select("id, nombre").order("nombre"),
    supabase.from("reglas_cobro_alumnos").select("regla_id, alumno_id, alumnos(nombre, apellido)"),
    supabase.from("alumnos").select("id, nombre, apellido").eq("estado", "matriculado").order("apellido"),
    supabase.from("configuracion_financiera").select("mensualidad_default, dia_vencimiento, descuento_maximo_pct").eq("id", true).maybeSingle(),
    contarRecargosMora(),
    supabase
      .from("alumnos")
      .select("id, nombre, apellido, beca_pct, beca_motivo, beca_hasta, categorias(nombre)")
      .eq("estado", "matriculado")
      .gt("beca_pct", 0)
      .order("beca_hasta", { ascending: true, nullsFirst: true }),
  ]);
  const hoy = hoyChile();
  const en60 = new Date(new Date(`${hoy}T12:00:00Z`).getTime() + 60 * 86400000).toISOString().slice(0, 10);
  const estadoBeca = (hasta: string | null) =>
    !hasta ? "sin_fecha" : hasta < hoy ? "vencida" : hasta <= en60 ? "por_vencer" : "vigente";
  const conteoBecas = { sin_fecha: 0, vencida: 0, por_vencer: 0, vigente: 0 } as Record<string, number>;
  for (const b of becados ?? []) conteoBecas[estadoBeca(b.beca_hasta)]++;
  const reglas = (reglasRaw ?? []) as ReglaCobro[];
  const catNombre = new Map((categorias ?? []).map((c) => [c.id, c.nombre]));

  return (
    <div className="p-6">
      <Link href="/dashboard/finanzas" className="text-sm text-primary-600 hover:underline">← Finanzas</Link>
      <h1 className="mt-1 text-2xl font-bold text-neutral-900">Reglas de cobro</h1>
      <p className="max-w-3xl text-sm text-neutral-500">
        Descuentos y recargos que se aplican solos al generar mensualidades y al registrar pagos. Orden: beca del alumno →
        reglas por prioridad (menor número primero) → tope. Cada cuota deja escrito qué regla se aplicó.
      </p>

      <div className="mt-6 space-y-3">
        {reglas.map((r) => (
          <details key={r.id} className="rounded-xl border border-neutral-200 bg-white p-4">
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${r.activa ? "bg-success-bg text-success" : "bg-neutral-100 text-neutral-500"}`}>
                {r.activa ? "Activa" : "Inactiva"}
              </span>
              <span className="rounded border border-neutral-300 px-2 py-0.5 text-xs">{NOMBRE_TIPO[r.tipo]}</span>
              <span className="font-medium text-neutral-900">{etiquetaRegla(r)}</span>
              <span className="text-xs text-neutral-500">
                {r.tipo === "periodo" && `${r.vigente_desde} → ${r.vigente_hasta}`}
                {r.tipo === "pronto_pago" && `pagando ${r.dias} día(s) antes del vencimiento`}
                {r.tipo === "mora" && `${r.dias} día(s) de gracia`}
                {r.categoria_id && ` · solo ${catNombre.get(r.categoria_id) ?? "categoría"}`}
                {!r.acumulable && " · no acumulable"}
                {` · prioridad ${r.prioridad}`}
              </span>
            </summary>
            <div className="mt-4 border-t border-neutral-100 pt-4">
              <ReglaForm regla={r} categorias={categorias ?? []} />

              {r.tipo === "convenio" && (
                <div className="mt-4 border-t border-neutral-100 pt-4">
                  <div className="text-xs font-medium text-neutral-600">Alumnos con este convenio</div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {(asignaciones ?? [])
                      .filter((x) => x.regla_id === r.id)
                      .map((x) => {
                        const al = x.alumnos as unknown as { nombre: string; apellido: string } | null;
                        return (
                          <form key={x.alumno_id} action={quitarConvenio.bind(null, r.id, x.alumno_id)} className="flex items-center gap-1 rounded bg-neutral-100 px-2 py-0.5 text-xs">
                            {al?.nombre} {al?.apellido}
                            <button type="submit" className="text-neutral-400 hover:text-error" title="Quitar del convenio">×</button>
                          </form>
                        );
                      })}
                  </div>
                  <form action={asignarConvenio.bind(null, r.id)} className="mt-2 flex gap-2">
                    <select name="alumno_id" required className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm">
                      <option value="">Agregar alumno...</option>
                      {alumnos?.map((a) => (
                        <option key={a.id} value={a.id}>{a.apellido}, {a.nombre}</option>
                      ))}
                    </select>
                    <button type="submit" className="rounded-md bg-dr-neutral-900 px-4 py-2 text-sm font-medium text-white">Agregar</button>
                  </form>
                </div>
              )}
            </div>
          </details>
        ))}
        {reglas.length === 0 && <div className="text-sm text-neutral-400">Sin reglas todavía.</div>}
      </div>

      <div className="mt-6 rounded-xl border border-neutral-200 bg-white p-5">
        <div className="font-semibold text-neutral-900">Nueva regla</div>
        <div className="mt-3">
          <ReglaForm categorias={categorias ?? []} />
        </div>
      </div>

      <form action={guardarConfiguracionFinanciera} className="mt-6 rounded-xl border border-neutral-200 bg-white p-5">
        <div className="font-semibold text-neutral-900">Configuración general</div>
        <div className="mt-3 flex flex-wrap gap-3">
          <div className="w-48">
            <label className="block text-xs font-medium text-neutral-600">Mensualidad por defecto</label>
            <input type="number" name="mensualidad_default" defaultValue={config?.mensualidad_default ?? ""} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <div className="w-40">
            <label className="block text-xs font-medium text-neutral-600">Día de vencimiento</label>
            <input type="number" min={1} max={28} name="dia_vencimiento" defaultValue={config?.dia_vencimiento ?? 5} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <div className="w-56">
            <label className="block text-xs font-medium text-neutral-600">Tope de descuento por reglas (%)</label>
            <input type="number" min={0} max={100} step="0.1" name="descuento_maximo_pct" placeholder="Sin tope" defaultValue={config?.descuento_maximo_pct ?? ""} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
        </div>
        <p className="mt-2 text-xs text-neutral-500">El tope no incluye la beca del alumno (es una decisión aparte de la dirección).</p>
        <button type="submit" className="mt-3 rounded-md bg-dr-neutral-900 px-4 py-2 text-sm font-medium text-white">Guardar</button>
      </form>

      <div className="mt-6 rounded-xl border border-neutral-200 bg-white p-5">
        <div className="font-semibold text-neutral-900">Becas ({(becados ?? []).length} matriculados)</div>
        <p className="text-xs text-neutral-500">
          {conteoBecas.sin_fecha} sin fecha de término · {conteoBecas.por_vencer} vencen en 60 días · {conteoBecas.vencida} vencidas
          (ya no se descuentan). Se editan en la ficha del alumno → Editar → Cobro del alumno.
        </p>
        <div className="mt-3 max-h-96 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-neutral-500">
              <tr>
                <th className="px-2 py-1">Alumno</th>
                <th className="px-2 py-1">Beca</th>
                <th className="px-2 py-1">Motivo</th>
                <th className="px-2 py-1">Hasta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {(becados ?? []).map((b) => {
                const e = estadoBeca(b.beca_hasta);
                return (
                  <tr key={b.id}>
                    <td className="px-2 py-1">
                      <Link href={`/dashboard/alumnos/${b.id}/editar`} className="text-neutral-900 hover:underline">{b.nombre} {b.apellido}</Link>
                      <span className="ml-1 text-xs text-neutral-400">{(b.categorias as unknown as { nombre: string } | null)?.nombre}</span>
                    </td>
                    <td className="px-2 py-1">{Number(b.beca_pct)}%</td>
                    <td className="px-2 py-1 text-neutral-600">{b.beca_motivo ?? <span className="text-warning">Sin motivo</span>}</td>
                    <td className="px-2 py-1">
                      <span className={e === "vencida" ? "text-error" : e === "por_vencer" ? "text-warning" : e === "sin_fecha" ? "text-warning" : "text-neutral-600"}>
                        {b.beca_hasta ?? "Sin fecha"}{e === "vencida" && " (vencida)"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="mt-6 rounded-xl border border-neutral-200 bg-white p-5">
        <div className="font-semibold text-neutral-900">Recargos por mora</div>
        {mora.cuotas > 0 ? (
          <FormConResultado action={aplicarRecargosMora} boton={`Aplicar recargo a ${mora.cuotas} cuota(s)`} className="mt-2 space-y-2">
            <p className="text-sm text-neutral-600">
              {mora.cuotas} cuota(s) impagas pasaron los días de gracia. Recargo total: {money(mora.total)}. Se aplica una
              sola vez por cuota.
            </p>
          </FormConResultado>
        ) : (
          <p className="mt-2 text-sm text-neutral-500">
            {reglas.some((r) => r.tipo === "mora" && r.activa)
              ? "Ninguna cuota impaga pasó los días de gracia todavía."
              : "No hay regla de mora activa."}
          </p>
        )}
      </div>
    </div>
  );
}
