import type { CategoryId, Product } from '../domain/types.ts';
import { SERVICOS_CATEGORIES, SERVICOS_PRODUCTS } from './catalog-servicos.ts';

/** Catálogo de demonstração com marcas e códigos fictícios. */
const MERCADO_CATEGORIES: { id: CategoryId; label: string }[] = [
  { id: 'mercearia', label: 'Mercearia' },
  { id: 'bebidas', label: 'Bebidas' },
  { id: 'higiene', label: 'Higiene e Beleza' },
  { id: 'limpeza', label: 'Limpeza' },
  { id: 'frios', label: 'Frios e Laticínios' },
  { id: 'padaria', label: 'Padaria' },
  { id: 'hortifruti', label: 'Hortifrúti' },
  { id: 'congelados', label: 'Congelados' },
  { id: 'pet', label: 'Pet Shop' },
];

const MERCADO_PRODUCTS: Product[] = [
  { id: 'p01', ean: '7891000243218', name: 'Refrigerante Cola', detail: '2 L', category: 'bebidas', price: 899, salesRank: 1 },
  { id: 'p02', ean: '7898080640018', name: 'Leite Integral Serrano', detail: '1 L', category: 'frios', price: 479, salesRank: 2 },
  { id: 'p03', ean: '7898505180014', name: 'Arroz Branco Tipo 1', detail: '5 kg', category: 'mercearia', price: 2790, salesRank: 3 },
  { id: 'p04', ean: '7896006711128', name: 'Feijão Carioca Bom Grão', detail: '1 kg', category: 'mercearia', price: 799, salesRank: 4 },
  { id: 'p05', ean: '7891107101621', name: 'Óleo de Soja Dourado', detail: '900 ml', category: 'mercearia', price: 698, salesRank: 5 },
  { id: 'p06', ean: '7896002301234', name: 'Pão de Forma Tradicional', detail: '500 g', category: 'padaria', price: 849, salesRank: 6 },
  { id: 'p07', ean: '7896034610012', name: 'Queijo Muçarela Fatiado', detail: '200 g', category: 'frios', price: 1290, salesRank: 7 },
  { id: 'p08', ean: '7896034620011', name: 'Presunto Fatiado', detail: '200 g', category: 'frios', price: 1190, salesRank: 8 },
  { id: 'p09', ean: '7898215151005', name: 'Ovos Brancos Bandeja', detail: 'c/ 12 un.', category: 'hortifruti', price: 1249, salesRank: 9 },
  { id: 'p10', ean: '7896098900017', name: 'Detergente Neutro Brilho', detail: '500 ml', category: 'limpeza', price: 299, salesRank: 10 },
  { id: 'p11', ean: '7896104990018', name: 'Papel Higiênico Folha Dupla', detail: 'c/ 12 rolos', category: 'higiene', price: 1990, salesRank: 11 },
  { id: 'p12', ean: '7891150040016', name: 'Sabão em Pó Limpeza Total', detail: '1,6 kg', category: 'limpeza', price: 1890, salesRank: 12 },
  { id: 'p13', ean: '7894900011517', name: 'Água Mineral sem Gás', detail: '1,5 L', category: 'bebidas', price: 349, salesRank: 13 },
  { id: 'p14', ean: '7891000100103', name: 'Café Torrado e Moído', detail: '500 g', category: 'mercearia', price: 1899, salesRank: 14 },
  { id: 'p15', ean: '7891910000197', name: 'Açúcar Refinado', detail: '1 kg', category: 'mercearia', price: 499, salesRank: 15 },
  { id: 'p16', ean: '7896005800014', name: 'Banana Prata', detail: 'kg', category: 'hortifruti', price: 699, salesRank: 16 },
  { id: 'p17', ean: '7893000394117', name: 'Pizza Muçarela Congelada', detail: '460 g', category: 'congelados', price: 1690, salesRank: 17 },
  { id: 'p18', ean: '7896183200015', name: 'Ração Cães Adultos', detail: '1 kg', category: 'pet', price: 2190, salesRank: 18 },
  { id: 'p19', ean: '7891024134702', name: 'Creme Dental Menta', detail: '90 g', category: 'higiene', price: 459, salesRank: 19 },
  { id: 'p20', ean: '7896045104383', name: 'Pão Francês', detail: 'kg', category: 'padaria', price: 1599, salesRank: 20 },
];

/** `?demo=1&edicao=servicos` abre a demonstração da edição Loja e Serviços. */
export const DEMO_SERVICOS = new URLSearchParams((globalThis as { location?: { search: string } }).location?.search ?? '').get('edicao') === 'servicos';
export const CATEGORIES = DEMO_SERVICOS ? SERVICOS_CATEGORIES : MERCADO_CATEGORIES;
export const PRODUCTS = DEMO_SERVICOS ? SERVICOS_PRODUCTS : MERCADO_PRODUCTS;

export const CATALOG_BY_ID = new Map(PRODUCTS.map((p) => [p.id, p]));
