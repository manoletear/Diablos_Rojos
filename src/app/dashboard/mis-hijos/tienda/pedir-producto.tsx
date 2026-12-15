"use client";

import { useState, useTransition } from "react";
import { crearPedidoCatalogo, type ResultadoPedido } from "./actions";
import { money } from "@/lib/pagos";

export type OpcionTalla = { id: string; etiqueta: string; precio: number };

type Props = {
  productoNombre: string;
  opciones: OpcionTalla[];
  hijos: { id: string; nombre: string; apellido: string }[];
};

export function PedirProducto({ productoNombre, opciones, hijos }: Props) {
  const [abierto, setAbierto] = useState(false);
  const [alumnoId, setAlumnoId] = useState(hijos[0]?.id ?? "");
  const [itemId, setItemId] = useState(opciones[0]?.id ?? "");
  const [cantidad, setCantidad] = useState(1);
  const [pending, startTransition] = useTransition();
  const [resultado, setResultado] = useState<ResultadoPedido | null>(null);

  if (hijos.length === 0) {
    return <div className="text-xs text-neutral-400">Tu cuenta no tiene hijos vinculados.</div>;
  }

  if (!abierto) {
    return (
      <div>
        {resultado?.ok && <div className="mb-2 rounded-md bg-success-bg px-3 py-2 text-xs text-success">{resultado.msg}</div>}
        <button
        type="button"
        onClick={() => {
          setResultado(null);
          setAbierto(true);
        }}
        className="w-full rounded-md border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
      >
        Pedir
        </button>
      </div>
    );
  }

  const seleccion = opciones.find((o) => o.id === itemId);
  const total = seleccion ? seleccion.precio * cantidad : 0;

  function enviar() {
    setResultado(null);
    startTransition(async () => {
      const r = await crearPedidoCatalogo({ alumnoId, itemInventarioId: itemId, cantidad });
      setResultado(r);
      if (r.ok) setAbierto(false);
    });
  }

  return (
    <div className="rounded-md border border-neutral-200 bg-neutral-50 p-3">
      <div className="text-xs font-medium text-neutral-700">Pedir {productoNombre}</div>

      <div className="mt-2 space-y-2">
        <label className="block text-xs text-neutral-500">
          Para
          <select value={alumnoId} onChange={(e) => setAlumnoId(e.target.value)} className="mt-0.5 w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm">
            {hijos.map((h) => (
              <option key={h.id} value={h.id}>
                {h.nombre} {h.apellido}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs text-neutral-500">
          Talla
          <select value={itemId} onChange={(e) => setItemId(e.target.value)} className="mt-0.5 w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm">
            {opciones.map((o) => (
              <option key={o.id} value={o.id}>
                {o.etiqueta} · {money(o.precio)}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-2 text-xs text-neutral-500">
          Cantidad
          <input
            type="number"
            min={1}
            max={10}
            value={cantidad}
            onChange={(e) => setCantidad(Math.max(1, Math.min(10, Math.trunc(Number(e.target.value)) || 1)))}
            className="w-16 rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm"
          />
        </label>

        <div className="text-sm font-medium text-neutral-900">Total: {money(total)}</div>
      </div>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={pending || !alumnoId || !itemId}
          onClick={enviar}
          className="rounded-md bg-primary-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-600 disabled:opacity-50"
        >
          {pending ? "Enviando..." : "Confirmar pedido"}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => setAbierto(false)}
          className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-600"
        >
          Cancelar
        </button>
      </div>

      {resultado && !resultado.ok && <div className="mt-2 text-xs text-error">{resultado.msg}</div>}
    </div>
  );
}

