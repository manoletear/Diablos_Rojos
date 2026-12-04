import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { FormConResultado } from "@/components/form-con-resultado";
import { generarMensualidades, guardarConfiguracionFinanciera } from "../actions";

export default async function GenerarMensualidadesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  if (perfil?.rol !== "director" && perfil?.rol !== "admin") notFound();

  const { data: config } = await supabase
    .from("configuracion_financiera")
    .select("mensualidad_default, dia_vencimiento, descuento_hermano_2_pct, descuento_hermano_3_pct")
    .eq("id", true)
    .maybeSingle();

  const hoy = new Date();
  const mesSiguiente = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 1);
  const mesDefault = `${mesSiguiente.getFullYear()}-${String(mesSiguiente.getMonth() + 1).padStart(2, "0")}`;
  const dia = String(config?.dia_vencimiento ?? 5).padStart(2, "0");
  const vencimientoDefault = `${mesDefault}-${dia}`;

  return (
    <div className="p-6">
      <Link href="/dashboard/finanzas" className="text-sm text-primary-600 hover:underline">← Finanzas</Link>
      <h1 className="mt-1 text-2xl font-bold text-neutral-900">Generar mensualidades</h1>
      <p className="text-sm text-neutral-500">
        Crea la mensualidad del mes para todos los alumnos matriculados que aún no la tengan. Aplica beca y descuento por
        hermano, y deja escrito el motivo de cada descuento.
      </p>

      <FormConResultado
        action={generarMensualidades}
        boton="Generar mensualidades"
        className="mt-6 max-w-xl space-y-4 rounded-xl border border-neutral-200 bg-white p-6"
      >
        <div className="flex gap-3">
          <div className="flex-1">
            <label className="block text-sm font-medium text-neutral-700">Mes</label>
            <input type="month" name="mes" required defaultValue={mesDefault} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <div className="flex-1">
            <label className="block text-sm font-medium text-neutral-700">Vencimiento</label>
            <input type="date" name="fecha_vencimiento" required defaultValue={vencimientoDefault} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
        </div>
        <p className="text-xs text-neutral-500">
          Monto: cuota personalizada del alumno → mensualidad de su categoría → mensualidad por defecto. No duplica: si un
          alumno ya tiene la mensualidad de ese mes, se salta.
        </p>
      </FormConResultado>

      <form action={guardarConfiguracionFinanciera} className="mt-6 max-w-xl space-y-4 rounded-xl border border-neutral-200 bg-white p-6">
        <div className="font-semibold text-neutral-900">Configuración de cobro</div>
        <div className="flex gap-3">
          <div className="flex-1">
            <label className="block text-sm font-medium text-neutral-700">Mensualidad por defecto</label>
            <input type="number" name="mensualidad_default" defaultValue={config?.mensualidad_default ?? ""} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <div className="w-40">
            <label className="block text-sm font-medium text-neutral-700">Día de vencimiento</label>
            <input type="number" min={1} max={28} name="dia_vencimiento" defaultValue={config?.dia_vencimiento ?? 5} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
        </div>
        <div className="flex gap-3">
          <div className="flex-1">
            <label className="block text-sm font-medium text-neutral-700">Descuento 2° hermano (%)</label>
            <input type="number" step="0.1" min={0} max={100} name="descuento_hermano_2_pct" defaultValue={config?.descuento_hermano_2_pct ?? 0} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <div className="flex-1">
            <label className="block text-sm font-medium text-neutral-700">Descuento 3° hermano y más (%)</label>
            <input type="number" step="0.1" min={0} max={100} name="descuento_hermano_3_pct" defaultValue={config?.descuento_hermano_3_pct ?? 0} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
        </div>
        <p className="text-xs text-neutral-500">
          Hermanos = alumnos matriculados con el mismo apoderado titular; el mayor paga completo. No se aplica sobre cuotas
          personalizadas (ya son un precio acordado).
        </p>
        <button type="submit" className="rounded-md bg-dr-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-dr-neutral-800">
          Guardar configuración
        </button>
      </form>
    </div>
  );
}
