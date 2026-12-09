import { createClient } from "@/lib/supabase/server";
import { fetchTodasLasFilas } from "@/lib/supabase/paginar";

// Hasta esta sesión, este modulo leía de minutaje_resumen/minutaje_categoria_resumen,
// dos tablas llenadas a mano con scripts/import-minutaje.js desde un CSV externo
// (de Telar). Esos números traían una inconsistencia real: "convocado_jornadas"
// sumaba citaciones de TODAS las categorías por las que pasó el alumno en la
// temporada, pero "jornadas_categoria" solo contaba las de su categoría actual —
// un alumno que cambió de categoría podía salir "convocado 5 de 0 jornadas".
// Confirmado en datos reales: 43 de 384 filas (11%) con ese patrón imposible.
//
// Ahora se calcula en vivo desde partidos/convocatorias/minutajes_partido/
// asistencia reales, y "convocado"/"jugó" se cuenta SOLO contra partidos de la
// categoría actual del alumno — las citaciones a otra categoría se muestran
// aparte, nunca mezcladas en el mismo ratio.

type EstadoAlumno = "matriculado" | "en_prueba" | "retirado";

type AlumnoMin = {
  id: string;
  nombre: string;
  apellido: string;
  categoria_id: string | null;
  estado: EstadoAlumno;
};

