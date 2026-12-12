/**
 * Promoções: preço por quantidade ("3 por R$ 10"), kits (combinação de produtos por um preço),
 * preço por kg a partir de um peso, com dias e horários. Escolhe a combinação mais barata para
 * o cliente sem usar o mesmo item em duas regras. Portado de POSPDV src/promotions.js.
 */
import { allocateCents, check, isInt, sum } from '../shared/rules.ts';

export type PromoKind = 'quantidade' | 'kit' | 'peso';

export interface PromoRule {
  id: string;
  name: string;
  active: boolean;
  kind: PromoKind;
  /** quantidade/kit: preço do conjunto; peso: preço por kg promocional. */
  price: number;
  /** quantidade: 1 item com qty (un); kit: 2–10 itens; peso: 1 item com qty mínima em milésimos. */
  items: { sku: string; qty: number }[];
  priority?: number;
  /** Dias 0 (domingo) a 6; horário HH:MM, fim exclusivo; aceita virar a meia-noite. */
  schedule?: { days: number[]; start: string; end: string };
  /** Vigência por data (inclusive), opcional. */
  from?: string;
  until?: string;
}

export interface PromoProduct { id: string; unit: 'un' | 'kg'; active: boolean }

function clock(now: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(now));
  const get = (k: string) => parts.find((p) => p.type === k)?.value ?? '';
  return {
    day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
    time: `${get('hour')}:${get('minute')}`,
    date: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

export function activePromotions(rules: readonly PromoRule[], now: number, timeZone = 'America/Sao_Paulo'): PromoRule[] {
  const { day, time, date } = clock(now, timeZone);
  return rules.filter((r) => {
    if (!r.active) return false;
    if (r.from && date < r.from) return false;
    if (r.until && date > r.until) return false;
    if (!r.schedule) return true;
    const { days, start, end } = r.schedule;
    return start < end
      ? days.includes(day) && time >= start && time < end
      : (days.includes(day) && time >= start) || (days.includes((day + 6) % 7) && time < end);
  });
}

export function validatePromotion(r: PromoRule, products: readonly PromoProduct[]): PromoRule {
  check(/^[a-zA-Z0-9_-]{1,64}$/.test(r.id) && typeof r.name === 'string' && r.name.trim() && r.name.length <= 120, 'Promoção inválida');
  check(['quantidade', 'kit', 'peso'].includes(r.kind) && isInt(r.price, 1), 'Tipo ou preço da promoção inválido');
  check(
    Array.isArray(r.items) &&
      (r.kind === 'kit' ? r.items.length >= 2 && r.items.length <= 10 : r.items.length === 1) &&
      new Set(r.items.map((i) => i.sku)).size === r.items.length,
    'Informe os produtos da promoção sem repetir',
  );
  for (const i of r.items) {
    const p = products.find((x) => x.id === i.sku);
    check(p && (!r.active || p.active), 'Produto da promoção não encontrado ou inativo');
    if (r.kind === 'peso') check(p.unit === 'kg' && isInt(i.qty, 1, 1_000_000), 'Promoção por peso exige produto por kg e peso mínimo');
    else check(p.unit === 'un' && isInt(i.qty, r.kind === 'quantidade' ? 2 : 1, 1000), 'Quantidade incompatível com a promoção');
  }
  check(r.priority == null || isInt(r.priority, 0, 100), 'Prioridade inválida');
  if (r.schedule) {
    const { days, start, end } = r.schedule;
    const hhmm = (v: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
    check(
      Array.isArray(days) && days.length > 0 && new Set(days).size === days.length && days.every((d) => isInt(d, 0, 6)) && hhmm(start) && hhmm(end) && start !== end,
      'Horário promocional inválido',
    );
  }
  check(!r.from || !r.until || r.from <= r.until, 'Vigência inválida');
  return { ...r, name: r.name.trim() };
}

/** Linha do carrinho para cálculo: unidades inteiras (un) ou milésimos (kg). */
export interface PromoLine { sku: string; unit: 'un' | 'kg'; qty: number; price: number }

export interface AppliedPromo { id: string; name: string; count: number; discount: number }

function skuCosts(qty: number, price: number, rules: PromoRule[]) {
  const cost = [0];
  const choices: (PromoRule | null)[] = [null];
  for (let q = 1; q <= qty; q++) {
    let best = cost[q - 1] + price;
    let choice: PromoRule | null = null;
    for (const r of rules) {
      const size = r.items[0].qty;
      if (size <= q && cost[q - size] + r.price < best) {
        best = cost[q - size] + r.price;
        choice = r;
      }
    }
    cost.push(best);
    choices.push(choice);
  }
  return { cost, choices };
}

interface Group { sku: string; qty: number; price: number; indices: number[]; costs: number[]; choices: (PromoRule | null)[] }

/**
 * Desconto por linha (centavos) e regras aplicadas.
 * Linhas "un" com qty em unidades inteiras; linhas "kg" com qty em milésimos.
 */
export function promotionDiscounts(lines: readonly PromoLine[], rules: readonly PromoRule[]): { discounts: number[]; applied: AppliedPromo[] } {
  const discounts = lines.map(() => 0);
  const applied: AppliedPromo[] = [];
  const record = (rule: PromoRule, count: number, discount: number) => {
    if (!discount) return;
    const old = applied.find((v) => v.id === rule.id);
    if (old) { old.count += count; old.discount += discount; } else applied.push({ id: rule.id, name: rule.name, count, discount });
  };
  const active = rules
    .filter((r) => r.active)
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.id.localeCompare(b.id));

  // Agrupa unidades por SKU.
  const map = new Map<string, Group & { bad?: boolean }>();
  lines.forEach((l, i) => {
    if (l.unit !== 'un' || !isInt(l.qty, 1, 1000) || !isInt(l.price)) return;
    const g = map.get(l.sku) ?? { sku: l.sku, qty: 0, price: l.price, indices: [], costs: [], choices: [] };
    if (g.price !== l.price) g.bad = true;
    g.qty += l.qty;
    g.indices.push(i);
    map.set(l.sku, g);
  });
  const groups = [...map.values()].filter((g) => !g.bad && g.qty <= 10_000);
  for (const g of groups) {
    const r = skuCosts(g.qty, g.price, active.filter((x) => x.kind === 'quantidade' && x.items[0].sku === g.sku));
    g.costs = r.cost;
    g.choices = r.choices;
  }
  const best = groups.map((g) => g.qty * g.price - g.costs[g.qty]);
  const remainingQty = groups.map((g) => g.qty);

  const kits = active
    .filter((r) => r.kind === 'kit')
    .map((rule) => ({ rule, req: rule.items.map((x) => ({ ...x, index: groups.findIndex((g) => g.sku === x.sku) })) }))
    .filter((k) => k.req.every((r) => r.index >= 0 && groups[r.index].qty >= r.qty))
    .map((k) => ({ ...k, gross: k.req.map((r) => r.qty * groups[r.index].price) }))
    .filter((k) => sum(k.gross) > k.rule.price);

  // Kits que compartilham produtos são resolvidos juntos (busca exata com memo).
  const pending = [...kits];
  while (pending.length) {
    const component = [pending.shift()!];
    const indices = new Set(component[0].req.map((r) => r.index));
    for (let changed = true; changed; ) {
      changed = false;
      for (let i = pending.length - 1; i >= 0; i--) {
        if (!pending[i].req.some((r) => indices.has(r.index))) continue;
        const kit = pending.splice(i, 1)[0];
        component.push(kit);
        kit.req.forEach((r) => indices.add(r.index));
        changed = true;
      }
    }
    const ids = [...indices].sort((a, b) => a - b);
    const local = component.map((k) => ({ ...k, req: k.req.map((r) => ({ ...r, local: ids.indexOf(r.index) })) }));
    const initial = ids.map((i) => groups[i].qty);
    const memo = new Map<string, { cost: number; copies: number[] }>();
    let work = 0;
    const solve = (k: number, left: number[]): { cost: number; copies: number[] } => {
      if (k === local.length) return { cost: sum(left.map((q, i) => groups[ids[i]].costs[q])), copies: [] };
      const key = k + ':' + left.join(',');
      const prior = memo.get(key);
      if (prior) return prior;
      const kit = local[k];
      const max = Math.min(...kit.req.map((r) => Math.floor(left[r.local] / r.qty)));
      let answer: { cost: number; copies: number[] } | undefined;
      for (let count = max; count >= 0; count--) {
        check(++work <= 200_000, 'Combinação promocional excede o limite de cálculo; revise as regras.');
        const rest = left.slice();
        kit.req.forEach((r) => (rest[r.local] -= r.qty * count));
        const next = solve(k + 1, rest);
        const cost = kit.rule.price * count + next.cost;
        if (!answer || cost < answer.cost) answer = { cost, copies: [count, ...next.copies] };
      }
      memo.set(key, answer!);
      return answer!;
    };
    const result = solve(0, initial);
    const rest = initial.slice();
    ids.forEach((i) => (best[i] = 0));
    local.forEach((kit, k) => {
      const count = result.copies[k];
      if (!count) return;
      const consumed = kit.gross.map((v) => v * count);
      const saving = sum(consumed) - kit.rule.price * count;
      record(kit.rule, count, saving);
      const shares = allocateCents(consumed, saving);
      kit.req.forEach((r, i) => {
        rest[r.local] -= r.qty * count;
        best[r.index] += shares[i];
      });
    });
    ids.forEach((index, i) => {
      const g = groups[index];
      best[index] += rest[i] * g.price - g.costs[rest[i]];
      remainingQty[index] = rest[i];
    });
  }

  groups.forEach((g, gi) => {
    let q = remainingQty[gi];
    while (q > 0) {
      const rule = g.choices[q];
      if (!rule) { q--; continue; }
      const n = rule.items[0].qty;
      record(rule, 1, n * g.price - rule.price);
      q -= n;
    }
    const shares = allocateCents(g.indices.map((k) => lines[k].qty * lines[k].price), best[gi]);
    g.indices.forEach((k, j) => (discounts[k] = shares[j]));
  });

  // Peso: preço/kg promocional quando o total do SKU atinge o peso mínimo.
  const weights = new Map<string, number[]>();
  lines.forEach((l, i) => {
    if (l.unit === 'kg' && isInt(l.qty, 1)) weights.set(l.sku, [...(weights.get(l.sku) ?? []), i]);
  });
  for (const [sku, idx] of weights) {
    const qty = sum(idx.map((i) => lines[i].qty));
    const base = sum(idx.map((i) => Math.round((lines[i].qty * lines[i].price) / 1000)));
    let saving = 0;
    let chosen: PromoRule | null = null;
    for (const r of active.filter((x) => x.kind === 'peso' && x.items[0].sku === sku)) {
      if (qty < r.items[0].qty) continue;
      const d = Math.max(0, base - Math.round((qty * r.price) / 1000));
      if (d > saving) { saving = d; chosen = r; }
    }
    if (chosen && saving) {
      record(chosen, 1, saving);
      const shares = allocateCents(idx.map((i) => Math.round((lines[i].qty * lines[i].price) / 1000)), saving);
      idx.forEach((k, i) => (discounts[k] = shares[i]));
    }
  }
  return { discounts, applied };
}
