// Percentiles OMS 2007 (5-19 años): los calcula Postgres en el trigger
// mediciones_calcular_oms (migración 0065). Acá solo se formatean.

export const COLUMNAS_MEDICION =
  "id, fecha_medicion, peso_kg, talla_cm, imc, imc_z, imc_percentil, talla_z, talla_percentil, categoria_imc, edad_meses_medicion, tiene_alerta, tipo_alerta, mensaje_alerta, alerta_revisada, notas";

export type Medicion = {
  id: string;
  fecha_medicion: string;
  peso_kg: number | null;
  talla_cm: number | null;
  imc: number | null;
  imc_z: number | null;
  imc_percentil: number | null;
  talla_z: number | null;
  talla_percentil: number | null;
  categoria_imc: string | null;
  edad_meses_medicion: number | null;
  tiene_alerta: boolean;
  tipo_alerta: string | null;
  mensaje_alerta: string | null;
  alerta_revisada: boolean;
  notas?: string | null;
};

export const CATEGORIAS_IMC: Record<string, { etiqueta: string; clase: string }> = {
  bajo_peso: { etiqueta: "Bajo peso", clase: "bg-amber-100 text-amber-800" },
  normal: { etiqueta: "Normal", clase: "bg-emerald-100 text-emerald-800" },
  sobrepeso: { etiqueta: "Sobrepeso", clase: "bg-amber-100 text-amber-800" },
  obesidad: { etiqueta: "Obesidad", clase: "bg-red-100 text-red-800" },
};

export function formatoPercentil(p: number | string | null): string {
  if (p === null || p === undefined) return "—";
  const n = Number(p);
  if (n > 99.9) return "P>99,9";
  if (n < 0.1) return "P<0,1";
  return `P${n.toLocaleString("es-CL", { maximumFractionDigits: 1 })}`;
}

// Motivo por el que no hay percentil, para no dejar al usuario adivinando.
export function motivoSinPercentil(m: Medicion, sexo: string | null): string | null {
  if (m.imc_percentil !== null || m.talla_percentil !== null) return null;
  if (!sexo) return "Falta el sexo del alumno";
  if (m.edad_meses_medicion !== null && m.edad_meses_medicion < 61) return "Menor de 5 años: fuera de la tabla OMS 5-19";
  if (m.edad_meses_medicion !== null && m.edad_meses_medicion > 228) return "Mayor de 19 años";
  return "Sin percentil";
}
