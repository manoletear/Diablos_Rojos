import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { TIPOS_PAGO } from "@/lib/pagos";
import { crearPago } from "../actions";

export default async function NuevoPagoPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  if (perfil?.rol !== "director" && perfil?.rol !== "admin") notFound();

  const { data: alumnos } = await supabase
    .from("alumnos")
    .select("id, nombre, apellido")
    .in("estado", ["matriculado", "en_prueba"])
    .order("apellido");

  return (
    <div className="p-6">
      <Link href="/dashboard/finanzas" className="text-sm text-primary-600 hover:underline">← Finanzas</Link>
      <h1 className="mt-1 text-2xl font-bold text-neutral-900">Nuevo cobro</h1>
      <p className="text-sm text-neutral-500">
        Para cobros únicos (buzo, torneo, viaje...). Las mensualidades del mes se crean todas juntas en{" "}
        <Link href="/dashboard/finanzas/generar" className="text-primary-600 hover:underline">Generar mensualidades</Link>.
      </p>

      <form action={crearPago} className="mt-6 max-w-xl space-y-4 rounded-xl border border-neutral-200 bg-white p-6">
        <div>
          <label className="block text-sm font-medium text-neutral-700">Alumno</label>
          <select name="alumno_id" required className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm">
            <option value="">Seleccionar</option>
            {alumnos?.map((a) => <option key={a.id} value={a.id}>{a.apellido}, {a.nombre}</option>)}
          </select>
        </div>
        <div className="flex gap-3">
          <div className="w-44">
            <label className="block text-sm font-medium text-neutral-700">Tipo</label>
            <select name="tipo" defaultValue="uniforme" className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm">
              {TIPOS_PAGO.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div className="flex-1">
            <label className="block text-sm font-medium text-neutral-700">Descripción</label>
            <input name="descripcion" placeholder="Buzo talla 12, Torneo Viña 2027..." className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
        </div>
        <div className="flex gap-3">
          <div className="flex-1">
            <label className="block text-sm font-medium text-neutral-700">Monto</label>
            <input type="number" name="monto_total" required min={1} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <div className="flex-1">
            <label className="block text-sm font-medium text-neutral-700">Vencimiento</label>
            <input type="date" name="fecha_vencimiento" className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <div className="flex-1">
            <label className="block text-sm font-medium text-neutral-700">Periodo (opcional)</label>
            <input name="periodo" placeholder="diciembre de 2026" className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
        </div>
        <div className="flex gap-3 border-t border-neutral-100 pt-4">
          <div className="w-40">
            <label className="block text-sm font-medium text-neutral-700">Descuento ($)</label>
            <input type="number" name="descuento_monto" min={0} defaultValue={0} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <div className="flex-1">
            <label className="block text-sm font-medium text-neutral-700">Motivo del descuento</label>
            <input name="descuento_motivo" placeholder="Hermano, beca, acuerdo..." className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
        </div>
        <button type="submit" className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white hover:bg-primary-600">
          Crear cobro
        </button>
      </form>
    </div>
  );
}
