import { useMemo, useState } from 'react';
import { Plus, Repeat, Search } from 'lucide-react';
import { Modal } from '../../components/Modal.tsx';
import { formatBRL, parseBRL } from '../../domain/money.ts';
import {
  balanceOf, board, cancelAccount, CATEGORIES, createAccount, filterAccounts, generateRecurrences, paidOf, saveRule,
  SETTLE_METHODS, setRuleActive, settle, STATUS_LABEL, type Account, type AccountCategory, type AccountKind, type AccountStatus,
  type SettleMethod,
} from '../financeiro/contas.ts';
import { addMonths, formatDateBR } from '../financeiro/datas.ts';
import type { BankState } from '../financeiro/ofx.ts';
import { newCtx } from './store.ts';
import { Empty } from './ui.tsx';

/** Executa uma regra: no servidor (comando) quando logado, senão localmente no navegador. */
export type Mutate = <R>(local: (s: BankState) => R, remote: { action: string; data: unknown }, ok?: string | ((r: R) => string)) => Promise<R | null>;

const COLUMNS: AccountStatus[] = ['vencida', 'a_vencer', 'parcial', 'liquidada'];
const categoryLabel = (kind: AccountKind, id: string) => CATEGORIES[kind].find((c) => c.id === id)?.label ?? id;

