# Importar datos de Telar a TAKTIK

Carga en la base de producción de TAKTIK lo que hoy vive en Telar: alumnos,
partidos, convocatorias, minutos por jugador, pagos/abonos y asistencia.

## 1. Exportar desde Telar

1. Iniciar sesión en Telar (https://www.sistemadeportivo.cl) con una cuenta **director**.
2. Abrir la consola del navegador (F12 → Console), pegar completo
   `scripts/telar-export-browser.js` y presionar Enter. (O pedirle a Claude
   "sincroniza Telar": ejecuta lo mismo en la pestaña con sesión abierta.)
3. Esperar 3-5 minutos. Solo lee la API de Telar, no modifica nada. Al
   terminar descarga `telar_export_diablos_rojos_<fecha>.zip` con 6 archivos:

| Archivo | Contenido |
|---|---|
| `telar_meta.json` | temporadas, categorías, resumen de minutaje |
| `telar_alumnos.json` | alumnos |
| `telar_partidos.json` | partidos con citaciones |
| `telar_minutos.json` | minutos, goles, asistencias y tarjetas por jugador y partido |
| `telar_pagos.json` | cobros con monto, pagado, vencimiento y método |
| `telar_asistencia.json` | asistencia día por día (2025 y 2026) |

## 2. Simular (no guarda nada)

Desde la carpeta `repo`:

```
npm run importar:telar -- "C:\Users\ManuelAravena\Downloads\telar_export_diablos_rojos_2026-12-11.zip"
```

Muestra cuántos registros crea, actualiza y vincula, y los totales resultantes.
Termina con "SIMULACIÓN: no se guardó nada".

## 3. Guardar

Si la simulación se ve bien:

```
npm run importar:telar -- "C:\Users\ManuelAravena\Downloads\telar_export_diablos_rojos_2026-12-11.zip" --aplicar
```

## Frecuencia

Mientras Telar siga en uso diario, TAKTIK es una foto del último export.
Repetir export + import cuando se necesite (sugerido: semanal). Es seguro
repetirlo: actualiza, no duplica. Respaldo previo recomendado de las tablas.

## Qué hace (y qué no)

- **Una sola transacción**: si algo falla, no queda nada a medias.
- **Repetible**: todo se cruza por `telar_id` (migración 0068). Correrlo de
  nuevo con un export más reciente actualiza, no duplica.
- **Sin WhatsApp**: apaga durante la carga los triggers de aviso de
  convocatoria y pago vencido (datos históricos no deben avisar a familias) y
  los vuelve a encender al final.
- **Alumnos**: cruza por telar_id, luego RUT, luego nombre. Actualiza estado
  (activo/prueba/inactivo) y completa RUT o fecha de nacimiento vacíos. No toca
  becas ni cuota personalizada. Los que no existen se crean y se listan.
- **Cuotas ya generadas en TAKTIK** (mismo alumno, tipo y mes) se vinculan a la
  de Telar en vez de duplicarse.
- **Pagos**: lo pagado entra como abono aprobado; el trigger `recalcular_pago`
  deja monto pagado y estado consistentes. Los anulados en Telar se omiten.
- **Minutos**: no pisa filas corregidas a mano en TAKTIK (`minutos_fuente = 'manual'`).
- **Asistencia**: crea la sesión por categoría y día, y registra presente/ausente.
