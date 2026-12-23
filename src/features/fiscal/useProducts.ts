import { useEffect, useState } from 'react';
import { api } from '../../api/client.ts';
import type { CatalogProduct } from '../catalog/products.ts';
/** Catálogo ativo, em ordem alfabética. */
export function useProducts(): CatalogProduct[] | null {
  const [list, setList] = useState<CatalogProduct[] | null>(null);
  useEffect(() => { let on = true; api.get<{ products: CatalogProduct[] }>('/api/products').then((r) => { if (on) setList(r.products.filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))); }, () => { if (on) setList([]); }); return () => { on = false; }; }, []);
  return list;
}
