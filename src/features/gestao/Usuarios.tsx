// Quem entra no sistema e o que cada um pode fazer.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api/client.ts';
import { useSession } from '../../auth/AuthGate.tsx';
import { Modal } from '../../components/Modal.tsx';
import { useCommand } from '../shared/useCommand.ts';
import { Section } from './ui.tsx';

interface User { id: string; username: string; name: string; role: 'admin' | 'manager' | 'cashier'; active: boolean; permissions: string[] | null }
type Preset = 'admin' | 'manager' | 'cashier' | 'stock' | 'custom';
const PRESET: Record<Exclude<Preset, 'custom'>, { label: string; hint: string; role: User['role']; permissions: string[] | null }> = {
  cashier: { label: 'Caixa', hint: 'Vende, abre e fecha o caixa, faz OS e entrega peças.', role: 'cashier', permissions: null },
  stock: { label: 'Estoquista', hint: 'Só separa, entrega e recebe peças das OS. Não vê preços nem financeiro.', role: 'cashier', permissions: ['picking'] },
  manager: { label: 'Gerente', hint: 'Tudo da operação, financeiro e relatórios.', role: 'manager', permissions: null },
  admin: { label: 'Administrador', hint: 'Tudo, inclusive pessoas, configurações e backup.', role: 'admin', permissions: null },
};
const presetOf = (u: User): Preset => (Object.keys(PRESET) as (keyof typeof PRESET)[]).find((k) => PRESET[k].role === u.role && JSON.stringify(PRESET[k].permissions) === JSON.stringify(u.role === 'admin' ? null : u.permissions)) ?? 'custom';

export function Usuarios() {
  const me = useSession().user?.id, cmd = useCommand(), [users, setUsers] = useState<User[]>([]), [edit, setEdit] = useState<User | 'new' | null>(null), [error, setError] = useState('');
  const load = useCallback(() => api.get<{ users: User[] }>('/api/users').then((r) => { setUsers(r.users); setError(''); }).catch((e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const [preset, setPreset] = useState<Preset>('cashier');
  const open = (u: User | 'new') => { cmd.setError(''); setPreset(u === 'new' ? 'cashier' : presetOf(u)); setEdit(u); };
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget), s = (k: string) => String(d.get(k) ?? '').trim(), password = String(d.get('password') ?? '');
    let id = edit === 'new' ? null : edit!.id;
    const p = preset === 'custom' ? null : PRESET[preset];
    if (!id) { const r = await cmd.run<User>('user.create', { name: s('name'), username: s('username'), password, role: p!.role }); if (!r) return; id = r.id; }
    else if (!(await cmd.run('user.update', { id, name: s('name'), role: p?.role ?? (edit as User).role }))) return;
    if (p && p.role !== 'admin' && !(await cmd.run('user.permissions', { id, permissions: p.permissions }))) return void load();
    if (edit !== 'new' && password && !(await cmd.run('user.password', { id, password }))) return void load();
    setEdit(null); void load();
  };
  return <Section title="Pessoas com acesso" actions={<button className="btn primary" onClick={() => open('new')}>Nova pessoa</button>}>
    {error && <p className="os-error" role="alert">{error}</p>}
    <div className="op-table"><table><thead><tr><th>Nome</th><th>Login</th><th>Acesso</th><th>Situação</th><th /></tr></thead><tbody>{users.map((u) => { const p = presetOf(u); return <tr key={u.id}><td>{u.name}</td><td>{u.username}</td><td>{p === 'custom' ? 'Personalizado' : PRESET[p].label}</td><td>{u.active ? 'Ativo' : 'Sem acesso'}</td>
      <td className="g-actions"><button className="btn" onClick={() => open(u)}>Editar</button>{u.id !== me && <button className="btn" disabled={cmd.busy} onClick={() => void cmd.run(u.active ? 'user.disable' : 'user.enable', { id: u.id }).then(load)}>{u.active ? 'Tirar acesso' : 'Devolver acesso'}</button>}</td></tr>; })}</tbody></table></div>
    {!edit && cmd.error && <p className="os-error" role="alert">{cmd.error}</p>}
    {edit && <Modal title={edit === 'new' ? 'Nova pessoa' : `Editar ${edit.name}`} width={560} onClose={() => { if (!cmd.busy) setEdit(null); }}><form className="os-form" onSubmit={(e) => void save(e)}>
      <label className="wide">Nome<input name="name" required maxLength={120} defaultValue={edit === 'new' ? '' : edit.name} data-autofocus /></label>
      {edit === 'new' && <label className="wide">Login<input name="username" required minLength={3} maxLength={40} pattern="[a-z0-9._\-]+" title="Letras minúsculas, números, ponto ou hífen" autoComplete="off" /></label>}
      <label className="wide">Acesso<select value={preset} onChange={(e) => setPreset(e.target.value as Preset)}>{(Object.keys(PRESET) as (keyof typeof PRESET)[]).map((k) => <option key={k} value={k}>{PRESET[k].label}</option>)}{edit !== 'new' && presetOf(edit) === 'custom' && <option value="custom">Personalizado (manter)</option>}</select>{preset !== 'custom' && <small className="muted">{PRESET[preset].hint}</small>}</label>
      <label className="wide">{edit === 'new' ? 'Senha' : 'Nova senha (vazio mantém a atual)'}<input name="password" type="password" minLength={12} required={edit === 'new'} autoComplete="new-password" /><small className="muted">Mínimo de 12 caracteres.</small></label>
      {cmd.error && <p className="wide os-error" role="alert">{cmd.error}</p>}
      <div className="wide g-actions"><button type="button" className="btn" onClick={() => setEdit(null)}>Voltar</button><button className="btn primary" disabled={cmd.busy}>Salvar</button></div>
    </form></Modal>}
  </Section>;
}
