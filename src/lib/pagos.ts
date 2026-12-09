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

// Estado que se muestra. En la base la cuota queda "pendiente" aunque pase
// su vencimiento: marcarla "vencido" dispara el WhatsApp automático de
// cobro (trigger trg_mensaje_pago_vencido), y eso se activará aparte.
// Mientras, toda la app deriva "vencido" de la fecha, igual que el
// dashboard ejecutivo y el cobro por familia.
export function estadoEfectivo(
  p: { estado: string; fecha_vencimiento?: string | null; monto_total?: number | string | null },
  hoy: string = hoyChile()
): string {
  // Cuota de $0 (beca 100%): no hay nada que cobrar, no es deuda.
  if (p.monto_total !== undefined && p.monto_total !== null && Number(p.monto_total) <= 0 && p.estado !== "pagado") {
    return "becado";
  }
  if ((p.estado === "pendiente" || p.estado === "parcial") && p.fecha_vencimiento && p.fecha_vencimiento.slice(0, 10) < hoy) {
    return "vencido";
  }
  return p.estado;
}

type ConFiltros = {
  eq(col: string, v: string): ConFiltros;
  gt(col: string, v: number): ConFiltros;
  lte(col: string, v: number): ConFiltros;
  neq(col: string, v: string): ConFiltros;
  or(f: string): ConFiltros;
};

// Mismo criterio que estadoEfectivo, como filtro de PostgREST.
export function filtrarPorEstadoEfectivo<Q>(query: Q, estado: string, hoy: string = hoyChile()): Q {
  const q = query as unknown as ConFiltros;
  if (estado === "becado") {
    return q.lte("monto_total", 0).neq("estado", "pagado") as unknown as Q;
  }
  if (estado === "vencido") {
    return q.gt("monto_total", 0).or(`estado.eq.vencido,and(estado.in.(pendiente,parcial),fecha_vencimiento.lt.${hoy})`) as unknown as Q;
  }
  if (estado === "pendiente" || estado === "parcial") {
    return q.eq("estado", estado).gt("monto_total", 0).or(`fecha_vencimiento.is.null,fecha_vencimiento.gte.${hoy}`) as unknown as Q;
  }
  return q.eq("estado", estado) as unknown as Q;
}

// Días hasta el próximo cumpleaños, en fechas de Chile (sin horas: con
// Math.round sobre timestamps salía "en 1 días" a cumpleaños de mañana o
// pasado según la hora).
export function diasHastaCumple(fechaNacimiento: string, hoy: string = hoyChile()): number {
  const [y, m, d] = hoy.split("-").map(Number);
  const [, mn, dn] = fechaNacimiento.slice(0, 10).split("-").map(Number);
  const hoyUtc = Date.UTC(y, m - 1, d);
  let prox = Date.UTC(y, mn - 1, dn);
  if (prox < hoyUtc) prox = Date.UTC(y + 1, mn - 1, dn);
  return Math.round((prox - hoyUtc) / 86400000);
}

export function textoDias(dias: number): string {
  return dias === 0 ? "Hoy" : dias === 1 ? "Mañana" : `En ${dias} días`;
}