export function Contas({ state, today, mutate }: { state: BankState; today: string; mutate: Mutate }) {
  const [kind, setKind] = useState<AccountKind | ''>('');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState<null | { type: 'new' } | { type: 'settle'; account: Account } | { type: 'cancel'; account: Account } | { type: 'rules' }>(null);
  const list = useMemo(() => filterAccounts(state.accounts, { kind: kind || undefined, q }, today), [state.accounts, kind, q, today]);
  const cols = useMemo(() => board(list, today), [list, today]);
  const close = () => setModal(null);

  return (
    <div className="contas">
      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Tipo de conta">
          {([['', 'Todas'], ['pagar', 'A pagar'], ['receber', 'A receber']] as const).map(([id, label]) => (
            <button key={id} className={kind === id ? 'on' : ''} aria-pressed={kind === id} onClick={() => setKind(id)}>{label}</button>
          ))}
        </div>
        <label className="input search">
          <Search size={15} />
          <input placeholder="Buscar descrição, fornecedor ou cliente" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar contas" />
        </label>
        <div className="g-actions">
          <button className="btn" onClick={() => setModal({ type: 'rules' })}><Repeat size={15} />Recorrências</button>
          <button className="btn primary" onClick={() => setModal({ type: 'new' })}><Plus size={15} />Nova conta</button>
        </div>
      </div>

      {state.accounts.length === 0 ? (
        <Empty action={<button className="btn primary" onClick={() => setModal({ type: 'new' })}><Plus size={15} />Lançar a primeira conta</button>}>
          Nenhuma conta lançada ainda. Comece pelas despesas fixas (aluguel, energia, folha) e pelos fiados a receber; elas alimentam o fluxo de caixa e a DRE.
        </Empty>
      ) : (
        <div className="kanban">
          {COLUMNS.map((status) => (
            <section key={status} className={'kan-col kan-' + status} aria-label={STATUS_LABEL[status]}>
              <header>
                <h3>{STATUS_LABEL[status]}</h3>
                <span className="count">{cols[status].length}</span>
                <span className="kan-total">{formatBRL(cols[status].reduce((n, a) => n + (status === 'liquidada' ? a.amount : balanceOf(a)), 0))}</span>
              </header>
              <div className="kan-list">
                {cols[status].length === 0 && <p className="muted kan-empty">Nada aqui.</p>}
                {(status === 'liquidada' ? [...cols[status]].reverse() : cols[status]).map((a) => (
                  <article key={a.id} className={'kan-card ' + a.kind}>
                    <div className="kan-card-top">
                      <span className={'tag ' + (a.kind === 'pagar' ? 'red' : 'green')}>{a.kind === 'pagar' ? 'Pagar' : 'Receber'}</span>
                      <span className="muted">{formatDateBR(a.due)}</span>
                    </div>
                    <strong className="kan-name">{a.name}{a.installment ? ` (${a.installment.index}/${a.installment.of})` : ''}</strong>
                    <span className="muted">{[a.party, categoryLabel(a.kind, a.category)].filter(Boolean).join(' · ')}</span>
                    <div className="kan-amount">
                      <strong>{formatBRL(status === 'liquidada' ? a.amount : balanceOf(a))}</strong>
                      {status === 'parcial' && <small>de {formatBRL(a.amount)} ({formatBRL(paidOf(a))} pago)</small>}
                    </div>
                    {status !== 'liquidada' && (
                      <div className="kan-actions">
                        <button className="btn small primary" onClick={() => setModal({ type: 'settle', account: a })}>{a.kind === 'pagar' ? 'Pagar' : 'Receber'}</button>
                        {!a.settlements.length && <button className="btn small" onClick={() => setModal({ type: 'cancel', account: a })}>Cancelar</button>}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {modal?.type === 'new' && <NovaConta today={today} onClose={close} mutate={mutate} />}
      {modal?.type === 'settle' && <Baixa account={modal.account} onClose={close} mutate={mutate} />}
      {modal?.type === 'cancel' && <Cancelar account={modal.account} onClose={close} mutate={mutate} />}
      {modal?.type === 'rules' && <Recorrencias state={state} today={today} onClose={close} mutate={mutate} />}
    </div>
  );
}

function NovaConta({ today, onClose, mutate }: { today: string; onClose: () => void; mutate: Mutate }) {
  const [kind, setKind] = useState<AccountKind>('pagar');
  const [category, setCategory] = useState<AccountCategory>('operacional');
  const [name, setName] = useState('');
  const [party, setParty] = useState('');
  const [amount, setAmount] = useState('');
  const [due, setDue] = useState(today);
  const [installments, setInstallments] = useState(1);
  const [split, setSplit] = useState(true);
  const [requestId] = useState(() => crypto.randomUUID());
  const cents = parseBRL(amount);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!cents) return;
    const data = { kind, category, name, party, amount: cents, due, installments, splitTotal: split, requestId };
    const ok = await mutate(
      (s) => createAccount(s, data, newCtx()),
      { action: 'finance.accountCreate', data },
      installments > 1 ? installments + ' parcelas lançadas' : 'Conta lançada',
    );
    if (ok) onClose();
  }

  return (
    <Modal title="Nova conta" onClose={onClose} width={520}>
      <form className="form" onSubmit={submit}>
        <div className="segmented wide" role="group" aria-label="Tipo">
          <button type="button" className={kind === 'pagar' ? 'on' : ''} onClick={() => { setKind('pagar'); setCategory('operacional'); }}>A pagar</button>
          <button type="button" className={kind === 'receber' ? 'on' : ''} onClick={() => { setKind('receber'); setCategory('fiado'); }}>A receber</button>
        </div>
        <label className="f">Descrição<input data-autofocus required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'pagar' ? 'Ex.: Energia elétrica' : 'Ex.: Fiado de dezembro'} /></label>
        <div className="f-row">
          <label className="f">{kind === 'pagar' ? 'Fornecedor' : 'Cliente'}<input maxLength={120} value={party} onChange={(e) => setParty(e.target.value)} /></label>
          <label className="f">Categoria
            <select value={category} onChange={(e) => setCategory(e.target.value as AccountCategory)}>
              {CATEGORIES[kind].map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
        </div>
        <div className="f-row">
          <label className="f">Valor (R$)<input required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" aria-invalid={cents === null} /></label>
          <label className="f">Vencimento<input type="date" required value={due} onChange={(e) => setDue(e.target.value)} /></label>
          <label className="f">Parcelas<input type="number" min={1} max={60} value={installments} onChange={(e) => setInstallments(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} /></label>
        </div>
        {installments > 1 && (
          <label className="check">
            <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />
            Dividir o valor entre as parcelas {cents ? '(' + installments + 'x de ~' + formatBRL(Math.floor(cents / installments)) + ')' : ''}; desmarcado repete o valor todo mês.
          </label>
        )}
        {category === 'mercadoria' && <p className="hint">Compra de mercadoria não entra como despesa na DRE: o custo aparece no CMV quando o produto é vendido.</p>}
        <footer className="modal-foot flush">
          <button type="button" className="btn" onClick={onClose}>Voltar</button>
          <button className="btn primary" disabled={!cents || !name.trim()}>Lançar</button>
        </footer>
      </form>
    </Modal>
  );
}

function Baixa({ account, onClose, mutate }: { account: Account; onClose: () => void; mutate: Mutate }) {
  const open = balanceOf(account);
  const [amount, setAmount] = useState((open / 100).toFixed(2).replace('.', ','));
  const [method, setMethod] = useState<SettleMethod>('pix');
  const [settlementId] = useState(() => crypto.randomUUID());
  const cents = parseBRL(amount);
  const partial = cents != null && cents > 0 && cents < open;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!cents) return;
    const data = { id: account.id, amount: cents, method, settlementId };
    if (await mutate((s) => settle(s, data, newCtx()), { action: 'finance.settle', data }, partial ? 'Baixa parcial registrada' : 'Conta liquidada')) onClose();
  }

  return (
    <Modal title={(account.kind === 'pagar' ? 'Pagar: ' : 'Receber: ') + account.name} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <div className="pay-total"><span>Saldo em aberto</span><strong>{formatBRL(open)}</strong></div>
        <div className="f-row">
          <label className="f">Valor (R$)<input data-autofocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!cents || cents > open} /></label>
          <label className="f">Forma
            <select value={method} onChange={(e) => setMethod(e.target.value as SettleMethod)}>
              {SETTLE_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </label>
        </div>
        {cents != null && cents > open && <p className="field-error">O valor passa do saldo em aberto.</p>}
        {partial && <p className="hint">Baixa parcial: ficam {formatBRL(open - cents)} em aberto.</p>}
        <footer className="modal-foot flush">
          <button type="button" className="btn" onClick={onClose}>Voltar</button>
          <button className="btn primary" disabled={!cents || cents > open}>Confirmar baixa</button>
        </footer>
      </form>
    </Modal>
  );
}

function Cancelar({ account, onClose, mutate }: { account: Account; onClose: () => void; mutate: Mutate }) {
  const [reason, setReason] = useState('');
  return (
    <Modal
      title="Cancelar conta"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Voltar</button>
          <button className="btn danger" disabled={!reason.trim()} onClick={async () => (await mutate((s) => cancelAccount(s, { id: account.id, reason }), { action: 'finance.cancel', data: { id: account.id, reason } }, 'Conta cancelada')) && onClose()}>
            Cancelar conta
          </button>
        </>
      }
    >
      <p>{account.name} · {formatBRL(account.amount)} · vence {formatDateBR(account.due)}</p>
      <label className="f">Motivo<input data-autofocus maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: lançada em duplicidade" /></label>
    </Modal>
  );
}

function Recorrencias({ state, today, onClose, mutate }: { state: BankState; today: string; onClose: () => void; mutate: Mutate }) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [start, setStart] = useState(today);
  const [category, setCategory] = useState<AccountCategory>('operacional');
  const cents = parseBRL(amount);

  return (
    <Modal title="Despesas e receitas recorrentes" onClose={onClose} width={620}>
      {state.rules.length ? (
        <table className="table">
          <thead><tr><th>Descrição</th><th>Dia</th><th className="num">Valor</th><th>Ativa</th></tr></thead>
          <tbody>
            {state.rules.map((r) => (
              <tr key={r.id}>
                <td>{r.name}<small className="muted"> · {r.kind === 'pagar' ? 'a pagar' : 'a receber'}</small></td>
                <td>{r.start.slice(8)}</td>
                <td className="num">{formatBRL(r.amount)}</td>
                <td><input type="checkbox" aria-label={'Ativa: ' + r.name} checked={r.active} onChange={(e) => mutate((s) => setRuleActive(s, r.id, e.target.checked), { action: 'finance.ruleActive', data: { id: r.id, active: e.target.checked } })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">Nenhuma recorrência. Cadastre aluguel, energia, internet e folha para gerar as contas todo mês.</p>
      )}
      <form
        className="form inline-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!cents) return;
          const data = { id: crypto.randomUUID(), name, kind: 'pagar' as const, category, party: '', amount: cents, start, competence: start, costCenter: '' };
          if (await mutate((s) => saveRule(s, data), { action: 'finance.ruleSave', data }, 'Recorrência criada')) {
            setName('');
            setAmount('');
          }
        }}
      >
        <label className="f">Descrição<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Aluguel" /></label>
        <label className="f">Valor<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" /></label>
        <label className="f">1º vencimento<input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="f">Categoria
          <select value={category} onChange={(e) => setCategory(e.target.value as AccountCategory)}>
            {CATEGORIES.pagar.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <button className="btn" disabled={!cents || !name.trim()}>Adicionar</button>
      </form>
      <footer className="modal-foot flush">
        <button className="btn" onClick={onClose}>Fechar</button>
        <button
          className="btn primary"
          disabled={!state.rules.some((r) => r.active)}
          onClick={() => {
            const until = addMonths(today, 1);
            void mutate(
              (s) => ({ generated: generateRecurrences(s, until, today, newCtx()) }),
              { action: 'finance.recurrenceGenerate', data: { until } },
              (r) => (r.generated ? r.generated + ' contas geradas até ' + formatDateBR(until) : 'Tudo em dia: nada novo a gerar'),
            );
          }}
        >
          Gerar até o próximo mês
        </button>
      </footer>
    </Modal>
  );
}
