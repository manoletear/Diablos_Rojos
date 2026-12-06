"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { enviarNotificacionesMensaje, type ResumenNotificacion } from "@/lib/notificaciones";
import { calcularMinutosJugados, minutoDeJuego, type EstadoVivo, type EventoMinutos } from "@/lib/partido-vivo";

export async function crearPartido(formData: FormData) {
  const supabase = await createClient();

  const categoria_id = formData.get("categoria_id") as string;
  const torneo_id = formData.get("torneo_id") as string;
  const rival = formData.get("rival") as string;
  const fecha = formData.get("fecha") as string;
  const hora = formData.get("hora") as string;
  const recintoNombre = formData.get("recinto") as string;
  const local_o_visita = formData.get("local_o_visita") as string;

  let recinto_id: string | null = null;
  if (recintoNombre?.trim()) {
    const { data: existente } = await supabase.from("recintos").select("id").eq("nombre", recintoNombre.trim()).maybeSingle();
    if (existente) {
      recinto_id = existente.id;
    } else {
      const { data: nuevo } = await supabase.from("recintos").insert({ nombre: recintoNombre.trim() }).select("id").single();
      recinto_id = nuevo?.id ?? null;
    }
  }

  const { error } = await supabase.from("partidos").insert({
    categoria_id,
    torneo_id: torneo_id || null,
    rival,
    fecha_hora: `${fecha}T${hora}:00`,
    recinto_id,
    local_o_visita,
  });

  if (error) throw new Error(error.message);

  revalidatePath("/dashboard/partidos");
  redirect("/dashboard/partidos");
}

export async function actualizarPartido(id: string, formData: FormData) {
  const supabase = await createClient();

  const { error } = await supabase
    .from("partidos")
    .update({
      rival: formData.get("rival") as string,
      fecha_hora: `${formData.get("fecha")}T${formData.get("hora")}:00`,
      local_o_visita: formData.get("local_o_visita") as string,
      estado: formData.get("estado") as string,
      resultado_local: formData.get("resultado_local") ? Number(formData.get("resultado_local")) : null,
      resultado_rival: formData.get("resultado_rival") ? Number(formData.get("resultado_rival")) : null,
    })
    .eq("id", id);
  if (error) throw new Error(error.message);

  revalidatePath(`/dashboard/partidos/${id}`);
  revalidatePath("/dashboard/partidos");
}

async function getOrCrearConvocatoria(supabase: Awaited<ReturnType<typeof createClient>>, partidoId: string) {
  const { data: existente } = await supabase.from("convocatorias").select("id").eq("partido_id", partidoId).maybeSingle();
  if (existente) return existente.id;
  const { data: nueva, error } = await supabase.from("convocatorias").insert({ partido_id: partidoId }).select("id").single();
  if (error) throw new Error(error.message);
  return nueva.id;
}

export async function toggleConvocado(
  partidoId: string,
  alumnoId: string,
  convocar: boolean
): Promise<ResumenNotificacion | null> {
  const supabase = await createClient();
  const convocatoriaId = await getOrCrearConvocatoria(supabase, partidoId);

  if (convocar) {
    const { error } = await supabase
      .from("convocatoria_jugadores")
      .upsert({ convocatoria_id: convocatoriaId, alumno_id: alumnoId, estado: "pendiente" }, { onConflict: "convocatoria_id,alumno_id" });
    if (error) throw new Error(error.message);

    // El insert dispara trg_mensaje_convocatoria (DB), que crea la fila en `mensajes`
    // y encola el envio whatsapp_api (pendiente, stand-by). Acá recuperamos ese mensaje
    // para además notificar por los canales ya activos: in-app, push y email.
    const { data: mensaje } = await supabase
      .from("mensajes")
      .select("id, cuerpo_renderizado")
      .eq("alumno_id", alumnoId)
      .eq("source_type", "partido")
      .eq("source_id", partidoId)
      .eq("tipo", "convocatoria")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    revalidatePath(`/dashboard/partidos/${partidoId}`);

    if (mensaje) {
      return enviarNotificacionesMensaje(supabase, mensaje.id, mensaje.cuerpo_renderizado, alumnoId);
    }
    return null;
  } else {
    const { error } = await supabase
      .from("convocatoria_jugadores")
      .delete()
      .eq("convocatoria_id", convocatoriaId)
      .eq("alumno_id", alumnoId);
    if (error) throw new Error(error.message);
  }
  revalidatePath(`/dashboard/partidos/${partidoId}`);
  return null;
}

