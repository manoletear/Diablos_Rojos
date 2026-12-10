import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchTodasLasFilas } from "@/lib/supabase/paginar";
import { guardarDiasEntrenamiento } from "../actions";

const DIAS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

// Hasta esta sesión no existía ningún reporte de asistencia — /dashboard/asistencias
// solo permite tomar asistencia de un día puntual, sin vista agregada para que el
// director detecte alumnos con inasistencia crónica o categorías con baja asistencia
// (hallazgo #2 del diagnóstico de María José). Esta página agrega registros_asistencia
// de toda la temporada activa, por categoría y por alumno.

type EstadoAsistencia = "presente" | "ausente" | "tardanza" | "justificada";

export default async function ReporteAsistenciaPage() {
  const supabase = await createClient();

  const { data: auth } = await supabase.auth.getUser();
  const { data: perfil } = await supabase
    .from("profiles")
    .select("rol")
    .eq("id", auth.user?.id ?? "")
    .maybeSingle();
  if (perfil?.rol !== "director" && perfil?.rol !== "admin") notFound();

  const { data: temporada } = await supabase.from("temporadas").select("id, nombre").eq("activa", true).maybeSingle();
  if (!temporada) {
    return (
      <div className="p-6">
        <h1 className="text-2xl font-bold text-neutral-900">📋 Reporte de asistencia</h1>
        <div className="mt-6 rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-400">
          Sin temporada activa configurada.
        </div>
      </div>
    );
  }

  const [{ data: categorias }, { data: alumnosRaw }, { data: sesiones }, asistenciasRaw, { data: configAsistencia }] = await Promise.all([
    supabase.from("categorias").select("id, nombre").order("nombre"),
    supabase.from("alumnos").select("id, nombre, apellido, categoria_id").in("estado", ["matriculado", "en_prueba"]),
    // Entrenamientos + partidos de lunes a viernes (vista 0066).
    supabase.from("sesiones_asistencia").select("id, categoria_id, fecha").eq("temporada_id", temporada.id),
    // registros_asistencia puede superar 1000 filas en temporadas largas —
    // mismo riesgo de truncamiento silencioso de PostgREST visto en minutaje.
    fetchTodasLasFilas(supabase, "asistencia_efectiva", "alumno_id, sesion_id, estado"),
    supabase.from("configuracion_asistencia").select("dias_entrenamiento").eq("id", 1).maybeSingle(),
  ]);
  const diasEntrenamiento = (configAsistencia?.dias_entrenamiento ?? []) as number[];

  type Alumno = { id: string; nombre: string; apellido: string; categoria_id: string | null };
  const alumnos = (alumnosRaw ?? []) as Alumno[];
  const sesionInfo = new Map((sesiones ?? []).map((s) => [s.id, { categoria_id: s.categoria_id as string | null, fecha: s.fecha as string }]));

  const asistencias = (asistenciasRaw as unknown as { alumno_id: string; sesion_id: string; estado: EstadoAsistencia }[]).filter(
    (r) => sesionInfo.has(r.sesion_id)
  );

  type StatsAlumno = {
    alumno: Alumno;
    presente: number;
    ausente: number;
    tardanza: number;
    justificada: number;
    total: number;
  };
  const porAlumno = new Map<string, StatsAlumno>();
  for (const a of alumnos) {
    porAlumno.set(a.id, { alumno: a, presente: 0, ausente: 0, tardanza: 0, justificada: 0, total: 0 });
  }

  type StatsSesion = { fecha: string; categoria_id: string | null; presente: number; tardanza: number; total: number };
  const porSesion = new Map<string, StatsSesion>();
  const historialPorAlumno = new Map<string, { fecha: string; estado: EstadoAsistencia }[]>();

  for (const r of asistencias) {
    const fechaSesion = sesionInfo.get(r.sesion_id)?.fecha ?? "";
    if (!historialPorAlumno.has(r.alumno_id)) historialPorAlumno.set(r.alumno_id, []);
    historialPorAlumno.get(r.alumno_id)!.push({ fecha: fechaSesion, estado: r.estado });
    const s = porAlumno.get(r.alumno_id);
    if (s) {
      s[r.estado]++;
      s.total++;
    }
    const info = sesionInfo.get(r.sesion_id);
    if (!info) continue;
    if (!porSesion.has(r.sesion_id)) {
      porSesion.set(r.sesion_id, { fecha: info.fecha, categoria_id: info.categoria_id, presente: 0, tardanza: 0, total: 0 });
    }
    const ss = porSesion.get(r.sesion_id)!;
    ss.total++;
    if (r.estado === "presente") ss.presente++;
    if (r.estado === "tardanza") ss.tardanza++;
  }

  const porCategoria = new Map<string, StatsAlumno[]>();
  for (const s of porAlumno.values()) {
    if (s.total === 0) continue; // sin registros de asistencia en la temporada, no hay nada que mostrar
    const key = s.alumno.categoria_id ?? "sin-categoria";
    if (!porCategoria.has(key)) porCategoria.set(key, []);
    porCategoria.get(key)!.push(s);
  }
  for (const lista of porCategoria.values()) {
    lista.sort((a, b) => (a.presente + a.tardanza) / a.total - (b.presente + b.tardanza) / b.total);
  }

  // "Justificada" corta la racha: el apoderado avisó, no es abandono.
  const enRiesgo: { alumno: Alumno; racha: number; ultimaAsistencia: string | null }[] = [];
  for (const [alumnoId, historial] of historialPorAlumno) {
    const alumno = porAlumno.get(alumnoId)?.alumno;
    if (!alumno) continue;
    historial.sort((a, b) => b.fecha.localeCompare(a.fecha));
    let racha = 0;
    for (const h of historial) {
      if (h.estado !== "ausente") break;
      racha++;
    }
    if (racha >= 3) {
      const ultima = historial.find((h) => h.estado === "presente" || h.estado === "tardanza");
      enRiesgo.push({ alumno, racha, ultimaAsistencia: ultima?.fecha ?? null });
    }
  }
  enRiesgo.sort((a, b) => b.racha - a.racha);

  const sesionesOrdenadas =[...porSesion.values()].sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 15);
  const categoriaNombre = new Map((categorias ?? []).map((c) => [c.id, c.nombre]));

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold text-neutral-900">📋 Reporte de asistencia</h1>
      <p className="text-sm text-neutral-500">
        Asistencia a entrenamientos de la temporada {temporada.nombre}, por alumno y por categoría. Ordenado del peor % de
        asistencia al mejor, para detectar inasistencia crónica.
      </p>

      <form action={guardarDiasEntrenamiento} className="mt-4 rounded-xl border border-neutral-200 bg-white p-4 text-sm">
        <div className="font-medium text-neutral-900">Días de entrenamiento</div>
        <p className="mt-0.5 text-xs text-neutral-500">
          Además de los entrenamientos con lista, un partido cuenta como asistencia solo si se juega uno de estos días
          (convocado que confirmó = presente; rechazó = justificada). Los partidos de otros días no cuentan.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {DIAS.map((nombre, i) => (
            <label key={nombre} className="flex items-center gap-1.5 text-neutral-700">
              <input type="checkbox" name="dia" value={i + 1} defaultChecked={diasEntrenamiento.includes(i + 1)} />
              {nombre}
            </label>
          ))}
          <button type="submit" className="rounded-md bg-dr-neutral-900 px-3 py-1.5 text-xs font-medium text-white">
            Guardar
          </button>
        </div>
      </form>

      {enRiesgo.length > 0 && (
        <div className="mt-6 rounded-xl border border-warning bg-warning-bg p-5">
          <div className="font-semibold text-warning">
            ⚠ {enRiesgo.length} alumno(s) con 3 o más entrenamientos seguidos sin venir
          </div>
          <p className="text-xs text-neutral-600">Riesgo de abandono — conviene contactar al apoderado.</p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[500px] text-sm">
              <thead className="text-left text-xs uppercase text-neutral-500">
                <tr>
                  <th className="px-2 py-1">Alumno</th>
                  <th className="px-2 py-1">Categoría</th>
                  <th className="px-2 py-1">Ausencias seguidas</th>
                  <th className="px-2 py-1">Última vez que vino</th>
                </tr>
              </thead>
              <tbody>
                {enRiesgo.map((r) => (
                  <tr key={r.alumno.id}>
                    <td className="px-2 py-1 font-medium text-neutral-900">
                      <Link href={`/dashboard/alumnos/${r.alumno.id}`} className="hover:underline">
                        {r.alumno.nombre} {r.alumno.apellido}
                      </Link>
                    </td>
                    <td className="px-2 py-1 text-neutral-600">{r.alumno.categoria_id ? categoriaNombre.get(r.alumno.categoria_id) ?? "—" : "—"}</td>
                    <td className="px-2 py-1 font-medium text-warning">{r.racha}</td>
                    <td className="px-2 py-1 text-neutral-600">{r.ultimaAsistencia ?? "Nunca en la temporada"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="mt-6 space-y-6">
        {(categorias ?? [])
          .filter((cat) => porCategoria.has(cat.id))
          .map((cat) => {
            const lista = porCategoria.get(cat.id) ?? [];
            const totalPresente = lista.reduce((acc, s) => acc + s.presente + s.tardanza, 0);
            const totalRegistros = lista.reduce((acc, s) => acc + s.total, 0);
            const pctCategoria = totalRegistros > 0 ? Math.round((totalPresente / totalRegistros) * 100) : null;

            return (
              <div key={cat.id} className="rounded-xl border border-neutral-200 bg-white p-5">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-neutral-900">{cat.nombre}</div>
                  {pctCategoria !== null && (
                    <span className={pctCategoria < 70 ? "text-sm font-medium text-warning" : "text-sm font-medium text-neutral-600"}>
                      {pctCategoria}% asistencia promedio
                    </span>
                  )}
                </div>

                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[700px] text-sm">
                    <thead className="border-b border-neutral-200 text-left text-xs uppercase text-neutral-500">
                      <tr>
                        <th className="px-2 py-2">Alumno</th>
                        <th className="px-2 py-2">% Asistencia</th>
                        <th className="px-2 py-2">Presente</th>
                        <th className="px-2 py-2">Tardanza</th>
                        <th className="px-2 py-2">Ausente</th>
                        <th className="px-2 py-2">Justificada</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {lista.map((s) => {
                        const pct = Math.round(((s.presente + s.tardanza) / s.total) * 100);
                        return (
                          <tr key={s.alumno.id}>
                            <td className="px-2 py-2 font-medium text-neutral-900">{s.alumno.nombre} {s.alumno.apellido}</td>
                            <td className="px-2 py-2">
                              <span className={pct < 70 ? "font-medium text-warning" : "text-neutral-600"}>{pct}%</span>
                              <span className="ml-1 text-xs text-neutral-400">({s.total} sesiones)</span>
                            </td>
                            <td className="px-2 py-2 text-neutral-600">{s.presente}</td>
                            <td className="px-2 py-2 text-neutral-600">{s.tardanza}</td>
                            <td className="px-2 py-2 text-neutral-600">{s.ausente}</td>
                            <td className="px-2 py-2 text-neutral-600">{s.justificada}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}

        {porCategoria.size === 0 && (
          <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-400">
            Sin registros de asistencia para esta temporada todavía.
          </div>
        )}
      </div>

      {sesionesOrdenadas.length > 0 && (
        <div className="mt-8 rounded-xl border border-neutral-200 bg-white p-5">
          <div className="font-semibold text-neutral-900">Últimas 15 jornadas de entrenamiento</div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[500px] text-sm">
              <thead className="border-b border-neutral-200 text-left text-xs uppercase text-neutral-500">
                <tr>
                  <th className="px-2 py-2">Fecha</th>
                  <th className="px-2 py-2">Categoría</th>
                  <th className="px-2 py-2">Asistencia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {sesionesOrdenadas.map((ss, i) => {
                  const pct = ss.total > 0 ? Math.round(((ss.presente + ss.tardanza) / ss.total) * 100) : null;
                  return (
                    <tr key={i}>
                      <td className="px-2 py-2 font-medium text-neutral-900">{ss.fecha}</td>
                      <td className="px-2 py-2 text-neutral-600">{ss.categoria_id ? categoriaNombre.get(ss.categoria_id) ?? "—" : "—"}</td>
                      <td className="px-2 py-2 text-neutral-600">
                        {pct !== null ? `${pct}%` : "—"} <span className="text-xs text-neutral-400">({ss.presente + ss.tardanza} de {ss.total})</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
