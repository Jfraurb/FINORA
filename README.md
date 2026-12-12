# FINORA

**Your money. Your future.**

Plataforma de finanzas personales en español, pensada para España (EUR como divisa base, multidivisa), mobile-first, con modo claro y oscuro.

> Estado: **fase 1 funcional** (ver [Hoja de ruta](docs/HOJA_DE_RUTA.md)). Todo lo que aparece en la app funciona con datos reales del usuario. Las integraciones externas que aún no existen (bancos, mercados, brókers, OCR, app nativa iOS, push) están **marcadas como pendientes** dentro de la propia app y su arquitectura está preparada; nunca se simulan.

## Puesta en marcha

Requisitos: Node.js ≥ 22.13.

```bash
npm install --legacy-peer-deps
```

```bash
npm run build
```

```bash
FINORA_INSECURE_COOKIES=1 npm start
```

Abre <http://localhost:8787>. Puedes crear una cuenta o pulsar **«Probar la demo con datos ficticios»**: crea un usuario de demostración aislado, con 6 meses de datos inventados y claramente etiquetados, que se borra a las 24 h.

Desarrollo con recarga en caliente (API en :8787 y web en :5173 con proxy):

```bash
npm run dev
```

Pruebas y comprobación de tipos:

```bash
npm test
```

```bash
npm run typecheck
```

### Variables de entorno (servidor)

| Variable | Uso |
|---|---|
| `PORT` / `HOST` | Puerto (8787) y host de escucha |
| `DATABASE_URL` | Base de datos PostgreSQL (en producción, p. ej. Neon). Sin ella se usa Postgres embebido (PGlite) |
| `FINORA_DB` | Carpeta del Postgres embebido cuando no hay `DATABASE_URL` (por defecto `data/finora-pg`) |
| `RESEND_API_KEY`, `MAIL_FROM`, `APP_URL` | Opcionales. Las tres juntas activan la recuperación de contraseña por email (requiere un dominio verificado en Resend) |
| `FINORA_WEB_DIR` | Carpeta de la web compilada (por defecto `apps/web/dist`) |
| `NODE_ENV=production` | Activa cookies `Secure` (requiere HTTPS) |
| `FINORA_INSECURE_COOKIES=1` | Solo para probar en local por HTTP en modo producción |
| `ANTHROPIC_API_KEY` | Opcional. Activa las respuestas en lenguaje natural de FINORA AI. Sin ella funciona el motor de reglas. Nunca se envía al navegador |

## Publicarla en internet

El servidor ya sirve la interfaz, así que basta **un único servicio**. Los datos van a **PostgreSQL**, fuera del servicio, así que el plan gratuito de Render no los pierde al reiniciar.

