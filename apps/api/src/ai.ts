/**
 * FINORA AI. Two layers:
 *  1. A deterministic analysis engine that turns the user's real data into
 *     facts and insights (always available, fully testable).
 *  2. Optional language layer: when Anthropic credentials are configured
 *     (ANTHROPIC_API_KEY or equivalent), Claude writes the answer using ONLY
 *     those facts. Without credentials, a rule-based answer is returned and
 *     labelled as such. FINORA never invents figures.
 */
import Anthropic from '@anthropic-ai/sdk';
import * as core from '@finora/core';
import type { DB } from './db.ts';
import { Finance } from './finance.ts';
import { goalCurrent } from './alerts.ts';

export interface Insight { severity: 'info' | 'warning' | 'critical' | 'success'; title: string; detail: string }

export async function buildFacts(db: DB, userId: number, asOf = core.today()) {
  const f = await Finance.load(db, userId, asOf);
  const cur = f.base;
  const fmt = (m: number) => core.formatMoney(m, cur);
  const month = core.monthOf(asOf);
  const prevMonth = core.shiftMonth(month, -1);
  const m = f.month(month), p = f.month(prevMonth);
  const b = f.budget(month);
  const pace = core.spendingPace(m.expenses, month, asOf, b.totalBudget || undefined);
  const nw = f.netWorthAt();
  const sts = f.safeToSpend();
  const health = f.health();
  const subs = f.subscriptions().items.filter((s) => s.status !== 'marked_cancelled');
  const catName = new Map(f.categories.map((c) => [c.id, c.name]));
  const topCats = [...m.byCategory.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([k, v]) => ({ name: k == null ? 'Sin categoría' : catName.get(k) ?? '¿?', amount: v }));
  const hist = core.monthRange(core.shiftMonth(month, -6), prevMonth).map((x) => f.month(x)).filter((x) => x.txCount > 0);
  const avgSaving = hist.length ? hist.reduce((s, x) => s + x.realSaving, 0) / hist.length : null;
  const profile = await db.get('SELECT report_json FROM profiles WHERE user_id = ?', userId);
  const report = profile ? JSON.parse(profile.report_json) as core.FinancialReport : null;
  const essential = (b.byGroup.essential?.budget ?? 0) || report?.essentialExpenses || 0;
  const emergencyTarget = essential * (f.settings.emergency_months || 3);
  const goals = await Promise.all((await db.all('SELECT * FROM savings_goals WHERE user_id = ?', userId)).map(async (g) => {
    const current = await goalCurrent(db, f, g);
    return { name: g.name, ...core.goalProgress({ target: g.target, current, targetDate: g.target_date, monthlyContribution: g.monthly_contribution, asOf }) };
  }));

  const insights: Insight[] = [];
  for (const l of b.lines.filter((l) => l.state === 'exceeded')) insights.push({ severity: 'critical', title: `${l.name}: presupuesto superado`, detail: `${fmt(l.spent)} de ${fmt(l.budget!)} (+${fmt(l.deviation!)}).` });
  for (const l of b.lines.filter((l) => l.state === 'warn90' || l.state === 'warn80')) insights.push({ severity: 'warning', title: `${l.name} al ${Math.round(l.pctUsed! * 100)} %`, detail: `Quedan ${fmt(l.remaining!)} para el resto del mes.` });
  if (pace.paceIndex != null && pace.paceIndex > 1.1 && pace.daysElapsed >= 5) insights.push({ severity: 'warning', title: 'Ritmo de gasto elevado', detail: `A este ritmo cerrarías el mes en ${fmt(pace.projectedMonthEnd)} frente a un presupuesto de ${fmt(b.totalBudget)}.` });
  for (const [k, v] of m.byCategory) {
    const prev = p.byCategory.get(k) ?? 0;
    if (k != null && prev > 0 && pace.daysElapsed >= 15 && v > prev * 1.3) insights.push({ severity: 'info', title: `Aumento en ${catName.get(k)}`, detail: `${fmt(v)} este mes frente a ${fmt(prev)} el mes pasado.` });
  }
  const subsMonthly = subs.reduce((s, x) => s + x.monthlyCost, 0);
  if (subs.length) insights.push({ severity: 'info', title: `${subs.length} pagos recurrentes detectados`, detail: `Coste estimado ${fmt(subsMonthly)}/mes (${fmt(subsMonthly * 12)}/año).` });
  for (const s of subs.filter((s) => s.priceIncrease)) insights.push({ severity: 'warning', title: `${s.name} ha subido de precio`, detail: `${fmt(s.priceIncrease!.from)} → ${fmt(s.priceIncrease!.to)}.` });
  if (sts.available === 0) insights.push({ severity: 'critical', title: 'Riesgo de liquidez', detail: 'Tus pagos pendientes, aportaciones y reserva superan tu liquidez de este mes.' });
  if (emergencyTarget > 0 && nw.buckets.liquidity < emergencyTarget) insights.push({ severity: 'warning', title: 'Fondo de emergencia incompleto', detail: `Tienes ${fmt(nw.buckets.liquidity)} de liquidez frente a ${fmt(emergencyTarget)} recomendados.` });
  for (const g of goals.filter((g) => g.onTrack === false)) insights.push({ severity: 'warning', title: `Objetivo "${g.name}" en riesgo`, detail: `Necesitas aportar ${fmt(g.requiredMonthly ?? 0)}/mes para llegar a tiempo.` });
  if (m.savingsRate != null && m.savingsRate >= 0.2) insights.push({ severity: 'success', title: 'Buena tasa de ahorro', detail: `Este mes ahorras el ${(m.savingsRate * 100).toFixed(0)} % de tus ingresos.` });

  return {
    asOf, currency: cur, month,
    thisMonth: { income: m.income, expenses: m.expenses, realSaving: m.realSaving, savingsRate: m.savingsRate, savingContrib: m.saving, investmentContrib: m.investment, budget: b.totalBudget, budgetRemaining: b.remaining, topCategories: topCats },
    lastMonth: { income: p.income, expenses: p.expenses, realSaving: p.realSaving },
    pace, safeToSpend: { available: sts.available, daily: sts.daily, weekly: sts.weekly, limitedBy: sts.limitedBy },
    netWorth: { total: nw.netWorth, assets: nw.assets, liabilities: nw.liabilities, buckets: nw.buckets, unvalued: nw.unvalued },
    history: hist.map((x) => ({ month: x.month, income: x.income, expenses: x.expenses, realSaving: x.realSaving })),
    avgMonthlySaving: avgSaving, emergency: { target: emergencyTarget, liquid: nw.buckets.liquidity },
    investmentCapacity: report?.investmentCapacity ?? null, riskProfile: report?.riskProfile ?? null,
    health: { total: health.total, complete: health.complete, dimensions: health.dimensions },
    subscriptions: { count: subs.length, monthly: subsMonthly },
    goals, insights,
  };
}