export async function guardarLineup(partidoId: string, formData: FormData) {
  const supabase = await createClient();
  const formacion = formData.get("formacion") as string;

  const { error } = await supabase
    .from("lineups")
    .upsert({ partido_id: partidoId, formacion }, { onConflict: "partido_id" });
  if (error) throw new Error(error.message);

  revalidatePath(`/dashboard/partidos/${partidoId}`);
}

export async function setTitular(partidoId: string, alumnoId: string, titular: boolean) {
  const supabase = await createClient();
  const { error } = await supabase
    .from("minutajes_partido")
    .upsert({ partido_id: partidoId, alumno_id: alumnoId, titular }, { onConflict: "partido_id,alumno_id" });
  if (error) throw new Error(error.message);
  revalidatePath(`/dashboard/partidos/${partidoId}`);
}

type ResultadoVivo = { ok: true; mensaje?: string } | { ok: false; error: string };
type Supa = Awaited<ReturnType<typeof createClient>>;

function revalidarPartido(partidoId: string) {
  revalidatePath(`/dashboard/partidos/${partidoId}`);
  revalidatePath(`/dashboard/partidos/${partidoId}/vivo`);
  revalidatePath("/dashboard/partidos/tablero");
}

async function leerEstadoVivo(supabase: Supa, partidoId: string) {
  const { data } = await supabase
    .from("partido_estado_vivo")
    .select("estado, iniciado_en, pausado, segundos_acumulados")
    .eq("partido_id", partidoId)
    .maybeSingle();
  return data as EstadoVivo | null;
}

function segundosJugados(v: EstadoVivo | null) {
  if (!v) return 0;
  const corriendo = !v.pausado && v.iniciado_en && (v.estado === "primer_tiempo" || v.estado === "segundo_tiempo");
  const extra = corriendo ? Math.max(0, (Date.now() - new Date(v.iniciado_en!).getTime()) / 1000) : 0;
  return Math.round((v.segundos_acumulados ?? 0) + extra);
}

export async function iniciarEnVivo(partidoId: string): Promise<ResultadoVivo> {
  const supabase = await createClient();
  const { error } = await supabase.from("partido_estado_vivo").upsert(
    {
      partido_id: partidoId,
      estado: "primer_tiempo",
      periodo_actual: "1",
      iniciado_en: new Date().toISOString(),
      pausado: false,
      pausado_en: null,
      segundos_acumulados: 0,
    },
    { onConflict: "partido_id" }
  );
  if (error) return { ok: false, error: error.message };
  const { error: e2 } = await supabase.from("partidos").update({ estado: "en_curso" }).eq("id", partidoId);
  if (e2) return { ok: false, error: e2.message };
  revalidarPartido(partidoId);
  return { ok: true };
}

export async function pasarEntretiempo(partidoId: string): Promise<ResultadoVivo> {
  const supabase = await createClient();
  const v = await leerEstadoVivo(supabase, partidoId);
  if (v?.estado !== "primer_tiempo") return { ok: false, error: "El partido no está en el primer tiempo." };
  const seg = segundosJugados(v);
  const { error } = await supabase
    .from("partido_estado_vivo")
    .update({ estado: "entretiempo", pausado: true, pausado_en: new Date().toISOString(), segundos_acumulados: seg, minuto_actual: Math.floor(seg / 60) })
    .eq("partido_id", partidoId);
  if (error) return { ok: false, error: error.message };
  revalidarPartido(partidoId);
  return { ok: true };
}

