"use client";

import { useActionState } from "react";

type Resultado = { ok: true; mensaje: string } | { ok: false; error: string };

export function FormConResultado({
  action,
  children,
  boton,
  className,
}: {
  action: (formData: FormData) => Promise<Resultado>;
  children: React.ReactNode;
  boton: string;
  className?: string;
}) {
  const [estado, dispatch, pendiente] = useActionState(
    async (_prev: Resultado | null, formData: FormData) => action(formData),
    null
  );

  return (
    <form action={dispatch} className={className}>
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pendiente}
          className="rounded-md bg-primary-500 px-4 py-2 text-sm font-medium text-white hover:bg-primary-600 disabled:opacity-50"
        >
          {pendiente ? "Procesando..." : boton}
        </button>
        {estado?.ok === true && <span className="text-sm text-success">{estado.mensaje}</span>}
        {estado?.ok === false && <span className="text-sm text-error">{estado.error}</span>}
      </div>
    </form>
  );
}
