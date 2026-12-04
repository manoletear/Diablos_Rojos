import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type Filtro = { col: string; op: "eq" | "neq" | "in"; valor: unknown };

// PostgREST trunca en 1000 filas por defecto, sin avisar en el resultado.
// Para tablas que pueden pasar ese tamaño hay que paginar o se pierden filas
// en silencio (pasó con convocatoria_jugadores: 4950 filas).
export async function fetchTodasLasFilas<T = Record<string, unknown>>(
  supabase: Supabase,
  tabla: string,
  columnas: string,
  filtros: Filtro[] = []
): Promise<T[]> {
  const PAGINA = 1000;
  const filas: T[] = [];
  for (let offset = 0; ; offset += PAGINA) {
    let q = supabase.from(tabla).select(columnas);
    for (const f of filtros) {
      if (f.op === "eq") q = q.eq(f.col, f.valor);
      else if (f.op === "neq") q = q.neq(f.col, f.valor);
      else q = q.in(f.col, f.valor as unknown[]);
    }
    const { data, error } = await q.range(offset, offset + PAGINA - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    filas.push(...(data as unknown[] as T[]));
    if (data.length < PAGINA) break;
  }
  return filas;
}
