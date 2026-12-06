export type AlumnoCuota = {
  id: string;
  categoria_id?: string | null;
  beca_pct: number | string | null;
  beca_hasta?: string | null;
  beca_motivo?: string | null;
  cuota_personalizada: number | string | null;
  fecha_nacimiento: string | null;
  mensualidad_base: number | string | null;
};

export type Vinculo = { apoderado_id: string; alumno_id: string; es_principal: boolean };

export type TipoRegla = "hermano" | "periodo" | "convenio" | "pronto_pago" | "mora";

export type ReglaCobro = {
  id: string;
  nombre: string;
  tipo: TipoRegla;
  activa: boolean;
  modo: "porcentaje" | "monto";
  valor: number | string;
  posicion_hermano: number | null;
  vigente_desde: string | null;
  vigente_hasta: string | null;
  dias: number | null;
  categoria_id: string | null;
  acumulable: boolean;
  prioridad: number;
};

export type Cuota = {
  alumno_id: string;
  base: number;
  descuento: number;
  total: number;
  motivo: string | null;
  pronto_pago_descuento: number;
  pronto_pago_hasta: string | null;
};

export type ConfigCobro = {
  mensualidad_default: number;
  // Tope del descuento por reglas, como % de la base. No incluye la beca.
  descuento_maximo_pct: number | null;
};

function montoRegla(r: ReglaCobro, sobre: number) {
  const v = Number(r.valor);
  const m = r.modo === "porcentaje" ? Math.round((sobre * v) / 100) : Math.round(v);
  return Math.max(0, Math.min(m, sobre));
}

function etiqueta(r: ReglaCobro) {
  return `${r.nombre} (${r.modo === "porcentaje" ? `${Number(r.valor)}%` : `$${Number(r.valor).toLocaleString("es-CL")}`})`;
}

function restarDias(fecha: string, dias: number) {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - dias);
  return d.toISOString().slice(0, 10);
}

/**
 * mes: "YYYY-MM" de la mensualidad. vencimiento: "YYYY-MM-DD".
 * Orden: beca → reglas de descuento por prioridad (hermano, periodo,
 * convenio) → tope. Pronto pago no rebaja el total: queda como oferta en la
 * cuota y se aplica al registrar el pago si llega a tiempo.
 */
