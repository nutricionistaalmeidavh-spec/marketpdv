import type { CategoryId, Product } from './types.ts';

export type SortKey = 'mais-vendidos' | 'nome' | 'menor-preco' | 'maior-preco';

function norm(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export function findByEan(catalog: Product[], ean: string): Product | undefined {
  const code = ean.trim();
  return catalog.find((p) => p.ean === code || p.eans?.includes(code) || p.code?.toLowerCase() === code.toLowerCase());
}

export function filterProducts(
  catalog: Product[],
  opts: { category: CategoryId | 'todos'; query: string; sort: SortKey },
): Product[] {
  const q = norm(opts.query.trim());
  const list = catalog.filter(
    (p) =>
      (opts.category === 'todos' || p.category === opts.category) &&
      (q === '' || norm(`${p.name} ${p.detail}`).includes(q) || p.ean.includes(q) || p.eans?.some(e => e.includes(q)) || p.code?.toLowerCase().includes(q) || p.id === q),
  );
  const cmp: Record<SortKey, (a: Product, b: Product) => number> = {
    'mais-vendidos': (a, b) => a.salesRank - b.salesRank,
    nome: (a, b) => a.name.localeCompare(b.name, 'pt-BR'),
    'menor-preco': (a, b) => a.price - b.price,
    'maior-preco': (a, b) => b.price - a.price,
  };
  return [...list].sort(cmp[opts.sort]);
}
