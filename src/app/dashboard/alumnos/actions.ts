"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

function campos(formData: FormData) {
  return {
    nombre: formData.get("nombre") as string,
    apellido: formData.get("apellido") as string,
    rut: (formData.get("rut") as string) || null,
    fecha_nacimiento: (formData.get("fecha_nacimiento") as string) || null,
    sexo: (formData.get("sexo") as string) || null,
    categoria_id: (formData.get("categoria_id") as string) || null,
    sede_id: (formData.get("sede_id") as string) || null,
    estado: formData.get("estado") as string,
    posicion: (formData.get("posicion") as string) || null,
    numero_camiseta: formData.get("numero_camiseta") ? Number(formData.get("numero_camiseta")) : null,
  };
}

export async function crearAlumno(formData: FormData) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("alumnos").insert(campos(formData)).select("id").single();
  if (error) throw new Error(error.message);

  // registra la categoria principal en alumno_categorias (N:M)
  const categoria_id = formData.get("categoria_id") as string;
  if (categoria_id) {
    await supabase.from("alumno_categorias").insert({ alumno_id: data.id, categoria_id, es_principal: true });
  }

  revalidatePath("/dashboard/alumnos");
  redirect("/dashboard/alumnos");
}

export async function actualizarAlumno(id: string, formData: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.from("alumnos").update(campos(formData)).eq("id", id);
  if (error) throw new Error(error.message);

  revalidatePath("/dashboard/alumnos");
  redirect("/dashboard/alumnos");
}

export async function crearMedicion(alumnoId: string, formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // imc es columna GENERATED ALWAYS en Postgres: mandarla rompe el insert
  // ("cannot insert a non-DEFAULT value into column imc") — por eso nunca se
  // había podido guardar una medición.
  const peso = Number(formData.get("peso_kg"));
  const talla = Number(formData.get("talla_cm"));
  // Rangos amplios solo para atajar typos groseros (kg en g, m en cm); el
  // trigger OMS marca además "dato_improbable" con z-scores fuera de rango.
  if (!(peso >= 10 && peso <= 200)) throw new Error("Peso fuera de rango (10–200 kg)");
  if (!(talla >= 80 && talla <= 230)) throw new Error("Talla fuera de rango (80–230 cm)");

  // Percentiles, categoría IMC y alerta los calcula el trigger
  // mediciones_calcular_oms (OMS 2007, migración 0065).
  const { error } = await supabase.from("mediciones_antropometricas").insert({
    alumno_id: alumnoId,
    fecha_medicion: formData.get("fecha_medicion") as string,
    peso_kg: peso,
    talla_cm: talla,
    notas: (formData.get("notas") as string) || null,
    medido_por: user?.id ?? null,
  });
  if (error) throw new Error(error.message);

  revalidatePath(`/dashboard/alumnos/${alumnoId}/editar`);
  revalidatePath(`/dashboard/alumnos/${alumnoId}`);
}

export async function revisarAlertaMedicion(medicionId: string, alumnoId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from("mediciones_antropometricas")
    .update({ alerta_revisada: true, alerta_revisada_por: user?.id ?? null, alerta_revisada_en: new Date().toISOString() })
    .eq("id", medicionId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error("No tienes permiso para revisar esta alerta");
  revalidatePath(`/dashboard/alumnos/${alumnoId}`);
  revalidatePath(`/dashboard/alumnos/${alumnoId}/editar`);
}

export async function guardarFichaMedica(alumnoId: string, formData: FormData) {
  const supabase = await createClient();
  const texto = (k: string) => ((formData.get(k) as string) ?? "").trim() || null;
  const { error } = await supabase.from("fichas_medicas").upsert(
    {
      alumno_id: alumnoId,
      grupo_sanguineo: texto("grupo_sanguineo"),
      alergias: texto("alergias"),
      condiciones_medicas: texto("condiciones_medicas"),
      seguro_escolar: formData.get("seguro_escolar") === "on",
      nombre_seguro: texto("nombre_seguro"),
    },
    { onConflict: "alumno_id" }
  );
  if (error) throw new Error(error.message);

  revalidatePath(`/dashboard/alumnos/${alumnoId}`);
  revalidatePath(`/dashboard/alumnos/${alumnoId}/editar`);
}

export async function crearEvaluacionCancha(alumnoId: string, formData: FormData) {
  const supabase = await createClient();
  const texto = (k: string) => ((formData.get(k) as string) ?? "").trim() || null;
  const observaciones = texto("observaciones");
  if (!observaciones) throw new Error("Escribe al menos una observación.");

  // autor_id/autor_nombre los fija el trigger con el usuario real.
  const { error } = await supabase.from("evaluaciones_cancha").insert({
    alumno_id: alumnoId,
    fecha: (formData.get("fecha") as string) || undefined,
    observaciones,
    fortalezas: texto("fortalezas"),
    areas_mejora: texto("areas_mejora"),
  });
  if (error?.code === "42501") throw new Error("Solo puedes evaluar alumnos de tus categorías.");
  if (error) throw new Error(error.message);

  revalidatePath(`/dashboard/alumnos/${alumnoId}`);
  revalidatePath(`/dashboard/mis-hijos/${alumnoId}`);
}

export async function guardarCobroAlumno(alumnoId: string, formData: FormData) {
  const supabase = await createClient();
  const txt = (k: string) => ((formData.get(k) as string) ?? "").trim() || null;
  const beca = txt("beca_pct") === null ? null : Number(txt("beca_pct"));
  if (beca !== null && (beca < 0 || beca > 100)) throw new Error("La beca va de 0 a 100%.");
  const cuota = txt("cuota_personalizada") === null ? null : Number(txt("cuota_personalizada"));
  if (cuota !== null && !(cuota > 0)) throw new Error("La cuota personalizada debe ser mayor a 0.");

  const { data, error } = await supabase
    .from("alumnos")
    .update({
      beca_pct: beca && beca > 0 ? beca : null,
      beca_motivo: beca && beca > 0 ? txt("beca_motivo") : null,
      beca_hasta: beca && beca > 0 ? txt("beca_hasta") : null,
      cuota_personalizada: cuota,
    })
    .eq("id", alumnoId)
    .select("id");
  if (error?.code === "42501") throw new Error("Solo dirección puede cambiar beca o cuota.");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error("No tienes permiso para editar este alumno.");

  revalidatePath(`/dashboard/alumnos/${alumnoId}`);
  revalidatePath(`/dashboard/alumnos/${alumnoId}/editar`);
  revalidatePath("/dashboard/finanzas/reglas");
}