export function calcularMensualidades(
  alumnos: AlumnoCuota[],
  vinculos: Vinculo[],
  config: ConfigCobro,
  reglas: ReglaCobro[],
  asignaciones: { regla_id: string; alumno_id: string }[],
  mes: string,
  vencimiento: string
): Cuota[] {
  // Familia = apoderado titular (o el primer vínculo si no hay titular).
  const familiaDe = new Map<string, string>();
  for (const v of vinculos) {
    if (v.es_principal || !familiaDe.has(v.alumno_id)) familiaDe.set(v.alumno_id, v.apoderado_id);
  }
  // Orden dentro de la familia: el mayor es el 1°. Se calcula sobre todos los
  // matriculados para que el 2° hermano siga siendo 2° aunque el 1° ya tenga
  // su cuota del mes.
  const ordenados = [...alumnos].sort((a, b) => (a.fecha_nacimiento ?? "9999").localeCompare(b.fecha_nacimiento ?? "9999"));
  const numeroHermano = new Map<string, number>();
  const contador = new Map<string, number>();
  for (const a of ordenados) {
    const fam = familiaDe.get(a.id);
    if (!fam) continue;
    const n = (contador.get(fam) ?? 0) + 1;
    numeroHermano.set(a.id, n);
    contador.set(fam, n);
  }

  const asignados = new Map<string, Set<string>>();
  for (const x of asignaciones) {
    if (!asignados.has(x.regla_id)) asignados.set(x.regla_id, new Set());
    asignados.get(x.regla_id)!.add(x.alumno_id);
  }

  const activas = reglas.filter((r) => r.activa && Number(r.valor) > 0).sort((a, b) => a.prioridad - b.prioridad);
  const descuentos = activas.filter((r) => r.tipo === "hermano" || r.tipo === "periodo" || r.tipo === "convenio");
  const prontoPago = activas.filter((r) => r.tipo === "pronto_pago");

  const cuotas: Cuota[] = [];
  for (const a of alumnos) {
    const base = a.cuota_personalizada ? Number(a.cuota_personalizada) : Number(a.mensualidad_base ?? 0) || config.mensualidad_default;
    if (!(base > 0)) continue;
    const aplicaCategoria = (r: ReglaCobro) => !r.categoria_id || r.categoria_id === a.categoria_id;
    // Cuota personalizada = precio ya acordado con la familia: no se le suman
    // descuentos por hermano ni convenio (sí la beca y los de periodo).
    const personalizada = Boolean(a.cuota_personalizada);

    let restante = base;
    const motivos: string[] = [];
    // Beca vencida = no aplica: el mes de la cuota es posterior a beca_hasta.
    const becaVigente = !a.beca_hasta || mes <= a.beca_hasta.slice(0, 7);
    const beca = becaVigente ? Number(a.beca_pct ?? 0) : 0;
    if (beca > 0) {
      const d = Math.min(Math.round((base * beca) / 100), base);
      restante -= d;
      motivos.push(a.beca_motivo ? `Beca ${beca}% (${a.beca_motivo})` : `Beca ${beca}%`);
    }

    // De las reglas de hermano aplica la de mayor posición alcanzada:
    // con "2°" y "3° y más", el 4° hermano usa la de "3° y más".
    const nHermano = numeroHermano.get(a.id) ?? 1;
    const reglaHermano = descuentos
      .filter((r) => r.tipo === "hermano" && aplicaCategoria(r) && (r.posicion_hermano ?? 99) <= nHermano)
      .sort((x, y) => (y.posicion_hermano ?? 0) - (x.posicion_hermano ?? 0))[0];

    const tope = config.descuento_maximo_pct != null ? Math.round((base * config.descuento_maximo_pct) / 100) : Infinity;
    let porReglas = 0;
    let huboDescuento = beca > 0;
    for (const r of descuentos) {
      if (!aplicaCategoria(r)) continue;
      if (r.tipo === "hermano" && (personalizada || r.id !== reglaHermano?.id)) continue;
      if (r.tipo === "convenio" && (personalizada || !asignados.get(r.id)?.has(a.id))) continue;
      if (r.tipo === "periodo" && !(r.vigente_desde!.slice(0, 7) <= mes && mes <= r.vigente_hasta!.slice(0, 7))) continue;
      // No acumulable: solo si no hubo otro descuento antes, y corta los demás.
      if (!r.acumulable && huboDescuento) continue;

      const completo = montoRegla(r, restante);
      const d = Math.min(completo, tope - porReglas);
      if (d > 0) {
        restante -= d;
        porReglas += d;
        motivos.push(d < completo ? `${etiqueta(r)}, limitado por tope` : etiqueta(r));
        huboDescuento = true;
      }
      if (!r.acumulable || porReglas >= tope) break;
    }

    const pp = prontoPago.find(aplicaCategoria);
    const ppDescuento = pp && restante > 0 ? Math.min(montoRegla(pp, restante), restante) : 0;

    cuotas.push({
      alumno_id: a.id,
      base,
      descuento: base - restante,
      total: restante,
      motivo: motivos.join(" + ") || null,
      pronto_pago_descuento: ppDescuento,
      pronto_pago_hasta: ppDescuento > 0 ? restarDias(vencimiento, pp!.dias ?? 0) : null,
    });
  }
  return cuotas;
}

/** Recargo por mora para una cuota impaga; 0 si no corresponde. */
export function calcularRecargoMora(
  cuota: { saldo: number; fecha_vencimiento: string | null; recargo_monto: number; categoria_id?: string | null },
  reglas: ReglaCobro[],
  hoy: string
): { monto: number; regla: ReglaCobro | null } {
  if (cuota.saldo <= 0 || !cuota.fecha_vencimiento || cuota.recargo_monto > 0) return { monto: 0, regla: null };
  const r = reglas
    .filter((x) => x.tipo === "mora" && x.activa && Number(x.valor) > 0 && (!x.categoria_id || x.categoria_id === cuota.categoria_id))
    .sort((a, b) => a.prioridad - b.prioridad)[0];
  if (!r) return { monto: 0, regla: null };
  const limite = restarDias(cuota.fecha_vencimiento, -(r.dias ?? 0));
  if (hoy <= limite) return { monto: 0, regla: r };
  const v = Number(r.valor);
  return { monto: r.modo === "porcentaje" ? Math.round((cuota.saldo * v) / 100) : Math.round(v), regla: r };
}

export function etiquetaRegla(r: ReglaCobro) {
  return etiqueta(r);
}
