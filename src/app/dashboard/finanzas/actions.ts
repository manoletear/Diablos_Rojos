"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { fetchTodasLasFilas } from "@/lib/supabase/paginar";
import { calcularMensualidades, calcularRecargoMora, etiquetaRegla, type ReglaCobro, type Vinculo } from "@/lib/mensualidades";
import { hoyChile, money } from "@/lib/pagos";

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

type PagoParaAbono = {
  id: string;
  monto_total: number;
  monto_pagado: number | null;
  descuento_monto: number | null;
  descuento_motivo: string | null;
  pronto_pago_hasta: string | null;
  pronto_pago_descuento: number | null;
};
const COLS_ABONO = "id, monto_total, monto_pagado, descuento_monto, descuento_motivo, pronto_pago_hasta, pronto_pago_descuento";

// Saldo a cobrar hoy: si la cuota tiene pronto pago vigente, también el
// saldo con ese descuento.
function saldoHoy(p: PagoParaAbono, hoy: string) {
  const saldo = Number(p.monto_total) - Number(p.monto_pagado ?? 0);
  const pp = Number(p.pronto_pago_descuento ?? 0);
  const vigente = pp > 0 && p.pronto_pago_hasta !== null && hoy <= p.pronto_pago_hasta;
  return { saldo, conPronto: vigente ? Math.max(saldo - pp, 0) : saldo, pp: vigente ? pp : 0 };
}

// Si el abono cubre el saldo con pronto pago y llega a tiempo, el descuento
// se consolida en la cuota (queda escrito como motivo) antes de abonar.
async function consolidarProntoPago(supabase: Supabase, p: PagoParaAbono, pp: number) {
  const { error } = await supabase
    .from("pagos")
    .update({
      monto_total: Number(p.monto_total) - pp,
      descuento_monto: Number(p.descuento_monto ?? 0) + pp,
      descuento_motivo: [p.descuento_motivo, "Pronto pago"].filter(Boolean).join(" + "),
      pronto_pago_descuento: 0,
    })
    .eq("id", p.id);
  if (error) throw new Error(error.message);
}

