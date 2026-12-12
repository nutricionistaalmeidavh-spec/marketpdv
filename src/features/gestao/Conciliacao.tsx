import { useRef, useState } from 'react';
import { Landmark, Upload } from 'lucide-react';
import { formatBRL, parseBRL } from '../../domain/money.ts';
import { formatDateBR } from '../financeiro/datas.ts';
import { bankBalance, ignoreEntry, importOfx, reconcile, saveBank, suggestMatches, type BankState } from '../financeiro/ofx.ts';
import type { Mutate } from './Contas.tsx';
import { newCtx } from './store.ts';
import { Empty, Section } from './ui.tsx';

export function Conciliacao({ state, mutate }: { state: BankState; mutate: Mutate }) {
  const [bankId, setBankId] = useState(state.banks[0]?.id ?? '');
  const fileRef = useRef<HTMLInputElement>(null);
  const bank = state.banks.find((b) => b.id === bankId) ?? state.banks[0];

  if (!bank) return <NovoBanco mutate={mutate} onCreated={setBankId} />;

  const entries = state.bankEntries.filter((e) => e.bankId === bank.id).sort((a, b) => b.date.localeCompare(a.date));
  const pending = entries.filter((e) => e.status === 'pendente');
  const done = entries.filter((e) => e.status !== 'pendente');

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 2_000_000) return void mutate(() => { throw new Error('Arquivo maior que 2 MB'); }, { action: 'finance.ofxImport', data: null });
    const buf = await file.arrayBuffer();
    // Bancos brasileiros ainda exportam OFX 1.x em Windows-1252; UTF-8 quando o arquivo declara.
    const head = new TextDecoder('latin1').decode(buf.slice(0, 400));
    const raw = new TextDecoder(/CHARSET:\s*(UTF-?8)|encoding="utf-8"/i.test(head) ? 'utf-8' : 'windows-1252').decode(buf);
    const data = { bankId: bank.id, raw };
    await mutate(
      (s) => importOfx(s, data, newCtx()),
      { action: 'finance.ofxImport', data },
      (r) => r.imported + ' lançamentos importados' + (r.skipped ? ', ' + r.skipped + ' já existiam' : ''),
    );
    if (fileRef.current) fileRef.current.value = '';
  }

  return (
    <div className="g-grid conc">
      <div className="kpis">
        <div className="kpi">
          <span className="kpi-label">{bank.name}</span>
          <strong className="kpi-value">{formatBRL(bankBalance(state, bank.id))}</strong>
          <span className="kpi-hint">Saldo inicial {formatBRL(bank.opening)} + extrato importado</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">A conciliar</span>
          <strong className={'kpi-value' + (pending.length ? ' bad' : '')}>{pending.length}</strong>
          <span className="kpi-hint">{formatBRL(pending.reduce((n, e) => n + e.amount, 0))} em movimentos</span>
        </div>
        <div className="kpi kpi-action">
          <input ref={fileRef} type="file" accept=".ofx,.OFX,application/x-ofx" hidden onChange={(e) => onFile(e.target.files?.[0])} aria-label="Arquivo OFX" />
          <button className="btn primary" onClick={() => fileRef.current?.click()}><Upload size={15} />Importar extrato OFX</button>
          <span className="kpi-hint">Reimportar o mesmo extrato não duplica lançamentos.</span>
        </div>
      </div>

      <Section title="Lançamentos a conciliar" className="span-3">
        {pending.length === 0 ? (
          <Empty>
            {entries.length ? 'Tudo conciliado.' : 'Baixe o extrato em OFX no internet banking (menu Extrato > Exportar > OFX/Money) e importe aqui. Cada entrada ou saída é ligada a uma conta a receber ou a pagar.'}
          </Empty>
        ) : (
          <table className="table">
            <thead><tr><th>Data</th><th>Descrição</th><th className="num">Valor</th><th>Conta correspondente</th><th /></tr></thead>
            <tbody>{pending.map((e) => <Pendente key={e.id} state={state} entryId={e.id} mutate={mutate} />)}</tbody>
          </table>
        )}
      </Section>

      {done.length > 0 && (
        <Section title="Conciliados e ignorados" className="span-3">
          <table className="table">
            <thead><tr><th>Data</th><th>Descrição</th><th className="num">Valor</th><th>Situação</th></tr></thead>
            <tbody>
              {done.slice(0, 50).map((e) => (
                <tr key={e.id}>
                  <td>{formatDateBR(e.date)}</td>
                  <td>{e.description}</td>
                  <td className={'num ' + (e.amount < 0 ? 'neg' : 'pos')}>{formatBRL(e.amount)}</td>
                  <td>{e.status === 'conciliado' ? <span className="tag green">{state.accounts.find((a) => a.id === e.accountId)?.name ?? e.note ?? 'Conciliado'}</span> : <span className="tag">{e.note}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
    </div>
  );
}

function Pendente({ state, entryId, mutate }: { state: BankState; entryId: string; mutate: Mutate }) {
  const e = state.bankEntries.find((x) => x.id === entryId)!;
  const options = suggestMatches(state, entryId);
  const [choice, setChoice] = useState(options[0]?.exact ? options[0].account.id : '');
  const [ignoring, setIgnoring] = useState(false);
  const [note, setNote] = useState(e.amount < 0 ? 'Tarifa bancária' : 'Transferência entre contas');
  return (
    <tr>
      <td>{formatDateBR(e.date)}</td>
      <td>{e.description || '—'}</td>
      <td className={'num ' + (e.amount < 0 ? 'neg' : 'pos')}>{formatBRL(e.amount)}</td>
      <td>
        <select className="sel" value={choice} onChange={(ev) => setChoice(ev.target.value)} aria-label="Conta correspondente">
          <option value="">{options.length ? 'Escolha a conta…' : 'Nenhuma conta compatível em aberto'}</option>
          {options.map((o) => (
            <option key={o.account.id} value={o.account.id}>
              {(o.exact ? '✓ ' : '') + o.account.name + (o.account.party ? ' · ' + o.account.party : '') + ' · vence ' + formatDateBR(o.account.due)}
            </option>
          ))}
        </select>
      </td>
      <td className="row-actions">
        <button className="btn small primary" disabled={!choice} onClick={() => mutate((s) => reconcile(s, { entryId, accountId: choice }, newCtx()), { action: 'finance.reconcile', data: { entryId, accountId: choice } }, 'Conciliado')}>Conciliar</button>
        {ignoring ? (
          <form
            className="ignore-form"
            onSubmit={(ev) => {
              ev.preventDefault();
              void mutate((s) => ignoreEntry(s, { entryId, note }), { action: 'finance.ignoreEntry', data: { entryId, note } }, 'Lançamento marcado como sem conta');
            }}
          >
            <input autoFocus aria-label="Motivo" value={note} onChange={(ev) => setNote(ev.target.value)} maxLength={250} />
            <button className="btn small" disabled={!note.trim()}>OK</button>
          </form>
        ) : (
          <button className="btn small" onClick={() => setIgnoring(true)} title="Tarifa, transferência entre contas…">Sem conta</button>
        )}
      </td>
    </tr>
  );
}

function NovoBanco({ mutate, onCreated }: { mutate: Mutate; onCreated: (id: string) => void }) {
  const [name, setName] = useState('Conta corrente');
  const [opening, setOpening] = useState('');
  const cents = parseBRL(opening);
  return (
    <Empty>
      <Landmark size={28} />
      <br />
      Cadastre a conta bancária da loja para importar extratos e acompanhar o saldo real.
      <form
        className="form inline-form center"
        onSubmit={async (e) => {
          e.preventDefault();
          const id = crypto.randomUUID();
          if (cents == null) return;
          const data = { id, name, opening: cents };
          if (await mutate((s) => saveBank(s, data), { action: 'finance.bankSave', data }, 'Conta bancária cadastrada')) onCreated(id);
        }}
      >
        <label className="f">Nome<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></label>
        <label className="f">Saldo inicial (R$)<input inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} placeholder="0,00" /></label>
        <button className="btn primary" disabled={cents == null || !name.trim()}>Cadastrar</button>
      </form>
    </Empty>
  );
}
