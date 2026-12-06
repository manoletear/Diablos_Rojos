import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchTodasLasFilas } from "@/lib/supabase/paginar";
import { FormConResultado } from "@/components/form-con-resultado";
import { conceptoPago, hoyChile, money, saldoPago } from "@/lib/pagos";
import { registrarPagoFamiliar } from "../actions";

type Pago = {
  id: string;
  alumno_id: string;
  tipo: string;
  periodo: string | null;
  descripcion: string | null;
  monto_total: number;
  monto_pagado: number;
  fecha_vencimiento: string | null;
  pronto_pago_hasta: string | null;
  pronto_pago_descuento: number | null;
};
type Vinculo = {
  alumno_id: string;
  es_principal: boolean;
  apoderados: { id: string; nombre: string; telefono: string | null } | null;
};

// Hallazgo #4: no se podían juntar en un solo cobro dos meses o dos
// hermanos. Acá cada familia (apoderado titular) ve todo lo que debe junto,
// se le manda el detalle por WhatsApp y un solo pago se reparte entre sus
// cuotas. El link de pago online queda pendiente de elegir proveedor.
export default async function CobroFamiliasPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  if (perfil?.rol !== "director" && perfil?.rol !== "admin") notFound();

  const pagos = await fetchTodasLasFilas<Pago>(
    supabase,
    "pagos",
    "id, alumno_id, tipo, periodo, descripcion, monto_total, monto_pagado, fecha_vencimiento, pronto_pago_hasta, pronto_pago_descuento",
    [{ col: "estado", op: "neq", valor: "pagado" }]
  );
  const alumnoIds = Array.from(new Set(pagos.map((p) => p.alumno_id)));
  const [vinculos, alumnos] = await Promise.all([
    fetchTodasLasFilas<Vinculo>(supabase, "apoderado_alumno", "alumno_id, es_principal, apoderados(id, nombre, telefono)"),
    fetchTodasLasFilas<{ id: string; nombre: string; apellido: string }>(supabase, "alumnos", "id, nombre, apellido", [
      { col: "id", op: "in", valor: alumnoIds.length > 0 ? alumnoIds : ["00000000-0000-0000-0000-000000000000"] },
    ]),
  ]);

  const nombreAlumno = new Map(alumnos.map((a) => [a.id, `${a.nombre} ${a.apellido}`]));
  const apoderadoDe = new Map<string, NonNullable<Vinculo["apoderados"]>>();
  for (const v of vinculos) {
    if (!v.apoderados) continue;
    if (v.es_principal || !apoderadoDe.has(v.alumno_id)) apoderadoDe.set(v.alumno_id, v.apoderados);
  }

  type Familia = { id: string; nombre: string; telefono: string | null; pagos: Pago[]; total: number; vencidas: number; ahorroPronto: number };
  const hoy = hoyChile();
  const familias = new Map<string, Familia>();
  for (const p of pagos) {
    const saldo = saldoPago(p);
    if (saldo <= 0) continue;
    const ap = apoderadoDe.get(p.alumno_id);
    const key = ap?.id ?? `sin-apoderado-${p.alumno_id}`;
    if (!familias.has(key)) {
      familias.set(key, { id: key, nombre: ap?.nombre ?? "Sin apoderado vinculado", telefono: ap?.telefono ?? null, pagos: [], total: 0, vencidas: 0, ahorroPronto: 0 });
    }
    const f = familias.get(key)!;
    f.pagos.push(p);
    f.total += saldo;
    if (p.fecha_vencimiento && p.fecha_vencimiento < hoy) f.vencidas++;
    if (Number(p.pronto_pago_descuento ?? 0) > 0 && p.pronto_pago_hasta && p.pronto_pago_hasta >= hoy) {
      f.ahorroPronto += Math.min(Number(p.pronto_pago_descuento), saldo);
    }
  }

  let lista = [...familias.values()].sort((a, b) => b.total - a.total);
  if (q) {
    const t = q.toLowerCase();
    lista = lista.filter(
      (f) => f.nombre.toLowerCase().includes(t) || f.pagos.some((p) => nombreAlumno.get(p.alumno_id)?.toLowerCase().includes(t))
    );
  }
  for (const f of lista) f.pagos.sort((a, b) => (a.fecha_vencimiento ?? "9999").localeCompare(b.fecha_vencimiento ?? "9999"));

  const totalGeneral = lista.reduce((acc, f) => acc + f.total, 0);

  function mensajeWhatsApp(f: Familia) {
    const lineas = f.pagos.map(
      (p) => `• ${nombreAlumno.get(p.alumno_id) ?? "Alumno"}: ${conceptoPago(p)} — ${money(saldoPago(p))}${p.fecha_vencimiento ? ` (vence ${p.fecha_vencimiento})` : ""}`
    );
    return [
      `Hola ${f.nombre.split(" ")[0]}, te escribimos de la academia Diablos Rojos.`,
      `Este es el detalle de lo pendiente:`,
      ...lineas,
      `Total: ${money(f.total)}`,
      ...(() => {
        const ofertas = f.pagos.filter((p) => Number(p.pronto_pago_descuento ?? 0) > 0 && p.pronto_pago_hasta && p.pronto_pago_hasta >= hoy);
        if (ofertas.length === 0) return [];
        const ahorro = ofertas.reduce((a, p) => a + Number(p.pronto_pago_descuento), 0);
        const hasta = ofertas.map((p) => p.pronto_pago_hasta!).sort()[0];
        return [`Pagando hasta el ${hasta} ahorras ${money(ahorro)} (pronto pago).`];
      })(),
      `Puedes pagar todo junto en una sola transferencia. Responde este mensaje si necesitas los datos o tienes dudas.`,
    ].join("\n");
  }

  return (
    <div className="p-6">
      <Link href="/dashboard/finanzas" className="text-sm text-primary-600 hover:underline">← Finanzas</Link>
      <h1 className="mt-1 text-2xl font-bold text-neutral-900">Cobro por familia</h1>
      <p className="text-sm text-neutral-500">
        Todo lo pendiente de cada familia junto — varios meses y hermanos en un solo cobro. {lista.length} familia(s) ·{" "}
        {money(totalGeneral)} por cobrar.
      </p>

      <form method="get" className="mt-4 flex gap-2">
        <input
          name="q"
          defaultValue={q ?? ""}
          placeholder="Buscar apoderado o alumno..."
          className="min-w-[260px] flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
        />
        <button type="submit" className="rounded-md bg-dr-neutral-900 px-4 py-2 text-sm font-medium text-white">Buscar</button>
      </form>

      <div className="mt-6 space-y-4">
        {lista.map((f) => (
          <div key={f.id} className="rounded-xl border border-neutral-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-neutral-900">{f.nombre}</div>
                <div className="text-xs text-neutral-500">
                  {f.telefono ?? "Sin teléfono"} · {f.pagos.length} cuota(s)
                  {f.vencidas > 0 && <span className="ml-1 text-error">· {f.vencidas} vencida(s)</span>}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xl font-bold text-neutral-900">{money(f.total)}</span>
                {f.telefono && (
                  <a
                    href={`https://wa.me/${f.telefono.replace(/\D/g, "")}?text=${encodeURIComponent(mensajeWhatsApp(f))}`}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-md border border-success px-3 py-1.5 text-xs font-medium text-success hover:bg-success-bg"
                  >
                    Enviar cobro por WhatsApp
                  </a>
                )}
              </div>
            </div>

            <FormConResultado action={registrarPagoFamiliar} boton="Registrar pago" className="mt-3 space-y-3">
              <div className="divide-y divide-neutral-100 rounded-md border border-neutral-100 text-sm">
                {f.pagos.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 px-3 py-1.5">
                    <input type="checkbox" name="pago_id" value={p.id} defaultChecked />
                    <span className="flex-1 text-neutral-700">
                      {nombreAlumno.get(p.alumno_id) ?? "—"} · {conceptoPago(p)}
                      {p.fecha_vencimiento && (
                        <span className={`ml-1 text-xs ${p.fecha_vencimiento < hoy ? "text-error" : "text-neutral-400"}`}>
                          vence {p.fecha_vencimiento}
                        </span>
                      )}
                    </span>
                    <span className="text-neutral-900">{money(saldoPago(p))}</span>
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-xs font-medium text-neutral-600">Monto recibido</label>
                  <input type="number" name="monto" required min={1} defaultValue={f.total - f.ahorroPronto} className="mt-1 w-36 rounded-md border border-neutral-300 px-3 py-2 text-sm" />
                </div>
                <select name="metodo_pago" className="rounded-md border border-neutral-300 px-3 py-2 text-sm">
                  <option value="transferencia">Transferencia</option>
                  <option value="efectivo">Efectivo</option>
                  <option value="pos">POS</option>
                </select>
                <span className="text-xs text-neutral-400">
                  Se reparte desde la cuota que vence primero.
                  {f.ahorroPronto > 0 && ` Incluye ${money(f.ahorroPronto)} de descuento por pronto pago si cubre las cuotas completas.`}
                </span>
              </div>
            </FormConResultado>
          </div>
        ))}

        {lista.length === 0 && (
          <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-400">
            Sin cobros pendientes.
          </div>
        )}
      </div>
    </div>
  );
}