export type Facts = Awaited<ReturnType<typeof buildFacts>>;

const INTENTS: Array<{ key: string; re: RegExp }> = [
  { key: 'canSpend', re: /cu[aá]nto puedo gastar|dinero seguro|gastar este mes/i },
  { key: 'savingEnough', re: /ahorrando suficiente|ahorro suficiente|ahorr/i },
  { key: 'whereSpend', re: /d[oó]nde gasto|en qu[eé] gasto|categor/i },
  { key: 'afford', re: /permitirme|puedo comprar|me puedo/i },
  { key: 'netWorth', re: /patrimonio/i },
  { key: 'evolution', re: /evoluci|ha cambiado|evolucionado/i },
  { key: 'liquidity', re: /liquidez|colch[oó]n|emergencia/i },
  { key: 'invest', re: /invertir|inversi/i },
  { key: 'improve', re: /mejorar|consejo|recomend/i },
];

/** Deterministic answer from facts. Used when no language model is configured. */
export function ruleAnswer(question: string, f: Facts): string {
  const fmt = (m: number) => core.formatMoney(m, f.currency);
  const intent = INTENTS.find((i) => i.re.test(question))?.key ?? 'improve';
  switch (intent) {
    case 'canSpend':
      return `Puedes gastar ${fmt(f.safeToSpend.available)} hasta fin de mes sin tocar tu reserva, pagos pendientes ni aportaciones planificadas: unos ${fmt(f.safeToSpend.daily)} al día o ${fmt(f.safeToSpend.weekly)} a la semana.` +
        (f.safeToSpend.limitedBy === 'budget' ? ' El límite lo marca tu presupuesto restante.' : '');
    case 'savingEnough': {
      const r = f.thisMonth.savingsRate;
      if (r == null) return 'Aún no hay ingresos registrados este mes para calcular tu tasa de ahorro.';
      return `Este mes tu ahorro real es ${fmt(f.thisMonth.realSaving)} (${(r * 100).toFixed(1)} % de tus ingresos).` +
        (f.avgMonthlySaving != null ? ` Tu media de los últimos meses es ${fmt(Math.round(f.avgMonthlySaving))}/mes.` : '') +
        (r >= 0.2 ? ' Es una tasa sólida.' : r >= 0.1 ? ' Es razonable; revisa las categorías de hábitos y ocio para mejorarla.' : ' Es baja: conviene revisar presupuestos.');
    }
    case 'whereSpend':
      return f.thisMonth.topCategories.length ? `Tus mayores gastos este mes: ${f.thisMonth.topCategories.map((c) => `${c.name} (${fmt(c.amount)})`).join(', ')}.` : 'Todavía no hay gastos registrados este mes.';
    case 'afford':
      return `Para evaluar una compra concreta usa FINORA LIFE (Inversión → Decisiones). Hoy tu dinero seguro para gastar es ${fmt(f.safeToSpend.available)} y tu liquidez total ${fmt(f.emergency.liquid)}.`;
    case 'netWorth':
      return `Tu patrimonio neto es ${fmt(f.netWorth.total)}: ${fmt(f.netWorth.assets)} en activos y ${fmt(f.netWorth.liabilities)} en deudas. Liquidez ${fmt(f.netWorth.buckets.liquidity)}, invertido ${fmt(f.netWorth.buckets.invested)}, inmobiliario ${fmt(f.netWorth.buckets.real_estate)}.` +
        (f.netWorth.unvalued.length ? ` Sin valorar por falta de tipo de cambio: ${f.netWorth.unvalued.join(', ')}.` : '');
    case 'evolution':
      return f.history.length ? `Últimos meses: ${f.history.map((h) => `${core.monthLabel(h.month, true)}: ahorro ${fmt(h.realSaving)}`).join(' · ')}.` : 'Aún no hay meses completos con movimientos para mostrar una evolución.';
    case 'liquidity':
      return f.emergency.target > 0 ? `Se recomienda mantener ${fmt(f.emergency.target)} (tus gastos esenciales × meses de colchón). Tienes ${fmt(f.emergency.liquid)} en liquidez.` : 'Define presupuestos esenciales para calcular tu colchón recomendado.';
    case 'invest':
      return f.investmentCapacity == null ? 'Completa el test financiero para estimar tu capacidad de inversión.' :
        f.investmentCapacity > 0 ? `Tu capacidad de inversión estimada es ${fmt(f.investmentCapacity)}/mes con perfil ${f.riskProfile}. Consulta escenarios en FINORA INVEST.` : 'Ahora mismo FINORA recomienda no invertir todavía: prioriza tu fondo de emergencia.';
    default:
      return f.insights.length ? f.insights.slice(0, 4).map((i) => `• ${i.title}: ${i.detail}`).join('\n') : 'No se detectan problemas relevantes con los datos disponibles.';
  }
}