export async function iniciarSegundoTiempo(partidoId: string): Promise<ResultadoVivo> {
  const supabase = await createClient();
  const v = await leerEstadoVivo(supabase, partidoId);
  if (v?.estado !== "entretiempo") return { ok: false, error: "El partido no está en el entretiempo." };
  const { error } = await supabase
    .from("partido_estado_vivo")
    .update({ estado: "segundo_tiempo", periodo_actual: "2", iniciado_en: new Date().toISOString(), pausado: false, pausado_en: null })
    .eq("partido_id", partidoId);
  if (error) return { ok: false, error: error.message };
  revalidarPartido(partidoId);
  return { ok: true };
}

const TIPOS_EVENTO = ["gol", "gol_rival", "amarilla", "roja", "cambio", "lesion"] as const;

export async function registrarEvento(partidoId: string, formData: FormData): Promise<ResultadoVivo> {
  const supabase = await createClient();
  const tipo = formData.get("tipo") as (typeof TIPOS_EVENTO)[number];
  if (!TIPOS_EVENTO.includes(tipo)) return { ok: false, error: "Tipo de evento inválido." };
  const alumno = (formData.get("alumno_id") as string) || null;
  const relacionado = (formData.get("alumno_relacionado_id") as string) || null;
  if (tipo !== "gol_rival" && !alumno) return { ok: false, error: tipo === "cambio" ? "Elige quién entra." : "Elige el jugador." };
  if (tipo === "cambio" && !relacionado) return { ok: false, error: "Elige quién sale." };
  if (alumno && relacionado && alumno === relacionado) return { ok: false, error: "Elige dos jugadores distintos." };

  const v = await leerEstadoVivo(supabase, partidoId);
  const minutoForm = formData.get("minuto") as string;
  const minuto = minutoForm ? Number(minutoForm) : minutoDeJuego(v, Date.now());
  const periodo = v?.estado === "segundo_tiempo" ? 2 : 1;

  const { error } = await supabase.rpc("registrar_evento_partido", {
    p_partido_id: partidoId,
    p_tipo: tipo,
    p_minuto: minuto,
    p_periodo: periodo,
    p_alumno_id: tipo === "gol_rival" ? null : alumno,
    p_relacionado_id: tipo === "gol" || tipo === "cambio" ? relacionado : null,
    p_nota: (formData.get("nota") as string) ?? null,
  });
  if (error?.code === "42501") return { ok: false, error: "No tienes permiso para registrar eventos en este partido." };
  if (error) return { ok: false, error: error.message };
  revalidarPartido(partidoId);
  return { ok: true, mensaje: "Registrado." };
}

export async function anularEvento(partidoId: string, eventoId: string): Promise<ResultadoVivo> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("anular_evento_partido", { p_evento_id: eventoId, p_motivo: "Anulado desde el registro en vivo" });
  if (error) return { ok: false, error: error.message };
  revalidarPartido(partidoId);
  return { ok: true };
}

/**
 * Cierra el partido y calcula los minutos de cada jugador desde titulares y
 * cambios. Crea la fila de minutaje de todo convocado no rechazado (así el
 * minutaje cuenta "convocado y no entró"). No pisa minutos cargados a mano.
 */
