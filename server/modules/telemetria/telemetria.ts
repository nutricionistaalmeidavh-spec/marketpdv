// Telemetria opt-in. Desligada por padrão; quando ligada, envia só dados técnicos da instalação.
// Nunca inclui vendas, valores, produtos, clientes, operadores ou caminhos de arquivo.
export interface TelemetrySettings {
  enabled: boolean;
}

export interface TelemetryEvent {
  installationId: string;
  version: string;
  os: string;
  event: 'abertura' | 'erro' | 'atualizacao';
  /** Código curto do erro (ex.: "SQLITE_BUSY"), nunca a mensagem. */
  code?: string;
  at: string;
}

const ALLOWED = new Set(['installationId', 'version', 'os', 'event', 'code', 'at']);

/** Monta o evento só com campos permitidos; devolve null quando a telemetria está desligada. */
export function buildEvent(settings: TelemetrySettings, input: Record<string, unknown>): TelemetryEvent | null {
  if (settings.enabled !== true) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    if (!ALLOWED.has(k) || typeof v !== 'string') continue;
    out[k] = k === 'code' ? v.replace(/[^A-Z0-9_]/gi, '').slice(0, 40) : v.slice(0, 80);
  }
  if (!out.installationId || !out.version || !out.event) return null;
  if (!['abertura', 'erro', 'atualizacao'].includes(out.event)) return null;
  return out as unknown as TelemetryEvent;
}
