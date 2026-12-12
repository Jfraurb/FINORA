/**
 * Recurring movements: the "Pendientes de confirmar" block (Inicio) and the
 * create/edit form for scheduled items (Presupuesto → Calendario).
 */
import { useState } from 'react';
import { api, money, fmtDate, toMajor } from '../api';
import { useApi, useRefresh, useAction, Modal, Field, Badge } from '../ui';
import { useMe } from '../main';
import { TxForm } from './Movements';

export const KIND_LABEL: Record<string, string> = { income: 'Cobro', expense: 'Pago', saving: 'Aportación a ahorro', investment: 'Aportación a inversión' };
export const MODE_LABEL: Record<string, string> = { remind: 'Solo recordar', confirm: 'Pedir confirmación', auto: 'Registrar automáticamente' };
export const FREQ_LABEL: Record<string, string> = { once: 'Una vez', weekly: 'Semanal', monthly: 'Mensual', quarterly: 'Trimestral', yearly: 'Anual' };

const decimalText = (minor: number) => String(toMajor(minor)).replace('.', ',');

export function PendingRecurring() {
  const { tick } = useRefresh();
  const { data } = useApi<any>('/api/recurring', [tick]);
  const act = useAction();
  const [edit, setEdit] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const due: any[] = data?.due ?? [];
  if (!due.length) return null;
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => { setBusy(key); await act(fn, ok); setBusy(null); };
  return (
    <div className="card pending">
      <div className="row between">
        <h2 style={{ margin: 0 }}>Pendientes de confirmar</h2>
        <Badge tone="warn">{due.length}</Badge>
      </div>
      <p className="faint" style={{ margin: '6px 0 4px' }}>Movimientos recurrentes cuya fecha ya ha llegado. Confírmalos para registrarlos o edítalos si el importe ha cambiado.</p>
      <div className="list">
        {due.map((d) => {
          const key = `${d.scheduledId}:${d.date}`;
          return (
            <div key={key} className="item pend">
              <div className="avatar">{d.date.slice(8)}</div>
              <div className="grow">
                <b className="small">{d.name}</b>
                <div className="faint">{fmtDate(d.date)} · {KIND_LABEL[d.kind]}{d.more > 0 ? ` · ${d.more} más después` : ''}</div>
                {d.needsForm && <div className="small" style={{ color: 'var(--warn)', marginTop: 2 }}>{d.needsForm}</div>}
              </div>
              <div className={`num ${d.kind === 'income' ? 'pos' : ''}`}>{money(d.amount)}</div>
              <div className="row actions">
                  {!d.needsForm && <button className="btn sm primary" disabled={busy === key}
                    onClick={() => run(key, () => api(`/api/recurring/${d.scheduledId}/confirm`, { body: { date: d.date } }), 'Registrado')}>Confirmar</button>}
                  <button className="btn sm" onClick={() => setEdit(d)}>{d.needsForm ? 'Completar' : 'Editar'}</button>
                  <button className="btn sm ghost" disabled={busy === key} aria-label={`Omitir ${d.name} del ${fmtDate(d.date)}`}
                    onClick={() => confirm(`¿Omitir "${d.name}" del ${fmtDate(d.date)}? No se registrará nada.`) && run(key, () => api(`/api/recurring/${d.scheduledId}/skip`, { body: { date: d.date } }), 'Omitido')}>Omitir</button>
              </div>
            </div>
          );
        })}
      </div>
      {edit && <TxForm onClose={() => setEdit(null)} preset={{
        date: edit.date, kind: edit.kind, concept: edit.concept, amount: decimalText(edit.amount), accountId: edit.accountId ?? '',
        toAccountId: edit.toAccountId ?? '', categoryId: edit.categoryId ?? '', paymentMethod: '', scheduledPaymentId: edit.scheduledId,
      }} />}
    </div>
  );
}

