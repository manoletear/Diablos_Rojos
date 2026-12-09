import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { etiquetaRelacion } from "@/lib/relacion";
import { datoMedicoReal } from "@/lib/ficha-medica";
import { crearEvaluacionCancha, revisarAlertaMedicion } from "../actions";
import { MedicionFila } from "@/components/medicion-fila";
import { COLUMNAS_MEDICION, type Medicion } from "@/lib/antropometria";
import { conceptoPago } from "@/lib/pagos";

function edad(fechaNacimiento: string | null) {
  if (!fechaNacimiento) return null;
  const fn = new Date(fechaNacimiento);
  const hoy = new Date();
  let e = hoy.getFullYear() - fn.getFullYear();
  const m = hoy.getMonth() - fn.getMonth();
  if (m < 0 || (m === 0 && hoy.getDate() < fn.getDate())) e--;
  return e;
}

export default async function PerfilAlumnoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  const puedeEditar = perfil?.rol === "director" || perfil?.rol === "admin" || perfil?.rol === "entrenador";
  // Entrenador no tiene RLS sobre pagos: la tarjeta de deuda le saldría
  // siempre en $0, engañoso. Se oculta en vez de mostrar un cero falso.
  const veDeuda = perfil?.rol !== "entrenador";

  // RLS ya filtra: si no corresponde (ej. apoderado viendo un alumno que no
  // es suyo), esto vuelve null y cae en notFound().
  const { data: alumno } = await supabase
    .from("alumnos")
    .select("*, categorias(nombre), sedes(nombre)")
    .eq("id", id)
    .maybeSingle();

  if (!alumno) notFound();

  const [
    { data: apoderados },
    { data: asistenciasRaw },
    { data: mediciones },
    { data: convocatorias },
    { data: ficha },
    { data: pagosPendientes },
    { data: minutajes },
    { data: evaluaciones },
  ] = await Promise.all([
    supabase
      .from("apoderado_alumno")
      .select("relacion, es_principal, apoderados(nombre, telefono, email, direccion, contacto_emergencia, telefono_emergencia)")
      .eq("alumno_id", id),
    // Toda la historia (no solo las últimas 10): el % y la racha de
    // ausencias tienen que salir del total real, como "7 de 7" en Telar.
    supabase
      .from("asistencia_efectiva")
      .select("estado, fecha, origen, detalle")
      .eq("alumno_id", id),
    supabase
      .from("mediciones_antropometricas")
      .select(COLUMNAS_MEDICION)
      .eq("alumno_id", id)
      .order("fecha_medicion", { ascending: false })
      .limit(5),
    supabase
      .from("convocatoria_jugadores")
      .select("estado, convocatorias(partidos(rival, fecha_hora))")
      .eq("alumno_id", id),
    supabase
      .from("fichas_medicas")
      .select("grupo_sanguineo, alergias, condiciones_medicas, seguro_escolar, nombre_seguro")
      .eq("alumno_id", id)
      .maybeSingle(),
    supabase
      .from("pagos")
      .select("id, tipo, periodo, descripcion, monto_total, monto_pagado, fecha_vencimiento")
      .eq("alumno_id", id)
      .neq("estado", "pagado")
      .order("fecha_vencimiento"),
    supabase.from("minutajes_partido").select("minutos_jugados").eq("alumno_id", id),
    supabase
      .from("evaluaciones_cancha")
      .select("id, fecha, autor_nombre, observaciones, fortalezas, areas_mejora")
      .eq("alumno_id", id)
      .order("fecha", { ascending: false })
      .limit(10),
  ]);

  const asistencias = (asistenciasRaw ?? [])
    .map((r) => ({ estado: r.estado as string, fecha: (r.fecha as string) ?? "", detalle: r.origen === "partido" ? (r.detalle as string) : null }))
    .sort((a, b) => b.fecha.localeCompare(a.fecha));
  const presentes = asistencias.filter((r) => r.estado === "presente" || r.estado === "tardanza").length;
  const pctAsistencia = asistencias.length > 0 ? Math.round((presentes / asistencias.length) * 100) : null;
  let rachaAusencias = 0;
  for (const r of asistencias) {
    if (r.estado !== "ausente") break;
    rachaAusencias++;
  }

  const alergias = datoMedicoReal(ficha?.alergias);
  const condiciones = datoMedicoReal(ficha?.condiciones_medicas);

  const deuda = (pagosPendientes ?? []).reduce((acc, p) => acc + (Number(p.monto_total) - Number(p.monto_pagado ?? 0)), 0);
  const minutosTotales = (minutajes ?? []).reduce((acc, m) => acc + (m.minutos_jugados ?? 0), 0);
  const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;

  const convocatoriasOrdenadas = [...(convocatorias ?? [])]
    .sort((a, b) => {
      const fa = (a.convocatorias as unknown as { partidos: { fecha_hora: string } | null } | null)?.partidos?.fecha_hora ?? "";
      const fb = (b.convocatorias as unknown as { partidos: { fecha_hora: string } | null } | null)?.partidos?.fecha_hora ?? "";
      return fb.localeCompare(fa);
    })
    .slice(0, 8);

  return (
    <div className="p-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/dashboard/alumnos" className="text-sm text-primary-600 hover:underline">← Volver</Link>
          <h1 className="mt-1 text-2xl font-bold text-neutral-900">{alumno.nombre} {alumno.apellido}</h1>
          <p className="text-sm text-neutral-500">
            {(alumno.categorias as unknown as { nombre: string } | null)?.nombre ?? "Sin categoría"}
            {alumno.numero_camiseta ? ` · #${alumno.numero_camiseta}` : ""}
          </p>
        </div>
        {puedeEditar && (
          <Link href={`/dashboard/alumnos/${id}/editar`} className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white hover:bg-primary-600">
            Editar
          </Link>
        )}
      </div>

      {(alergias || condiciones) && (
        <div className="mt-4 rounded-xl border border-error bg-error-bg p-4 text-sm">
          <div className="font-semibold text-error">⚠ Información médica</div>
          {alergias && <div className="mt-1 text-neutral-800"><span className="font-medium">Alergias:</span> {alergias}</div>}
          {condiciones && <div className="mt-1 text-neutral-800"><span className="font-medium">Condiciones:</span> {condiciones}</div>}
        </div>
      )}

      {rachaAusencias >= 3 && (
        <div className="mt-4 rounded-xl border border-warning bg-warning-bg p-4 text-sm text-warning">
          Lleva {rachaAusencias} entrenamientos seguidos sin venir — riesgo de abandono, conviene contactar al apoderado.
        </div>
      )}

      <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <div className="text-xs text-neutral-500">Asistencia</div>
          <div className="mt-1 text-2xl font-bold text-neutral-900">{pctAsistencia !== null ? `${pctAsistencia}%` : "—"}</div>
          <div className="text-xs text-neutral-400">{presentes} de {asistencias.length} sesiones</div>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <div className="text-xs text-neutral-500">Partidos</div>
          <div className="mt-1 text-2xl font-bold text-neutral-900">{convocatorias?.length ?? 0}</div>
          <div className="text-xs text-neutral-400">convocado · {minutosTotales} min jugados</div>
        </div>
        {veDeuda && (
          <div className="rounded-xl border border-neutral-200 bg-white p-4">
            <div className="text-xs text-neutral-500">Deuda</div>
            <div className={`mt-1 text-2xl font-bold ${deuda > 0 ? "text-error" : "text-neutral-900"}`}>{clp(deuda)}</div>
            <div className="text-xs text-neutral-400">{(pagosPendientes ?? []).length} cobro(s) pendiente(s)</div>
          </div>
        )}
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <div className="text-xs text-neutral-500">Estado</div>
          <div className="mt-1 text-2xl font-bold capitalize text-neutral-900">{alumno.estado.replace("_", " ")}</div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 bg-white p-5">
          <div className="font-semibold text-neutral-900">Información Personal</div>
          <div className="mt-3 space-y-1.5 text-sm">
            <div className="flex justify-between"><span className="text-neutral-500">Edad</span><span>{edad(alumno.fecha_nacimiento) ?? "—"} años</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Fecha de nacimiento</span><span>{alumno.fecha_nacimiento ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Sexo</span><span>{alumno.sexo === "M" ? "Masculino" : alumno.sexo === "F" ? "Femenino" : "—"}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">RUT</span><span>{alumno.rut ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Sede</span><span>{(alumno.sedes as unknown as { nombre: string } | null)?.nombre ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Posición</span><span>{alumno.posicion ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Grupo sanguíneo</span><span>{ficha?.grupo_sanguineo ?? "—"}</span></div>
            <div className="flex justify-between">
              <span className="text-neutral-500">Seguro</span>
              <span>{[ficha?.nombre_seguro, ficha?.seguro_escolar ? "Seguro escolar" : null].filter(Boolean).join(" · ") || "—"}</span>
            </div>
          </div>

          {veDeuda && (pagosPendientes ?? []).length > 0 && (
            <>
              <div className="mt-4 border-t border-neutral-100 pt-4 font-semibold text-neutral-900">Cobros pendientes</div>
              <div className="mt-3 space-y-1.5 text-sm">
                {(pagosPendientes ?? []).map((p) => (
                  <Link key={p.id} href={`/dashboard/finanzas/${p.id}`} className="flex justify-between hover:underline">
                    <span className="text-neutral-600">{conceptoPago(p)}{p.fecha_vencimiento ? ` · vence ${p.fecha_vencimiento}` : ""}</span>
                    <span className="text-error">{clp(Number(p.monto_total) - Number(p.monto_pagado ?? 0))}</span>
                  </Link>
                ))}
              </div>
            </>
          )}

          <div className="mt-4 border-t border-neutral-100 pt-4 font-semibold text-neutral-900">Apoderados</div>
          <div className="mt-3 space-y-2 text-sm">
            {(apoderados ?? []).map((a, i) => {
              const ap = a.apoderados as unknown as {
                nombre: string;
                telefono: string | null;
                email: string | null;
                direccion: string | null;
                contacto_emergencia: string | null;
                telefono_emergencia: string | null;
              } | null;
              return (
                <div key={i} className="rounded-md bg-neutral-50 px-3 py-2">
                  <div className="flex items-center gap-1.5 font-medium text-neutral-800">
                    {ap?.nombre}
                    <span className="text-xs font-normal text-neutral-400">
                      ({etiquetaRelacion(a.relacion)}{a.es_principal ? " · Principal" : ""})
                    </span>
                    {ap?.telefono && (
                      <a
                        href={`https://wa.me/${ap.telefono.replace(/\D/g, "")}`}
                        target="_blank"
                        rel="noreferrer"
                        className="ml-auto text-success"
                        title="Contactar por WhatsApp"
                      >
                        ●
                      </a>
                    )}
                  </div>
                  <div className="text-xs text-neutral-500">{ap?.telefono ?? "—"} · {ap?.email ?? "—"}</div>
                  {ap?.direccion && <div className="text-xs text-neutral-400">{ap.direccion}</div>}
                  {(ap?.contacto_emergencia || ap?.telefono_emergencia) && (
                    <div className="mt-1 text-xs text-error">
                      Emergencia: {ap?.contacto_emergencia ?? "—"} {ap?.telefono_emergencia ? `· ${ap.telefono_emergencia}` : ""}
                    </div>
                  )}
                </div>
              );
            })}
            {(apoderados ?? []).length === 0 && <div className="text-neutral-400">Sin apoderados vinculados.</div>}
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-neutral-200 bg-white p-5">
            <div className="font-semibold text-neutral-900">Asistencias recientes</div>
            <div className="mt-3 space-y-1.5 text-sm">
              {asistencias.length > 0 ? (
                asistencias.slice(0, 10).map((r, i) => (
                  <div key={i} className="flex justify-between">
                    <span className="text-neutral-600">{r.fecha || "—"}{r.detalle ? ` · partido ${r.detalle}` : ""}</span>
                    <span className={`capitalize ${r.estado === "ausente" ? "text-error" : "text-neutral-500"}`}>{r.estado}</span>
                  </div>
                ))
              ) : (
                <div className="text-neutral-400">Sin registros todavía.</div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-neutral-200 bg-white p-5">
            <div className="font-semibold text-neutral-900">Convocatorias a Partidos</div>
            <div className="mt-3 space-y-1.5 text-sm">
              {convocatoriasOrdenadas.length > 0 ? (
                convocatoriasOrdenadas.map((c, i) => {
                  const partido = (c.convocatorias as unknown as { partidos: { rival: string; fecha_hora: string } | null } | null)?.partidos;
                  if (!partido) return null;
                  return (
                    <div key={i} className="flex justify-between">
                      <span className="text-neutral-600">vs {partido.rival} · {new Date(partido.fecha_hora).toLocaleDateString("es-CL")}</span>
                      <span className="capitalize text-neutral-500">{c.estado}</span>
                    </div>
                  );
                })
              ) : (
                <div className="text-neutral-400">Sin convocatorias todavía.</div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-neutral-200 bg-white p-5">
            <div className="font-semibold text-neutral-900">Mediciones físicas</div>
            <div className="mt-3 space-y-1.5 text-sm">
              {mediciones && mediciones.length > 0 ? (
                (mediciones as unknown as Medicion[]).map((m) => (
                  <MedicionFila
                    key={m.id}
                    m={m}
                    sexo={alumno.sexo ?? null}
                    accionRevisar={revisarAlertaMedicion.bind(null, m.id, alumno.id)}
                  />
                ))
              ) : (
                <div className="text-neutral-400">Sin mediciones todavía.</div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-neutral-200 bg-white p-5">
        <div className="font-semibold text-neutral-900">Evaluaciones de cancha</div>
        <p className="text-xs text-neutral-400">Lo que el profesor ve en cancha y lo que el alumno debe mejorar. El apoderado las ve.</p>
        <div className="mt-3 space-y-3">
          {(evaluaciones ?? []).map((e) => (
            <div key={e.id} className="rounded-md bg-neutral-50 px-3 py-2 text-sm">
              <div className="text-xs text-neutral-400">{e.fecha} · {e.autor_nombre ?? "—"}</div>
              <div className="mt-1 whitespace-pre-line text-neutral-800">{e.observaciones}</div>
              {e.fortalezas && <div className="mt-1 text-success"><span className="font-medium">Fortalezas:</span> {e.fortalezas}</div>}
              {e.areas_mejora && <div className="mt-1 text-warning"><span className="font-medium">A mejorar:</span> {e.areas_mejora}</div>}
            </div>
          ))}
          {(evaluaciones ?? []).length === 0 && <div className="text-sm text-neutral-400">Sin evaluaciones todavía.</div>}
        </div>
        {puedeEditar && (
          <form action={crearEvaluacionCancha.bind(null, id)} className="mt-4 space-y-2 border-t border-neutral-100 pt-4">
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-neutral-600">Fecha</label>
              <input type="date" name="fecha" defaultValue={new Date().toISOString().slice(0, 10)} className="rounded-md border border-neutral-300 px-2 py-1 text-sm" />
            </div>
            <textarea name="observaciones" required rows={3} placeholder="Observaciones del entrenamiento o partido..." className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <textarea name="fortalezas" rows={2} placeholder="Fortalezas (opcional)" className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
              <textarea name="areas_mejora" rows={2} placeholder="Qué debe mejorar (opcional)" className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm" />
            </div>
            <button type="submit" className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white hover:bg-primary-600">
              Guardar evaluación
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
