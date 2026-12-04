"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

// idx_apoderado_alumno_un_titular permite un solo titular por alumno. Antes
// este insert ignoraba el error: con "Es titular" marcado y el alumno ya con
// titular, el vínculo se rechazaba en silencio y el apoderado quedaba sin
// hijo. Ahora, si ya hay titular, se vincula igual como no titular.
async function insertarVinculo(supabase: Supabase, apoderadoId: string, formData: FormData) {
  const alumnoId = formData.get("alumno_id") as string;
  if (!alumnoId) return;
  const fila = {
    apoderado_id: apoderadoId,
    alumno_id: alumnoId,
    relacion: (formData.get("relacion") as string) || "sin_dato",
    es_principal: formData.get("es_principal") === "on",
  };
  let { error } = await supabase.from("apoderado_alumno").insert(fila);
  if (error?.code === "23505" && fila.es_principal) {
    ({ error } = await supabase.from("apoderado_alumno").insert({ ...fila, es_principal: false }));
  }
  if (error?.code === "23505") throw new Error("Ese apoderado ya está vinculado a ese alumno.");
  if (error) throw new Error(error.message);
}

export async function crearApoderado(formData: FormData) {
  const supabase = await createClient();

  const { data: apoderado, error } = await supabase
    .from("apoderados")
    .insert({
      nombre: formData.get("nombre") as string,
      email: (formData.get("email") as string) || null,
      telefono: (formData.get("telefono") as string) || null,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  await insertarVinculo(supabase, apoderado.id, formData);

  revalidatePath("/dashboard/apoderados");
  redirect("/dashboard/apoderados");
}

export async function actualizarApoderado(id: string, formData: FormData) {
  const supabase = await createClient();
  const { error } = await supabase
    .from("apoderados")
    .update({
      nombre: formData.get("nombre") as string,
      email: (formData.get("email") as string) || null,
      telefono: (formData.get("telefono") as string) || null,
    })
    .eq("id", id);
  if (error) throw new Error(error.message);

  revalidatePath("/dashboard/apoderados");
  redirect("/dashboard/apoderados");
}

export async function vincularAlumno(apoderadoId: string, formData: FormData) {
  const supabase = await createClient();
  await insertarVinculo(supabase, apoderadoId, formData);
  revalidatePath(`/dashboard/apoderados/${apoderadoId}/editar`);
  revalidatePath("/dashboard/apoderados");
}

export async function cambiarRelacion(apoderadoId: string, alumnoId: string, formData: FormData) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("apoderado_alumno")
    .update({ relacion: formData.get("relacion") as string })
    .eq("apoderado_id", apoderadoId)
    .eq("alumno_id", alumnoId)
    .select("alumno_id");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error("No tienes permiso para cambiar este vínculo.");
  revalidatePath(`/dashboard/apoderados/${apoderadoId}/editar`);
  revalidatePath("/dashboard/apoderados");
}
