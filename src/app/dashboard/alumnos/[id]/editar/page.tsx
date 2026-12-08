import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { actualizarAlumno, crearMedicion, guardarCobroAlumno, guardarFichaMedica, revisarAlertaMedicion } from "../../actions";
import { MedicionFila } from "@/components/medicion-fila";
import { COLUMNAS_MEDICION, type Medicion } from "@/lib/antropometria";
import { hoyChile } from "@/lib/pagos";
import { AlumnoFormFields } from "@/components/alumno-form";

export default async function EditarAlumnoPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  const esStaff = perfil?.rol === "director" || perfil?.rol === "admin";

  const [{ data: alumno }, { data: categorias }, { data: sedes }, { data: mediciones }, { data: ficha }] = await Promise.all([
    supabase.from("alumnos").select("*").eq("id", id).single(),
    supabase.from("categorias").select("id, nombre").order("nombre"),
    supabase.from("sedes").select("id, nombre").order("nombre"),
    supabase
      .from("mediciones_antropometricas")
      .select(COLUMNAS_MEDICION)
      .eq("alumno_id", id)
      .order("fecha_medicion", { ascending: false }),
    supabase
      .from("fichas_medicas")
      .select("grupo_sanguineo, alergias, condiciones_medicas, seguro_escolar, nombre_seguro")
      .eq("alumno_id", id)
      .maybeSingle(),
  ]);

  if (!alumno) notFound();

  const actualizarConId = actualizarAlumno.bind(null, id);
  const crearMedicionConId = crearMedicion.bind(null, id);
  const guardarFichaConId = guardarFichaMedica.bind(null, id);
  const guardarCobroConId = guardarCobroAlumno.bind(null, id);
  const hoy = new Date().toISOString().slice(0, 10);
  const becaVencida = alumno.beca_pct && alumno.beca_hasta && alumno.beca_hasta < hoy;

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold text-neutral-900">Editar Alumno</h1>
      <p className="text-sm text-neutral-500">{alumno.nombre} {alumno.apellido}</p>

      <form action={actualizarConId} className="mt-6 max-w-xl space-y-4 rounded-xl border border-neutral-200 bg-white p-6">
        <AlumnoFormFields categorias={categorias ?? []} sedes={sedes ?? []} defaultValues={alumno} />
        <button type="submit" className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white hover:bg-primary-600">
          Guardar Cambios
        </button>
      </form>

      {esStaff && (
        <form action={guardarCobroConId} className="mt-6 max-w-xl space-y-4 rounded-xl border border-neutral-200 bg-white p-6">
          <div className="font-semibold text-neutral-900">Cobro del alumno</div>
          {becaVencida && <div className="rounded-md bg-warning-bg px-3 py-2 text-sm text-warning">La beca venció el {alumno.beca_hasta}: las mensualidades nuevas se cobran completas.</div>}
          <div className="flex flex-wrap gap-3">
            <div className="w-28">
              <label className="block text-sm font-medium text-neutral-700">Beca (%)</label>
              <input type="number" name="beca_pct" min={0} max={100} step="1" defaultValue={alumno.beca_pct ?? ""} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
            </div>
            <div className="w-40">
              <label className="block text-sm font-medium text-neutral-700">Vigente hasta</label>
              <input type="date" name="beca_hasta" defaultValue={alumno.beca_hasta ?? ""} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
            </div>
            <div className="min-w-[160px] flex-1">
              <label className="block text-sm font-medium text-neutral-700">Motivo</label>
              <input name="beca_motivo" defaultValue={alumno.beca_motivo ?? ""} placeholder="Deportiva, socioeconómica..." className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
            </div>
          </div>
          <div className="w-56">
            <label className="block text-sm font-medium text-neutral-700">Cuota personalizada ($)</label>
            <input type="number" name="cuota_personalizada" min={1} defaultValue={alumno.cuota_personalizada ?? ""} placeholder="Usa la de su categoría" className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <p className="text-xs text-neutral-500">Aplica a las mensualidades que se generen desde ahora; las ya creadas no cambian. La cuota personalizada no recibe descuento por hermano ni convenio.</p>
          <button type="submit" className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white hover:bg-primary-600">Guardar cobro</button>
        </form>
      )}

      {esStaff && (
        <form action={guardarFichaConId} className="mt-6 max-w-xl space-y-4 rounded-xl border border-neutral-200 bg-white p-6">
          <div className="font-semibold text-neutral-900">Ficha médica</div>
          <div className="flex gap-3">
            <div className="w-40">
              <label className="block text-sm font-medium text-neutral-700">Grupo sanguíneo</label>
              <select name="grupo_sanguineo" defaultValue={ficha?.grupo_sanguineo ?? ""} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm">
                <option value="">Sin dato</option>
                {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            </div>
            <div className="flex-1">
              <label className="block text-sm font-medium text-neutral-700">Seguro / previsión</label>
              <input name="nombre_seguro" defaultValue={ficha?.nombre_seguro ?? ""} placeholder="Fonasa, Isapre..." className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
              <label className="mt-2 flex items-center gap-2 text-sm text-neutral-600">
                <input type="checkbox" name="seguro_escolar" defaultChecked={ficha?.seguro_escolar ?? false} />
                Tiene seguro escolar
              </label>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-neutral-700">Alergias</label>
            <textarea name="alergias" rows={2} defaultValue={ficha?.alergias ?? ""} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-neutral-700">Condiciones médicas</label>
            <textarea name="condiciones_medicas" rows={2} defaultValue={ficha?.condiciones_medicas ?? ""} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <button type="submit" className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white hover:bg-primary-600">
            Guardar ficha médica
          </button>
        </form>
      )}

      <div className="mt-6 max-w-xl rounded-xl border border-neutral-200 bg-white p-6">
        <div className="font-semibold text-neutral-900">Evaluaciones (mediciones antropométricas)</div>
        <p className="mt-1 text-xs text-neutral-400">
          {alumno.sexo
            ? "IMC, percentil OMS 2007 (5-19 años) y alertas se calculan solos al registrar."
            : "Falta el sexo del alumno (arriba) para poder calcular percentil OMS."}
        </p>

        <div className="mt-4 space-y-2">
          {mediciones && mediciones.length > 0 ? (
            (mediciones as unknown as Medicion[]).map((m) => (
              <MedicionFila
                key={m.id}
                m={m}
                sexo={alumno.sexo}
                accionRevisar={revisarAlertaMedicion.bind(null, m.id, id)}
              />
            ))
          ) : (
            <div className="text-sm text-neutral-400">Sin evaluaciones registradas todavía.</div>
          )}
        </div>

        <form action={crearMedicionConId} className="mt-4 flex flex-wrap items-end gap-2 border-t border-neutral-200 pt-4">
          <div>
            <label className="block text-xs font-medium text-neutral-600">Fecha</label>
            <input type="date" name="fecha_medicion" required defaultValue={hoyChile()} className="mt-1 rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-600">Peso (kg)</label>
            <input type="number" step="0.1" name="peso_kg" required min="10" max="200" className="mt-1 w-24 rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-600">Talla (cm)</label>
            <input type="number" step="0.1" name="talla_cm" required min="80" max="230" className="mt-1 w-24 rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <div className="flex-1">
            <label className="block text-xs font-medium text-neutral-600">Notas</label>
            <input name="notas" className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
          </div>
          <button type="submit" className="rounded-md bg-dr-neutral-900 px-4 py-2 text-sm font-medium text-white">
            Registrar
          </button>
        </form>
      </div>
    </div>
  );
}
