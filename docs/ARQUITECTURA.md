# Arquitectura de FINORA

## Capas

1. **`packages/core`**: motor financiero puro y determinista. Todos los cálculos viven aquí y se prueban de forma aislada. El servidor y la web usan exactamente las mismas funciones (los simuladores se ejecutan en el navegador con el mismo código).
2. **`apps/api`**: servidor Fastify 5 sobre PostgreSQL: un servidor real en producción (`DATABASE_URL`, driver `pg`) y PGlite (el mismo motor, embebido) en local y en los tests, con un único dialecto SQL. Las transacciones siguen la cadena asíncrona (AsyncLocalStorage). `Finance` carga los datos del usuario en paralelo una vez por petición y calcula en memoria, para no multiplicar las consultas a una base remota. La clase `Finance` es la **única fuente de verdad**: carga los datos del usuario y deriva saldos, presupuestos, patrimonio, cartera, calendario y salud.
3. **`apps/web`**: SPA React 19 (react-router 7) servida por el propio servidor. Gráficos SVG propios con tooltip y tabla de datos. Navegación inferior de 5 pestañas en móvil y barra lateral en escritorio.

## Principios del modelo de datos

- **Dinero en unidades mínimas enteras** (céntimos; JPY sin decimales). Nada de coma flotante en importes guardados.
- **Libro de movimientos**: `flowEffect` (efecto en ingresos, consumo, ahorro e inversión) y `balanceEffects` (efecto en saldos) se calculan a partir del tipo:
  - `transfer` mueve saldo entre cuentas propias sin ser ingreso ni gasto.
  - `saving` e `investment` son aportaciones, nunca consumo.
  - `refund` resta consumo de su categoría.
- **Importe en divisa base fijado al registrar**, con el tipo de cambio usado y su fuente. Así el pasado no cambia cuando cambian los tipos.
- **Tipos de cambio**: se usa el último registrado en o antes de la fecha (directo o inverso). Si no existe, el importe queda «sin valorar»; nunca se inventa.
- **Presupuestos versionados** por `effective_from` (AAAA-MM): cambiar un límite futuro no altera meses pasados.
- **Origen de cada dato** (`source`: manual, import, bank, broker, market, ai). Los datos bancarios o de bróker solo admiten edición de la clasificación. Una estimación nunca sustituye en silencio a un dato confirmado.
- **Inversiones por lotes FIFO** (art. 37.2 LIRPF). Las comisiones van al coste de adquisición. La valoración separa la rentabilidad del activo del efecto divisa.
- **Auditoría**: cada alta, cambio o baja guarda en `audit_logs` el actor, el origen y el estado anterior y posterior.
- **Alertas** con clave de deduplicación: cada umbral (80/90/100 %) se avisa una sola vez por mes y categoría.

## Tablas principales

- Usuarios y configuración: `users`, `sessions`, `profiles`, `settings`.
- Cuentas y movimientos: `accounts`, `categories`, `budget_limits`, `transactions`, `import_batches`, `receipts`.
- Objetivos: `savings_goals`, `goal_contributions`, `wealth_goals`.
- Patrimonio y divisas: `assets`, `asset_valuations`, `liabilities`, `liability_balances`, `currency_rates`.
- Inversión: `investment_positions`, `investment_transactions`, `market_quotes`.
- Calendario y fiscalidad: `scheduled_payments`, `subscriptions`, `tax_records`.
- Seguimiento: `financial_health_scores`, `notifications`, `financial_reports`, `audit_logs`.
- Conexiones (preparadas para fases siguientes): `bank_connections`, `broker_connections`.

Todas las tablas de usuario llevan `user_id` con `ON DELETE CASCADE`.

## Integraciones (preparadas, pendientes)

`apps/api/src/providers.ts` define las interfaces de cada proveedor y el registro de estados que la app muestra en *Ajustes › Datos › Integraciones*:

| Integración | Interfaz | Estado |
|---|---|---|
| Open Banking (AISP, PSD2) | `OpenBankingProvider` | Pendiente |
| Cotizaciones de mercado | `MarketDataProvider` | Pendiente (precios manuales etiquetados) |
| Tipos de cambio oficiales (BCE) | `FxProvider` | Pendiente (tipos manuales con fuente) |
| Brókers (solo lectura) | `BrokerProvider` | Pendiente |
| OCR de tickets | `OcrProvider` | Pendiente |
| App nativa iOS (widgets, Siri, App Intents) | — | Pendiente; no se simula desde la web |
| Notificaciones push | — | Pendiente; hay centro de alertas en la app |
| FINORA AI con Claude | SDK oficial de Anthropic | Activa si el servidor tiene credenciales; si no, motor de reglas |

## FINORA AI

El servidor calcula primero los hechos (`buildFacts`). El modelo solo redacta la respuesta a partir de esas cifras, con instrucciones de no inventar datos, no recomendar productos concretos y no ejecutar acciones. Si no hay credenciales, el modelo rechaza la petición o hay un error, se responde con el motor de reglas y se indica.
