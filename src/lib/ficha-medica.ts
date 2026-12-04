// La importación de Telar trae "No", "Ninguno", "Niguna"... en alergias y
// condiciones (≈230 filas). Mostrarlos como alerta médica tapa los casos
// reales (asma con inhalador, alergia a penicilina, no ibuprofeno).
const NEGATIVO = /^(no|nin?gun[oa]s?|no tiene|nada|sin|n\/?a|-+|\.+)\.?$/i;

export function datoMedicoReal(valor: string | null | undefined): string | null {
  const v = (valor ?? "").trim();
  if (!v || NEGATIVO.test(v)) return null;
  return v;
}
