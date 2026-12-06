export type PagoKpi = {
  id: string;
  alumno_id: string;
  estado: string;
  monto_total: number | string;
  monto_pagado: number | string | null;
  fecha_vencimiento: string | null;
  fecha_registro: string | null;
};
export type AbonoKpi = { pago_id: string; monto: number | string; created_at: string; estado_aprobacion: string };

const n = (v: number | string | null | undefined) => Number(v ?? 0);
const dias = (a: string, b: string) => Math.round((Date.parse(`${b.slice(0, 10)}T12:00:00Z`) - Date.parse(`${a.slice(0, 10)}T12:00:00Z`)) / 86400000);

/** Indicadores de cobranza. `mes` = "YYYY-MM"; `hoy` = "YYYY-MM-DD" (Chile). */
export function kpisCobranza(pagos: PagoKpi[], abonos: AbonoKpi[], alumnosActivos: number, mes: string, hoy: string) {
  const aprobados = abonos.filter((a) => a.estado_aprobacion === "aprobado");

  // Del mes: cuotas que vencen en el mes; recaudado = abonos aprobados registrados en el mes.
  const delMes = pagos.filter((p) => p.fecha_vencimiento?.slice(0, 7) === mes);
  const generadoMes = delMes.reduce((a, p) => a + n(p.monto_total), 0);
  const recaudadoMes = aprobados.filter((a) => a.created_at.slice(0, 7) === mes).reduce((a, x) => a + n(x.monto), 0);

  // Tasa de cobro: de lo que ya venció a hoy, cuánto se pagó.
  const vencidas = pagos.filter((p) => p.fecha_vencimiento && p.fecha_vencimiento < hoy && n(p.monto_total) > 0);
  const totalVencido = vencidas.reduce((a, p) => a + n(p.monto_total), 0);
  const pagadoDeVencido = vencidas.reduce((a, p) => a + Math.min(n(p.monto_pagado), n(p.monto_total)), 0);

  // Cartera: saldo pendiente total y cuánto de eso ya venció.
  const saldo = (p: PagoKpi) => Math.max(n(p.monto_total) - n(p.monto_pagado), 0);
  const conSaldo = pagos.filter((p) => saldo(p) > 0);
  const cartera = conSaldo.reduce((a, p) => a + saldo(p), 0);
  const carteraVencida = conSaldo.filter((p) => p.fecha_vencimiento && p.fecha_vencimiento < hoy).reduce((a, p) => a + saldo(p), 0);

  // Días de cobranza: desde que se emitió la cuota hasta el abono que la completó.
  const ultimoAbono = new Map<string, string>();
  for (const a of aprobados) {
    const prev = ultimoAbono.get(a.pago_id);
    if (!prev || a.created_at > prev) ultimoAbono.set(a.pago_id, a.created_at);
  }
  const ciclos = pagos
    .filter((p) => p.estado === "pagado" && n(p.monto_total) > 0 && p.fecha_registro && ultimoAbono.has(p.id))
    .map((p) => Math.max(0, dias(p.fecha_registro!, ultimoAbono.get(p.id)!)));

  // Vencidos hace más de 15 días (alerta).
  const limite15 = new Date(Date.parse(`${hoy}T12:00:00Z`) - 15 * 86400000).toISOString().slice(0, 10);
  const vencidos15 = conSaldo.filter((p) => p.fecha_vencimiento && p.fecha_vencimiento < limite15);

  return {
    hayAbonos: aprobados.length > 0,
    generadoMes,
    recaudadoMes,
    ingresoPromedioPorAlumno: alumnosActivos > 0 ? Math.round(recaudadoMes / alumnosActivos) : 0,
    facturacionPromedioPorAlumno: alumnosActivos > 0 ? Math.round(generadoMes / alumnosActivos) : 0,
    tasaCobro: totalVencido > 0 ? pagadoDeVencido / totalVencido : null,
    cartera,
    carteraVencida,
    pctCarteraVencida: cartera > 0 ? carteraVencida / cartera : null,
    diasPromedioCobranza: ciclos.length > 0 ? Math.round(ciclos.reduce((a, d) => a + d, 0) / ciclos.length) : null,
    cuotasPagadasConDato: ciclos.length,
    vencidos15: {
      cuotas: vencidos15.length,
      monto: vencidos15.reduce((a, p) => a + saldo(p), 0),
      alumnos: [...new Set(vencidos15.map((p) => p.alumno_id))],
    },
  };
}

/** Recaudado vs generado de los últimos N meses (incluye `mes`). */
export function serieMensual(pagos: PagoKpi[], abonos: AbonoKpi[], mes: string, meses = 6) {
  const [a, m] = mes.split("-").map(Number);
  const lista: string[] = [];
  for (let i = meses - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(a, m - 1 - i, 1));
    lista.push(d.toISOString().slice(0, 7));
  }
  return lista.map((x) => ({
    mes: x,
    generado: pagos.filter((p) => p.fecha_vencimiento?.slice(0, 7) === x).reduce((s, p) => s + n(p.monto_total), 0),
    recaudado: abonos
      .filter((ab) => ab.estado_aprobacion === "aprobado" && ab.created_at.slice(0, 7) === x)
      .reduce((s, ab) => s + n(ab.monto), 0),
  }));
}

/** Ausencias consecutivas más recientes ("justificada" corta la racha). */
export function rachaAusencias(historial: { fecha: string; estado: string }[]) {
  let racha = 0;
  for (const h of [...historial].sort((x, y) => y.fecha.localeCompare(x.fecha))) {
    if (h.estado !== "ausente") break;
    racha++;
  }
  return racha;
}
