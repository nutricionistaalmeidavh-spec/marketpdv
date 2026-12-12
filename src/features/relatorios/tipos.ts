// Formato de venda consumido pelos relatórios e pela DRE. O servidor (P0/P1) mapeia a venda gravada
// no SQLite para este formato; a tela usa o mesmo tipo com dados de demonstração enquanto isso.
export type PayMethod = 'dinheiro' | 'pix' | 'debito' | 'credito' | 'fiado' | 'outro';

export const PAY_LABEL: Record<PayMethod, string> = {
  dinheiro: 'Dinheiro',
  pix: 'Pix',
  debito: 'Débito',
  credito: 'Crédito',
  fiado: 'Fiado',
  outro: 'Outros',
};

export interface SaleLineRecord {
  productId: string;
  code: string;
  name: string;
  category: string;
  /** Quantidade em milésimos (1 un = 1000; 0,350 kg = 350). */
  qtyMilli: number;
  unit: 'un' | 'kg' | 'l';
  /** Total da linha antes do desconto da venda, em centavos. */
  gross: number;
  /** Custo total da linha (custo médio no momento da venda), null se o produto não tem custo. */
  cost: number | null;
  returnedQtyMilli?:number;
  returnedNet?:number;
  restockedCost?:number;
}

export interface SalePayment {
  method: PayMethod;
  amount: number;
  /** Taxa da operadora (cartão), em centavos. */
  fee?: number;
  installments?: number;
  acquirer?:string;
  firstDueDays?:number;
}

export interface SaleRecord {
  id: string;
  number: number;
  at: string; // ISO
  operator: string;
  register: string;
  customer: string;
  customerId?:string;
  status: 'concluida' | 'cancelada';
  lines: SaleLineRecord[];
  discount: number;
  total: number;
  payments: SalePayment[];
  /** Valor devolvido depois da venda (troca/devolução), em centavos. */
  returned?: number;
  refundedPayments?:Partial<Record<PayMethod,number>>;
}
