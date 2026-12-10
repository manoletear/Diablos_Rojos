"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export async function guardarAsistencia(formData: FormData) {
  const categoriaId = formData.get("categoria_id") as string;
  const fecha = formData.get("fecha") as string;
  const alumnoIds = formData.getAll("alumno_id") as string[];

  const supabase = await createClient();

  const { data: sesion, error: sesionError } = await supabase
    .from("sesiones_entrenamiento")
    .upsert(
      { categoria_id: categoriaId, fecha },
      { onConflict: "categoria_id,fecha" }
    )
    .select("id")
    .single();

  if (sesionError || !sesion) {
    throw new Error(sesionError?.message ?? "No se pudo crear la sesión");
  }

  const registros = alumnoIds.map((alumnoId) => ({
    sesion_id: sesion.id,
    alumno_id: alumnoId,
    estado: (formData.get(`estado_${alumnoId}`) as string) || "ausente",
  }));

  const { error: upsertError } = await supabase
    .from("registros_asistencia")
    .upsert(registros, { onConflict: "sesion_id,alumno_id" });

  if (upsertError) {
    throw new Error(upsertError.message);
  }

  revalidatePath("/dashboard/asistencias");
}

// Días de entrenamiento: un partido cuenta como asistencia solo si cae en
// uno de estos días (vista asistencia_efectiva, migración 0067).
export async function guardarDiasEntrenamiento(formData: FormData) {
  const dias = formData
    .getAll("dia")
    .map((d) => Number(d))
    .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("configuracion_asistencia")
    .update({ dias_entrenamiento: dias, updated_at: new Date().toISOString() })
    .eq("id", 1)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error("Solo la dirección puede cambiar los días de entrenamiento");
  revalidatePath("/dashboard/asistencias/reporte");
  revalidatePath("/dashboard/ejecutivo");
  revalidatePath("/dashboard/minutaje");
}