const SYSTEM = `Eres FINORA AI, el asistente financiero de la app FINORA (España, en español).
Responde usando EXCLUSIVAMENTE los hechos del JSON que se te proporciona: no inventes cifras, saldos, cotizaciones ni tipos de cambio.
Importes en unidades mínimas (céntimos) de la divisa indicada: conviértelos al presentarlos (12345 → 123,45 €).
Si faltan datos para responder, dilo y explica qué debería registrar el usuario.
Sé crítico y concreto, como un buen analista. Máximo 180 palabras, sin títulos.
No recomiendes productos concretos (ISIN, tickers, fondos con nombre): solo clases de activo; las recomendaciones personalizadas sobre instrumentos requieren una entidad autorizada.
Las proyecciones son hipotéticas, nunca garantías.`;

export function aiConfigured(): boolean {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export async function ask(question: string, facts: Facts): Promise<{ answer: string; engine: 'claude' | 'rules'; note?: string }> {
  if (!aiConfigured()) return { answer: ruleAnswer(question, facts), engine: 'rules' };
  try {
    const client = new Anthropic();
    const response = await client.beta.messages.create({
      model: process.env.FINORA_AI_MODEL || 'claude-opus-5-5',
      max_tokens: 2000,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content: `Datos del usuario (JSON):\n${JSON.stringify(facts)}\n\nPregunta: ${question.slice(0, 1000)}` }],
    } as any);
    if (response.stop_reason === 'refusal') return { answer: ruleAnswer(question, facts), engine: 'rules', note: 'El modelo no respondió; se muestra el análisis automático.' };
    const text = response.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n').trim();
    return text ? { answer: text, engine: 'claude' } : { answer: ruleAnswer(question, facts), engine: 'rules' };
  } catch (e) {
    const msg = e instanceof Anthropic.APIError ? `Error del proveedor de IA (${e.status ?? 'conexión'}).` : 'No se pudo contactar con el proveedor de IA.';
    return { answer: ruleAnswer(question, facts), engine: 'rules', note: `${msg} Se muestra el análisis automático.` };
  }
}