1. Crea una base de datos gratuita en [Neon](https://neon.tech) (elige una región de la UE, p. ej. Frankfurt) y copia su *connection string* (`postgresql://…?sslmode=require`).
2. En [Render](https://render.com), en el servicio web, añade la variable `DATABASE_URL` con esa cadena (pégala solo ahí, nunca en un chat ni en el código). Las tablas se crean solas al arrancar.
3. Opcional: `ANTHROPIC_API_KEY` para FINORA AI, y `RESEND_API_KEY` + `MAIL_FROM` + `APP_URL` para la recuperación por email.

`render.yaml` describe el mismo servicio si prefieres usar *Blueprint*. Vale igual cualquier plataforma que ejecute el `Dockerfile` con `DATABASE_URL`.

Sin dominio propio, la recuperación de contraseña funciona con el **código de recuperación** que cada usuario recibe al registrarse (y puede regenerar en Ajustes › Cuenta).

Para probar la suite contra un Postgres real: `TEST_DATABASE_URL=postgres://… npm test` (borra el esquema `public` de esa base).

Antes de abrirla a usuarios reales, revisa la lista «Pendiente antes de producción pública» de [docs/SEGURIDAD_Y_CUMPLIMIENTO.md](docs/SEGURIDAD_Y_CUMPLIMIENTO.md). Los borradores de política de privacidad y aviso legal están en [docs/legal/](docs/legal/) (sin enlazar en la app hasta que se revisen).

## Estructura

```
packages/core   Motor financiero puro (TypeScript, sin dependencias): dinero, fechas, libro de movimientos,
                presupuestos, patrimonio, salud financiera, simuladores, suscripciones, inversión FIFO,
                fiscalidad ES, importación CSV.
apps/api        Servidor Fastify + PostgreSQL (pg / PGlite): autenticación, API REST, alertas, auditoría,
                informes PDF/Excel, FINORA AI, registro de integraciones.
apps/web        React 19 + Vite: la aplicación (PWA instalable).
docs/           Arquitectura, seguridad y cumplimiento, hoja de ruta.
```

Más detalle en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) y [docs/SEGURIDAD_Y_CUMPLIMIENTO.md](docs/SEGURIDAD_Y_CUMPLIMIENTO.md).

## Qué está hecho y probado

- Cuentas y sesiones seguras; protección CSRF; aislamiento total entre usuarios; RGPD (exportación completa y borrado).
- Test inicial A–F con informe financiero, perfil de riesgo limitado por la capacidad real y configuración automática (cuentas, presupuestos versionados, objetivos).
- Panel de inicio: patrimonio neto, disponible seguro, KPIs, ritmo de gasto, gráficos con tabla de datos, salud financiera y observaciones.
- Movimientos de 7 tipos con las reglas contables pedidas (las transferencias no son ingreso ni gasto; el ahorro y la inversión no son consumo), multidivisa con tipo registrado, detección de duplicados, importación CSV/Excel con vista previa y deshacer, exportación CSV/Excel.
- Presupuestos mensuales y semanales por categoría y grupo (Esenciales, Ocio, Hábitos, Imprevistos, Otros), con historial por versiones y alertas al 80/90/100 %.
- Objetivos de ahorro y patrimoniales, calendario de pagos, detector de suscripciones (sin afirmar cancelaciones), conciliación de saldos con ajuste auditado.
- Patrimonio: cuentas, activos con valoraciones, deudas con saldos, tipos de cambio manuales con fuente y fecha, puntuación de salud 0–100 que se declara incompleta cuando faltan datos.
- Inversión: posiciones, operaciones con FIFO, precio manual etiquetado, separación entre rentabilidad del activo y efecto divisa, avisos de concentración.
- FINORA AI (reglas o Claude), FINORA INVEST (escenarios por clase de activo), FINORA LIFE (evaluador de compras), simuladores (patrimonio con 3 escenarios, interés compuesto, ahorro, ahorrar frente a invertir, independencia financiera, hipoteca y Monte Carlo) y FINORA TAX (estimación IRPF de la base del ahorro).
- Informes mensuales, trimestrales y anuales en PDF y Excel; registro de auditoría; centro de ayuda.

**Pruebas automáticas:** 69 en total, todas en verde.

- **48 del motor:** cálculos, dinero, fechas, libro, presupuestos, patrimonio, rentabilidades FIFO, fiscalidad, FX, simuladores, suscripciones, importación y duplicados.
- **21 de integración de la API:** auth, CSRF, permisos y aislamiento, onboarding, reglas del libro, duplicados, alertas, historial de presupuestos, auditoría, conciliación, FX, disponible seguro, importación y exportación, PDF/XLSX, cartera, fiscalidad, salud, IA, demo y RGPD.

Además, la interfaz se ha recorrido en un navegador real (Chromium) en móvil y escritorio, modo claro y oscuro, sin errores de consola ni desbordamientos.

## Sobre `Control_Financiero.xlsx`

El archivo no se ha facilitado en este entorno. La estructura de FINORA reproduce las hojas descritas (PANEL → Inicio, GASTOS → Gastos, PRESUPUESTO → Presupuesto, EVOLUCIÓN → Presupuesto › Evolución, CÓMO USAR → Ayuda) y no se ha importado ningún dato de él. Si se aporta, puede usarse como plantilla de importación sin cambiar el modelo.

## Avisos

FINORA ofrece información y simulaciones educativas. No es asesoramiento financiero personalizado ni fiscal; las estimaciones fiscales no son liquidaciones oficiales.
