import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { FormConResultado } from "@/components/form-con-resultado";
import { etiquetaRegla, type ReglaCobro } from "@/lib/mensualidades";
import { money } from "@/lib/pagos";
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

  const [{ data: reglasRaw }, { data: categorias }, { data: asignaciones }, { data: alumnos }, { data: config }, mora] = await Promise.all([
    supabase.from("reglas_cobro").select("*").order("tipo").order("prioridad"),
    supabase.from("categorias").select("id, nombre").order("nombre"),
    supabase.from("reglas_cobro_alumnos").select("regla_id, alumno_id, alumnos(nombre, apellido)"),
    supabase.from("alumnos").select("id, nombre, apellido").eq("estado", "matriculado").order("apellido"),
    supabase.from("configuracion_financiera").select("mensualidad_default, dia_vencimiento, descuento_maximo_pct").eq("id", true).maybeSingle(),
    contarRecargosMora(),
  ]);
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
