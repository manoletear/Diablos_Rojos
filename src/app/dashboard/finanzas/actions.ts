"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { fetchTodasLasFilas } from "@/lib/supabase/paginar";
import { calcularMensualidades, type Vinculo } from "@/lib/mensualidades";

type Supabase = Awaited<ReturnType<typeof createClient>>;
type Resultado = { ok: true; mensaje: string } | { ok: false; error: string };

async function exigirStaff(): Promise<Supabase> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  if (perfil?.rol !== "director" && perfil?.rol !== "admin") throw new Error("Solo director o admin pueden gestionar cobros.");
  return supabase;
}

async function temporadaActivaId(supabase: Supabase) {
  const { data } = await supabase.from("temporadas").select("id").eq("activa", true).maybeSingle();
  return data?.id ?? null;
}

function revalidarFinanzas() {
  revalidatePath("/dashboard/finanzas");
  revalidatePath("/dashboard/finanzas/familias");
}

export async function crearPago(formData: FormData) {
  const supabase = await exigirStaff();
  const monto = Number(formData.get("monto_total"));
  const descuento = Number(formData.get("descuento_monto") || 0);
  if (!(monto > 0)) throw new Error("El monto debe ser mayor a 0.");
  if (descuento < 0 || descuento >= monto) throw new Error("El descuento debe ser menor al monto.");

  const { data: alumno } = await supabase.from("alumnos").select("sede_id").eq("id", formData.get("alumno_id") as string).maybeSingle();
  const { error } = await supabase.from("pagos").insert({
    alumno_id: formData.get("alumno_id") as string,
    tipo: formData.get("tipo") as string,
    descripcion: ((formData.get("descripcion") as string) || "").trim() || null,
    periodo: ((formData.get("periodo") as string) || "").trim() || null,
    sede_id: alumno?.sede_id ?? null,
    temporada_id: await temporadaActivaId(supabase),
    monto_total: monto - descuento,
    descuento_monto: descuento,
    descuento_motivo: descuento > 0 ? ((formData.get("descuento_motivo") as string) || "").trim() || null : null,
    estado: "pendiente",
    fecha_vencimiento: (formData.get("fecha_vencimiento") as string) || null,
  });
  if (error) throw new Error(error.message);

  revalidarFinanzas();
  redirect("/dashboard/finanzas");
}

export async function registrarAbono(pagoId: string, formData: FormData) {
  const supabase = await exigirStaff();
  const { error } = await supabase.from("pagos_transacciones").insert({
    pago_id: pagoId,
    monto: Number(formData.get("monto")),
    metodo_pago: (formData.get("metodo_pago") as string) || null,
    estado_aprobacion: "aprobado",
  });
  if (error) throw new Error(error.message);

  revalidarFinanzas();
  revalidatePath(`/dashboard/finanzas/${pagoId}`);
}

export async function aplicarDescuento(pagoId: string, formData: FormData) {
  const supabase = await exigirStaff();
  const monto = Number(formData.get("monto"));
  const motivo = ((formData.get("motivo") as string) || "").trim();
  if (!motivo) throw new Error("Indica el motivo del descuento.");

  const { data: pago } = await supabase
    .from("pagos")
    .select("monto_total, monto_pagado, descuento_monto, descuento_motivo, estado")
    .eq("id", pagoId)
    .single();
  if (!pago) throw new Error("Cobro no encontrado.");
  const saldo = Number(pago.monto_total) - Number(pago.monto_pagado ?? 0);
  if (!(monto > 0) || monto > saldo) throw new Error(`El descuento debe ser entre $1 y el saldo ($${saldo}).`);

  const nuevoTotal = Number(pago.monto_total) - monto;
  const { error } = await supabase
    .from("pagos")
    .update({
      monto_total: nuevoTotal,
      descuento_monto: Number(pago.descuento_monto ?? 0) + monto,
      descuento_motivo: [pago.descuento_motivo, motivo].filter(Boolean).join(" + "),
      // recalcular_pago solo corre al registrar abonos: si el descuento deja
      // el saldo en 0, el estado hay que cerrarlo acá.
      estado: Number(pago.monto_pagado ?? 0) >= nuevoTotal ? "pagado" : pago.estado,
    })
    .eq("id", pagoId);
  if (error) throw new Error(error.message);

  revalidarFinanzas();
  revalidatePath(`/dashboard/finanzas/${pagoId}`);
}

