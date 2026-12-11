// Importa a TAKTIK el export de la API de Telar (archivos telar_*.json).
//
// Uso:
//   node scripts/import-telar-api.js <zip|carpeta>            -> simulación (rollback), muestra conteos
//   node scripts/import-telar-api.js <zip|carpeta> --aplicar  -> guarda los cambios
//
// Archivos esperados en <carpeta>: telar_alumnos.json, telar_partidos.json,
// telar_minutos.json, telar_pagos.json, telar_asistencia.json (+ telar_meta.json).
//
// Repetible: todo se cruza por telar_id (migración 0068), así que correrlo de
// nuevo actualiza en vez de duplicar. Corre en UNA transacción: si algo
// falla, no queda nada a medias.
//
// Los triggers de WhatsApp (convocatoria, pago vencido) se desactivan durante
// la carga: son datos históricos y no deben generar avisos a las familias.

const fs = require("fs");
const path = require("path");
const { Client } = require("pg");
require("dotenv").config({ path: path.join(__dirname, "..", ".env.local"), quiet: true });

const carpeta = process.argv[2];
const APLICAR = process.argv.includes("--aplicar");
if (!carpeta) {
  console.error("Uso: node scripts/import-telar-api.js <carpeta> [--aplicar]");
  process.exit(1);
}
// Acepta una carpeta con los .json o directamente el .zip del export.
function leerZip(archivo) {
  const zlib = require("zlib");
  const buf = fs.readFileSync(archivo);
  let fin = buf.length - 22;
  while (fin >= 0 && buf.readUInt32LE(fin) !== 0x06054b50) fin--;
  if (fin < 0) throw new Error("Zip inválido");
  const total = buf.readUInt16LE(fin + 10);
  let p = buf.readUInt32LE(fin + 16);
  const out = {};
  for (let i = 0; i < total; i++) {
    const metodo = buf.readUInt16LE(p + 10);
    const comp = buf.readUInt32LE(p + 20);
    const nLen = buf.readUInt16LE(p + 28), eLen = buf.readUInt16LE(p + 30), cLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nombre = buf.toString("utf8", p + 46, p + 46 + nLen);
    const ini = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const datos = buf.subarray(ini, ini + comp);
    out[path.basename(nombre)] = metodo === 8 ? zlib.inflateRawSync(datos) : datos;
    p += 46 + nLen + eLen + cLen;
  }
  return out;
}
const zip = carpeta.toLowerCase().endsWith(".zip") ? leerZip(carpeta) : null;
const existe = (n) => (zip ? n in zip : fs.existsSync(path.join(carpeta, n)));
const leer = (n) => JSON.parse(zip ? zip[n].toString("utf8") : fs.readFileSync(path.join(carpeta, n), "utf8"));

const norm = (s) =>
  (s ?? "")
    .toString()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
const normRut = (r) => (r ?? "").toString().replace(/[^0-9kK]/g, "").toUpperCase() || null;
const fecha = (iso) => (iso ? iso.slice(0, 10) : null);
const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

const ESTADO_ALUMNO = { active: "matriculado", trial: "en_prueba", inactive: "retirado" };
const ESTADO_PARTIDO = { scheduled: "programado", live: "en_curso", in_progress: "en_curso", completed: "completado", cancelled: "cancelado" };
const LOCALIA = { home: "local", away: "visita", neutral: "neutral" };
const ESTADO_CITACION = { confirmed: "confirmada", rejected: "rechazada", pending: "pendiente" };
const ESTADO_ASISTENCIA = { present: "presente", absent: "ausente", late: "tardanza", excused: "justificada", justified: "justificada" };
const METODO = {
  transfer: "transferencia",
  transfer_mercadopago: "transferencia_mercadopago",
  card: "tarjeta",
  card_mercadopago_point: "tarjeta_mercadopago",
  pos: "pos",
  cash: "efectivo",
  account_credit: "saldo_a_favor",
  other: "otro",
};

