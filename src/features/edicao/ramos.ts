/** Modelos por ramo: serviços de partida e textos prontos de OS. Preço quem põe é a loja. As chaves de `type` são as mesmas do app do técnico. */
export interface Job { label: string; type: string; text: string }
export interface Niche { label: string; /** Exemplo de aparelho deixado na bancada. */ bench: string; services: string[]; jobs: Job[] }
export const NICHES = {
  cftv: {
    label: 'Câmeras e segurança', bench: 'Ex.: DVR 8 canais, série AX100, com fonte e mouse',
    services: ['Instalação de câmera (por ponto)', 'Instalação e configuração de gravador', 'Passagem de cabo (por metro)', 'Configuração de acesso pelo celular', 'Instalação de cerca elétrica (por metro)', 'Instalação de alarme', 'Visita técnica', 'Hora de manutenção'],
    jobs: [
      { label: 'Instalar câmeras', type: 'instalacao', text: 'Instalar câmeras e gravador, configurar gravação e acesso pelo celular' },
      { label: 'Sem imagem', type: 'manutencao', text: 'Câmera sem imagem: verificar câmera, conector, cabo e fonte' },
      { label: 'Trocar gravador', type: 'troca_gravador', text: 'Trocar o gravador e reconfigurar câmeras e acesso pelo celular' },
      { label: 'Vistoria', type: 'vistoria', text: 'Vistoria no local para orçamento' },
    ],
  },
  informatica: {
    label: 'Informática e redes', bench: 'Ex.: notebook, número de série, com carregador e senha informada',
    services: ['Diagnóstico', 'Formatação com cópia dos dados', 'Limpeza interna e troca de pasta térmica', 'Troca de tela', 'Upgrade de memória ou SSD', 'Remoção de vírus', 'Ponto de rede', 'Configuração de Wi-Fi', 'Hora técnica'],
    jobs: [
      { label: 'Não liga', type: 'manutencao', text: 'Equipamento não liga: diagnosticar fonte, bateria e placa' },
      { label: 'Lento', type: 'manutencao', text: 'Equipamento lento: diagnosticar, limpar e avaliar troca por SSD' },
      { label: 'Formatar', type: 'manutencao', text: 'Fazer cópia dos dados, formatar e reinstalar os programas' },
      { label: 'Rede e Wi-Fi', type: 'rede', text: 'Instalar pontos de rede e configurar o Wi-Fi' },
      { label: 'Visita', type: 'vistoria', text: 'Visita para levantamento e orçamento' },
    ],
  },
  eletrica: {
    label: 'Elétrica', bench: 'Ex.: motor 2 CV, nobreak ou quadro para montagem',
    services: ['Instalação de tomada ou interruptor', 'Instalação de luminária', 'Instalação de chuveiro', 'Troca de disjuntor', 'Montagem de quadro de distribuição', 'Passagem de cabo (por metro)', 'Aterramento', 'Visita técnica', 'Hora de eletricista'],
    jobs: [
      { label: 'Instalação nova', type: 'instalacao', text: 'Instalar pontos elétricos conforme combinado com o cliente' },
      { label: 'Disjuntor desarma', type: 'manutencao', text: 'Disjuntor desarmando: localizar o circuito com defeito e corrigir' },
      { label: 'Quadro', type: 'quadro', text: 'Montar ou reformar o quadro de distribuição e identificar os circuitos' },
      { label: 'Vistoria', type: 'vistoria', text: 'Vistoria da instalação para orçamento' },
    ],
  },
  climatizacao: {
    label: 'Ar-condicionado', bench: 'Ex.: evaporadora 12.000 BTU, marca e número de série',
    services: ['Instalação de split', 'Desinstalação de split', 'Limpeza de evaporadora', 'Limpeza completa (evaporadora e condensadora)', 'Carga de gás', 'Troca de capacitor', 'Infraestrutura (por metro)', 'Visita técnica'],
    jobs: [
      { label: 'Instalar', type: 'instalacao', text: 'Instalar aparelho split com infraestrutura, vácuo e teste de funcionamento' },
      { label: 'Limpeza', type: 'limpeza', text: 'Limpeza e higienização do aparelho' },
      { label: 'Não gela', type: 'manutencao', text: 'Aparelho não gela: verificar pressão, vazamento, capacitor e filtros' },
      { label: 'Vistoria', type: 'vistoria', text: 'Vistoria para definir potência, local e infraestrutura' },
    ],
  },
  solar: {
    label: 'Energia solar', bench: 'Ex.: inversor 5 kW, marca e número de série',
    services: ['Instalação de módulo (por unidade)', 'Instalação de inversor', 'Estrutura de fixação', 'Adequação do padrão de entrada', 'Projeto e pedido na concessionária', 'Limpeza de módulos', 'Inspeção do sistema', 'Visita técnica'],
    jobs: [
      { label: 'Instalar sistema', type: 'instalacao', text: 'Instalar módulos, inversor e proteções e fazer o comissionamento' },
      { label: 'Limpeza', type: 'limpeza', text: 'Limpeza dos módulos e conferência visual da estrutura' },
      { label: 'Geração baixa', type: 'manutencao', text: 'Geração abaixo do esperado: verificar inversor, strings e sombreamento' },
      { label: 'Vistoria', type: 'vistoria', text: 'Vistoria do telhado e do padrão de entrada para projeto' },
    ],
  },
} as const satisfies Record<string, Niche>;
export type NicheId = keyof typeof NICHES;
export const isNiche = (v: unknown): v is NicheId => typeof v === 'string' && Object.hasOwn(NICHES, v);
/** Código curto e fixo por serviço, para repetir o cadastro sem duplicar. */
export const starterId = (niche: NicheId, n: number) => ({ id: `ramo-${niche}-${n + 1}`, code: `${niche.slice(0, 3).toUpperCase()}${String(n + 1).padStart(2, '0')}` });
