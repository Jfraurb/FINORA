/**
 * Provider abstraction layer (spec §31). Each external capability is defined
 * by an interface; concrete adapters plug in without touching the rest of the
 * app. Integrations that need a commercial contract, licence or regulatory
 * authorisation are declared here as PENDING — never simulated.
 */
import { aiConfigured } from './ai.ts';

export type IntegrationStatus = 'active' | 'pending' | 'not_configured';

// ─── Contracts ─────────────────────────────────────────────────────────────
export interface OpenBankingProvider {
  id: string;
  listInstitutions(country: string): Promise<Array<{ id: string; name: string; logo?: string }>>;
  /** Starts PSD2 consent; returns the bank's authorisation URL (SCA happens at the bank). */
  createConsent(userRef: string, institutionId: string, redirectUrl: string): Promise<{ consentId: string; authUrl: string; expiresAt: string }>;
  listAccounts(consentId: string): Promise<Array<{ externalId: string; iban?: string; name: string; currency: string }>>;
  balances(externalAccountId: string): Promise<Array<{ amount: string; currency: string; type: string; referenceDate?: string }>>;
  transactions(externalAccountId: string, from: string): Promise<Array<{ externalId: string; bookingDate: string; amount: string; currency: string; description: string }>>;
  revoke(consentId: string): Promise<void>;
}

export interface MarketDataProvider {
  id: string;
  coverage: string[];
  quote(symbol: string): Promise<{ price: number; currency: string; asOf: string; timezone: string; market: string; status: 'realtime' | 'delayed' | 'close' | 'nav' }>;
  subscribe?(symbols: string[], onTick: (t: { symbol: string; price: number; asOf: string }) => void): () => void; // WebSocket
  history(symbol: string, from: string): Promise<Array<{ date: string; close: number }>>;
}

export interface FxProvider { id: string; rates(base: string, date?: string): Promise<{ date: string; rates: Record<string, number> }> }

export interface BrokerProvider {
  id: string;
  positions(connectionId: string): Promise<Array<{ isin?: string; ticker?: string; units: number; avgPrice?: number; currency: string }>>;
  transactions(connectionId: string, from: string): Promise<Array<{ externalId: string; date: string; type: string; units: number; price: number; fee: number; currency: string }>>;
}

export interface OcrProvider { id: string; extract(image: Buffer, mime: string): Promise<{ merchant?: string; date?: string; total?: number; tax?: number; lines?: Array<{ text: string; amount?: number }>; confidence: number }> }

// ─── Registry ──────────────────────────────────────────────────────────────
export interface IntegrationInfo {
  key: string; area: string; name: string; status: IntegrationStatus; phase: number;
  description: string; candidates: string[]; requirements: string[];
}

export function integrations(): IntegrationInfo[] {
  return [
    {
      key: 'ai', area: 'Inteligencia artificial', name: 'FINORA AI (lenguaje natural)', phase: 3,
      status: aiConfigured() ? 'active' : 'not_configured',
      description: aiConfigured() ? 'Claude redacta las respuestas a partir de tus datos calculados por FINORA.' : 'El análisis automático funciona sin IA externa. Para respuestas en lenguaje natural configura credenciales de Anthropic en el servidor.',
      candidates: ['Anthropic Claude'], requirements: ['ANTHROPIC_API_KEY en el servidor (nunca en el navegador)', 'Acuerdo de tratamiento de datos (RGPD)'],
    },
    {
      key: 'openbanking', area: 'Bancos', name: 'Agregación bancaria (Open Banking PSD2)', phase: 2, status: 'pending',
      description: 'Conexión de solo lectura con bancos españoles y europeos mediante un proveedor AISP autorizado. Las cuentas y movimientos sincronizados se marcarán como "banco" y no se mezclarán con los manuales.',
      candidates: ['GoCardless Bank Account Data', 'Tink', 'TrueLayer'],
      requirements: ['Contrato con proveedor AISP regulado (o licencia propia de AISP ante el Banco de España)', 'Flujo de consentimiento y renovación cada 180 días', 'Endpoint de redirección HTTPS'],
    },
    {
      key: 'market', area: 'Mercados', name: 'Cotizaciones globales', phase: 4, status: 'pending',
      description: 'Precios de acciones, ETF, índices, divisas, cripto y fondos con su fuente, hora, zona horaria y tipo (tiempo real, retrasado, cierre o valor liquidativo). Mientras tanto, los precios se introducen manualmente y se etiquetan como "manual".',
      candidates: ['Twelve Data', 'Finnhub', 'Massive (antes Polygon.io)', 'Proveedor de VL de fondos (p. ej. Morningstar/FE fundinfo)'],
      requirements: ['Licencia con derecho de redistribución comercial', 'Acuerdos de bolsa para tiempo real (p. ej. BME, LSE, Xetra)', 'Servidor WebSocket propio para difundir ticks'],
    },
    {
      key: 'fx', area: 'Divisas', name: 'Tipos de cambio oficiales', phase: 4, status: 'pending',
      description: 'Tipos de referencia del BCE diarios. Hoy introduces los tipos manualmente; se guardan con fuente y fecha y nunca se inventan.',
      candidates: ['BCE (tipos de referencia del euro)', 'Proveedor de mercado elegido'], requirements: ['Acceso de red del servidor al proveedor'],
    },
    {
      key: 'broker', area: 'Inversiones', name: 'Conexión con brokers', phase: 4, status: 'pending',
      description: 'Importación de posiciones y operaciones de solo lectura. No todos los brokers ofrecen API; FINORA nunca guardará contraseñas ni ejecutará órdenes.',
      candidates: ['SnapTrade', 'Interactive Brokers (Flex Queries)', 'Importación de extractos CSV del bróker'], requirements: ['Agregador autorizado o API oficial del bróker'],
    },
    {
      key: 'ocr', area: 'Documentos', name: 'Escáner de tickets y facturas', phase: 2, status: 'pending',
      description: 'Extracción de comercio, fecha, importe e impuestos con confirmación obligatoria antes de registrar. Las imágenes se cifrarán y podrán eliminarse.',
      candidates: ['Claude (visión)', 'Google Document AI', 'AWS Textract'], requirements: ['Almacenamiento cifrado de objetos', 'Política de retención de imágenes'],
    },
    {
      key: 'ios', area: 'iPhone', name: 'App nativa iOS (Widgets, Siri, App Intents)', phase: 5, status: 'pending',
      description: 'Widgets pequeño/mediano/grande, atajos para añadir gastos, Siri, controles de pantalla bloqueada y notificaciones. Requieren una app nativa (WidgetKit/App Intents); no se simulan desde la web.',
      candidates: ['SwiftUI + WidgetKit + App Intents'], requirements: ['Cuenta de Apple Developer', 'App Group compartido y Universal Links (apple-app-site-association)'],
    },
    {
      key: 'push', area: 'Notificaciones', name: 'Notificaciones push', phase: 5, status: 'pending',
      description: 'Hoy las alertas se muestran dentro de FINORA. El envío push requiere APNs (iOS) / Web Push con claves VAPID.',
      candidates: ['APNs', 'Web Push'], requirements: ['Certificados/claves de envío en el servidor'],
    },
  ];
}
