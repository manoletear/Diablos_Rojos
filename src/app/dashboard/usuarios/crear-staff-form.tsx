"use client";

import { useActionState } from "react";
import { crearStaff } from "./actions";

type Estado = Awaited<ReturnType<typeof crearStaff>> | null;

export default function CrearStaffForm() {
  const [estado, dispatch, pendiente] = useActionState(async (_prev: Estado, formData: FormData) => crearStaff(formData), null);

  return (
    <form action={dispatch} className="mt-4 space-y-2 border-t border-neutral-100 pt-4">
      <div className="text-xs font-medium text-neutral-500">Crear director o administrador</div>
      <div className="flex flex-wrap gap-2">
        <input name="nombre" placeholder="Nombre" required className="min-w-[160px] flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm" />
        <input name="email" type="email" placeholder="Email" required className="min-w-[200px] flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm" />
        <select name="rol" defaultValue="admin" className="rounded-md border border-neutral-300 px-3 py-2 text-sm">
          <option value="admin">Administrador</option>
          <option value="director">Director</option>
        </select>
        <button
          type="submit"
          disabled={pendiente}
          className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white hover:bg-primary-600 disabled:opacity-50"
        >
          {pendiente ? "Creando..." : "Crear"}
        </button>
      </div>
      {estado?.ok === false && <div className="text-sm text-error">{estado.error}</div>}
      {estado?.ok === true && (
        <div className="rounded-md border border-warning bg-warning-bg p-3 text-sm">
          <div>
            Cuenta creada para <span className="font-medium">{estado.email}</span>. Clave inicial:
          </div>
          <code className="mt-1 block select-all font-mono text-base text-neutral-900">{estado.password}</code>
          <div className="mt-1 text-xs text-neutral-600">
            Se muestra una sola vez. Pásala por un canal privado; la persona puede cambiarla después.
          </div>
        </div>
      )}
    </form>
  );
}