function tipoPago(p) {
  const c = norm(p.concept);
  switch (p.chargeType) {
    case "monthly_fee":
      return "mensualidad";
    case "enrollment_fee":
      return "matricula";
    case "payment_pack":
      return "pack";
    case "uniform":
      return "uniforme";
    case "catalog":
      return "catalogo";
    case "tournament":
      return "torneo";
    case "event":
      if (c.includes("rifa")) return "rifa";
      if (c.includes("viaje")) return "viaje";
      if (c.includes("torneo") || c.includes("cup")) return "torneo";
      return "otro";
    default:
      return "otro";
  }
}

// Periodo de una mensualidad en el formato de TAKTIK ("octubre de 2026").
function periodoMensualidad(p) {
  if (p.periodYear && p.periodMonth) return `${MESES[p.periodMonth - 1]} de ${p.periodYear}`;
  const c = norm(p.concept);
  const mes = MESES.findIndex((m) => c.includes(m));
  const anio = (c.match(/20\d\d/) || [])[0];
  const venc = p.dueDate ? new Date(p.dueDate) : null;
  if (mes >= 0 && anio) return `${MESES[mes]} de ${anio}`;
  if (mes >= 0 && venc) {
    let y = venc.getUTCFullYear();
    if (mes > venc.getUTCMonth()) y -= 1; // vence en enero una cuota de diciembre
    return `${MESES[mes]} de ${y}`;
  }
  if (venc) {
    const d = new Date(Date.UTC(venc.getUTCFullYear(), venc.getUTCMonth() - 1, 1));
    return `${MESES[d.getUTCMonth()]} de ${d.getUTCFullYear()}`;
  }
  return null;
}

