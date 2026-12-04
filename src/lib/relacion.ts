export const RELACIONES = [
  { value: "madre", label: "Madre" },
  { value: "padre", label: "Padre" },
  { value: "tutor", label: "Tutor/a legal" },
  { value: "otro", label: "Otro familiar" },
  { value: "sin_dato", label: "Sin dato" },
] as const;

export type Relacion = (typeof RELACIONES)[number]["value"];

export function etiquetaRelacion(relacion: string | null | undefined) {
  return RELACIONES.find((r) => r.value === relacion)?.label ?? "Sin dato";
}
