/**
 * Cadastro de produtos do mercado: código interno, vários EANs, categoria, preço, custo,
 * unidade (un/kg), estoque mínimo, ativo e variantes (tamanho, sabor) com SKU próprio.
 * Quantidades em milésimos (1 un = 1000; 1 kg = 1000 g). Portado de POSPDV src/catalogo.js e server/domain.js.
 */
import { check, isInt, isText } from '../shared/rules.ts';
import { decodeScaleLabel, isScaleLabel, isValidGtin, type ScaleLabelMode } from './barcode.ts';

export type SaleUnit = 'un' | 'kg';

export interface CatalogProduct {
  /** SKU interno; variantes têm SKU próprio. */
  id: string;
  /** Código interno curto (também é o PLU da balança para itens por kg). */
  code: string;
  eans: string[];
  name: string;
  /** Embalagem/volume ou nome da variante (ex.: "2 L", "Morango"). */
  detail: string;
  category: string;
  price: number;
  cost: number;
  unit: SaleUnit;
  /** Estoque mínimo em milésimos; 0 desliga o alerta. */
  minStock: number;
  active: boolean;
  /** Produto pai, quando é variante. */
  parentId?: string | null;
  /** Rastreia lotes e validade (FEFO). */
  tracksLots?: boolean;
  /** Mão de obra: vende como item, mas não tem estoque. */
  service?: boolean;
  /** Garantia em dias, contada da conclusão da OS. */
  warrantyDays?: number;
}

export function validateProduct(p: CatalogProduct, catalog: readonly CatalogProduct[]): CatalogProduct {
  check(isText(p.id, 64) && /^[A-Za-z0-9_.-]+$/.test(p.id), 'SKU inválido');
  check(/^[A-Za-z0-9]{1,14}$/.test(p.code), 'Código interno: 1 a 14 letras ou números');
  check(isText(p.name, 120), 'Nome obrigatório (até 120 caracteres)');
  check(typeof p.detail === 'string' && p.detail.length <= 60, 'Detalhe muito longo');
  check(isText(p.category, 40), 'Categoria obrigatória');
  check(isInt(p.price, 0) && isInt(p.cost, 0), 'Preço ou custo inválido');
  check(p.unit === 'un' || p.unit === 'kg', 'Unidade deve ser un ou kg');
  check(isInt(p.minStock, 0), 'Estoque mínimo inválido');
  check(Array.isArray(p.eans) && p.eans.length <= 10 && new Set(p.eans).size === p.eans.length, 'EANs repetidos');
  for (const e of p.eans) check(isValidGtin(e), `EAN ${e} inválido (dígito verificador)`);
  if (p.unit === 'kg') check(/^\d{1,5}$/.test(p.code), 'Produto por kg precisa de código numérico de até 5 dígitos (PLU da balança)');
  check(!p.service || (p.unit === 'un' && !p.tracksLots && !p.parentId), 'Serviço usa unidade "un", sem lote e sem produto pai');
  check(isInt(p.warrantyDays ?? 0, 0, 3650), 'Garantia deve ficar entre 0 e 3650 dias');
  const others = catalog.filter((o) => o.id !== p.id);
  check(!others.some((o) => o.code.toLowerCase() === p.code.toLowerCase()), `Código ${p.code} já usado`);
  for (const e of p.eans) {
    const dup = others.find((o) => o.eans.includes(e));
    check(!dup, `EAN ${e} já pertence a ${dup?.name}`);
  }
  if (p.parentId) {
    const parent = others.find((o) => o.id === p.parentId);
    check(parent && !parent.parentId, 'Produto pai inválido para a variante');
  }
  return { ...p, name: p.name.trim(), detail: p.detail.trim(), category: p.category.trim(), parentId: p.parentId ?? null, service: p.service === true, warrantyDays: p.warrantyDays ?? 0, minStock: p.service ? 0 : p.minStock };
}

export function upsertProduct(catalog: readonly CatalogProduct[], p: CatalogProduct): CatalogProduct[] {
  const v = validateProduct(p, catalog);
  return catalog.some((o) => o.id === v.id) ? catalog.map((o) => (o.id === v.id ? v : o)) : [...catalog, v];
}

export function variantsOf(catalog: readonly CatalogProduct[], parentId: string) {
  return catalog.filter((p) => p.parentId === parentId);
}

export interface ScanHit { product: CatalogProduct; qty: number; label?: string }

/**
 * Resolve um código bipado: EAN cadastrado, código interno ou etiqueta de balança.
 * Retorna quantidade em milésimos (1000 para unidade).
 */
export function resolveScan(catalog: readonly CatalogProduct[], raw: string, scaleMode: ScaleLabelMode = 'weight'): ScanHit | null {
  const code = raw.trim();
  if (!code) return null;
  const active = catalog.filter((p) => p.active);
  const byEan = active.find((p) => p.eans.includes(code));
  if (byEan) return { product: byEan, qty: 1000 };
  if (isScaleLabel(code)) {
    const v = decodeScaleLabel(code, scaleMode);
    const p = active.find((x) => x.unit === 'kg' && Number(x.code) === Number(v.plu));
    check(p, 'Produto da etiqueta não encontrado');
    if (v.grams) return { product: p, qty: v.grams, label: code };
    check(p.price > 0, 'Preço por kg inválido');
    return { product: p, qty: Math.round(((v.cents as number) * 1000) / p.price), label: code };
  }
  const byCode = active.find((p) => p.code.toLowerCase() === code.toLowerCase());
  return byCode ? { product: byCode, qty: 1000 } : null;
}

/** Valor da linha: preço × quantidade em milésimos, arredondado ao centavo. */
export const lineTotal = (price: number, qtyMilli: number) => Math.round((price * qtyMilli) / 1000);

export const formatQty = (qtyMilli: number, unit: SaleUnit) =>
  unit === 'kg'
    ? (qtyMilli / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' kg'
    : String(qtyMilli / 1000);