async function main() {
  const meta = existe("telar_meta.json") ? leer("telar_meta.json") : {};
  const tAlumnos = leer("telar_alumnos.json");
  const tPartidos = leer("telar_partidos.json");
  const tMinutos = leer("telar_minutos.json");
  const tPagos = leer("telar_pagos.json");
  const tAsist = leer("telar_asistencia.json");
  console.log(`Export de Telar: ${meta.exportadoEn ?? "?"}`);
  console.log(`Archivos: ${tAlumnos.length} alumnos, ${tPartidos.length} partidos, ${tMinutos.length} estadísticas, ${tPagos.length} pagos, ${tAsist.length} asistencias\n`);

  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = (sql, params) => c.query(sql, params);
  const r = {};
  const cuenta = (k, n = 1) => (r[k] = (r[k] ?? 0) + n);
  const avisos = [];

  await q("begin");
  try {
    for (const t of [
      ["convocatoria_jugadores", "trg_mensaje_convocatoria"],
      ["convocatoria_jugadores", "trg_check_restriccion_convocatoria"],
      ["convocatoria_jugadores", "trg_convocatoria_apoderado_solo_responde"],
      ["pagos", "trg_mensaje_pago_vencido"],
    ]) {
      await q(`alter table ${t[0]} disable trigger ${t[1]}`);
    }

    // ---------- Catálogos ----------
    const categorias = new Map((await q("select id, nombre from categorias")).rows.map((x) => [norm(x.nombre), x.id]));
    const catDeTelar = new Map(); // id telar -> id taktik
    for (const tc of meta.categorias ?? []) {
      const id = categorias.get(norm(tc.name));
      if (id) catDeTelar.set(tc.id, id);
      else avisos.push(`Categoría de Telar sin equivalente: ${tc.name}`);
    }
    const catId = (telarCat) => (telarCat ? catDeTelar.get(telarCat.id) ?? categorias.get(norm(telarCat.name)) ?? null : null);

    const temporadas = new Map((await q("select id, nombre, telar_id from temporadas")).rows.map((x) => [norm(x.nombre), x]));
    const tempDeTelar = new Map();
    for (const ts of meta.temporadas ?? []) {
      let t = temporadas.get(norm(ts.name));
      if (!t) {
        const anio = (ts.name.match(/20\d\d/) || [])[0];
        const ins = await q(
          "insert into temporadas (nombre, fecha_inicio, fecha_fin, activa, telar_id) values ($1,$2,$3,false,$4) returning id",
          [ts.name, fecha(ts.startDate) ?? `${anio}-01-01`, fecha(ts.endDate) ?? `${anio}-12-31`, ts.id]
        );
        t = { id: ins.rows[0].id };
        cuenta("temporadas creadas");
      } else if (!t.telar_id) {
        await q("update temporadas set telar_id = $1 where id = $2", [ts.id, t.id]);
      }
      tempDeTelar.set(ts.id, t.id);
    }

    const torneos = (await q("select id, nombre, telar_id from torneos")).rows;
    const torneoPorTelar = new Map(torneos.filter((x) => x.telar_id).map((x) => [x.telar_id, x.id]));
    const torneoPorNombre = new Map(torneos.map((x) => [norm(x.nombre), x.id]));
    async function torneoId(tt) {
      if (!tt) return null;
      let id = torneoPorTelar.get(tt.id) ?? torneoPorNombre.get(norm(tt.name));
      if (!id) {
        id = (await q("insert into torneos (nombre, tipo, telar_id) values ($1, 'anual', $2) returning id", [tt.name, tt.id])).rows[0].id;
        cuenta("torneos creados");
      }
      torneoPorTelar.set(tt.id, id);
      return id;
    }

    // ---------- 1. Alumnos ----------
    const alumnos = (await q("select id, nombre, apellido, rut, fecha_nacimiento, estado, telar_id, categoria_id from alumnos")).rows;
    const porTelar = new Map(alumnos.filter((a) => a.telar_id).map((a) => [a.telar_id, a]));
    const porRut = new Map(alumnos.filter((a) => normRut(a.rut)).map((a) => [normRut(a.rut), a]));
    const porNombre = new Map(alumnos.map((a) => [norm(`${a.nombre} ${a.apellido}`), a]));
    const alumnoDeTelar = new Map(); // telar studentId -> taktik alumno id

    // La lista de alumnos de Telar solo trae a los vigentes. Exalumnos siguen
    // apareciendo dentro de pagos, citaciones, minutos y asistencia: se
    // agregan como retirados para no perder su historia.
    const vigentes = new Set(tAlumnos.map((s) => s.id));
    const exalumnos = new Map();
    const anotar = (st, categoria) => {
      if (!st?.id || vigentes.has(st.id) || !st.firstName) return;
      const prev = exalumnos.get(st.id);
      if (!prev) exalumnos.set(st.id, { ...st, status: "inactive", studentCategories: st.studentCategories ?? (categoria ? [{ isPrimary: true, category: categoria }] : []) });
      else if (!prev.studentCategories?.length && categoria) prev.studentCategories = [{ isPrimary: true, category: categoria }];
    };
    for (const p of tPagos) anotar(p.student);
    for (const m of tPartidos) for (const cl of m.matchCalls ?? []) anotar(cl.student, m.category);
    const catDePartido = new Map(tPartidos.map((m) => [m.id, m.category]));
    for (const st of tMinutos) for (const ps of st.playerStats ?? []) anotar(ps.student, catDePartido.get(st.matchId));
    for (const a of tAsist) anotar(a.student, a.category);
    cuenta("exalumnos encontrados en el historial", exalumnos.size);

    // Cada alumno de TAKTIK se vincula a un solo alumno de Telar. Los vigentes
    // se procesan primero, así un exalumno homónimo nunca "pisa" a un niño
    // activo: solo puede tomar un alumno de TAKTIK que quedó sin vincular.
    const usados = new Set();
    const libre = (a) => (a && !usados.has(a.id) ? a : null);
    for (const s of [...tAlumnos, ...exalumnos.values()]) {
      const esVigente = vigentes.has(s.id);
      const a =
        libre(porTelar.get(s.id)) ??
        (esVigente && normRut(s.rut) ? libre(porRut.get(normRut(s.rut))) : null) ??
        libre(porNombre.get(norm(`${s.firstName} ${s.lastName}`)));
      if (a) usados.add(a.id);
      const cat = catId((s.studentCategories ?? []).find((x) => x.isPrimary)?.category ?? s.studentCategories?.[0]?.category);
      const estado = ESTADO_ALUMNO[s.status] ?? "matriculado";
      if (a) {
        await q(
          `update alumnos set telar_id = $1, estado = $2,
             rut = coalesce(rut, $3), fecha_nacimiento = coalesce(fecha_nacimiento, $4::date),
             categoria_id = coalesce($5, categoria_id)
           where id = $6`,
          [s.id, estado, s.rut || null, fecha(s.birthDate), cat, a.id]
        );
        if (a.estado !== estado) cuenta("alumnos con estado actualizado");
        cuenta("alumnos vinculados");
        alumnoDeTelar.set(s.id, a.id);
      } else {
        const ins = await q(
          `insert into alumnos (nombre, apellido, rut, fecha_nacimiento, categoria_id, estado, numero_camiseta, talla_camiseta, nombre_camiseta, posicion, fecha_inscripcion, telar_id)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
          [s.firstName, s.lastName, s.rut || null, fecha(s.birthDate), cat, estado, num(s.jerseyNumber), s.jerseySize, s.jerseyName, s.preferredPosition, fecha(s.enrollmentDate), s.id]
        );
        alumnoDeTelar.set(s.id, ins.rows[0].id);
        if (vigentes.has(s.id)) {
          cuenta("alumnos creados");
          avisos.push(`Alumno nuevo desde Telar: ${s.firstName} ${s.lastName}`);
        } else cuenta("exalumnos creados (retirados)");
      }
    }
    const alumnoId = (telarId) => alumnoDeTelar.get(telarId) ?? null;

    // Carga en bloques: una consulta por cada ~1000 filas en vez de una por
    // fila (la versión fila a fila tardaba >10 min y bloqueaba tablas).
    const bloque = async (sql, filas, tam = 1000) => {
      let n = 0;
      for (let i = 0; i < filas.length; i += tam) {
        const res = await q(sql, [JSON.stringify(filas.slice(i, i + tam))]);
        n += res.rowCount ?? 0;
      }
      return n;
    };

    // ---------- 2. Partidos ----------
    const filasPartido = [];
    for (const m of tPartidos) {
      const cat = catId(m.category) ?? catDeTelar.get(m.categoryId);
      if (!cat) {
        cuenta("partidos sin categoría (omitidos)");
        continue;
      }
      filasPartido.push({
        telar_id: m.id,
        categoria_id: cat,
        torneo_id: await torneoId(m.tournament),
        rival: m.opponent ?? "Sin rival",
        fecha_hora: m.matchDate,
        local_o_visita: LOCALIA[m.matchType] ?? "local",
        estado: ESTADO_PARTIDO[m.status] ?? "programado",
        resultado_local: num(m.ourScore),
        resultado_rival: num(m.opponentScore),
        temporada_id: tempDeTelar.get(m.seasonId) ?? null,
      });
    }
    const antesPartidos = Number((await q("select count(*) from partidos")).rows[0].count);
    await bloque(
      `insert into partidos (telar_id, categoria_id, torneo_id, rival, fecha_hora, local_o_visita, estado, resultado_local, resultado_rival, temporada_id)
       select telar_id, categoria_id, torneo_id, rival, fecha_hora, local_o_visita::local_visita, estado::estado_partido, resultado_local, resultado_rival, temporada_id
       from jsonb_to_recordset($1::jsonb) as x(telar_id text, categoria_id uuid, torneo_id uuid, rival text, fecha_hora timestamptz,
         local_o_visita text, estado text, resultado_local int, resultado_rival int, temporada_id uuid)
       on conflict (telar_id) do update set categoria_id = excluded.categoria_id, torneo_id = coalesce(excluded.torneo_id, partidos.torneo_id),
         rival = excluded.rival, fecha_hora = excluded.fecha_hora, local_o_visita = excluded.local_o_visita, estado = excluded.estado,
         resultado_local = excluded.resultado_local, resultado_rival = excluded.resultado_rival,
         temporada_id = coalesce(excluded.temporada_id, partidos.temporada_id)`,
      filasPartido
    );
    const creadosPartidos = Number((await q("select count(*) from partidos")).rows[0].count) - antesPartidos;
    cuenta("partidos creados", creadosPartidos);
    cuenta("partidos actualizados", filasPartido.length - creadosPartidos);
    const partidoDeTelar = new Map(
      (await q("select id, telar_id from partidos where telar_id is not null")).rows.map((x) => [x.telar_id, x.id])
    );

    // ---------- Convocatorias ----------
    const conCitas = tPartidos.filter((m) => (m.matchCalls ?? []).length && partidoDeTelar.has(m.id));
    await q("insert into convocatorias (partido_id) select unnest($1::uuid[]) on conflict (partido_id) do nothing", [
      conCitas.map((m) => partidoDeTelar.get(m.id)),
    ]);
    const convDePartido = new Map((await q("select id, partido_id from convocatorias")).rows.map((x) => [x.partido_id, x.id]));
    const filasCita = [];
    for (const m of conCitas) {
      const conv = convDePartido.get(partidoDeTelar.get(m.id));
      for (const cl of m.matchCalls) {
        const al = alumnoId(cl.studentId);
        if (!al) {
          cuenta("citaciones sin alumno (omitidas)");
          continue;
        }
        const estado = ESTADO_CITACION[cl.status] ?? "pendiente";
        filasCita.push({ convocatoria_id: conv, alumno_id: al, estado, rechazada: estado === "rechazada", confirmado_en: cl.confirmedAt ?? null });
      }
    }
    cuenta(
      "citaciones",
      await bloque(
        `insert into convocatoria_jugadores (convocatoria_id, alumno_id, estado, rechazada, confirmado_en)
         select convocatoria_id, alumno_id, estado::estado_convocatoria, rechazada, confirmado_en
         from jsonb_to_recordset($1::jsonb) as x(convocatoria_id uuid, alumno_id uuid, estado text, rechazada boolean, confirmado_en timestamptz)
         on conflict (convocatoria_id, alumno_id) do update set estado = excluded.estado, rechazada = excluded.rechazada,
           confirmado_en = coalesce(excluded.confirmado_en, convocatoria_jugadores.confirmado_en)`,
        filasCita
      )
    );

    // ---------- 3. Minutos y estadísticas por jugador ----------
    const filasMin = [];
    for (const st of tMinutos) {
      const partido = partidoDeTelar.get(st.matchId);
      if (!partido) continue;
      for (const ps of st.playerStats ?? []) {
        const al = alumnoId(ps.studentId);
        if (!al) {
          cuenta("minutos sin alumno (omitidos)");
          continue;
        }
        filasMin.push({
          partido_id: partido,
          alumno_id: al,
          titular: !!ps.isStarter,
          posicion: ps.position ?? null,
          minutos: num(ps.minutesPlayed) ?? 0,
          goles: num(ps.goals) ?? 0,
          asistencias: num(ps.assists) ?? 0,
          amarillas: num(ps.yellowCards) ?? 0,
          rojas: num(ps.redCards) ?? 0,
          comentario: ps.coachNotes || null,
          fuente: ps.minutesPlayedSource === "manual" ? "manual" : "calculado",
        });
      }
    }
    cuenta(
      "filas de minutos",
      await bloque(
        `insert into minutajes_partido (partido_id, alumno_id, titular, posicion, minutos_jugados, minutos_fuente, goles, asistencias, amarillas, rojas, comentario_entrenador)
         select partido_id, alumno_id, titular, posicion, minutos, fuente::fuente_minutos, goles, asistencias, amarillas, rojas, comentario
         from jsonb_to_recordset($1::jsonb) as x(partido_id uuid, alumno_id uuid, titular boolean, posicion text, minutos int,
           goles int, asistencias int, amarillas int, rojas int, comentario text, fuente text)
         on conflict (partido_id, alumno_id) do update set
           titular = excluded.titular, posicion = excluded.posicion, minutos_jugados = excluded.minutos_jugados,
           minutos_fuente = excluded.minutos_fuente, goles = excluded.goles, asistencias = excluded.asistencias,
           amarillas = excluded.amarillas, rojas = excluded.rojas,
           comentario_entrenador = coalesce(excluded.comentario_entrenador, minutajes_partido.comentario_entrenador)`,
        filasMin
      )
    );

    // ---------- 4. Pagos y abonos ----------
    const pagosExist = new Map((await q("select id, telar_id from pagos where telar_id is not null")).rows.map((x) => [x.telar_id, x.id]));
    // Cuotas generadas en TAKTIK sin telar_id: se vinculan con la de Telar del
    // mismo alumno, tipo y periodo en vez de duplicarse.
    const sinTelar = (await q("select id, alumno_id, tipo, periodo from pagos where telar_id is null")).rows;
    const clave = (al, tipo, per) => `${al}|${tipo}|${norm(per)}`;
    const libres = new Map(sinTelar.map((x) => [clave(x.alumno_id, x.tipo, x.periodo), x.id]));

    const filasPago = [];
    for (const p of tPagos) {
      if (p.status === "cancelled") {
        cuenta("pagos anulados en Telar (omitidos)");
        continue;
      }
      const al = alumnoId(p.studentId);
      if (!al) {
        cuenta("pagos sin alumno (omitidos)");
        continue;
      }
      const tipo = tipoPago(p);
      const periodo = tipo === "mensualidad" ? periodoMensualidad(p) : null;
      let id = pagosExist.get(p.id) ?? null;
      if (!id && periodo && libres.has(clave(al, tipo, periodo))) {
        id = libres.get(clave(al, tipo, periodo));
        libres.delete(clave(al, tipo, periodo));
        cuenta("cuotas TAKTIK vinculadas a Telar");
      }
      filasPago.push({
        id,
        telar_id: p.id,
        alumno_id: al,
        tipo,
        periodo,
        monto_total: num(p.finalAmount) ?? num(p.amount) ?? 0,
        descuento: num(p.discountAmount) ?? 0,
        vence: fecha(p.dueDate),
        registro: fecha(p.createdAt),
        descripcion: p.concept?.trim() || null,
        metodo: METODO[p.paymentMethod] ?? p.paymentMethod ?? null,
        pack: p.packType ?? null,
        temporada_id: tempDeTelar.get(p.seasonId) ?? null,
        notas: p.notes || null,
        pagado: num(p.paidAmount) ?? 0,
        pagado_en: p.paidAt ?? null,
      });
    }
    // TAKTIK admite una mensualidad por alumno y mes (idx_pagos_un_mensualidad_por_periodo).
    // Telar a veces tiene dos (proporcional + ajuste, "pago adicional"): la
    // primera conserva el mes; las demás quedan sin periodo y se identifican
    // por su descripción (el concepto original de Telar).
    const mesUsado = new Set();
    for (const x of [...filasPago].sort((a, b) => (b.id ? 1 : 0) - (a.id ? 1 : 0))) {
      if (x.tipo !== "mensualidad" || !x.periodo) continue;
      const k = `${x.alumno_id}|${norm(x.periodo)}`;
      if (mesUsado.has(k)) {
        x.periodo = null;
        cuenta("mensualidades extra del mismo mes (sin periodo)");
      } else mesUsado.add(k);
    }
    const aActualizar = filasPago.filter((x) => x.id);
    const aCrear = filasPago.filter((x) => !x.id);
    cuenta(
      "pagos actualizados",
      await bloque(
        `update pagos set alumno_id = x.alumno_id, tipo = x.tipo::tipo_pago, periodo = x.periodo,
           monto_total = x.monto_total, descuento_monto = x.descuento, fecha_vencimiento = x.vence,
           fecha_registro = coalesce(x.registro, pagos.fecha_registro), descripcion = x.descripcion, metodo_pago = x.metodo,
           pack_tipo = x.pack, temporada_id = coalesce(x.temporada_id, pagos.temporada_id), notas = coalesce(x.notas, pagos.notas),
           telar_id = x.telar_id
         from jsonb_to_recordset($1::jsonb) as x(id uuid, telar_id text, alumno_id uuid, tipo text, periodo text, monto_total numeric,
           descuento numeric, vence date, registro date, descripcion text, metodo text, pack text, temporada_id uuid, notas text)
         where pagos.id = x.id`,
        aActualizar
      )
    );
    cuenta(
      "pagos creados",
      await bloque(
        `insert into pagos (alumno_id, tipo, periodo, monto_total, descuento_monto, fecha_vencimiento, fecha_registro, descripcion,
           metodo_pago, pack_tipo, temporada_id, notas, telar_id, monto_pagado, estado)
         select alumno_id, tipo::tipo_pago, periodo, monto_total, descuento, vence, coalesce(registro, current_date), descripcion,
           metodo, pack, temporada_id, notas, telar_id, 0, 'pendiente'
         from jsonb_to_recordset($1::jsonb) as x(telar_id text, alumno_id uuid, tipo text, periodo text, monto_total numeric,
           descuento numeric, vence date, registro date, descripcion text, metodo text, pack text, temporada_id uuid, notas text)`,
        aCrear
      )
    );

    // Lo pagado entra como abono aprobado: el trigger recalcular_pago deja
    // monto_pagado y estado (pagado/parcial/pendiente) consistentes.
    const pagoDeTelar = new Map((await q("select id, telar_id from pagos where telar_id is not null")).rows.map((x) => [x.telar_id, x.id]));
    // TAKTIK no deja abonar más que el total (chk_pagos_pagado_no_excede). Si
    // en Telar se pagó de más, se abona el total y el excedente queda anotado.
    const excedentes = [];
    const abonos = filasPago
      .filter((x) => x.pagado > 0 && x.monto_total > 0)
      .map((x) => {
        const monto = Math.min(x.pagado, x.monto_total);
        if (x.pagado > x.monto_total) excedentes.push({ telar_id: x.telar_id, extra: x.pagado - x.monto_total });
        return { pago_id: pagoDeTelar.get(x.telar_id), monto, metodo: x.metodo, en: x.pagado_en, telar_id: `pago:${x.telar_id}` };
      });
    const pagadoSinMonto = filasPago.filter((x) => x.pagado > 0 && x.monto_total <= 0).length;
    if (pagadoSinMonto) cuenta("pagos de monto $0 con pago registrado (sin abono)", pagadoSinMonto);
    cuenta(
      "abonos",
      await bloque(
        `insert into pagos_transacciones (pago_id, monto, metodo_pago, estado_aprobacion, notas, created_at, telar_id)
         select pago_id, monto, metodo, 'aprobado', 'Importado de Telar', coalesce(en, now()), telar_id
         from jsonb_to_recordset($1::jsonb) as x(pago_id uuid, monto numeric, metodo text, en timestamptz, telar_id text)
         on conflict (telar_id) do update set monto = excluded.monto, metodo_pago = excluded.metodo_pago, pago_id = excluded.pago_id`,
        abonos
      )
    );
    if (excedentes.length) {
      cuenta("pagos con excedente anotado", excedentes.length);
      cuenta("excedente total $", Math.round(excedentes.reduce((s, x) => s + x.extra, 0)));
      await bloque(
        `update pagos set notas = concat_ws(' | ', nullif(notas, ''), 'Telar: pagado de más $' || x.extra::text)
         from jsonb_to_recordset($1::jsonb) as x(telar_id text, extra numeric)
         where pagos.telar_id = x.telar_id and coalesce(notas, '') not like '%Telar: pagado de más%'`,
        excedentes
      );
    }
    const sinPago = filasPago.filter((x) => x.pagado <= 0 || x.monto_total <= 0).map((x) => `pago:${x.telar_id}`);
    if (sinPago.length) await q("delete from pagos_transacciones where telar_id = any($1::text[])", [sinPago]);

    // ---------- 5. Asistencia ----------
    const filasSesion = new Map();
    const filasAsist = [];
    for (const a of tAsist) {
      const al = alumnoId(a.studentId);
      const cat = catDeTelar.get(a.categoryId) ?? catId(a.category);
      const dia = fecha(a.date);
      if (!al || !cat || !dia) {
        cuenta("asistencias sin alumno/categoría (omitidas)");
        continue;
      }
      filasSesion.set(`${cat}|${dia}`, { categoria_id: cat, fecha: dia, temporada_id: tempDeTelar.get(a.seasonId) ?? null });
      filasAsist.push({ categoria_id: cat, fecha: dia, alumno_id: al, estado: ESTADO_ASISTENCIA[a.status] ?? "presente", telar_id: a.id });
    }
    await bloque(
      `insert into sesiones_entrenamiento (categoria_id, fecha, temporada_id)
       select categoria_id, fecha, temporada_id from jsonb_to_recordset($1::jsonb) as x(categoria_id uuid, fecha date, temporada_id uuid)
       on conflict (categoria_id, fecha) do update set temporada_id = coalesce(sesiones_entrenamiento.temporada_id, excluded.temporada_id)`,
      [...filasSesion.values()]
    );
    r["sesiones de entrenamiento"] = filasSesion.size;
    // Si Telar trae dos registros del mismo niño el mismo día y categoría, queda el último.
    const unico = new Map(filasAsist.map((x) => [`${x.categoria_id}|${x.fecha}|${x.alumno_id}`, x]));
    cuenta(
      "registros de asistencia",
      await bloque(
        `insert into registros_asistencia (sesion_id, alumno_id, estado, telar_id)
         select s.id, x.alumno_id, x.estado::estado_asistencia, x.telar_id
         from jsonb_to_recordset($1::jsonb) as x(categoria_id uuid, fecha date, alumno_id uuid, estado text, telar_id text)
         join sesiones_entrenamiento s on s.categoria_id = x.categoria_id and s.fecha = x.fecha
         on conflict (sesion_id, alumno_id) do update set estado = excluded.estado, telar_id = excluded.telar_id`,
        [...unico.values()]
      )
    );
    for (const t of [
      ["convocatoria_jugadores", "trg_mensaje_convocatoria"],
      ["convocatoria_jugadores", "trg_check_restriccion_convocatoria"],
      ["convocatoria_jugadores", "trg_convocatoria_apoderado_solo_responde"],
      ["pagos", "trg_mensaje_pago_vencido"],
    ]) {
      await q(`alter table ${t[0]} enable trigger ${t[1]}`);
    }

    // Verificación rápida antes de confirmar.
    const v = (
      await q(`select
        (select count(*) from alumnos) alumnos,
        (select count(*) from partidos) partidos,
        (select count(*) from minutajes_partido) minutos,
        (select count(*) from pagos) pagos,
        (select coalesce(sum(monto_pagado),0) from pagos) recaudado,
        (select count(*) from registros_asistencia) asistencias,
        (select string_agg(estado || ': ' || n, ', ') from (select estado, count(*) n from alumnos group by 1) e) alumnos_por_estado,
        (select count(*) from pagos where telar_id is null) cuotas_solo_taktik,
        (select count(*) from pagos where telar_id is null and monto_total > 0) cuotas_solo_taktik_con_monto`)
    ).rows[0];

    console.log("Resultado:");
    for (const [k, n] of Object.entries(r)) console.log(`  ${k}: ${n}`);
    console.log("\nTotales en TAKTIK después de importar:", v);
    if (avisos.length) {
      console.log(`\nAvisos (${avisos.length}):`);
      for (const a of avisos.slice(0, 40)) console.log("  - " + a);
      if (avisos.length > 40) console.log(`  ... y ${avisos.length - 40} más`);
    }

    if (APLICAR) {
      await q("commit");
      console.log("\nCAMBIOS GUARDADOS en TAKTIK.");
    } else {
      await q("rollback");
      console.log("\nSIMULACIÓN: no se guardó nada. Agrega --aplicar para guardar.");
    }
  } catch (e) {
    await q("rollback");
    console.error("\nERROR, no se guardó nada:", e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
}

main();
