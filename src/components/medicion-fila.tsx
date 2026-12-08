import { CATEGORIAS_IMC, formatoPercentil, motivoSinPercentil, type Medicion } from "@/lib/antropometria";

export function MedicionFila({
  m,
  sexo,
  accionRevisar,
  mostrarAlerta = true,
}: {
  m: Medicion;
  sexo: string | null;
  accionRevisar?: () => Promise<void>;
  // La alerta es flujo interno del staff; al apoderado se le muestra solo el dato.
  mostrarAlerta?: boolean;
}) {
  const cat = m.categoria_imc ? CATEGORIAS_IMC[m.categoria_imc] : null;
  const sinPct = motivoSinPercentil(m, sexo);
  const alertaAbierta = mostrarAlerta && m.tiene_alerta && !m.alerta_revisada;
  return (
    <div
      className={`rounded-md px-3 py-2 text-sm ${alertaAbierta ? "border border-red-200 bg-red-50" : "bg-neutral-50"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-neutral-700">
          {m.fecha_medicion} — {m.peso_kg} kg, {m.talla_cm} cm
        </span>
        <span className="flex flex-wrap items-center gap-2 text-xs text-neutral-600">
          <span>IMC {m.imc ?? "—"}</span>
          {m.imc_percentil !== null && <span title={`z ${m.imc_z}`}>{formatoPercentil(m.imc_percentil)}</span>}
          {cat && <span className={`rounded px-1.5 py-0.5 font-medium ${cat.clase}`}>{cat.etiqueta}</span>}
          {m.talla_percentil !== null && (
            <span title={`z ${m.talla_z}`}>Talla {formatoPercentil(m.talla_percentil)}</span>
          )}
          {sinPct && <span className="text-neutral-400">{sinPct}</span>}
        </span>
      </div>
      {mostrarAlerta && m.tiene_alerta && (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className={m.alerta_revisada ? "text-neutral-400 line-through" : "font-medium text-red-700"}>
            ⚠ {m.mensaje_alerta}
          </span>
          {alertaAbierta && accionRevisar && (
            <form action={accionRevisar}>
              <button type="submit" className="rounded border border-red-300 bg-white px-2 py-0.5 text-red-700 hover:bg-red-100">
                Marcar revisada
              </button>
            </form>
          )}
          {m.alerta_revisada && <span className="text-neutral-400">Revisada</span>}
        </div>
      )}
      {m.notas && <div className="mt-1 text-xs text-neutral-500">{m.notas}</div>}
    </div>
  );
}
