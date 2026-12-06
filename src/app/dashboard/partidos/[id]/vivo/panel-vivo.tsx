"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { minutoDeJuego, type EstadoVivo } from "@/lib/partido-vivo";
import {
  anularEvento,
  finalizarEnVivo,
  iniciarEnVivo,
  iniciarSegundoTiempo,
  pasarEntretiempo,
  registrarEvento,
} from "../../actions";

export type Jugador = { id: string; nombre: string; numero: number | null; enCancha: boolean };
export type Evento = {
  id: string;
  tipo: string;
  minuto: number | null;
  periodo: number | null;
  jugador: string | null;
  relacionado: string | null;
};

const ETIQUETA: Record<string, string> = {
  gol: "⚽ Gol",
  gol_rival: "⚽ Gol rival",
  amarilla: "🟨 Amarilla",
  roja: "🟥 Roja",
  cambio: "🔁 Cambio",
  lesion: "🩹 Lesión",
};

const PERIODO: Record<string, string> = {
  no_iniciado: "Sin iniciar",
  primer_tiempo: "1er tiempo",
  entretiempo: "Entretiempo",
  segundo_tiempo: "2do tiempo",
  finalizado: "Finalizado",
};

export default function PanelVivo({
  partidoId,
  rival,
  golesNuestros,
  golesRival,
  vivo,
  jugadores,
  eventos,
  puedeEditar,
}: {
  partidoId: string;
  rival: string;
  golesNuestros: number;
  golesRival: number;
  vivo: EstadoVivo | null;
  jugadores: Jugador[];
  eventos: Evento[];
  puedeEditar: boolean;
}) {
  const router = useRouter();
  const [ahora, setAhora] = useState(() => Date.now());
  const [tipo, setTipo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendiente, startTransition] = useTransition();

  // Reloj local cada segundo; datos del servidor cada 15 s para que
  // apoderados y otros dispositivos vean los goles sin recargar.
  useEffect(() => {
    const reloj = setInterval(() => setAhora(Date.now()), 1000);
    const datos = setInterval(() => router.refresh(), 15000);
    return () => {
      clearInterval(reloj);
      clearInterval(datos);
    };
  }, [router]);

  const estado = vivo?.estado ?? "no_iniciado";
  const minuto = minutoDeJuego(vivo, ahora);
  const enJuego = estado === "primer_tiempo" || estado === "segundo_tiempo" || estado === "entretiempo";

  function correr(accion: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    startTransition(async () => {
      const r = await accion();
      if (!r.ok) setError(r.error ?? "Error");
      else setTipo(null);
      router.refresh();
    });
  }

  const enCancha = jugadores.filter((j) => j.enCancha);
  const banca = jugadores.filter((j) => !j.enCancha);
  const nombre = (j: Jugador) => `${j.numero ? `#${j.numero} ` : ""}${j.nombre}`;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-neutral-200 bg-white p-5 text-center">
        <div className="text-xs uppercase tracking-wide text-neutral-500">
          {PERIODO[estado]}
          {minuto !== null && estado !== "finalizado" && ` · ${minuto}'`}
        </div>
        <div className="mt-2 flex items-center justify-center gap-4 text-neutral-900">
          <span className="text-sm font-medium">Diablos Rojos</span>
          <span className="text-4xl font-bold tabular-nums">
            {golesNuestros} - {golesRival}
          </span>
          <span className="text-sm font-medium">{rival}</span>
        </div>

        {puedeEditar && (
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {estado === "no_iniciado" && (
              <button disabled={pendiente} onClick={() => correr(() => iniciarEnVivo(partidoId))} className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                Iniciar partido
              </button>
            )}
            {estado === "primer_tiempo" && (
              <button disabled={pendiente} onClick={() => correr(() => pasarEntretiempo(partidoId))} className="rounded-md border border-neutral-300 px-4 py-2 text-sm disabled:opacity-50">
                Entretiempo
              </button>
            )}
            {estado === "entretiempo" && (
              <button disabled={pendiente} onClick={() => correr(() => iniciarSegundoTiempo(partidoId))} className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                Iniciar 2do tiempo
              </button>
            )}
            {enJuego && (
              <form
                action={(fd) => correr(() => finalizarEnVivo(partidoId, fd))}
                className="flex items-center gap-2"
              >
                <input
                  type="number"
                  name="duracion"
                  min={1}
                  defaultValue={minuto ? Math.max(1, minuto - 1) : undefined}
                  className="w-20 rounded-md border border-neutral-300 px-2 py-2 text-sm"
                  title="Minutos totales jugados"
                />
                <button disabled={pendiente} className="rounded-md bg-dr-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                  Finalizar
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      {puedeEditar && enJuego && (
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {Object.keys(ETIQUETA).map((t) =>
              t === "gol_rival" ? (
                <button
                  key={t}
                  disabled={pendiente}
                  onClick={() => {
                    const fd = new FormData();
                    fd.set("tipo", "gol_rival");
                    correr(() => registrarEvento(partidoId, fd));
                  }}
                  className="rounded-md border border-neutral-300 px-2 py-3 text-sm disabled:opacity-50"
                >
                  {ETIQUETA[t]}
                </button>
              ) : (
                <button
                  key={t}
                  onClick={() => setTipo(tipo === t ? null : t)}
                  className={`rounded-md border px-2 py-3 text-sm ${tipo === t ? "border-primary-500 bg-primary-50 font-medium" : "border-neutral-300"}`}
                >
                  {ETIQUETA[t]}
                </button>
              )
            )}
          </div>

          {tipo && (
            <form action={(fd) => correr(() => registrarEvento(partidoId, fd))} className="mt-3 space-y-2">
              <input type="hidden" name="tipo" value={tipo} />
              <div className="flex flex-wrap gap-2">
                <select name="alumno_id" required className="min-w-[180px] flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm">
                  <option value="">{tipo === "cambio" ? "Entra..." : "Jugador..."}</option>
                  {(tipo === "cambio" ? banca : enCancha.length ? enCancha : jugadores).map((j) => (
                    <option key={j.id} value={j.id}>{nombre(j)}</option>
                  ))}
                </select>
                {(tipo === "gol" || tipo === "cambio") && (
                  <select name="alumno_relacionado_id" required={tipo === "cambio"} className="min-w-[180px] flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm">
                    <option value="">{tipo === "cambio" ? "Sale..." : "Asistencia (opcional)"}</option>
                    {(enCancha.length ? enCancha : jugadores).map((j) => (
                      <option key={j.id} value={j.id}>{nombre(j)}</option>
                    ))}
                  </select>
                )}
                <input type="number" name="minuto" min={0} max={200} placeholder={minuto ? `${minuto}'` : "Min"} className="w-20 rounded-md border border-neutral-300 px-2 py-2 text-sm" title="Vacío = minuto actual" />
                <button disabled={pendiente} className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                  Registrar
                </button>
              </div>
            </form>
          )}
          {error && <p className="mt-2 text-sm text-error">{error}</p>}
        </div>
      )}

      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="font-semibold text-neutral-900">Minuto a minuto</div>
        <div className="mt-2 divide-y divide-neutral-100 text-sm">
          {eventos.map((e) => (
            <div key={e.id} className="flex items-center gap-2 py-1.5">
              <span className="w-10 text-right tabular-nums text-neutral-500">{e.minuto ?? "—"}&apos;</span>
              <span className="w-28">{ETIQUETA[e.tipo] ?? e.tipo}</span>
              <span className="flex-1 text-neutral-700">
                {e.tipo === "cambio" ? `${e.jugador ?? "—"} por ${e.relacionado ?? "—"}` : e.jugador ?? (e.tipo === "gol_rival" ? rival : "—")}
                {e.tipo === "gol" && e.relacionado && <span className="text-neutral-400"> · asist. {e.relacionado}</span>}
              </span>
              {puedeEditar && (
                <button
                  disabled={pendiente}
                  onClick={() => {
                    if (confirm("¿Anular este evento? Si es un gol, se descuenta del marcador.")) correr(() => anularEvento(partidoId, e.id));
                  }}
                  className="text-xs text-neutral-400 hover:text-error"
                >
                  Anular
                </button>
              )}
            </div>
          ))}
          {eventos.length === 0 && <div className="py-2 text-neutral-400">Sin eventos todavía.</div>}
        </div>
      </div>
    </div>
  );
}
