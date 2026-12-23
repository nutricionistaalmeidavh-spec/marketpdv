/**
 * Importação em massa de produtos por CSV (separador ; ou ,) com prévia e erro por linha,
 * e exportação no mesmo formato. Planilhas XLSX: salvar como CSV (UTF-8) antes de importar.
 * Portado de POSPDV server/spreadsheets.js (regras de prévia).
 */
import { parseBRL } from '../../domain/money.ts';
import { RuleError } from '../shared/rules.ts';
import { validateProduct, type CatalogProduct } from './products.ts';

export const CSV_COLUMNS = ['sku', 'codigo', 'eans', 'nome', 'detalhe', 'categoria', 'preco', 'custo', 'unidade', 'estoque_minimo', 'ativo', 'servico', 'garantia_dias'] as const;

/** Parser CSV com aspas (RFC 4180), separador detectado na primeira linha. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const NO = ['0', 'nao', 'não', 'n', 'false', 'inativo'];
export interface ImportLine { line: number; product?: CatalogProduct; error?: string; action?: 'novo' | 'atualizar' }

const qtyMilli = (s: string) => {
  const n = Number(s.replace(',', '.') || '0');
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : NaN;
};

/** Prévia: valida cada linha contra o catálogo atual e contra as linhas anteriores do arquivo. */
export function previewImport(text: string, catalog: readonly CatalogProduct[]): ImportLine[] {
  const rows = parseCsv(text);
  if (!rows.length) return [{ line: 1, error: 'Arquivo vazio' }];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const missing = ['codigo', 'nome', 'categoria', 'preco'].filter((c) => !header.includes(c));
  if (missing.length) return [{ line: 1, error: `Colunas obrigatórias ausentes: ${missing.join(', ')}` }];
  if (rows.length > 5001) return [{ line: 1, error: 'Importe até 5.000 produtos por arquivo' }];
  const col = (r: string[], name: string) => (r[header.indexOf(name)] ?? '').trim();
  let working = [...catalog];
  return rows.slice(1).map((r, i) => {
    const line = i + 2;
    try {
      const code = col(r, 'codigo');
      const existing = working.find((p) => (col(r, 'sku') && p.id === col(r, 'sku')) || p.code === code);
      const price = parseBRL(col(r, 'preco'));
      const cost = col(r, 'custo') ? parseBRL(col(r, 'custo')) : existing?.cost ?? 0;
      if (price === null || cost === null) throw new RuleError('Preço ou custo inválido');
      const min = col(r, 'estoque_minimo') ? qtyMilli(col(r, 'estoque_minimo')) : existing?.minStock ?? 0;
      if (Number.isNaN(min)) throw new RuleError('Estoque mínimo inválido');
      const unit = (col(r, 'unidade') || existing?.unit || 'un').toLowerCase();
      const ativo = col(r, 'ativo').toLowerCase(), servico = col(r, 'servico').toLowerCase(), garantia = col(r, 'garantia_dias');
      if (garantia && !/^\d{1,4}$/.test(garantia)) throw new RuleError('Garantia inválida: informe os dias');
      const product = validateProduct(
        {
          id: col(r, 'sku') || existing?.id || `p-${code}`,
          code,
          eans: col(r, 'eans') ? col(r, 'eans').split(/[|\s]+/).filter(Boolean) : existing?.eans ?? [],
          name: col(r, 'nome'),
          detail: col(r, 'detalhe'),
          category: col(r, 'categoria'),
          price,
          cost,
          unit: unit as CatalogProduct['unit'],
          minStock: min,
          active: ativo ? !NO.includes(ativo) : existing?.active ?? true,
          parentId: existing?.parentId ?? null,
          tracksLots: existing?.tracksLots ?? false,
          service: servico ? !NO.includes(servico) : existing?.service ?? false,
          warrantyDays: garantia ? Number(garantia) : existing?.warrantyDays ?? 0,
        },
        working,
      );
      working = working.some((p) => p.id === product.id) ? working.map((p) => (p.id === product.id ? product : p)) : [...working, product];
      return { line, product, action: existing ? 'atualizar' : 'novo' };
    } catch (e) {
      return { line, error: (e as Error).message };
    }
  });
}

/** Aplica só se não houver erro (tudo ou nada). */
export function applyImport(preview: readonly ImportLine[], catalog: readonly CatalogProduct[]): CatalogProduct[] {
  const bad = preview.filter((l) => l.error);
  if (bad.length) throw new RuleError(`Corrija ${bad.length} linha(s) antes de importar`);
  let out = [...catalog];
  for (const l of preview) {
    const p = l.product!;
    out = out.some((o) => o.id === p.id) ? out.map((o) => (o.id === p.id ? p : o)) : [...out, p];
  }
  return out;
}

const esc = (v: string) => (/[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const money = (c: number) => (c / 100).toFixed(2).replace('.', ',');

export function exportCsv(catalog: readonly CatalogProduct[]): string {
  const lines = catalog.map((p) =>
    [p.id, p.code, p.eans.join('|'), p.name, p.detail, p.category, money(p.price), money(p.cost), p.unit,
      String(p.minStock / 1000).replace('.', ','), p.active ? '1' : '0', p.service ? '1' : '0', String(p.warrantyDays ?? 0)].map(esc).join(';'),
  );
  return [CSV_COLUMNS.join(';'), ...lines].join('\r\n') + '\r\n';
}
