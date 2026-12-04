-- SEGURIDAD: encolar_mensaje_alumno es SECURITY DEFINER y tenía EXECUTE para
-- public/anon/authenticated. Con la anon key (pública, va en el bundle del
-- navegador) cualquiera podía llamar /rpc/encolar_mensaje_alumno con texto
-- arbitrario y encolar mensajes WhatsApp a las familias de cualquier alumno:
-- vector de phishing con la identidad de la academia.
--
-- Solo la usan tres triggers. Esos triggers pasan a SECURITY DEFINER (corren
-- como dueño, que conserva EXECUTE) y se revoca la ejecución directa.
alter function trigger_mensaje_pago_vencido() security definer set search_path = public;
alter function trigger_mensaje_convocatoria() security definer set search_path = public;
alter function trigger_mensaje_entrenamiento_excepcion() security definer set search_path = public;

revoke execute on function encolar_mensaje_alumno(uuid, tipo_mensaje, text, tipo_origen_mensaje, uuid) from public, anon, authenticated;
