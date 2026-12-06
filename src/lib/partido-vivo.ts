export type EstadoVivo = {
  estado: "no_iniciado" | "primer_tiempo" | "entretiempo" | "segundo_tiempo" | "finalizado";
  iniciado_en: string | null;
  pausado: boolean | null;
  segundos_acumulados: number | null;
};

/**
 * Minuto de juego corrido (1, 2, ...). El reloj corre desde iniciado_en del
 * tiempo en curso y suma lo acumulado en tiempos anteriores; en el
 * entretiempo queda detenido.
 */
export function minutoDeJuego(v: EstadoVivo | null, ahora: number): number | null {
  if (!v || v.estado === "no_iniciado") return null;
  const acumulado = v.segundos_acumulados ?? 0;
  const corriendo = !v.pausado && v.iniciado_en && (v.estado === "primer_tiempo" || v.estado === "segundo_tiempo");
  const extra = corriendo ? Math.max(0, (ahora - new Date(v.iniciado_en!).getTime()) / 1000) : 0;
  return Math.floor((acumulado + extra) / 60) + 1;
}

export type EventoMinutos = {
  tipo: string;
  minuto: number | null;
  alumno_id: string | null;
  alumno_relacionado_id: string | null;
  eliminado?: boolean;
};

/**
 * Minutos jugados por alumno a partir de titulares y eventos. Admite
 * reingresos (en fútbol formativo los cambios suelen ser libres): cada
 * cambio saca a alumno_relacionado_id y entra alumno_id en ese minuto; una
 * roja saca al jugador. Al final, quien sigue en cancha suma hasta
 * `duracion`.
 */
export function calcularMinutosJugados(
  jugadores: { alumno_id: string; titular: boolean }[],
  eventos: EventoMinutos[],
  duracion: number
): Map<string, number> {
  const minutos = new Map<string, number>(jugadores.map((j) => [j.alumno_id, 0]));
  const enCancha = new Map<string, number>(); // alumno -> minuto en que entró
  for (const j of jugadores) if (j.titular) enCancha.set(j.alumno_id, 0);

  const sale = (id: string, m: number) => {
    const desde = enCancha.get(id);
    if (desde === undefined) return;
    minutos.set(id, (minutos.get(id) ?? 0) + Math.max(0, m - desde));
    enCancha.delete(id);
  };

  const ordenados = eventos
    .filter((e) => !e.eliminado && (e.tipo === "cambio" || e.tipo === "roja"))
    .sort((a, b) => (a.minuto ?? 0) - (b.minuto ?? 0));
  for (const e of ordenados) {
    const m = Math.min(Math.max(e.minuto ?? 0, 0), duracion);
    if (e.tipo === "roja" && e.alumno_id) sale(e.alumno_id, m);
    if (e.tipo === "cambio") {
      if (e.alumno_relacionado_id) sale(e.alumno_relacionado_id, m);
      if (e.alumno_id && !enCancha.has(e.alumno_id)) {
        enCancha.set(e.alumno_id, m);
        if (!minutos.has(e.alumno_id)) minutos.set(e.alumno_id, 0);
      }
    }
  }
  for (const id of [...enCancha.keys()]) sale(id, duracion);
  return minutos;
}

/** Quién está en cancha ahora, según titulares y eventos (para el formulario de cambios). */
export function jugadoresEnCancha(jugadores: { alumno_id: string; titular: boolean }[], eventos: EventoMinutos[]): Set<string> {
  const enCancha = new Set(jugadores.filter((j) => j.titular).map((j) => j.alumno_id));
  const ordenados = eventos
    .filter((e) => !e.eliminado && (e.tipo === "cambio" || e.tipo === "roja"))
    .sort((a, b) => (a.minuto ?? 0) - (b.minuto ?? 0));
  for (const e of ordenados) {
    if (e.tipo === "roja" && e.alumno_id) enCancha.delete(e.alumno_id);
    if (e.tipo === "cambio") {
      if (e.alumno_relacionado_id) enCancha.delete(e.alumno_relacionado_id);
      if (e.alumno_id) enCancha.add(e.alumno_id);
    }
  }
  return enCancha;
}
