"use client";

import { useActionState, useState } from "react";
import { guardarRegla } from "../actions";
import type { ReglaCobro, TipoRegla } from "@/lib/mensualidades";

const TIPOS: { value: TipoRegla; label: string; ayuda: string }[] = [
  { value: "hermano", label: "Hermano", ayuda: "Descuento al 2°, 3°... hermano de la misma familia (apoderado titular). El mayor paga completo." },
  { value: "periodo", label: "Periodo", ayuda: "Descuento a las mensualidades cuyo mes cae entre las fechas (ej. vacaciones, promoción)." },
  { value: "convenio", label: "Convenio", ayuda: "Descuento solo a los alumnos que asignes (colegio, empresa, socio del club, funcionario)." },
  { value: "pronto_pago", label: "Pronto pago", ayuda: "Descuento si pagan hasta N días antes del vencimiento. Se aplica solo al registrar el pago a tiempo." },
  { value: "mora", label: "Recargo por mora", ayuda: "Recargo, una sola vez por cuota, si sigue impaga N días después del vencimiento." },
];

const input = "mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm";
const label = "block text-xs font-medium text-neutral-600";

export default function ReglaForm({
  regla,
  categorias,
}: {
  regla?: ReglaCobro;
  categorias: { id: string; nombre: string }[];
}) {
  const [tipo, setTipo] = useState<TipoRegla>(regla?.tipo ?? "periodo");
  const [estado, dispatch, pendiente] = useActionState(
    async (_prev: Awaited<ReturnType<typeof guardarRegla>> | null, fd: FormData) => guardarRegla(fd),
    null
  );
  const ayuda = TIPOS.find((t) => t.value === tipo)?.ayuda;

  return (
    <form action={dispatch} className="space-y-3">
      {regla && <input type="hidden" name="id" value={regla.id} />}
      <div className="flex flex-wrap gap-3">
        <div className="min-w-[200px] flex-1">
          <label className={label}>Nombre</label>
          <input name="nombre" required defaultValue={regla?.nombre ?? ""} placeholder="Vacaciones de verano" className={input} />
        </div>
        <div className="w-44">
          <label className={label}>Tipo</label>
          <select
            name="tipo"
            value={tipo}
            onChange={(e) => setTipo(e.target.value as TipoRegla)}
            disabled={Boolean(regla)}
            className={input}
          >
            {TIPOS.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
          </select>
          {regla && <input type="hidden" name="tipo" value={tipo} />}
        </div>
      </div>
      <p className="text-xs text-neutral-500">{ayuda}</p>

      <div className="flex flex-wrap gap-3">
        <div className="w-36">
          <label className={label}>{tipo === "mora" ? "Recargo en" : "Descuento en"}</label>
          <select name="modo" defaultValue={regla?.modo ?? "porcentaje"} className={input}>
            <option value="porcentaje">%</option>
            <option value="monto">$ fijo</option>
          </select>
        </div>
        <div className="w-32">
          <label className={label}>Valor</label>
          <input type="number" step="0.01" min={0} name="valor" required defaultValue={regla ? Number(regla.valor) : ""} className={input} />
        </div>
        {tipo === "hermano" && (
          <div className="w-40">
            <label className={label}>Desde el hermano N°</label>
            <input type="number" min={2} name="posicion_hermano" required defaultValue={regla?.posicion_hermano ?? 2} className={input} />
          </div>
        )}
        {tipo === "periodo" && (
          <>
            <div className="w-40">
              <label className={label}>Desde</label>
              <input type="date" name="vigente_desde" required defaultValue={regla?.vigente_desde ?? ""} className={input} />
            </div>
            <div className="w-40">
              <label className={label}>Hasta</label>
              <input type="date" name="vigente_hasta" required defaultValue={regla?.vigente_hasta ?? ""} className={input} />
            </div>
          </>
        )}
        {(tipo === "pronto_pago" || tipo === "mora") && (
          <div className="w-48">
            <label className={label}>{tipo === "mora" ? "Días de gracia tras vencer" : "Días antes del vencimiento"}</label>
            <input type="number" min={0} name="dias" required defaultValue={regla?.dias ?? (tipo === "mora" ? 5 : 0)} className={input} />
          </div>
        )}
        <div className="w-44">
          <label className={label}>Solo categoría</label>
          <select name="categoria_id" defaultValue={regla?.categoria_id ?? ""} className={input}>
            <option value="">Todas</option>
            {categorias.map((c) => (
              <option key={c.id} value={c.id}>{c.nombre}</option>
            ))}
          </select>
        </div>
        <div className="w-28">
          <label className={label}>Prioridad</label>
          <input type="number" name="prioridad" defaultValue={regla?.prioridad ?? 100} className={input} title="Menor número = se aplica antes" />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-sm text-neutral-700">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="activa" defaultChecked={regla?.activa ?? true} /> Activa
        </label>
        {tipo !== "pronto_pago" && tipo !== "mora" && (
          <label className="flex items-center gap-2" title="Si no es acumulable, solo aplica si no hubo otro descuento antes y corta los siguientes">
            <input type="checkbox" name="acumulable" defaultChecked={regla?.acumulable ?? true} /> Acumulable con otros descuentos
          </label>
        )}
        {(tipo === "pronto_pago" || tipo === "mora") && <input type="hidden" name="acumulable" value="on" />}
        <button
          type="submit"
          disabled={pendiente}
          className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white hover:bg-primary-600 disabled:opacity-50"
        >
          {pendiente ? "Guardando..." : regla ? "Guardar cambios" : "Crear regla"}
        </button>
        {estado?.ok === true && <span className="text-success">{estado.mensaje}</span>}
        {estado?.ok === false && <span className="text-error">{estado.error}</span>}
      </div>
    </form>
  );
}
