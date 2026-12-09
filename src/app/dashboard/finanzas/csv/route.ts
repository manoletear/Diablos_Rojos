import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fetchTodasLasFilas, type Filtro } from "@/lib/supabase/paginar";
import { conceptoPago, estadoEfectivo, hoyChile } from "@/lib/pagos";

type Fila = {
  tipo: string;
  periodo: string | null;
  descripcion: string | null;
  monto_total: number;
  monto_pagado: number;
  descuento_monto: number | null;
  descuento_motivo: string | null;
  estado: string;
  fecha_vencimiento: string | null;
  alumnos: { nombre: string; apellido: string; rut: string | null; categoria_id: string | null; categorias: { nombre: string } | null } | null;
};

function celda(v: unknown) {
  const s = v === null || v === undefined ? "" : String(v);
  // Evita inyección de fórmulas al abrir en Excel.
  const seguro = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${seguro.replace(/"/g, '""')}"`;
}

export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user?.id ?? "").maybeSingle();
  if (perfil?.rol !== "director" && perfil?.rol !== "admin") {
    return new NextResponse("No autorizado", { status: 403 });
  }

  const sp = req.nextUrl.searchParams;
  const filtros: Filtro[] = [];
  for (const col of ["periodo", "tipo"] as const) {
    const v = sp.get(col);
    if (v) filtros.push({ col, op: "eq", valor: v });
  }
  if (sp.get("categoria")) filtros.push({ col: "alumnos.categoria_id", op: "eq", valor: sp.get("categoria") });

  const filas = await fetchTodasLasFilas<Fila>(
    supabase,
    "pagos",
    "tipo, periodo, descripcion, monto_total, monto_pagado, descuento_monto, descuento_motivo, estado, fecha_vencimiento, alumnos!inner(nombre, apellido, rut, categoria_id, categorias(nombre))",
    filtros
  );

  // Estado efectivo (vencido por fecha): se filtra después de calcularlo.
  const hoy = hoyChile();
  const estadoFiltro = sp.get("estado");
  const filasFiltradas = estadoFiltro ? filas.filter((p) => estadoEfectivo(p, hoy) === estadoFiltro) : filas;

  const encabezado = ["Alumno", "RUT", "Categoría", "Concepto", "Total", "Pagado", "Saldo", "Descuento", "Motivo descuento", "Estado", "Vencimiento"];
  const lineas = filasFiltradas.map((p) =>
    [
      `${p.alumnos?.nombre ?? ""} ${p.alumnos?.apellido ?? ""}`.trim(),
      p.alumnos?.rut,
      p.alumnos?.categorias?.nombre,
      conceptoPago(p),
      Number(p.monto_total),
      Number(p.monto_pagado ?? 0),
      Number(p.monto_total) - Number(p.monto_pagado ?? 0),
      Number(p.descuento_monto ?? 0),
      p.descuento_motivo,
      estadoEfectivo(p, hoy),
      p.fecha_vencimiento,
    ]
      .map(celda)
      .join(";")
  );
  const csv = "﻿" + [encabezado.map(celda).join(";"), ...lineas].join("\r\n");

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="cobros-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