export default async function MinutajePage() {
  const supabase = await createClient();

  const { data: temporada } = await supabase.from("temporadas").select("id, nombre").eq("activa", true).maybeSingle();
  if (!temporada) {
    return (
      <div className="p-6">
        <h1 className="text-2xl font-bold text-neutral-900">📊 Distribución de minutos</h1>
        <div className="mt-6 rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-400">
          Sin temporada activa configurada.
        </div>
      </div>
    );
  }

  const [{ data: categorias }, { data: alumnosRaw }, { data: partidos }, convocatoriasRaw, minutajesRaw, { data: sesiones }, asistenciasRaw, { data: telarRaw }] =
    await Promise.all([
      supabase.from("categorias").select("id, nombre").order("nombre"),
      supabase.from("alumnos").select("id, nombre, apellido, categoria_id, estado").in("estado", ["matriculado", "en_prueba"]),
      supabase.from("partidos").select("id, categoria_id, estado, telar_id").eq("temporada_id", temporada.id),
      // convocatoria_jugadores ya pasó las 1000 filas (4950 hoy) — PostgREST
      // trunca en 1000 por defecto sin avisar. Sin paginar esto, el minutaje
      // vuelve a mostrar números equivocados (todo en 0 salvo el primer
      // partido), el mismo tipo de bug que se vino a arreglar.
      fetchTodasLasFilas(supabase, "convocatoria_jugadores", "alumno_id, convocatorias(partido_id)"),
      fetchTodasLasFilas<{ alumno_id: string; partido_id: string; minutos_jugados: number | null }>(supabase, "minutajes_partido", "alumno_id, partido_id, minutos_jugados"),
      supabase.from("sesiones_asistencia").select("id").eq("temporada_id", temporada.id),
      // Ya pasa las 1000 filas: paginar.
      fetchTodasLasFilas<{ alumno_id: string; estado: string; sesion_id: string }>(supabase, "asistencia_efectiva", "alumno_id, estado, sesion_id"),
      // Historial de Telar: los partidos importados de Telar no traen minutos
      // por partido, solo estos totales por alumno y temporada.
      supabase
        .from("minutaje_resumen")
        .select("alumno_id, partidos_con_minutos, minutos_cat_propia, minutos_otras_cat")
        .eq("temporada", temporada.nombre),
    ]);

  const alumnos = (alumnosRaw ?? []) as AlumnoMin[];
  const partidoCategoria = new Map((partidos ?? []).map((p) => [p.id, p.categoria_id]));
  const sesionIds = new Set((sesiones ?? []).map((s) => s.id));
  const jornadasPorCategoria = new Map<string, number>();
  for (const p of partidos ?? []) {
    if (!p.categoria_id) continue;
    jornadasPorCategoria.set(p.categoria_id, (jornadasPorCategoria.get(p.categoria_id) ?? 0) + 1);
  }

  // convocatoria_jugadores no sabe de temporada directo -- se filtra por los
  // partidos que sí pertenecen a esta temporada.
  const convocatorias = (convocatoriasRaw ?? [])
    .map((c) => {
      const partidoId = (c.convocatorias as unknown as { partido_id: string } | null)?.partido_id;
      return partidoId && partidoCategoria.has(partidoId) ? { alumno_id: c.alumno_id as string, partido_id: partidoId } : null;
    })
    .filter((c): c is { alumno_id: string; partido_id: string } => c !== null);

  // Minutos por partido solo de partidos jugados en TAKTIK: los de Telar ya
  // vienen sumados en minutaje_resumen y contarlos dos veces inflaría todo.
  const partidosTelar = new Set((partidos ?? []).filter((p) => p.telar_id).map((p) => p.id));
  const minutajes = (minutajesRaw ?? []).filter((m) => partidoCategoria.has(m.partido_id) && !partidosTelar.has(m.partido_id));
  const telarPorAlumno = new Map((telarRaw ?? []).map((r) => [r.alumno_id as string, r]));
  const asistencias = (asistenciasRaw ?? []).filter((a) => sesionIds.has(a.sesion_id));

  type Stats = {
    alumno: AlumnoMin;
    convocadoPropia: number;
    convocadoOtras: number;
    jornadasCategoria: number;
    partidosConMinutosPropia: number;
    partidosSinEntrar: number;
    minutosCatPropia: number;
    minutosOtrasCat: number;
    entrenamientosPresente: number;
    entrenamientosRegistrados: number;
  };

  const statsPorAlumno = new Map<string, Stats>();
  for (const a of alumnos) {
    statsPorAlumno.set(a.id, {
      alumno: a,
      convocadoPropia: 0,
      convocadoOtras: 0,
      jornadasCategoria: a.categoria_id ? jornadasPorCategoria.get(a.categoria_id) ?? 0 : 0,
      partidosConMinutosPropia: 0,
      partidosSinEntrar: 0,
      minutosCatPropia: 0,
      minutosOtrasCat: 0,
      entrenamientosPresente: 0,
      entrenamientosRegistrados: 0,
    });
  }

  for (const c of convocatorias) {
    const s = statsPorAlumno.get(c.alumno_id);
    if (!s) continue;
    const catPartido = partidoCategoria.get(c.partido_id);
    if (catPartido && catPartido === s.alumno.categoria_id) s.convocadoPropia++;
    else s.convocadoOtras++;
  }

  for (const m of minutajes) {
    const s = statsPorAlumno.get(m.alumno_id);
    if (!s) continue;
    const catPartido = partidoCategoria.get(m.partido_id);
    const minutos = m.minutos_jugados ?? 0;
    const esPropia = catPartido === s.alumno.categoria_id;
    if (esPropia) {
      s.minutosCatPropia += minutos;
      if (minutos > 0) s.partidosConMinutosPropia++;
      else s.partidosSinEntrar++;
    } else {
      s.minutosOtrasCat += minutos;
    }
  }

  // Sumar historial Telar.
  for (const s of statsPorAlumno.values()) {
    const h = telarPorAlumno.get(s.alumno.id);
    if (!h) continue;
    s.minutosCatPropia += Number(h.minutos_cat_propia ?? 0);
    s.minutosOtrasCat += Number(h.minutos_otras_cat ?? 0);
    s.partidosConMinutosPropia += Number(h.partidos_con_minutos ?? 0);
  }

  // "Entró" no puede superar las veces que fue convocado (Telar cuenta
  // partidos, no jornadas, y producía "jugó 47 de 46"). "Sin entrar" se
  // deriva: convocado y no entró.
  for (const s of statsPorAlumno.values()) {
    s.partidosConMinutosPropia = Math.min(s.partidosConMinutosPropia, s.convocadoPropia);
    s.partidosSinEntrar = Math.max(0, s.convocadoPropia - s.partidosConMinutosPropia);
  }

  for (const r of asistencias) {
    const s = statsPorAlumno.get(r.alumno_id);
    if (!s) continue;
    s.entrenamientosRegistrados++;
    if (r.estado === "presente" || r.estado === "tardanza") s.entrenamientosPresente++;
  }

  const porCategoria = new Map<string, Stats[]>();
  for (const s of statsPorAlumno.values()) {
    const key = s.alumno.categoria_id ?? "sin-categoria";
    if (!porCategoria.has(key)) porCategoria.set(key, []);
    porCategoria.get(key)!.push(s);
  }
  for (const lista of porCategoria.values()) {
    lista.sort((a, b) => b.minutosCatPropia + b.minutosOtrasCat - (a.minutosCatPropia + a.minutosOtrasCat));
  }

  return (
    <div className="p-6">
      <h1 className="flex items-center gap-2 text-2xl font-bold text-neutral-900">📊 Distribución de minutos</h1>
      <p className="text-sm text-neutral-500">
        Minutos jugados por alumno dentro de su categoría, para apoyar decisiones de convocatoria. Suma el historial
        importado de Telar (totales de la temporada) y los partidos registrados en TAKTIK en modo en vivo. Citaciones a
        otra categoría se muestran aparte, nunca mezcladas en el mismo porcentaje.
      </p>

      <div className="mt-6 space-y-6">
        {(categorias ?? [])
          .filter((cat) => porCategoria.has(cat.id))
          .map((cat) => {
            const lista = porCategoria.get(cat.id) ?? [];
            const jornadas = jornadasPorCategoria.get(cat.id) ?? 0;
            const minutosTotales = lista.reduce((acc, s) => acc + s.minutosCatPropia, 0);
            const citadosPromedio = jornadas > 0 ? Math.round((lista.reduce((acc, s) => acc + s.convocadoPropia, 0) / jornadas) * 10) / 10 : 0;

            return (
              <div key={cat.id} className="rounded-xl border border-neutral-200 bg-white p-5">
                <div className="font-semibold text-neutral-900">{cat.nombre}</div>
                <div className="mt-1 flex flex-wrap gap-4 text-xs text-neutral-500">
                  <span>{lista.length} alumnos</span>
                  <span>{jornadas} jornadas</span>
                  <span>{minutosTotales} min repartidos</span>
                  <span>{citadosPromedio} citados/jornada</span>
                </div>

                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[950px] text-sm">
                    <thead className="border-b border-neutral-200 text-left text-xs uppercase text-neutral-500">
                      <tr>
                        <th className="px-2 py-2">Alumno</th>
                        <th className="px-2 py-2">Asistencia</th>
                        <th className="px-2 py-2">Convocado</th>
                        <th className="px-2 py-2">Entró</th>
                        <th className="px-2 py-2">Sin entrar</th>
                        <th className="px-2 py-2">Min. efectivo</th>
                        <th className="px-2 py-2">Minutos</th>
                        <th className="px-2 py-2">Otra categoría</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {lista.map((s) => {
                        const asistenciaPct = s.entrenamientosRegistrados > 0 ? Math.round((s.entrenamientosPresente / s.entrenamientosRegistrados) * 100) : null;
                        const convocatoriaPct = s.jornadasCategoria > 0 ? Math.round((s.convocadoPropia / s.jornadasCategoria) * 100) : null;
                        const efectivoPct = s.jornadasCategoria > 0 ? Math.round((s.partidosConMinutosPropia / s.jornadasCategoria) * 100) : null;
                        return (
                          <tr key={s.alumno.id}>
                            <td className="px-2 py-2 font-medium text-neutral-900">
                              {s.alumno.nombre} {s.alumno.apellido}
                              {s.alumno.estado === "en_prueba" && (
                                <span className="ml-2 rounded bg-warning-bg px-1.5 py-0.5 text-xs text-warning">En prueba</span>
                              )}
                            </td>
                            <td className="px-2 py-2 text-neutral-600">
                              {asistenciaPct !== null ? `${asistenciaPct}%` : "—"}
                              <div className="text-xs text-neutral-400">{s.entrenamientosPresente} de {s.entrenamientosRegistrados}</div>
                            </td>
                            <td className="px-2 py-2 text-neutral-600">
                              {convocatoriaPct !== null ? `${convocatoriaPct}%` : "—"}
                              <div className="text-xs text-neutral-400">{s.convocadoPropia} de {s.jornadasCategoria}</div>
                            </td>
                            <td className="px-2 py-2 text-neutral-600">{s.partidosConMinutosPropia} de {s.jornadasCategoria}</td>
                            <td className="px-2 py-2 text-neutral-600">{s.partidosSinEntrar}</td>
                            <td className="px-2 py-2">
                              {efectivoPct !== null ? (
                                <span className={efectivoPct < 50 ? "text-warning" : "text-neutral-600"}>{efectivoPct}%</span>
                              ) : "—"}
                            </td>
                            <td className="px-2 py-2 text-neutral-600">{s.minutosCatPropia}</td>
                            <td className="px-2 py-2 text-neutral-500">
                              {s.convocadoOtras > 0 || s.minutosOtrasCat > 0 ? `${s.convocadoOtras} citado(s) · ${s.minutosOtrasCat} min` : "—"}
                            </td>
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
            Sin datos de minutaje para esta temporada todavía.
          </div>
        )}
      </div>
    </div>
  );
}
