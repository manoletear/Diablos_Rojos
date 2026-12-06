import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { jugadoresEnCancha, type EstadoVivo, type EventoMinutos } from "@/lib/partido-vivo";
import PanelVivo, { type Evento, type Jugador } from "./panel-vivo";

type Alumno = { id: string; nombre: string; apellido: string; numero_camiseta: number | null };

export default async function PartidoVivoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  const puedeEditar = perfil?.rol === "director" || perfil?.rol === "admin" || perfil?.rol === "entrenador";

  const { data: partido } = await supabase
    .from("partidos")
    .select("id, rival, fecha_hora, estado, resultado_local, resultado_rival, categorias(nombre)")
    .eq("id", id)
    .maybeSingle();
  if (!partido) notFound();

  const [{ data: vivo }, { data: conv }, { data: filas }, { data: eventosRaw }] = await Promise.all([
    supabase.from("partido_estado_vivo").select("estado, iniciado_en, pausado, segundos_acumulados").eq("partido_id", id).maybeSingle(),
    supabase
      .from("convocatorias")
      .select("convocatoria_jugadores(estado, alumnos(id, nombre, apellido, numero_camiseta))")
      .eq("partido_id", id)
      .maybeSingle(),
    supabase.from("minutajes_partido").select("alumno_id, titular, alumnos(id, nombre, apellido, numero_camiseta)").eq("partido_id", id),
    supabase
      .from("eventos_partido")
      .select("id, tipo, minuto, periodo, alumno_id, alumno_relacionado_id")
      .eq("partido_id", id)
      .eq("eliminado", false)
      .order("minuto", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false }),
  ]);

  const alumnos = new Map<string, Alumno>();
  const convocados = (conv?.convocatoria_jugadores as unknown as { estado: string; alumnos: Alumno | null }[]) ?? [];
  for (const c of convocados) if (c.alumnos && c.estado !== "rechazada") alumnos.set(c.alumnos.id, c.alumnos);
  const titular = new Map<string, boolean>();
  for (const f of filas ?? []) {
    const al = f.alumnos as unknown as Alumno | null;
    if (al) alumnos.set(al.id, al);
    titular.set(f.alumno_id, f.titular);
  }

  const eventosMin = (eventosRaw ?? []) as unknown as EventoMinutos[];
  const enCancha = jugadoresEnCancha(
    [...alumnos.keys()].map((aid) => ({ alumno_id: aid, titular: titular.get(aid) ?? false })),
    eventosMin
  );
  const nombre = (aid: string | null) => {
    if (!aid) return null;
    const a = alumnos.get(aid);
    return a ? `${a.nombre} ${a.apellido.charAt(0)}.` : null;
  };

  const jugadores: Jugador[] = [...alumnos.values()]
    .map((a) => ({ id: a.id, nombre: `${a.nombre} ${a.apellido}`, numero: a.numero_camiseta, enCancha: enCancha.has(a.id) }))
    .sort((x, y) => (x.numero ?? 999) - (y.numero ?? 999) || x.nombre.localeCompare(y.nombre));
  const eventos: Evento[] = (eventosRaw ?? []).map((e) => ({
    id: e.id,
    tipo: e.tipo,
    minuto: e.minuto,
    periodo: e.periodo,
    jugador: nombre(e.alumno_id),
    relacionado: nombre(e.alumno_relacionado_id),
  }));
  const sinTitulares = puedeEditar && partido.estado !== "completado" && ![...titular.values()].some(Boolean);

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <Link href={`/dashboard/partidos/${id}`} className="text-sm text-primary-600 hover:underline">← Partido</Link>
      <h1 className="mt-1 text-xl font-bold text-neutral-900">
        En vivo · vs {partido.rival}
      </h1>
      <p className="text-sm text-neutral-500">
        {(partido.categorias as unknown as { nombre: string } | null)?.nombre} ·{" "}
        {new Date(partido.fecha_hora).toLocaleString("es-CL", { dateStyle: "medium", timeStyle: "short" })}
      </p>
      {sinTitulares && (
        <p className="mt-3 rounded-md bg-warning-bg px-3 py-2 text-sm text-warning">
          No hay titulares marcados. Márcalos en la página del partido antes de empezar: con eso se calculan los minutos
          jugados de cada uno.
        </p>
      )}
      <div className="mt-4">
        <PanelVivo
          partidoId={id}
          rival={partido.rival}
          golesNuestros={partido.resultado_local ?? 0}
          golesRival={partido.resultado_rival ?? 0}
          vivo={
            // Partidos cerrados antes de existir el modo en vivo no tienen fila
            // de estado: no ofrecer "Iniciar" sobre un resultado ya cargado.
            partido.estado === "completado" && (!vivo || vivo.estado === "no_iniciado")
              ? { estado: "finalizado", iniciado_en: null, pausado: true, segundos_acumulados: 0 }
              : ((vivo ?? null) as EstadoVivo | null)
          }
          jugadores={jugadores}
          eventos={eventos}
          puedeEditar={puedeEditar && partido.estado !== "cancelado"}
        />
      </div>
    </div>
  );
}
