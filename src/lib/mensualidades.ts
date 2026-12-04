export type AlumnoCuota = {
  id: string;
  beca_pct: number | string | null;
  cuota_personalizada: number | string | null;
  fecha_nacimiento: string | null;
  mensualidad_base: number | string | null;
};

export type Vinculo = { apoderado_id: string; alumno_id: string; es_principal: boolean };

export type Cuota = { alumno_id: string; base: number; descuento: number; total: number; motivo: string | null };

export function calcularMensualidades(
  alumnos: AlumnoCuota[],
  vinculos: Vinculo[],
  config: { mensualidad_default: number; hermano2_pct: number; hermano3_pct: number }
): Cuota[] {
  // Familia = apoderado titular (o el primer vínculo si no hay titular).
  const familiaDe = new Map<string, string>();
  for (const v of vinculos) {
    if (v.es_principal || !familiaDe.has(v.alumno_id)) familiaDe.set(v.alumno_id, v.apoderado_id);
  }
  // Orden dentro de la familia: el mayor es el 1°, sin descuento.
  const ordenados = [...alumnos].sort((a, b) => (a.fecha_nacimiento ?? "9999").localeCompare(b.fecha_nacimiento ?? "9999"));
  const posicion = new Map<string, number>();
  const contador = new Map<string, number>();
  for (const a of ordenados) {
    const fam = familiaDe.get(a.id);
    if (!fam) continue;
    const n = contador.get(fam) ?? 0;
    posicion.set(a.id, n);
    contador.set(fam, n + 1);
  }

  const cuotas: Cuota[] = [];
  for (const a of alumnos) {
    const base = a.cuota_personalizada ? Number(a.cuota_personalizada) : Number(a.mensualidad_base ?? 0) || config.mensualidad_default;
    if (!(base > 0)) continue;

    let descuento = 0;
    const motivos: string[] = [];
    const beca = Number(a.beca_pct ?? 0);
    if (beca > 0) {
      descuento += Math.round((base * beca) / 100);
      motivos.push(`Beca ${beca}%`);
    }
    // La cuota personalizada ya es un precio acordado con la familia: no se
    // le suma además el descuento por hermano.
    const pos = posicion.get(a.id) ?? 0;
    const pctHermano = a.cuota_personalizada ? 0 : pos === 1 ? config.hermano2_pct : pos >= 2 ? config.hermano3_pct : 0;
    if (pctHermano > 0) {
      descuento += Math.round(((base - descuento) * pctHermano) / 100);
      motivos.push(`Hermano ${pos + 1}° (${pctHermano}%)`);
    }
    descuento = Math.min(descuento, base);
    cuotas.push({ alumno_id: a.id, base, descuento, total: base - descuento, motivo: motivos.join(" + ") || null });
  }
  return cuotas;
}
