import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { FormConResultado } from "@/components/form-con-resultado";
import { etiquetaRegla, type ReglaCobro } from "@/lib/mensualidades";
import { generarMensualidades, simularMensualidades } from "../actions";

function CamposMes({ mes, vencimiento }: { mes: string; vencimiento: string }) {
  return (
    <div className="flex gap-3">
      <div className="flex-1">
        <label className="block text-sm font-medium text-neutral-700">Mes</label>
        <input type="month" name="mes" required defaultValue={mes} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
      </div>
      <div className="flex-1">
        <label className="block text-sm font-medium text-neutral-700">Vencimiento</label>
        <input type="date" name="fecha_vencimiento" required defaultValue={vencimiento} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
      </div>
    </div>
  );
}

export default async function GenerarMensualidadesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  if (perfil?.rol !== "director" && perfil?.rol !== "admin") notFound();

  const [{ data: config }, { data: reglas }] = await Promise.all([
    supabase.from("configuracion_financiera").select("dia_vencimiento, descuento_maximo_pct").eq("id", true).maybeSingle(),
    supabase.from("reglas_cobro").select("*").eq("activa", true).order("prioridad"),
  ]);

  const hoy = new Date();
  const mesSiguiente = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 1);
  const mesDefault = `${mesSiguiente.getFullYear()}-${String(mesSiguiente.getMonth() + 1).padStart(2, "0")}`;
  const vencimientoDefault = `${mesDefault}-${String(config?.dia_vencimiento ?? 5).padStart(2, "0")}`;

  return (
    <div className="p-6">
      <Link href="/dashboard/finanzas" className="text-sm text-primary-600 hover:underline">← Finanzas</Link>
      <h1 className="mt-1 text-2xl font-bold text-neutral-900">Generar mensualidades</h1>
      <p className="text-sm text-neutral-500">
        Crea la mensualidad del mes para los matriculados que aún no la tengan, aplicando beca y las reglas de cobro activas.
        Simula primero: no escribe nada.
      </p>

      <div className="mt-4 max-w-xl rounded-xl border border-neutral-200 bg-white p-4 text-sm">
        <div className="flex items-center justify-between">
          <span className="font-medium text-neutral-900">Reglas activas</span>
          <Link href="/dashboard/finanzas/reglas" className="text-xs text-primary-600 hover:underline">Administrar reglas</Link>
        </div>
        <ul className="mt-2 space-y-1 text-neutral-600">
          {((reglas ?? []) as ReglaCobro[]).map((r) => (
            <li key={r.id}>· {etiquetaRegla(r)}</li>
          ))}
          {(reglas ?? []).length === 0 && <li className="text-neutral-400">Ninguna (solo se aplica la beca de cada alumno).</li>}
          {config?.descuento_maximo_pct != null && <li>· Tope de descuento por reglas: {Number(config.descuento_maximo_pct)}%</li>}
        </ul>
      </div>

      <FormConResultado action={simularMensualidades} boton="Simular" className="mt-4 max-w-xl space-y-4 rounded-xl border border-neutral-200 bg-white p-6">
        <div className="font-semibold text-neutral-900">1. Simular</div>
        <CamposMes mes={mesDefault} vencimiento={vencimientoDefault} />
      </FormConResultado>

      <FormConResultado action={generarMensualidades} boton="Generar mensualidades" className="mt-4 max-w-xl space-y-4 rounded-xl border border-neutral-200 bg-white p-6">
        <div className="font-semibold text-neutral-900">2. Generar</div>
        <CamposMes mes={mesDefault} vencimiento={vencimientoDefault} />
        <p className="text-xs text-neutral-500">
          Monto: cuota personalizada del alumno → mensualidad de su categoría → mensualidad por defecto. No duplica: si un
          alumno ya tiene la mensualidad de ese mes, se salta.
        </p>
      </FormConResultado>
    </div>
  );
}
