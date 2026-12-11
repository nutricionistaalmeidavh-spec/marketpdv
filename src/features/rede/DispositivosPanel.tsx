import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Laptop, ShieldCheck, ShieldOff, Smartphone, Wifi } from 'lucide-react';
import { api, command } from '../../api/client.ts';
import '../diferenciais/paineis.css';

interface Device {
  id: string;
  name: string;
  role: 'caixa' | 'movel';
  createdAt: number;
  lastSeenAt: number | null;
  revokedAt: number | null;
}
interface Lan {
  enabled: boolean;
  port: number;
  addresses: string[];
  hasCertificate: boolean;
  certificate: { validTo: string | null; daysLeft: number | null; expired: boolean; expiringSoon: boolean } | null;
}
interface Ticket {
  code: string;
  pin: string;
  expiresAt: number;
  urls: string[];
  lanEnabled: boolean;
}

const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca');

/** Configurações › Dispositivos: liga a rede local, pareia celular/caixa por QR + PIN e revoga. */
export function DispositivosPanel() {
  const [lan, setLan] = useState<Lan | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [ticket, setTicket] = useState<(Ticket & { qr: string }) | null>(null);
  const [name, setName] = useState('Celular do estoque');
  const [role, setRole] = useState<'movel' | 'caixa'>('movel');
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);

  const load = useCallback(async () => {
    try {
      const [l, d] = await Promise.all([api.get<Lan>('/api/lan'), api.get<Device[]>('/api/devices')]);
      setLan(l);
      setDevices(d);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);

  useEffect(() => {
    if (!ticket) return;
    const t = setInterval(() => {
      const s = Math.max(0, Math.round((ticket.expiresAt - Date.now()) / 1000));
      setLeft(s);
      if (!s) setTicket(null);
    }, 500);
    return () => clearInterval(t);
  }, [ticket]);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const pair = () =>
    run(async () => {
      const t = await command<Ticket>('device.pair', { role, name });
      const qr = t.urls[0] ? await QRCode.toDataURL(t.urls[0], { margin: 1, width: 240, errorCorrectionLevel: 'M' }) : '';
      setTicket({ ...t, qr });
      setLeft(Math.max(0, Math.round((t.expiresAt - Date.now()) / 1000)));
      void load();
    });

  const active = devices.filter((d) => !d.revokedAt);

  return (
    <section className="pn">
      <header className="pn-head">
        <h2><Wifi size={18} /> Rede local e dispositivos</h2>
        <p className="muted">Celulares e outros caixas da loja se conectam a este computador pela rede Wi-Fi, com conexão criptografada.</p>
      </header>
      {error && <p className="pn-error">{error}</p>}
      {lan && (
        <div className="pn-card pn-row">
          <div>
            <strong>{lan.enabled ? 'Rede local ligada' : 'Rede local desligada'}</strong>
            <p className="muted">
              {lan.addresses.length ? `Endereço: https://${lan.addresses[0]}:${lan.port}` : 'Computador sem rede local detectada'}
              {lan.certificate && !lan.certificate.expired && ` · certificado válido por ${lan.certificate.daysLeft} dias`}
            </p>
            {lan.certificate?.expiringSoon && <p className="pn-warn">Certificado vence em breve: gere outro e pareie de novo.</p>}
          </div>
          <div className="pn-actions">
            {!lan.hasCertificate || lan.certificate?.expired ? (
              <button className="pn-btn" onClick={() => run(async () => setLan(await command<Lan>('lan.configure', { enabled: true, port: lan.port, generate: true })))}>Gerar certificado e ligar</button>
            ) : (
              <button className={lan.enabled ? 'pn-btn ghost' : 'pn-btn'} onClick={() => run(async () => setLan(await command<Lan>('lan.configure', { enabled: !lan.enabled, port: lan.port })))}>
                {lan.enabled ? 'Desligar' : 'Ligar'}
              </button>
            )}
          </div>
        </div>
      )}
      {lan && <p className="muted">Ligar ou desligar vale a partir do próximo início do MarketPDV.</p>}

      <div className="pn-card pn-pair">
        <div className="pn-form">
          <h3>Parear novo aparelho</h3>
          <label>Nome<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
          <fieldset className="pn-seg">
            <legend>Tipo</legend>
            <button type="button" aria-pressed={role === 'movel'} onClick={() => setRole('movel')}><Smartphone size={16} /> Celular / tablet</button>
            <button type="button" aria-pressed={role === 'caixa'} onClick={() => setRole('caixa')}><Laptop size={16} /> Outro caixa</button>
          </fieldset>
          <button className="pn-btn" onClick={pair} disabled={!name.trim()}>Gerar QR de pareamento</button>
        </div>
        {ticket && (
          <div className="pn-qr" aria-live="polite">
            {ticket.qr ? <img src={ticket.qr} alt="QR de pareamento" width={200} height={200} /> : <p className="pn-warn">Sem endereço de rede local</p>}
            <p>PIN <b className="pn-pin">{ticket.pin.slice(0, 3)} {ticket.pin.slice(3)}</b></p>
            <p className="muted">Leia o QR com a câmera do aparelho e digite o PIN. Expira em {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}.</p>
            {!ticket.lanEnabled && <p className="pn-warn">Ligue a rede local para o aparelho conseguir conectar.</p>}
          </div>
        )}
      </div>

      <div className="pn-card">
        <h3>Aparelhos pareados ({active.length})</h3>
        {devices.length === 0 ? (
          <p className="muted">Nenhum aparelho pareado ainda.</p>
        ) : (
          <table className="pn-table">
            <thead><tr><th>Aparelho</th><th>Tipo</th><th>Último acesso</th><th /></tr></thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.id} className={d.revokedAt ? 'off' : ''}>
                  <td>{d.name}</td>
                  <td>{d.role === 'movel' ? 'Celular / tablet' : 'Caixa'}</td>
                  <td>{d.revokedAt ? `Revogado em ${when(d.revokedAt)}` : when(d.lastSeenAt)}</td>
                  <td className="pn-right">
                    {d.revokedAt ? <ShieldOff size={16} className="muted" aria-label="Revogado" /> : (
                      <button className="pn-btn danger small" onClick={() => run(async () => (await command('device.revoke', { id: d.id }), load()))}>Revogar</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted"><ShieldCheck size={14} /> Revogar desconecta o aparelho na hora. Para usar de novo, pareie outra vez.</p>
      </div>
    </section>
  );
}
