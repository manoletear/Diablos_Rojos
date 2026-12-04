-- Hallazgo #4 (diagnóstico María José): cobro manual.
--
-- descripcion: un cobro único ("Buzo talla 12", "Inscripción torneo X")
-- no tenía dónde decir qué se cobra — solo tipo y periodo.
--
-- descuento_motivo: descuento_monto existía (0008) pero nada lo escribía ni
-- explicaba. Semántica: monto_total es lo que se cobra DESPUÉS del
-- descuento; descuento_monto cuánto se rebajó; descuento_motivo por qué
-- (beca, hermano, acuerdo con la familia...).
alter table pagos add column if not exists descripcion text;
alter table pagos add column if not exists descuento_motivo text;
