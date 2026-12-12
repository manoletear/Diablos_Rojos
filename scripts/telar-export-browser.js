// Exporta los datos de Telar (sistemadeportivo.cl) a un zip para
// scripts/import-telar-api.js. Solo lee: no modifica nada en Telar.
//
// Uso:
//   1. Iniciar sesión en https://www.sistemadeportivo.cl con una cuenta DIRECTOR.
//   2. Abrir la consola del navegador (F12 → Console), pegar este archivo
//      completo y presionar Enter.
//   3. Esperar ~3-5 minutos. El avance se ve en la consola y en
//      window.__telarExport. Al terminar se descarga
//      telar_export_diablos_rojos_<fecha>.zip.
//
// Luego, desde la carpeta repo:
//   npm run importar:telar -- "<ruta al zip>"            (simula)
//   npm run importar:telar -- "<ruta al zip>" --aplicar  (guarda)

(() => {
  const DESDE = "2025-01-01"; // primer día de asistencia a exportar
  const estado = (window.__telarExport = { fase: "iniciando", listo: false, error: null, resumen: null });
  const log = (fase, extra = "") => {
    estado.fase = fase;
    console.log(`[telar-export] ${fase} ${extra}`);
  };

  const token = () => localStorage.getItem("access_token");
  const usuario = (() => {
    try {
      return JSON.parse(localStorage.getItem("user"));
    } catch {
      return null;
    }
  })();
  if (!token() || !usuario) throw new Error("No hay sesión de Telar abierta en esta pestaña");
  if (usuario.role !== "director" && usuario.role !== "admin")
    throw new Error(`La cuenta ${usuario.email} es "${usuario.role}": se necesita una cuenta director`);

  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  async function get(ruta, { permitir404 = false } = {}) {
    for (let intento = 0; intento < 5; intento++) {
      const r = await fetch(ruta, { headers: { Authorization: "Bearer " + token() } });
      if (r.ok) return r.json();
      if (r.status === 404 && permitir404) return null;
      if (r.status === 401) await fetch("/api/auth/refresh", { method: "POST" }).catch(() => {});
      await espera(800 * (intento + 1));
    }
    throw new Error("Falló " + ruta);
  }
  async function paginado(base, clave) {
    const sep = base.includes("?") ? "&" : "?";
    const primera = await get(`${base}${sep}limit=100&page=1`);
    const filas = [...primera[clave]];
    for (let p = 2; p <= primera.pagination.totalPages; p++) filas.push(...(await get(`${base}${sep}limit=100&page=${p}`))[clave]);
    return filas;
  }
  async function enParalelo(items, n, fn) {
    const res = new Array(items.length);
    let i = 0;
    await Promise.all(
      Array.from({ length: n }, async () => {
        while (i < items.length) {
          const k = i++;
          res[k] = await fn(items[k], k);
        }
      })
    );
    return res;
  }

  // Zip mínimo (deflate nativo del navegador), sin librerías externas.
  async function crearZip(archivos) {
    const enc = new TextEncoder();
    const T = new Uint32Array(256).map((_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    const crc = (b) => {
      let c = 0xffffffff;
      for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const deflate = async (b) =>
      new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    const u16 = (v) => [v & 255, (v >> 8) & 255];
    const u32 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
    const d = new Date();
    const hora = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dia = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const partes = [];
    const central = [];
    let off = 0;
    for (const [nombre, obj] of Object.entries(archivos)) {
      const raw = enc.encode(JSON.stringify(obj));
      const c = crc(raw);
      const comp = await deflate(raw);
      const nm = enc.encode(nombre);
      const lh = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(8), ...u16(hora), ...u16(dia), ...u32(c), ...u32(comp.length), ...u32(raw.length), ...u16(nm.length), ...u16(0)]);
      partes.push(lh, nm, comp);
      central.push(
        new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(8), ...u16(hora), ...u16(dia), ...u32(c), ...u32(comp.length), ...u32(raw.length), ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]),
        nm
      );
      off += lh.length + nm.length + comp.length;
    }
    const tamCentral = central.reduce((a, x) => a + x.length, 0);
    const n = Object.keys(archivos).length;
    const fin = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(n), ...u16(n), ...u32(tamCentral), ...u32(off), ...u16(0)]);
    return new Blob([...partes, ...central, fin], { type: "application/zip" });
  }

  (async () => {
    const t0 = Date.now();
    log("catálogos");
    const temporadas = (await get("/api/seasons")).seasons;
    const cat = await get("/api/categories");
    const categorias = cat.categories ?? cat;
    const minutajeResumen = await get("/api/minutaje");

    log("alumnos");
    const alumnos = await paginado("/api/students", "students");
    log("partidos");
    const partidos = await paginado("/api/matches", "matches");
    log("pagos");
    const pagos = await paginado("/api/payments", "payments");

    const ids = partidos.filter((m) => m.status !== "cancelled").map((m) => m.id);
    let hechos = 0;
    const minutos = await enParalelo(ids, 6, async (id) => {
      const j = await get(`/api/matches/${id}/stats`, { permitir404: true });
      const d = j?.data ?? j;
      if (++hechos % 50 === 0) log("minutos por partido", `${hechos}/${ids.length}`);
      return d
        ? { matchId: id, stats: d.stats ?? null, playerStats: d.playerStats ?? [], events: d.events ?? [], substitutions: d.substitutions ?? [] }
        : { matchId: id, playerStats: [], events: [], substitutions: [], sinStats: true };
    });

    // La API de asistencia devuelve como máximo 100 filas: se consulta día por
    // día y, si un día llega al tope, categoría por categoría.
    const dias = [];
    for (let f = new Date(DESDE + "T12:00:00Z"); f <= new Date(); f.setUTCDate(f.getUTCDate() + 1)) dias.push(f.toISOString().slice(0, 10));
    hechos = 0;
    const porDia = await enParalelo(dias, 4, async (dia) => {
      let filas = (await get(`/api/attendance?date=${dia}`)).attendances ?? [];
      if (filas.length >= 100) {
        filas = [];
        for (const c of categorias) filas.push(...((await get(`/api/attendance?date=${dia}&categoryId=${c.id}`)).attendances ?? []));
      }
      if (++hechos % 60 === 0) log("asistencia", `${hechos}/${dias.length} días`);
      return filas;
    });
    const asistencia = [...new Map(porDia.flat().map((a) => [a.id, a])).values()];

    log("armando zip");
    const meta = { exportadoEn: new Date().toISOString(), origen: "sistemadeportivo.cl API", organizacion: usuario.organizationName, temporadas, categorias, minutajeResumen };
    const zip = await crearZip({
      "telar_meta.json": meta,
      "telar_alumnos.json": alumnos,
      "telar_partidos.json": partidos,
      "telar_minutos.json": minutos,
      "telar_pagos.json": pagos,
      "telar_asistencia.json": asistencia,
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(zip);
    a.download = `telar_export_diablos_rojos_${meta.exportadoEn.slice(0, 10)}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();

    estado.resumen = {
      segundos: Math.round((Date.now() - t0) / 1000),
      alumnos: alumnos.length,
      partidos: partidos.length,
      filasMinutos: minutos.reduce((s, x) => s + x.playerStats.length, 0),
      pagos: pagos.length,
      asistencia: asistencia.length,
      zipKB: Math.round(zip.size / 1024),
      archivo: a.download,
    };
    estado.listo = true;
    log("listo", JSON.stringify(estado.resumen));
  })().catch((e) => {
    estado.error = String(e);
    console.error("[telar-export]", e);
  });

  return "Exportación iniciada: revisa window.__telarExport";
})();
