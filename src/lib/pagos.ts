export const TIPOS_PAGO = [
  { value: "mensualidad", label: "Mensualidad" },
  { value: "matricula", label: "Matrícula" },
  { value: "uniforme", label: "Uniforme" },
  { value: "torneo", label: "Torneo" },
  { value: "catalogo", label: "Producto" },
  { value: "viaje", label: "Viaje" },
  { value: "rifa", label: "Rifa" },
  { value: "otro", label: "Otro" },
] as const;

export function money(n: number) {
  return new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(n);
}

// Antes la lista decía "Mensualidad {periodo}" para todo lo que no fuera
// matrícula: un buzo salía como "Mensualidad null".
export function conceptoPago(p: { tipo: string; periodo?: string | null; descripcion?: string | null }) {
  const tipo = TIPOS_PAGO.find((t) => t.value === p.tipo)?.label ?? p.tipo;
  if (p.descripcion) return p.descripcion;
  if (p.tipo === "matricula") return "Matrícula de temporada";
  return p.periodo ? `${tipo} ${p.periodo}` : tipo;
}

export function saldoPago(p: { monto_total: number | string; monto_pagado: number | string | null }) {
  return Number(p.monto_total) - Number(p.monto_pagado ?? 0);
}

// Fecha de hoy en Chile (el servidor corre en UTC: después de las 21:00
// en invierno ya sería "mañana" y el pronto pago vencería antes de tiempo).
export function hoyChile() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
}
