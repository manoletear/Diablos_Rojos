-- Hallazgo #7 (diagnóstico María José): apoderado_alumno.relacion tenía
-- default 'tutor', así que todo vínculo importado de Telar sin dato real
-- quedó como "tutor" (229 de 245). Se agrega un valor explícito para
-- "no sabemos" en vez de inventar uno. Va en su propio archivo: un valor
-- nuevo de enum no se puede usar en la misma transacción que lo crea.
alter type tipo_relacion add value if not exists 'sin_dato';
