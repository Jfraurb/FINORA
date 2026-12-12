# Hoja de ruta

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Motor financiero, cuentas, movimientos, presupuestos, objetivos, patrimonio, salud, calendario, suscripciones, cartera manual, simuladores, FINORA AI (reglas y Claude), LIFE, INVEST educativo, TAX estimado, informes, importación y exportación, auditoría, RGPD, demo | **Hecho y probado** |
| 1.1 | PostgreSQL (Neon) para no perder datos en el plan gratuito, movimientos recurrentes con confirmación o registro automático, código de recuperación de cuenta, borradores legales | **Hecho y probado** (la recuperación por email queda lista y desactivada hasta tener dominio) |
| 2 | Open Banking (AISP PSD2) de solo lectura; OCR de tickets con confirmación | Pendiente: requiere contrato con proveedor regulado y almacenamiento cifrado |
| 3 | IA ampliada: categorización automática con confirmación y resúmenes mensuales | Base hecha; falta entrenamiento con datos reales consentidos |
| 4 | Cotizaciones de mercado, tipos BCE, brókers en solo lectura | Pendiente: requiere licencias de datos y agregador |
| 5 | App nativa iOS: widgets, Siri y App Intents, push, Face ID | Pendiente: requiere SwiftUI y cuenta Apple Developer. La API ya expone lo necesario |

Cada integración tiene su interfaz en `apps/api/src/providers.ts`. Al conectarla, los datos entran con su `source` (bank, broker o market) y conviven con los manuales sin mezclarse.
