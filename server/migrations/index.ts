// Registro das migrations, em ordem. Para criar uma nova: copie o padrão NNNN_nome.ts com o próximo
// número livre e acrescente aqui. Threads paralelas: reserve o número no PR (P1 usa 0100+, P2 0200+,
// P3/P4 0300+) para não colidir; a ordem de aplicação é sempre pelo número.
import fundacao from './0001_fundacao.ts';
import vendas from './0002_vendas.ts';
import operacao from './0100_operacao.ts';
import rede from './0300_rede.ts';
import comissoes from './0310_comissoes.ts';
import financeiro from './0200_financeiro.ts';

import snapshots from './0400_snapshots.ts';

import financeLinks from './0410_finance_links.ts';

import returns from './0420_returns.ts';
import pix from './0430_pix.ts';
import exchanges from './0440_exchanges.ts';
import point from './0450_point.ts';
import stockBalance from './0460_stock_balance.ts';
import lojaServicos from './0470_loja_servicos.ts';
import nuvem from './0480_nuvem.ts';
import pedidos from './0490_pedidos.ts';
import campo from './0500_campo_posvenda.ts';
import fiscal from './0510_fiscal.ts';
import gestaoOs from './0520_gestao_os.ts';
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [fundacao, vendas, operacao, financeiro, rede, comissoes, snapshots, financeLinks, returns, pix, exchanges, point, stockBalance, lojaServicos, nuvem, pedidos, campo, fiscal, gestaoOs];
