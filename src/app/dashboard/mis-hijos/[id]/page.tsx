import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { etiquetaRelacion } from "@/lib/relacion";
import { conceptoPago, estadoEfectivo, money, saldoPago } from "@/lib/pagos";
import { MedicionFila } from "@/components/medicion-fila";
import { COLUMNAS_MEDICION, type Medicion } from "@/lib/antropometria";
import { datoMedicoReal } from "@/lib/ficha-medica";
import { ConfirmarConvocatoria } from "@/components/confirmar-convocatoria";

function edad(fechaNacimiento: string | null) {
  if (!fechaNacimiento) return null;
  const fn = new Date(fechaNacimiento);
  const hoy = new Date();
  let e = hoy.getFullYear() - fn.getFullYear();
  const m = hoy.getMonth() - fn.getMonth();
  if (m < 0 || (m === 0 && hoy.getDate() < fn.getDate())) e--;
  return e;
}

const TZ = "America/Santiago";

// Fechas YYYY-MM-DD de la BD → "07-06-2016" sin pasar por Date (evita desfase UTC).
function fechaCorta(iso: string | null) {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}-${m}-${y}`;
}

const ESTADO_PAGO_LABEL: Record<string, string> = {
  pendiente: "Pendiente",
  parcial: "Parcial",
  por_comprobar: "Por comprobar",
  pagado: "Pagado",
  vencido: "Vencido",
  becado: "Becado",
};

const ESTADO_PAGO_STYLE: Record<string, string> = {
  pendiente: "bg-warning-bg text-warning",
  parcial: "bg-info-bg text-info",
  por_comprobar: "bg-purple-50 text-purple-700",
  pagado: "bg-success-bg text-success",
  vencido: "bg-error-bg text-error",
  becado: "bg-neutral-100 text-neutral-600",
};

export default async function PerfilHijoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();

  // RLS (apoderado_read_alumnos) ya garantiza que solo se puede ver un
  // alumno vinculado a este apoderado — si no es tuyo, esto vuelve null.
  const { data: alumno } = await supabase
    .from("alumnos")
    .select("*, categorias(nombre), sedes(nombre)")
    .eq("id", id)
    .maybeSingle();

  if (!alumno) notFound();

  const [
    { data: apoderados },
    { data: asistencias },
    { data: pagos },
    { data: convocatorias },
    { data: matriculasCategoria },
    { data: matriculasSede },
    { data: evaluaciones },
    { data: mediciones },
    { data: fichaMedica },
  ] = await Promise.all([
    supabase.from("apoderado_alumno").select("relacion, es_principal, apoderados(nombre, telefono, email)").eq("alumno_id", id),
    supabase
      .from("asistencia_efectiva")
      .select("estado, fecha, origen, detalle")
      .eq("alumno_id", id)
      .order("fecha", { ascending: false })
      .limit(10),
    supabase.from("pagos").select("id, tipo, periodo, descripcion, monto_total, monto_pagado, estado, fecha_vencimiento").eq("alumno_id", id).order("fecha_vencimiento", { ascending: false }),
    supabase
      .from("convocatoria_jugadores")
      .select("convocatoria_id, estado, convocatorias(id, partidos(rival, fecha_hora))")
      .eq("alumno_id", id),
    supabase.from("matriculas_categoria").select("estado, created_at, categorias(nombre)").eq("alumno_id", id),
    supabase.from("matriculas_sede").select("estado, fecha_inicio, fecha_fin, sedes(nombre)").eq("alumno_id", id),
    supabase
      .from("evaluaciones_cancha")
      .select("id, fecha, autor_nombre, observaciones, fortalezas, areas_mejora")
      .eq("alumno_id", id)
      .order("fecha", { ascending: false })
      .limit(10),
    supabase
      .from("mediciones_antropometricas")
      .select(COLUMNAS_MEDICION)
      .eq("alumno_id", id)
      .order("fecha_medicion", { ascending: false })
      .limit(10),
    supabase.from("fichas_medicas").select("grupo_sanguineo, condiciones_medicas, alergias, seguro_escolar, nombre_seguro").eq("alumno_id", id).maybeSingle(),
  ]);

  const presentes = (asistencias ?? []).filter((r) => r.estado === "presente" || r.estado === "tardanza").length;
  const pctAsistencia = (asistencias ?? []).length > 0 ? Math.round((presentes / (asistencias ?? []).length) * 100) : null;
  // Pendiente = todo lo que no está pagado ni becado (cuota $0), incluido vencido y parcial.
  const pagosPendientes = (pagos ?? []).filter((p) => !["pagado", "becado"].includes(estadoEfectivo(p)));
  const pagosCerrados = (pagos ?? []).filter((p) => ["pagado", "becado"].includes(estadoEfectivo(p)));
  const pendientePorPagar = pagosPendientes.reduce((acc, p) => acc + saldoPago(p), 0);

  // convocatoria_id es un uuid random — ordenar por el id no sirve para
  // "más reciente". Ordenamos acá por fecha real del partido.
  const convocatoriasOrdenadas = [...(convocatorias ?? [])]
    .sort((a, b) => {
      const fa = (a.convocatorias as unknown as { partidos: { fecha_hora: string } | null } | null)?.partidos?.fecha_hora ?? "";
      const fb = (b.convocatorias as unknown as { partidos: { fecha_hora: string } | null } | null)?.partidos?.fecha_hora ?? "";
      return fb.localeCompare(fa);
    })
    .slice(0, 10);

  return (
    <div className="p-6">
      <Link href="/dashboard/mis-hijos" className="text-sm text-primary-600 hover:underline">← Volver</Link>
      <h1 className="mt-2 text-2xl font-bold text-neutral-900">{alumno.nombre} {alumno.apellido}</h1>
      <p className="text-sm text-neutral-500">{(alumno.categorias as unknown as { nombre: string } | null)?.nombre ?? "Sin categoría"}</p>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <div className="text-xs text-neutral-500">Asistencia</div>
          <div className="mt-1 text-2xl font-bold text-neutral-900">{pctAsistencia !== null ? `${pctAsistencia}%` : "—"}</div>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <div className="text-xs text-neutral-500">Pendiente por pagar</div>
          <div className="mt-1 text-2xl font-bold text-error">{money(pendientePorPagar)}</div>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <div className="text-xs text-neutral-500">Convocatorias</div>
          <div className="mt-1 text-2xl font-bold text-neutral-900">{convocatorias?.length ?? 0}</div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 bg-white p-5">
          <div className="font-semibold text-neutral-900">Información Personal</div>
          <div className="mt-3 space-y-1.5 text-sm">
            <div className="flex justify-between"><span className="text-neutral-500">Edad</span><span>{edad(alumno.fecha_nacimiento) ?? "—"} años</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Fecha de nacimiento</span><span>{fechaCorta(alumno.fecha_nacimiento)}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Estado</span><span className="capitalize">{alumno.estado.replace("_", " ")}</span></div>
          </div>

          <div className="mt-4 border-t border-neutral-100 pt-4 font-semibold text-neutral-900">Información Deportiva</div>
          <div className="mt-3 space-y-1.5 text-sm">
            <div className="flex justify-between"><span className="text-neutral-500">Categoría</span><span>{(alumno.categorias as unknown as { nombre: string } | null)?.nombre ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Sede</span><span>{(alumno.sedes as unknown as { nombre: string } | null)?.nombre ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Número</span><span>{alumno.numero_camiseta ? `#${alumno.numero_camiseta}` : "Sin asignar"}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Posición</span><span>{alumno.posicion ?? "—"}</span></div>
          </div>

          <div className="mt-4 border-t border-neutral-100 pt-4 font-semibold text-neutral-900">Apoderados</div>
          <div className="mt-3 space-y-2 text-sm">
            {(apoderados ?? []).map((a, i) => {
              const ap = a.apoderados as unknown as { nombre: string; telefono: string | null; email: string | null } | null;
              return (
                <div key={i} className="rounded-md bg-neutral-50 px-3 py-2">
                  <div className="font-medium text-neutral-800">{ap?.nombre} <span className="text-xs font-normal text-neutral-400">({etiquetaRelacion(a.relacion)}{a.es_principal ? " · Principal" : ""})</span></div>
                  <div className="text-xs text-neutral-500">{ap?.telefono ?? "—"} · {ap?.email ?? "—"}</div>
                </div>
              );
            })}
          </div>

          <div className="mt-4 border-t border-neutral-100 pt-4 font-semibold text-neutral-900">Ficha Médica</div>
          <div className="mt-3 space-y-1.5 text-sm">
            <div className="flex justify-between"><span className="text-neutral-500">Grupo sanguíneo</span><span>{fichaMedica?.grupo_sanguineo ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Seguro escolar</span><span>{fichaMedica?.seguro_escolar ? (fichaMedica.nombre_seguro ?? "Sí") : "No"}</span></div>
            {datoMedicoReal(fichaMedica?.condiciones_medicas) && (
              <div><span className="text-neutral-500">Condiciones:</span> <span className="text-error">{datoMedicoReal(fichaMedica?.condiciones_medicas)}</span></div>
            )}
            {datoMedicoReal(fichaMedica?.alergias) && (
              <div><span className="text-neutral-500">Alergias:</span> <span className="text-error">{datoMedicoReal(fichaMedica?.alergias)}</span></div>
            )}
            {!fichaMedica && <div className="text-neutral-400">Sin ficha médica registrada.</div>}
          </div>

          <div className="mt-4 border-t border-neutral-100 pt-4 font-semibold text-neutral-900">Matrículas</div>
          <div className="mt-3 space-y-1.5 text-sm">
            {(matriculasCategoria ?? []).map((m, i) => (
              <div key={`c-${i}`} className="flex justify-between">
                <span className="text-neutral-500">{(m.categorias as unknown as { nombre: string } | null)?.nombre}</span>
                <span className="capitalize">{m.estado}</span>
              </div>
            ))}
            {(matriculasSede ?? []).map((m, i) => (
              <div key={`s-${i}`} className="flex justify-between">
                <span className="text-neutral-500">{(m.sedes as unknown as { nombre: string } | null)?.nombre} · {m.fecha_inicio}</span>
                <span className="capitalize">{m.estado}</span>
              </div>
            ))}
            {(matriculasCategoria ?? []).length === 0 && (matriculasSede ?? []).length === 0 && (
              <div className="text-neutral-400">Sin matrículas registradas.</div>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-neutral-200 bg-white p-5">
            <div className="font-semibold text-neutral-900">Pagos pendientes</div>
            <div className="mt-3 space-y-1.5">
              {pagosPendientes.length > 0 ? (
                pagosPendientes.map((p) => {
                  const est = estadoEfectivo(p);
                  return (
                    <Link key={p.id} href={`/dashboard/finanzas/${p.id}`} className="flex items-center justify-between gap-2 rounded-md bg-neutral-50 px-3 py-2 text-sm hover:bg-neutral-100">
                      <span>
                        {conceptoPago(p)}
                        {p.fecha_vencimiento && <span className="block text-xs text-neutral-400">Vence {fechaCorta(p.fecha_vencimiento)}</span>}
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-right">
                        <span>
                          {money(saldoPago(p))}
                          {Number(p.monto_pagado) > 0 && <span className="block text-xs text-neutral-400">de {money(Number(p.monto_total))}</span>}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_PAGO_STYLE[est] ?? ""}`}>{ESTADO_PAGO_LABEL[est] ?? est}</span>
                      </span>
                    </Link>
                  );
                })
              ) : (
                <div className="text-sm text-success">Sin pagos pendientes.</div>
              )}
            </div>

            <details className="mt-4 border-t border-neutral-100 pt-3">
              <summary className="cursor-pointer text-sm font-medium text-neutral-700">Pagados y becados ({pagosCerrados.length})</summary>
              <div className="mt-2 space-y-1.5">
                {pagosCerrados.map((p) => {
                  const est = estadoEfectivo(p);
                  return (
                    <Link key={p.id} href={`/dashboard/finanzas/${p.id}`} className="flex items-center justify-between gap-2 rounded-md bg-neutral-50 px-3 py-2 text-sm hover:bg-neutral-100">
                      <span>{conceptoPago(p)}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        {money(Number(p.monto_total))}
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_PAGO_STYLE[est] ?? ""}`}>{ESTADO_PAGO_LABEL[est] ?? est}</span>
                      </span>
                    </Link>
                  );
                })}
                {pagosCerrados.length === 0 && <div className="text-sm text-neutral-400">Sin pagos registrados.</div>}
              </div>
            </details>
          </div>

          <div className="rounded-xl border border-neutral-200 bg-white p-5">
            <div className="font-semibold text-neutral-900">Historial de Asistencias</div>
            <div className="mt-3 space-y-1.5 text-sm">
              {asistencias && asistencias.length > 0 ? (
                asistencias.map((r, i) => {
                  const ASIST_STYLE: Record<string, string> = {
                    presente: "bg-success-bg text-success",
                    tardanza: "bg-warning-bg text-warning",
                    ausente: "bg-error-bg text-error",
                    justificada: "bg-info-bg text-info",
                  };
                  const ASIST_LABEL: Record<string, string> = {
                    presente: "Presente",
                    tardanza: "Tardanza",
                    ausente: "Ausente",
                    justificada: "Justificada",
                  };
                  return (
                    <div key={i} className="flex items-center justify-between rounded-md bg-neutral-50 px-3 py-1.5">
                      <span className="text-neutral-600">{r.fecha} · {r.origen === "partido" ? `Partido ${r.detalle ?? ""}` : "Entrenamiento"}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ASIST_STYLE[r.estado] ?? "bg-neutral-100 text-neutral-500"}`}>
                        {ASIST_LABEL[r.estado] ?? r.estado}
                      </span>
                    </div>
                  );
                })
              ) : (
                <div className="text-neutral-400">Sin registros todavía.</div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-neutral-200 bg-white p-5">
            <div className="font-semibold text-neutral-900">Convocatorias a Partidos</div>
            <div className="mt-3 space-y-2 text-sm">
              {convocatoriasOrdenadas.length > 0 ? (
                convocatoriasOrdenadas.map((c, i) => {
                  const conv = c.convocatorias as unknown as { id: string; partidos: { rival: string; fecha_hora: string } | null } | null;
                  const partido = conv?.partidos;
                  if (!partido) return null;
                  const yaPaso = new Date(partido.fecha_hora) <= new Date();
                  const ESTADO_CONV_STYLE: Record<string, string> = {
                    pendiente: "bg-warning-bg text-warning",
                    confirmada: "bg-success-bg text-success",
                    rechazada: "bg-error-bg text-error",
                  };
                  const ESTADO_CONV_LABEL: Record<string, string> = {
                    pendiente: "Pendiente",
                    confirmada: "Confirmado",
                    rechazada: "No va",
                  };
                  return (
                    <div key={i} className={`rounded-md px-3 py-2 ${c.estado === "pendiente" && !yaPaso ? "border border-warning bg-warning-bg/30" : "bg-neutral-50"}`}>
                      <div className="flex items-center justify-between">
                        <Link href={`/dashboard/convocatoria/${c.convocatoria_id}`} className="text-neutral-700 hover:underline">
                          vs {partido.rival} · {new Date(partido.fecha_hora).toLocaleDateString("es-CL", { day: "2-digit", month: "short", timeZone: TZ })}
                          {" · "}
                          {new Date(partido.fecha_hora).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", timeZone: TZ })}
                        </Link>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_CONV_STYLE[c.estado] ?? ""}`}>
                          {ESTADO_CONV_LABEL[c.estado] ?? c.estado}
                        </span>
                      </div>
                      {c.estado === "pendiente" && !yaPaso && (
                        <div className="mt-2">
                          <ConfirmarConvocatoria convocatoriaId={c.convocatoria_id} alumnoId={id} />
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="text-neutral-400">Sin convocatorias todavía.</div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-neutral-200 bg-white p-5">
        <div className="font-semibold text-neutral-900">Evaluaciones del profesor</div>
        <div className="mt-3 space-y-3">
          {(evaluaciones ?? []).map((e) => (
            <div key={e.id} className="rounded-md bg-neutral-50 px-3 py-2 text-sm">
              <div className="text-xs text-neutral-400">{e.fecha} · {e.autor_nombre ?? "—"}</div>
              <div className="mt-1 whitespace-pre-line text-neutral-800">{e.observaciones}</div>
              {e.fortalezas && <div className="mt-1 text-success"><span className="font-medium">Fortalezas:</span> {e.fortalezas}</div>}
              {e.areas_mejora && <div className="mt-1 text-warning"><span className="font-medium">A mejorar:</span> {e.areas_mejora}</div>}
            </div>
          ))}
          {(evaluaciones ?? []).length === 0 && <div className="text-sm text-neutral-400">El profesor todavía no ha registrado evaluaciones.</div>}
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-neutral-200 bg-white p-5">
        <div className="font-semibold text-neutral-900">Peso y talla</div>
        <p className="mt-1 text-xs text-neutral-400">Percentiles según la referencia OMS 2007 para 5 a 19 años.</p>
        <div className="mt-3 space-y-2">
          {((mediciones ?? []) as unknown as Medicion[]).map((m) => (
            <MedicionFila key={m.id} m={m} sexo={alumno.sexo ?? null} mostrarAlerta={false} />
          ))}
          {(mediciones ?? []).length === 0 && <div className="text-sm text-neutral-400">Todavía no hay mediciones registradas.</div>}
        </div>
      </div>
    </div>
  );
}
