import { calcularResumoMensal } from './resumo-mensal';
import { Transacao } from '../../transacoes/domain/transacao.entity';

function transacao(overrides: Partial<Transacao>): Transacao {
  return {
    id: 'id',
    compra: 'compra',
    acao: 'compra',
    classificacao_1: 'Casa',
    classificacao_2: null,
    cartao: 'nubank',
    cartaoDestino: null,
    tipo: 'debito',
    parcelamento: 1,
    parcela: 1,
    valor: 0,
    data_inicio: '2026-09-01',
    data_fim: '2026-09-01',
    local: null,
    data_pagamento: '2026-09-01',
    recorrenciaId: null,
    ...overrides,
  };
}

// O "devido" é calculado em cima da data real do sistema (hoje), não do
// parâmetro `mes` — datas fixas em "2026-09" ficariam frágeis se o relógio
// real avançar, então os testes de devido usam datas relativas a `new Date()`.
function formatarData(data: Date): string {
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
}
const hoje = new Date();
const ontem = formatarData(
  new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 1),
);
const amanha = formatarData(
  new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 1),
);
const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;

describe('calcularResumoMensal', () => {
  it('calcula disponível, devido e total gasto pelo tipo e pela ação', () => {
    const transacoes: Transacao[] = [
      transacao({
        tipo: 'debito',
        valor: 100,
        acao: 'compra',
        data_pagamento: '2026-09-02',
        classificacao_1: 'Casa',
      }),
      transacao({
        tipo: 'debito',
        valor: 50,
        acao: 'depósito',
        data_pagamento: '2026-09-03',
        classificacao_1: 'Entrada',
      }),
      transacao({
        tipo: 'credito',
        valor: 80,
        acao: 'compra',
        data_pagamento: ontem,
        classificacao_1: 'Casa',
      }),
      transacao({
        tipo: 'credito',
        valor: 20,
        acao: 'investimento',
        data_pagamento: ontem,
        classificacao_1: 'Investimentos',
      }),
      transacao({
        tipo: 'debito',
        valor: 75,
        acao: 'investimento',
        data_pagamento: '2026-09-06',
        classificacao_1: 'Investimentos',
      }),
      transacao({
        tipo: 'debito',
        valor: 250,
        acao: 'depósito',
        data_pagamento: '2026-08-31',
        classificacao_1: 'Entrada',
      }),
      transacao({
        tipo: 'debito',
        valor: 50,
        acao: 'compra',
        data_pagamento: '2026-08-30',
        classificacao_1: 'Fora do mês',
      }),
    ];

    const resumo = calcularResumoMensal(transacoes, '2026-09');

    expect(resumo.disponivel).toBe(225);
    // Devido soma todo lançamento em crédito até hoje — "compra" (80) e
    // "investimento" (20) contam igual, só "depósito"/"pagamento" abatem.
    expect(resumo.devido).toBe(100);
    expect(resumo.totalGasto).toBe(-225);
  });

  it('devido não soma faturas com vencimento futuro (só até hoje, inclusive)', () => {
    const transacoes: Transacao[] = [
      transacao({
        tipo: 'credito',
        valor: 100,
        acao: 'compra',
        parcelamento: 3,
        parcela: 1,
        data_pagamento: ontem,
      }),
      transacao({
        tipo: 'credito',
        valor: 100,
        acao: 'compra',
        parcelamento: 3,
        parcela: 2,
        data_pagamento: amanha,
      }),
    ];

    const resumo = calcularResumoMensal(transacoes, mesAtual);

    expect(resumo.devido).toBe(100);
  });

  it('transferência (saída na origem + depósito no destino) é neutra no total, por ser duas linhas reais', () => {
    const transacoes: Transacao[] = [
      transacao({
        tipo: 'debito',
        valor: 300,
        acao: 'depósito',
        data_pagamento: '2026-09-02',
      }),
      // As duas pernas que CriarTransacaoUseCase gera para uma transferência:
      transacao({
        tipo: 'debito',
        valor: 100,
        acao: 'transferência',
        cartao: 'nubank',
        cartaoDestino: 'inter',
        local: 'Para inter',
        data_pagamento: '2026-09-03',
      }),
      transacao({
        tipo: 'debito',
        valor: 100,
        acao: 'depósito',
        cartao: 'inter',
        local: 'De nubank',
        data_pagamento: '2026-09-03',
      }),
    ];

    const resumo = calcularResumoMensal(transacoes, '2026-09');

    // 300 (depósito) - 100 (saída da transferência) + 100 (entrada da transferência) = 300
    expect(resumo.disponivel).toBe(300);
    expect(resumo.totalGasto).toBe(300);
  });

  it('pagamento de fatura (saída débito na origem + depósito crédito no destino) reduz o valor devido', () => {
    const transacoes: Transacao[] = [
      transacao({
        tipo: 'credito',
        valor: 500,
        acao: 'compra',
        data_pagamento: ontem,
      }),
      // As duas pernas que CriarTransacaoUseCase gera para um pagamento de fatura:
      transacao({
        tipo: 'debito',
        valor: 200,
        acao: 'pagamento',
        cartao: 'inter',
        cartaoDestino: 'nubank',
        local: 'Para nubank',
        data_pagamento: ontem,
      }),
      transacao({
        tipo: 'credito',
        valor: 200,
        acao: 'depósito',
        cartao: 'nubank',
        local: 'De inter',
        data_pagamento: ontem,
      }),
    ];

    const resumo = calcularResumoMensal(transacoes, mesAtual);

    // 500 (compra) - 200 (pagamento) = 300 ainda devido
    expect(resumo.devido).toBe(300);
  });

  it('devido é acumulado entre meses, não zera ao pagar hoje uma compra antiga', () => {
    const mesPassado = formatarData(
      new Date(hoje.getFullYear(), hoje.getMonth() - 1, 15),
    );

    const transacoes: Transacao[] = [
      // Compra feita no mês passado, ainda não paga.
      transacao({
        tipo: 'credito',
        valor: 500,
        acao: 'compra',
        data_pagamento: mesPassado,
      }),
      // Pagamento da fatura antiga, feito hoje.
      transacao({
        tipo: 'debito',
        valor: 500,
        acao: 'pagamento',
        cartao: 'inter',
        cartaoDestino: 'nubank',
        local: 'Para nubank',
        data_pagamento: ontem,
      }),
      transacao({
        tipo: 'credito',
        valor: 500,
        acao: 'depósito',
        cartao: 'nubank',
        local: 'De inter',
        data_pagamento: ontem,
      }),
      // Nova compra recente, ainda não paga.
      transacao({
        tipo: 'credito',
        valor: 120,
        acao: 'compra',
        cartao: 'nubank',
        data_pagamento: ontem,
      }),
    ];

    const resumo = calcularResumoMensal(transacoes, mesAtual);

    // 500 (compra antiga) - 500 (pagamento) + 120 (compra nova) = 120 devido
    expect(resumo.devido).toBe(120);
  });

  it('não mostra "Transferência", "Cartão", "Fatura" nem "Faturas" no top de categorias, e a próxima categoria preenche o top 5', () => {
    const transacoes: Transacao[] = [
      transacao({
        tipo: 'debito',
        valor: 100,
        acao: 'transferência',
        classificacao_1: 'Transferência',
        cartaoDestino: 'inter',
        data_pagamento: '2026-09-05',
      }),
      transacao({
        tipo: 'debito',
        valor: 200,
        acao: 'pagamento',
        classificacao_1: 'Cartão',
        cartaoDestino: 'nubank',
        data_pagamento: '2026-09-06',
      }),
      transacao({
        tipo: 'debito',
        valor: 999,
        acao: 'pagamento',
        classificacao_1: 'Fatura',
        cartaoDestino: 'nubank',
        data_pagamento: '2026-09-07',
      }),
      transacao({
        tipo: 'debito',
        valor: 888,
        acao: 'pagamento',
        classificacao_1: 'Faturas',
        cartaoDestino: 'nubank',
        data_pagamento: '2026-09-07',
      }),
      // Variantes de caixa/espaço/acento também ficam fora (classificacao_1
      // é texto livre e já foi gravado em maiúsculas, ex.: "FATURA").
      transacao({
        tipo: 'debito',
        valor: 777,
        acao: 'pagamento',
        classificacao_1: 'FATURA',
        cartaoDestino: 'nubank',
        data_pagamento: '2026-09-07',
      }),
      transacao({
        tipo: 'debito',
        valor: 666,
        acao: 'pagamento',
        classificacao_1: ' fatura ',
        cartaoDestino: 'nubank',
        data_pagamento: '2026-09-07',
      }),
      transacao({
        tipo: 'debito',
        valor: 555,
        acao: 'transferência',
        classificacao_1: 'TRANSFERENCIA',
        cartaoDestino: 'inter',
        data_pagamento: '2026-09-07',
      }),
      transacao({
        tipo: 'debito',
        valor: 444,
        acao: 'pagamento',
        classificacao_1: 'cartao',
        cartaoDestino: 'nubank',
        data_pagamento: '2026-09-07',
      }),
      // Seis categorias visíveis: com Fatura/Faturas fora antes do corte,
      // o top 5 é preenchido pelas cinco maiores visíveis (a 6ª fica fora).
      ...[60, 50, 40, 30, 20, 10].map((valor, indice) =>
        transacao({
          tipo: 'debito',
          valor,
          acao: 'compra',
          classificacao_1: `Categoria ${indice + 1}`,
          data_pagamento: '2026-09-08',
        }),
      ),
    ];

    const resumo = calcularResumoMensal(transacoes, '2026-09');

    expect(resumo.categorias).toEqual([
      { nome: 'Categoria 1', valor: 60 },
      { nome: 'Categoria 2', valor: 50 },
      { nome: 'Categoria 3', valor: 40 },
      { nome: 'Categoria 4', valor: 30 },
      { nome: 'Categoria 5', valor: 20 },
    ]);
  });
});