export function ScheduleModal({ item, onClose }: { item?: any; onClose: () => void }) {
  const { today } = useMe();
  const { data: accs } = useApi<any>('/api/accounts');
  const { data: cats } = useApi<any>('/api/categories');
  const [f, setF] = useState(() => item ? {
    name: item.name, concept: item.concept ?? '', kind: item.kind, amount: decimalText(item.amount), nextDate: item.next_date, frequency: item.frequency,
    remindDaysBefore: item.remind_days_before, accountId: item.account_id ?? '', toAccountId: item.to_account_id ?? '', categoryId: item.category_id ?? '', mode: item.mode ?? 'remind',
  } : { name: '', concept: '', kind: 'expense', amount: '', nextDate: today, frequency: 'monthly', remindDaysBefore: 2, accountId: '', toAccountId: '', categoryId: '', mode: 'confirm' });
  const act = useAction();
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  const accounts = (accs?.accounts ?? []).filter((a: any) => !a.archived);
  const internal = f.kind === 'saving' || f.kind === 'investment';
  const catKind = f.kind === 'income' ? 'income' : f.kind === 'expense' ? 'expense' : null;
  const catList = (cats?.categories ?? []).filter((c: any) => c.kind === catKind && !c.archived);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      ...f, remindDaysBefore: Number(f.remindDaysBefore), concept: f.concept || null,
      accountId: f.accountId ? Number(f.accountId) : null,
      toAccountId: internal && f.toAccountId ? Number(f.toAccountId) : null,
      categoryId: catKind && f.categoryId ? Number(f.categoryId) : null,
    };
    const ok = await act(() => item ? api(`/api/calendar/${item.id}`, { method: 'PUT', body }) : api('/api/calendar', { body }), 'Guardado');
    if (ok) onClose();
  };
  return (
    <Modal title={item ? 'Editar movimiento recurrente' : 'Nuevo movimiento recurrente'} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <Field label="Nombre" full><input required value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="Recibo del seguro, nómina…" /></Field>
        <Field label="Tipo"><select value={f.kind} onChange={(e) => setF((p) => ({ ...p, kind: e.target.value, categoryId: '', toAccountId: '' }))}>
          <option value="expense">Pago / recibo</option><option value="income">Cobro / ingreso</option><option value="saving">Aportación a ahorro</option><option value="investment">Aportación a inversión</option></select></Field>
        <Field label="Importe"><input required inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field>
        <Field label={item ? 'Próxima fecha' : 'Primera fecha'}><input type="date" required value={f.nextDate} onChange={(e) => set('nextDate', e.target.value)} /></Field>
        <Field label="Frecuencia"><select value={f.frequency} onChange={(e) => set('frequency', e.target.value)}>{Object.entries(FREQ_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label={internal ? 'Cuenta de origen' : 'Cuenta'}><select value={f.accountId} onChange={(e) => set('accountId', e.target.value)}><option value="">—</option>{accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        {internal ? <Field label="Cuenta de destino"><select value={f.toAccountId} onChange={(e) => set('toAccountId', e.target.value)}><option value="">—</option>{accounts.filter((a: any) => String(a.id) !== String(f.accountId)).map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          : <Field label="Categoría"><select value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)}><option value="">Sin categoría</option>{catList.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <Field label="Cuando llegue la fecha" full>
          <select value={f.mode} onChange={(e) => set('mode', e.target.value)}>{Object.entries(MODE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </Field>
        <p className="faint full" style={{ margin: 0 }}>{f.mode === 'remind' ? 'Solo aparecerá en el calendario y en los avisos. No se registra nada.'
          : f.mode === 'confirm' ? 'Aparecerá en Inicio como pendiente: lo confirmas con un toque, lo editas o lo omites.'
            : 'Se registrará solo en su fecha y te avisaremos. Podrás editarlo o eliminarlo como cualquier movimiento.'}</p>
        {f.mode !== 'auto' && <Field label="Avisar días antes"><input type="number" min={0} max={30} value={f.remindDaysBefore} onChange={(e) => set('remindDaysBefore', e.target.value)} /></Field>}
        <Field label="Concepto en el movimiento" full><input value={f.concept} onChange={(e) => set('concept', e.target.value)} placeholder={f.name || 'Igual que el nombre'} maxLength={140} /></Field>
        <div className="full right"><button className="btn primary">Guardar</button></div>
      </form>
    </Modal>
  );
}