export async function finalizarEnVivo(partidoId: string, formData: FormData): Promise<ResultadoVivo> {
  const supabase = await createClient();
  const v = await leerEstadoVivo(supabase, partidoId);
  const segJugados = segundosJugados(v);
  const duracion = Number(formData.get("duracion")) || Math.max(1, Math.round(segJugados / 60));

  const [{ data: conv }, { data: filas }, { data: eventos }] = await Promise.all([
    supabase.from("convocatorias").select("convocatoria_jugadores(alumno_id, estado)").eq("partido_id", partidoId).maybeSingle(),
    supabase.from("minutajes_partido").select("alumno_id, titular, minutos_fuente").eq("partido_id", partidoId),
    supabase.from("eventos_partido").select("tipo, minuto, alumno_id, alumno_relacionado_id, eliminado").eq("partido_id", partidoId).eq("eliminado", false),
  ]);
  const convocados = ((conv?.convocatoria_jugadores as unknown as { alumno_id: string; estado: string }[]) ?? [])
    .filter((c) => c.estado !== "rechazada")
    .map((c) => c.alumno_id);
  const fila = new Map((filas ?? []).map((f) => [f.alumno_id, f]));
  const jugadores = Array.from(new Set([...convocados, ...fila.keys()])).map((id) => ({ alumno_id: id, titular: fila.get(id)?.titular ?? false }));
  const minutos = calcularMinutosJugados(jugadores, (eventos ?? []) as EventoMinutos[], duracion);

  const upserts = [...minutos.entries()]
    .filter(([id]) => fila.get(id)?.minutos_fuente !== "manual")
    .map(([id, m]) => ({ partido_id: partidoId, alumno_id: id, minutos_jugados: m, minutos_fuente: "calculado" }));
  if (upserts.length > 0) {
    const { error } = await supabase.from("minutajes_partido").upsert(upserts, { onConflict: "partido_id,alumno_id" });
    if (error) return { ok: false, error: error.message };
  }

  const { error: e1 } = await supabase
    .from("partido_estado_vivo")
    .upsert(
      { partido_id: partidoId, estado: "finalizado", pausado: true, segundos_acumulados: segJugados, minuto_actual: duracion },
      { onConflict: "partido_id" }
    );
  if (e1) return { ok: false, error: e1.message };
  const { error: e2 } = await supabase.from("partidos").update({ estado: "completado" }).eq("id", partidoId);
  if (e2) return { ok: false, error: e2.message };

  revalidarPartido(partidoId);
  revalidatePath("/dashboard/minutaje");
  return { ok: true, mensaje: `Partido cerrado. Minutos calculados para ${upserts.length} jugador(es) con ${duracion} min de juego.` };
}

export async function guardarEstadisticaJugador(partidoId: string, alumnoId: string, formData: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.from("minutajes_partido").upsert(
    {
      partido_id: partidoId,
      alumno_id: alumnoId,
      minutos_jugados: Number(formData.get("minutos_jugados") ?? 0),
      goles: Number(formData.get("goles") ?? 0),
      asistencias: Number(formData.get("asistencias") ?? 0),
      amarillas: Number(formData.get("amarillas") ?? 0),
      rojas: Number(formData.get("rojas") ?? 0),
      minutos_fuente: "manual",
    },
    { onConflict: "partido_id,alumno_id" }
  );
  if (error) throw new Error(error.message);
  revalidatePath(`/dashboard/partidos/${partidoId}`);
}

type ConfirmarResultado = { ok: boolean; error?: string };

export async function confirmarConvocatoria(
  convocatoriaId: string,
  alumnoId: string,
  confirma: boolean,
  motivo?: string
): Promise<ConfirmarResultado> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from("convocatoria_jugadores")
    .update({
      estado: confirma ? "confirmada" : "rechazada",
      confirmado_por: user?.id ?? null,
      confirmado_en: new Date().toISOString(),
      motivo_rechazo: confirma ? null : motivo?.trim() || null,
    })
    .eq("convocatoria_id", convocatoriaId)
    .eq("alumno_id", alumnoId)
    .select("alumno_id");

  if (error) {
    // El deadline vive en el WITH CHECK de la policy -- a diferencia de un
    // USING que no matchea (0 filas, sin error), un WITH CHECK que falla
    // SÍ levanta un error real de Postgres (42501) con texto técnico.
    const mensaje =
      error.code === "42501"
        ? "Ya no se puede responder: el partido ya pasó o la citación se cerró."
        : error.message;
    return { ok: false, error: mensaje };
  }
  // RLS bloquea en silencio (0 filas, sin error) cuando ya pasó la hora del
  // partido — el filtro de deadline vive en la policy, no acá.
  if (!data || data.length === 0) {
    return { ok: false, error: "Ya no se puede responder: el partido ya pasó o la citación se cerró." };
  }

  revalidatePath("/dashboard");
  revalidatePath("/dashboard/mis-hijos");
  return { ok: true };
}