// Un solo pago (ej. una transferencia) que cubre varias cuotas: varios
// meses y/o hermanos. Se reparte de la cuota que vence primero a la última.
export async function registrarPagoFamiliar(formData: FormData): Promise<Resultado> {
  let supabase: Supabase;
  try {
    supabase = await exigirStaff();
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const pagoIds = formData.getAll("pago_id") as string[];
  let restante = Number(formData.get("monto"));
  const metodo = (formData.get("metodo_pago") as string) || null;
  if (pagoIds.length === 0) return { ok: false, error: "Selecciona al menos una cuota." };
  if (!(restante > 0)) return { ok: false, error: "El monto debe ser mayor a 0." };

  const { data: pagos, error: errPagos } = await supabase
    .from("pagos")
    .select("id, monto_total, monto_pagado, fecha_vencimiento")
    .in("id", pagoIds)
    .neq("estado", "pagado")
    .order("fecha_vencimiento", { ascending: true, nullsFirst: false });
  if (errPagos) return { ok: false, error: errPagos.message };

  const saldoTotal = (pagos ?? []).reduce((acc, p) => acc + Number(p.monto_total) - Number(p.monto_pagado ?? 0), 0);
  if (restante > saldoTotal) {
    return { ok: false, error: `El monto ($${restante}) supera el saldo de las cuotas seleccionadas ($${saldoTotal}).` };
  }

  const filas: { pago_id: string; monto: number; metodo_pago: string | null; estado_aprobacion: string; notas: string }[] = [];
  for (const p of pagos ?? []) {
    if (restante <= 0) break;
    const saldo = Number(p.monto_total) - Number(p.monto_pagado ?? 0);
    const abono = Math.min(saldo, restante);
    if (abono <= 0) continue;
    filas.push({ pago_id: p.id, monto: abono, metodo_pago: metodo, estado_aprobacion: "aprobado", notas: "Pago familiar agrupado" });
    restante -= abono;
  }

  const { error } = await supabase.from("pagos_transacciones").insert(filas);
  if (error) return { ok: false, error: error.message };

  revalidarFinanzas();
  return { ok: true, mensaje: `Pago repartido en ${filas.length} cuota(s).` };
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export async function generarMensualidades(formData: FormData): Promise<Resultado> {
  let supabase: Supabase;
  try {
    supabase = await exigirStaff();
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const mes = formData.get("mes") as string; // "2026-12"
  const vencimiento = formData.get("fecha_vencimiento") as string;
  if (!/^\d{4}-\d{2}$/.test(mes) || !vencimiento) return { ok: false, error: "Indica mes y fecha de vencimiento." };
  const [anio, m] = mes.split("-");
  const periodo = `${MESES[Number(m) - 1]} de ${anio}`;

  const [{ data: config }, { data: alumnos }, { data: existentes }, vinculos, temporadaId] = await Promise.all([
    supabase.from("configuracion_financiera").select("mensualidad_default, descuento_hermano_2_pct, descuento_hermano_3_pct").eq("id", true).maybeSingle(),
    supabase
      .from("alumnos")
      .select("id, sede_id, beca_pct, cuota_personalizada, fecha_nacimiento, categorias(mensualidad_base)")
      .eq("estado", "matriculado"),
    supabase.from("pagos").select("alumno_id").eq("tipo", "mensualidad").eq("periodo", periodo),
    fetchTodasLasFilas<Vinculo>(supabase, "apoderado_alumno", "apoderado_id, alumno_id, es_principal"),
    temporadaActivaId(supabase),
  ]);

  const yaTienen = new Set((existentes ?? []).map((p) => p.alumno_id));
  // El orden de hermanos se calcula sobre TODOS los matriculados, aunque
  // alguno ya tenga la cuota del mes: así el 2° hermano sigue siendo 2°.
  const cuotas = calcularMensualidades(
    (alumnos ?? []).map((a) => ({
      ...a,
      mensualidad_base: (a.categorias as unknown as { mensualidad_base: number | null } | null)?.mensualidad_base ?? null,
    })),
    vinculos,
    {
      mensualidad_default: Number(config?.mensualidad_default ?? 0),
      hermano2_pct: Number(config?.descuento_hermano_2_pct ?? 0),
      hermano3_pct: Number(config?.descuento_hermano_3_pct ?? 0),
    }
  );
  const sedeDe = new Map((alumnos ?? []).map((a) => [a.id, a.sede_id]));

  const hoy = new Date().toISOString().slice(0, 10);
  const filas = cuotas
    .filter((c) => !yaTienen.has(c.alumno_id))
    .map((c) => ({
      alumno_id: c.alumno_id,
      tipo: "mensualidad",
      periodo,
      sede_id: sedeDe.get(c.alumno_id) ?? null,
      temporada_id: temporadaId,
      monto_total: c.total,
      monto_pagado: 0,
      descuento_monto: c.descuento,
      descuento_motivo: c.motivo,
      estado: c.total === 0 ? "pagado" : "pendiente",
      fecha_vencimiento: vencimiento,
      fecha_registro: hoy,
    }));

  if (filas.length === 0) return { ok: true, mensaje: `Todos los matriculados ya tienen su mensualidad de ${periodo}.` };
  const { error } = await supabase.from("pagos").insert(filas);
  if (error) return { ok: false, error: error.message };

  revalidarFinanzas();
  const conDescuento = filas.filter((f) => f.descuento_monto > 0).length;
  return {
    ok: true,
    mensaje: `${filas.length} mensualidad(es) de ${periodo} creadas (${conDescuento} con descuento). ${yaTienen.size} ya existían.`,
  };
}

export async function guardarConfiguracionFinanciera(formData: FormData) {
  const supabase = await exigirStaff();
  const num = (k: string) => {
    const v = formData.get(k) as string;
    return v === "" || v === null ? null : Number(v);
  };
  const { error } = await supabase
    .from("configuracion_financiera")
    .update({
      mensualidad_default: num("mensualidad_default"),
      dia_vencimiento: num("dia_vencimiento"),
      descuento_hermano_2_pct: num("descuento_hermano_2_pct") ?? 0,
      descuento_hermano_3_pct: num("descuento_hermano_3_pct") ?? 0,
    })
    .eq("id", true);
  if (error) throw new Error(error.message);
  revalidatePath("/dashboard/finanzas/generar");
}