export async function registrarAbono(pagoId: string, formData: FormData) {
  const supabase = await exigirStaff();
  const monto = Number(formData.get("monto"));
  if (!(monto > 0)) throw new Error("El monto debe ser mayor a 0.");
  const { data: pago } = await supabase.from("pagos").select(COLS_ABONO).eq("id", pagoId).single();
  if (!pago) throw new Error("Cobro no encontrado.");
  const p = pago as unknown as PagoParaAbono;
  const { saldo, conPronto, pp } = saldoHoy(p, hoyChile());

  let abono = Math.min(monto, saldo);
  if (pp > 0 && monto >= conPronto) {
    await consolidarProntoPago(supabase, p, pp);
    abono = conPronto;
  }
  if (abono <= 0) throw new Error("Este cobro no tiene saldo pendiente.");

  const { error } = await supabase.from("pagos_transacciones").insert({
    pago_id: pagoId,
    monto: abono,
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

  const { data: pagosRaw, error: errPagos } = await supabase
    .from("pagos")
    .select(`${COLS_ABONO}, fecha_vencimiento`)
    .in("id", pagoIds)
    .neq("estado", "pagado")
    .order("fecha_vencimiento", { ascending: true, nullsFirst: false });
  if (errPagos) return { ok: false, error: errPagos.message };
  const pagos = (pagosRaw ?? []) as unknown as PagoParaAbono[];

  const hoy = hoyChile();
  const saldoTotal = pagos.reduce((acc, p) => acc + saldoHoy(p, hoy).saldo, 0);
  if (restante > saldoTotal) {
    return { ok: false, error: `El monto ($${restante}) supera el saldo de las cuotas seleccionadas ($${saldoTotal}).` };
  }

  // Se reparte de la cuota que vence primero. Una cuota con pronto pago
  // vigente que queda cubierta completa recibe su descuento.
  const filas: { pago_id: string; monto: number; metodo_pago: string | null; estado_aprobacion: string; notas: string }[] = [];
  let conDescuento = 0;
  try {
    for (const p of pagos) {
      if (restante <= 0) break;
      const { saldo, conPronto, pp } = saldoHoy(p, hoy);
      let abono: number;
      if (pp > 0 && restante >= conPronto) {
        await consolidarProntoPago(supabase, p, pp);
        abono = conPronto;
        conDescuento++;
      } else {
        abono = Math.min(saldo, restante);
      }
      if (abono <= 0) continue;
      filas.push({ pago_id: p.id, monto: abono, metodo_pago: metodo, estado_aprobacion: "aprobado", notas: "Pago familiar agrupado" });
      restante -= abono;
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }

  const { error } = await supabase.from("pagos_transacciones").insert(filas);
  if (error) return { ok: false, error: error.message };

  revalidarFinanzas();
  const extra = conDescuento > 0 ? ` ${conDescuento} con descuento por pronto pago.` : "";
  const sobra = restante > 0 ? ` Sobraron ${money(restante)} sin asignar.` : "";
  return { ok: true, mensaje: `Pago repartido en ${filas.length} cuota(s).${extra}${sobra}` };
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

async function cuotasDelMes(supabase: Supabase, mes: string, vencimiento: string) {
  const [anio, m] = mes.split("-");
  const periodo = `${MESES[Number(m) - 1]} de ${anio}`;
  const [{ data: config }, { data: alumnos }, { data: existentes }, vinculos, { data: reglas }, asignaciones] = await Promise.all([
    supabase.from("configuracion_financiera").select("mensualidad_default, descuento_maximo_pct").eq("id", true).maybeSingle(),
    supabase
      .from("alumnos")
      .select("id, sede_id, categoria_id, beca_pct, beca_hasta, beca_motivo, cuota_personalizada, fecha_nacimiento, categorias(mensualidad_base)")
      .eq("estado", "matriculado"),
    supabase.from("pagos").select("alumno_id").eq("tipo", "mensualidad").eq("periodo", periodo),
    fetchTodasLasFilas<Vinculo>(supabase, "apoderado_alumno", "apoderado_id, alumno_id, es_principal"),
    supabase.from("reglas_cobro").select("*"),
    fetchTodasLasFilas<{ regla_id: string; alumno_id: string }>(supabase, "reglas_cobro_alumnos", "regla_id, alumno_id"),
  ]);

  const yaTienen = new Set((existentes ?? []).map((p) => p.alumno_id));
  const cuotas = calcularMensualidades(
    (alumnos ?? []).map((a) => ({
      ...a,
      mensualidad_base: (a.categorias as unknown as { mensualidad_base: number | null } | null)?.mensualidad_base ?? null,
    })),
    vinculos,
    {
      mensualidad_default: Number(config?.mensualidad_default ?? 0),
      descuento_maximo_pct: config?.descuento_maximo_pct != null ? Number(config.descuento_maximo_pct) : null,
    },
    (reglas ?? []) as ReglaCobro[],
    asignaciones,
    mes,
    vencimiento
  ).filter((c) => !yaTienen.has(c.alumno_id));
  const sedeDe = new Map((alumnos ?? []).map((a) => [a.id, a.sede_id]));
  return { periodo, cuotas, sedeDe, yaTienen: yaTienen.size };
}

function leerMes(formData: FormData) {
  const mes = formData.get("mes") as string; // "2026-12"
  const vencimiento = formData.get("fecha_vencimiento") as string;
  if (!/^\d{4}-\d{2}$/.test(mes) || !/^\d{4}-\d{2}-\d{2}$/.test(vencimiento)) return null;
  return { mes, vencimiento };
}

// Simulación: mismo cálculo que generar, sin escribir nada.
export async function simularMensualidades(formData: FormData): Promise<Resultado> {
  let supabase: Supabase;
  try {
    supabase = await exigirStaff();
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const input = leerMes(formData);
  if (!input) return { ok: false, error: "Indica mes y fecha de vencimiento." };
  const { periodo, cuotas, yaTienen } = await cuotasDelMes(supabase, input.mes, input.vencimiento);
  if (cuotas.length === 0) return { ok: true, mensaje: `Todos los matriculados ya tienen su mensualidad de ${periodo}.` };

  const total = cuotas.reduce((a, c) => a + c.total, 0);
  const descuento = cuotas.reduce((a, c) => a + c.descuento, 0);
  const porMotivo = new Map<string, number>();
  for (const c of cuotas) {
    for (const m of (c.motivo ?? "").split(" + ").filter(Boolean)) porMotivo.set(m, (porMotivo.get(m) ?? 0) + 1);
  }
  const conPronto = cuotas.filter((c) => c.pronto_pago_descuento > 0).length;
  const detalle = [...porMotivo.entries()].map(([m, n]) => `${m}: ${n}`).join(" · ");
  return {
    ok: true,
    mensaje:
      `Simulación ${periodo}: ${cuotas.length} cuotas por ${money(total)} (descuentos ${money(descuento)}). ` +
      (detalle ? `${detalle}. ` : "") +
      (conPronto ? `${conPronto} con oferta de pronto pago. ` : "") +
      `${yaTienen} ya existían. No se creó nada.`,
  };
}

export async function generarMensualidades(formData: FormData): Promise<Resultado> {
  let supabase: Supabase;
  try {
    supabase = await exigirStaff();
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const input = leerMes(formData);
  if (!input) return { ok: false, error: "Indica mes y fecha de vencimiento." };
  const [{ periodo, cuotas, sedeDe, yaTienen }, temporadaId] = await Promise.all([
    cuotasDelMes(supabase, input.mes, input.vencimiento),
    temporadaActivaId(supabase),
  ]);

  const hoy = hoyChile();
  const filas = cuotas.map((c) => ({
    alumno_id: c.alumno_id,
    tipo: "mensualidad",
    periodo,
    sede_id: sedeDe.get(c.alumno_id) ?? null,
    temporada_id: temporadaId,
    monto_total: c.total,
    monto_pagado: 0,
    descuento_monto: c.descuento,
    descuento_motivo: c.motivo,
    pronto_pago_descuento: c.pronto_pago_descuento,
    pronto_pago_hasta: c.pronto_pago_hasta,
    estado: c.total === 0 ? "pagado" : "pendiente",
    fecha_vencimiento: input.vencimiento,
    fecha_registro: hoy,
  }));

  if (filas.length === 0) return { ok: true, mensaje: `Todos los matriculados ya tienen su mensualidad de ${periodo}.` };
  const { error } = await supabase.from("pagos").insert(filas);
  if (error) return { ok: false, error: error.message };

  revalidarFinanzas();
  const conDescuento = filas.filter((f) => f.descuento_monto > 0).length;
  return {
    ok: true,
    mensaje: `${filas.length} mensualidad(es) de ${periodo} creadas (${conDescuento} con descuento). ${yaTienen} ya existían.`,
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
      descuento_maximo_pct: num("descuento_maximo_pct"),
    })
    .eq("id", true);
  if (error) throw new Error(error.message);
  revalidatePath("/dashboard/finanzas/generar");
  revalidatePath("/dashboard/finanzas/reglas");
}

async function cuotasConMora(supabase: Supabase) {
  const [{ data: reglas }, pagos] = await Promise.all([
    supabase.from("reglas_cobro").select("*").eq("tipo", "mora").eq("activa", true),
    fetchTodasLasFilas<{
      id: string;
      monto_total: number;
      monto_pagado: number | null;
      fecha_vencimiento: string | null;
      recargo_monto: number | null;
      alumnos: { categoria_id: string | null } | null;
    }>(supabase, "pagos", "id, monto_total, monto_pagado, fecha_vencimiento, recargo_monto, alumnos(categoria_id)", [
      { col: "estado", op: "neq", valor: "pagado" },
    ]),
  ]);
  const hoy = hoyChile();
  return pagos
    .map((p) => {
      const { monto, regla } = calcularRecargoMora(
        {
          saldo: Number(p.monto_total) - Number(p.monto_pagado ?? 0),
          fecha_vencimiento: p.fecha_vencimiento,
          recargo_monto: Number(p.recargo_monto ?? 0),
          categoria_id: p.alumnos?.categoria_id ?? null,
        },
        (reglas ?? []) as ReglaCobro[],
        hoy
      );
      return { pago: p, monto, regla };
    })
    .filter((x) => x.monto > 0);
}

export async function contarRecargosMora() {
  const supabase = await exigirStaff();
  const lista = await cuotasConMora(supabase);
  return { cuotas: lista.length, total: lista.reduce((a, x) => a + x.monto, 0) };
}

// Una sola vez por cuota (recargo_monto > 0 la excluye). No cambia el estado
// a "vencido": eso dispara el WhatsApp automático y es otra decisión.
export async function aplicarRecargosMora(): Promise<Resultado> {
  let supabase: Supabase;
  try {
    supabase = await exigirStaff();
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const lista = await cuotasConMora(supabase);
  let aplicadas = 0;
  for (const { pago, monto, regla } of lista) {
    const { error } = await supabase
      .from("pagos")
      .update({
        monto_total: Number(pago.monto_total) + monto,
        recargo_monto: monto,
        recargo_motivo: regla ? etiquetaRegla(regla) : "Recargo por mora",
      })
      .eq("id", pago.id)
      .eq("recargo_monto", 0);
    if (error) return { ok: false, error: `${error.message} (aplicadas ${aplicadas} de ${lista.length})` };
    aplicadas++;
  }
  revalidarFinanzas();
  return { ok: true, mensaje: `Recargo aplicado a ${aplicadas} cuota(s) por ${money(lista.reduce((a, x) => a + x.monto, 0))}.` };
}

// ---- Reglas de cobro (administrables) ----

const TIPOS_REGLA = ["hermano", "periodo", "convenio", "pronto_pago", "mora"] as const;

export async function guardarRegla(formData: FormData): Promise<Resultado> {
  let supabase: Supabase;
  try {
    supabase = await exigirStaff();
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const tipo = formData.get("tipo") as (typeof TIPOS_REGLA)[number];
  if (!TIPOS_REGLA.includes(tipo)) return { ok: false, error: "Tipo de regla inválido." };
  const txt = (k: string) => ((formData.get(k) as string) ?? "").trim() || null;
  const num = (k: string) => (txt(k) === null ? null : Number(txt(k)));

  const fila = {
    nombre: txt("nombre"),
    tipo,
    activa: formData.get("activa") === "on",
    modo: formData.get("modo") === "monto" ? "monto" : "porcentaje",
    valor: num("valor") ?? 0,
    posicion_hermano: tipo === "hermano" ? num("posicion_hermano") : null,
    vigente_desde: tipo === "periodo" ? txt("vigente_desde") : null,
    vigente_hasta: tipo === "periodo" ? txt("vigente_hasta") : null,
    dias: tipo === "pronto_pago" || tipo === "mora" ? num("dias") ?? 0 : null,
    categoria_id: txt("categoria_id"),
    acumulable: formData.get("acumulable") === "on",
    prioridad: num("prioridad") ?? 100,
    updated_at: new Date().toISOString(),
  };
  if (!fila.nombre) return { ok: false, error: "Ponle un nombre a la regla." };
  if (fila.activa && !(fila.valor > 0)) return { ok: false, error: "Una regla activa necesita un valor mayor a 0." };

  const id = txt("id");
  const { error } = id
    ? await supabase.from("reglas_cobro").update(fila).eq("id", id)
    : await supabase.from("reglas_cobro").insert(fila);
  if (error) {
    if (error.code === "23514") return { ok: false, error: "Revisa los datos: % hasta 100, fechas desde ≤ hasta, posición de hermano 2 o más." };
    return { ok: false, error: error.message };
  }
  revalidatePath("/dashboard/finanzas/reglas");
  return { ok: true, mensaje: id ? "Regla actualizada." : "Regla creada." };
}

export async function asignarConvenio(reglaId: string, formData: FormData) {
  const supabase = await exigirStaff();
  const alumnoId = formData.get("alumno_id") as string;
  if (!alumnoId) return;
  const { error } = await supabase.from("reglas_cobro_alumnos").upsert({ regla_id: reglaId, alumno_id: alumnoId });
  if (error) throw new Error(error.message);
  revalidatePath("/dashboard/finanzas/reglas");
}

export async function quitarConvenio(reglaId: string, alumnoId: string) {
  const supabase = await exigirStaff();
  const { error } = await supabase.from("reglas_cobro_alumnos").delete().eq("regla_id", reglaId).eq("alumno_id", alumnoId);
  if (error) throw new Error(error.message);
  revalidatePath("/dashboard/finanzas/reglas");
}
