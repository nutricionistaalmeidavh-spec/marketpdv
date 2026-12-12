import type { Cents } from './money.ts';

export type CategoryId =
  | 'mercearia' | 'bebidas' | 'higiene' | 'limpeza' | 'frios'
  | 'padaria' | 'hortifruti' | 'congelados' | 'pet';

export interface Product {
  id: string;
  ean: string;
  name: string;
  detail: string; // embalagem/volume, ex.: "2 L", "5 kg"
  category: CategoryId;
  price: Cents;
  salesRank: number; // menor = mais vendido
}

export interface CartLine {
  productId: string;
  qty: number;
}

export type Discount = { kind: 'value'; cents: Cents } | { kind: 'percent'; percent: number };

export type PaymentMethod = 'dinheiro' | 'credito' | 'debito' | 'pix' | 'fiado';

export interface Sale {
  number: number;
  customer: string;
  lines: CartLine[];
  discount: Discount;
}
