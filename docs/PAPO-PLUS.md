# Papo Plus — benefícios, assinatura e pagamentos

Etapa 8 (2026-12-28). Este documento separa três coisas que não podem ser confundidas:

| | Situação |
|---|---|
| **Implementado e testado** | Página do Plus nova; benefícios conferidos no servidor; concessão pela equipe (painel e terminal); núcleo de cobrança (pedidos, avisos do provedor, pagamentos, reembolso, contestação, cancelamento, histórico) testado com um **provedor de teste** que só existe nos testes |
| **Preparado, desligado** | Assinatura pelo aplicativo. Sem `BILLING_PROVIDER` + `PLUS_PLANS` e sem um provedor real registrado, a página diz "a assinatura pelo aplicativo ainda não está disponível", não mostra botão de comprar e o endereço de aviso do provedor responde 404 |
| **Depende de decisão e configuração externa** | Escolher o provedor, abrir a conta (CNPJ), credenciais, segredo do aviso, preços e o adaptador do provedor escolhido (seção 9). **Nenhum pagamento real foi feito ou testado.** |

---

## 1. Arquitetura

```
navegador ──(1) POST /api/billing/checkout {plan}──► servidor ──(2) createCheckout──► provedor
    ◄──────────────(3) { url } (https, do provedor)───────────┘
navegador ──(4) paga na página do provedor (o Papo não vê cartão)
provedor ──(5) POST /api/billing/webhook/:provedor (assinado)──► servidor
servidor ──(6) fetchPayment(ref) / fetchSubscription(ref)──► provedor   (o corpo do aviso NÃO é usado)
servidor ──(7) grava pagamento, recalcula o período pago, atualiza users.plus_until──► me_update (tempo real)
```

**Uma coluna manda:** `users.plus_until` é o que vale para tudo (selo, limites, molduras, perfil público, expiração
automática). Ela é sempre o **maior** entre duas colunas que correm separadas (migração `011_plus_cobranca.sql`):

| Coluna | Quem muda | Como termina |
|---|---|---|
| `plus_grant_until` | A equipe (painel de administração ou `node scripts/admin.js plus ...`) | Pela equipe (remover, definir data) ou pelo prazo |
| `plus_paid_until` | Só o núcleo de cobrança, a partir de pagamentos **aprovados e confirmados no provedor** | Pelo prazo, por reembolso ou por contestação |

Assim, um reembolso nunca apaga uma concessão da equipe, e o painel nunca "remove" um Plus que foi pago (responde 409:
"termina pelo provedor de pagamento"). Concessões que já existiam foram copiadas para `plus_grant_until` na migração
(nenhuma foi perdida; `upgrade.test.js` e `migration.test.js` conferem).

Tabelas novas: `plus_checkouts` (pedido aberto no provedor), `plus_subscriptions` (assinatura recorrente),
`plus_payments` (cada pagamento, com período), `billing_events` (cada aviso recebido, único por provedor + id do
evento). `plus_grants` (histórico) ganhou as ações `paid`, `refund` e `chargeback` e a ligação com o pagamento.

Arquivos: `papo/server/billing.js` (núcleo, sem provedor), `papo/server/routes/billing.js` (rotas),
`papo/server/plus.js` (benefícios, concessão, valor efetivo), `papo/public/js/plusPage.js` (página),
`papo/public/js/admin.js` (painel), `papo/test/billing-provedor-teste.js` (provedor de teste, só nos testes).

## 2. Benefícios (auditoria)

Cada benefício abaixo existe no código e é conferido **no servidor** (exceto a qualidade de tela, ver nota). Nada foi
inventado; a página lista exatamente o que `plusPerks()` (`server/plus.js`) devolve, com os limites reais da configuração.

| Benefício | Grátis | Plus | Onde se ativa | Conferido em |
|---|---|---|---|---|
| Molduras exclusivas | 3 molduras | + 5 exclusivas (número vem do catálogo) | Perfil › Moldura | `PATCH /api/me` (403 sem Plus) |
| Cor do nome | cor padrão | qualquer cor | Perfil › Cores | `PATCH /api/me` (403); o perfil público só mostra a cor com Plus ativo |
| Avatar, banner e ícone animados | imagens paradas | GIF/PNG/WebP animados | Perfil › Imagens; ícone e banner de servidor | envio (`auth.js`, 403), perfil público e dados do servidor (`model.js`) |
| Selo Plus | — | selo ao lado do nome | automático | `publicUser` (`plus_until`) |
| Emojis exclusivos | emojis padrão | pacote do Papo | seletor de emojis (aba da estrela) | ao enviar a mensagem (`messages.js`) |
| Mensagens maiores | `MAX_MESSAGE_CHARS` (2.000) | `PLUS_MAX_MESSAGE_CHARS` (4.000) | automático | `messages.js` |
| Arquivos maiores | `MAX_UPLOAD_MB` (8) | `PLUS_MAX_UPLOAD_MB` (50) | automático | rota de envio (`auth.js`) |
| Tela em Full HD | 720p · 30 fps | 1080p · 60 fps | automático | **no aparelho** de quem compartilha (a chamada é direta entre os aparelhos); o servidor só informa o limite |

Quando o Plus termina, as escolhas exclusivas ficam guardadas e deixam de aparecer; voltam quando o Plus voltar.

**Correção da auditoria (Etapa 11):** o ícone e o banner **animados de servidor** continuavam aparecendo para todos depois que
o Plus de quem os enviou terminava — o resto já seguia a regra acima. Agora a carga inicial, a página do servidor e a prévia do
convite mostram o servidor sem essa imagem enquanto quem a enviou estiver sem Plus (o arquivo continua guardado e volta a aparecer
quando o Plus voltar). Diferença em relação às molduras: a troca **não é ao vivo** — nem quando a equipe retira o Plus, nem quando
ele vence sozinho. Quem está com o app aberto vê o servidor sem a imagem na próxima vez que o app carregar (abrir, recarregar,
reconectar) ou quando o servidor for alterado. Teste: `auditoria-final.test.js`.
O gratuito não perdeu nada para criar o Plus (a comparação na página mostra também o que é igual para todos).

## 3. Assinatura: o que a pessoa vê

- **Página Papo Plus** (Configurações): apresentação com prévia usando o próprio avatar e as 5 molduras exclusivas;
  situação (plano, validade, de onde vem); benefícios com prévia e atalho para o grupo certo do Perfil; comparação
  Grátis × Plus; "Como conseguir" (sem assinatura: aviso honesto + ID da conta) ou planos (com assinatura); pagamentos
  confirmados; histórico; estados de carregamento, erro e vazio.
- **Planos** vêm do servidor (`PLUS_PLANS`). Nenhum preço está escrito no código do app.
- **Comprar/Assinar** abre a página do provedor no endereço que o servidor devolveu. No aplicativo do Windows, o
  endereço externo abre no navegador do sistema (regra já existente do `main.js`).
- **Voltar** (`/app?plus=retorno`) não ativa nada: abre a página com o aviso "o Plus ativa assim que o provedor
  confirmar" e limpa o endereço. Quando o aviso do provedor chega, a página se atualiza sozinha.
- **Próxima cobrança** só aparece se o provedor informou a data. **Cancelar renovação** chama o provedor; se ele não
  responder, nada muda e a pessoa é avisada; o período já pago continua até o fim.
- **Excluir a conta** cancela a assinatura no provedor antes (se não conseguir, a exclusão é recusada com 409, para
  não deixar cobrança órfã). Os registros de pagamento ficam sem a conta (obrigação fiscal), sem dado pessoal.
- **Exportar meus dados** (LGPD) inclui a concessão, o período pago, o histórico e os pagamentos.

## 4. Fluxos do servidor

| Evento | O que acontece |
|---|---|
| Pagamento aprovado (confirmado na consulta) | Entra na fila de períodos (começa quando o anterior termina); `plus_paid_until` e `plus_until` sobem; histórico "Pagamento aprovado"; tempo real |
| Pagamento recusado / cancelado / pendente | Registrado; nenhum Plus |
| Aviso repetido (mesmo id de evento) | Processado uma vez só (`billing_events` único); resposta 200 `duplicate` |
| Mesmo pagamento em dois avisos diferentes | O estado só anda para a frente (pendente → recusado/cancelado → aprovado → reembolsado/contestado); nada é contado duas vezes |
| Valor ou moeda diferentes do pedido | Pagamento "em análise", **sem Plus**, alerta de segurança para a equipe |
| Aprovação com data impossível (mais de 1 dia antes do pedido ou no futuro) | Vale o momento do processamento |
| Reembolso / contestação | O período daquele pagamento sai da fila; os seguintes são recalculados; a concessão da equipe fica intacta |
| Assinatura cancelada ou encerrada | Não "ressuscita" com aviso atrasado dizendo "ativa" |
| Provedor fora do ar na consulta | 503; nada muda; o aviso fica pendente e é refeito quando o provedor reenviar |
| Pagamento de pedido que não é do Papo Plus | Ignorado (registrado no aviso) |
| Concessão permanente da equipe | O app não deixa comprar (409): não faz sentido pagar |

## 5. Segurança

- **O servidor é a autoridade.** O navegador nunca informa que pagou; o Plus pago só nasce de um pagamento aprovado
  que o servidor **consultou** no provedor. O corpo do aviso não é usado (só "o pagamento X mudou").
- **Avisos assinados:** o adaptador do provedor confere a assinatura (HMAC) com o segredo do aviso, com janela de
  tempo e comparação em tempo constante. Sem assinatura válida: 401, nada muda. Corpo limitado a 256 KB; até 600
  avisos por minuto por provedor; rota sem sessão e sem CSRF (é chamada pelo provedor), só ela.
- **Pedido:** a referência enviada ao provedor é aleatória (18 bytes); o nome de usuário não vai ao provedor; clique
  duplo reaproveita o pedido aberto (10 minutos); até 10 tentativas (comprar ou cancelar) a cada 15 minutos por conta;
  o endereço de pagamento precisa ser `https`.
- **Manipulação pelo cliente** (testada): ligar o Plus no console ou alterar a resposta da API no navegador muda só
  a tela daquele navegador; toda escolha exclusiva recebe 403 do servidor.
- **Separação:** benefícios leem só `plus_until`; pagamentos só mexem em `plus_paid_until`; a equipe só em
  `plus_grant_until`. Moderadores de servidor e contas comuns recebem 404 nas rotas de administração do Plus.
- **Histórico e auditoria:** toda concessão, remoção, pagamento, reembolso e contestação fica em `plus_grants`
  (quem, quando, origem, pagamento); o registro administrativo guarda o que a equipe mudou e o motivo.
- **Sem segredo no app:** nenhuma chave, token ou segredo de provedor existe no front-end (teste automático).

## 6. Testes (o que prova cada cenário)

`papo/test/plus-cobranca.test.js` (servidor, provedor de teste, 18 testes): indisponível sem provedor; pedido e
reaproveitamento; aprovado (com tempo real e sem vazar a validade no perfil público); aviso repetido; 5 avisos com
assinatura inválida; corpo do aviso ignorado; recusado e depois aprovado; falha de comunicação (503) e nova tentativa;
valor/moeda divergentes; dois pagamentos em fila + reembolso + contestação mantendo a concessão da equipe; estado só
para a frente; expiração do período pago; assinatura recorrente com cancelamento (falha 502 e sucesso, sem
ressuscitar); exclusão de conta cancela antes; manipulação pelo cliente; separação equipe × pago e registro
administrativo; moderador e conta comum sem acesso; exportação LGPD.

`papo/test/e2e/plus.e2e.mjs` (navegador real, provedor de teste): a página completa sem assinatura; prévia e atalhos;
teclado e movimento reduzido; manipulação pelo cliente; concessão ao vivo; planos, ida à página do provedor
(interceptada, sem rede), volta sem ativar, aviso → ativação ao vivo, pagamentos e histórico; aviso forjado (401);
assinatura recorrente, próxima cobrança, cancelar com o provedor fora do ar e com sucesso; 7 larguras de tela; 3 temas
com contraste medido; painel de administração com origem e pagamentos só leitura.

## 7. Provedores (comparação para a decisão)

> Valores pesquisados em dezembro de 2026, quase todos em **fontes de terceiros** (blogs e calculadoras), que
> divergem entre si. **Confirmar na proposta comercial de cada provedor antes de decidir.** Taxas mudam por volume,
> prazo de recebimento e negociação.

| | Mercado Pago | Pagar.me (Stone) | Stripe |
|---|---|---|---|
| Cartão (à vista) | ~3,99% a 4,99% (depende do prazo de recebimento) | ~4,19% (fontes divergem) | ~3,99% + R$ 0,39 |
| Pix | ~0,99% | ~0,99% (uma fonte: 1,19% + R$ 0,99) | ~1,19% (disponibilidade a confirmar) |
| Assinatura recorrente | Sim (cartão/saldo); Pix recorrente não | Sim (cartão/boleto); Pix em assinatura não | Sim (Stripe Billing, + ~0,7% sobre a recorrência) |
| Pix Automático (recorrente) | Não informado como disponível | Não informado | Informações conflitantes |
| Aviso (webhook) | Assinatura `x-signature` (HMAC-SHA256, com id, request-id e ts) + consulta pela API; reenvio | A confirmar na documentação oficial | Assinatura `Stripe-Signature` (HMAC-SHA256 com tempo) + consulta; reenvio por até 3 dias |
| Ambiente de teste | Sim (contas e cartões de teste) | Sim | Sim (modo de teste completo, CLI para avisos) |
| Público brasileiro | Muito conhecido; saldo Mercado Pago | Comum em e-commerce | Menos conhecido pelo público final |

Outros citados para Pix Automático: Asaas, Efí, AbacatePay (o Pix Automático exige CNPJ com tempo mínimo de abertura,
segundo um dos guias).

**Recomendação (para a equipe decidir):** começar com **Mercado Pago**, vendendo **períodos pré-pagos** (30 ou 365
dias, por Pix ou cartão — a página e o núcleo já tratam "pagamento único que não renova"), e ligar a renovação
automática por cartão depois. Motivos: Pix barato e familiar para um público brasileiro de ticket baixo; sem cobrança
recorrente surpresa; reembolso e contestação já tratados. **Stripe** é a melhor alternativa se a prioridade for
ferramenta de desenvolvimento e assinatura recorrente madura. Não foi escolhido por ser mais fácil de integrar: a
decisão é da equipe, depois das propostas comerciais.

Fontes consultadas: mercadopago.com.br/developers (notificações/webhooks), docs.stripe.com/webhooks,
calculadoradetaxas.com.br (Mercado Pago), abacatepay.com/blog (recorrência e taxas da Stripe),
chargefy.io/blog (Stripe no Brasil) e chargefy.io/alternativas/pagarme, revenueplanet.studio (taxas Stripe),
heropay.ai/guias/taxas-de-pagamento, nacao.digital/blog/sistema-de-cobranca, mindconsulting.com.br (gateways Pix
2026), goredirect.com.br (Pix Automático).

## 8. Variáveis de ambiente

| Variável | Situação | Formato |
|---|---|---|
| `BILLING_PROVIDER` | **Lida** (desligada por padrão) | nome do provedor registrado (ex.: `mercadopago`) |
| `PLUS_PLANS` | **Lida** (desligada por padrão) | `id:dias:centavos[:recorrente]`, separados por vírgula. Ex.: `mensal:30:1490,anual:365:14900:recorrente`. Os valores do exemplo **não são preços decididos** |
| `PLUS_MAX_MESSAGE_CHARS`, `PLUS_MAX_UPLOAD_MB` | Já existiam | limites do Plus |
| `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET` (ou `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) | **Propostas — o código ainda não lê** | só no servidor (Render), nunca no app nem no repositório |

Plano inválido em `PLUS_PLANS` é ignorado e aparece no registro do servidor na inicialização.

## 9. O que falta (externo) — nada disto foi feito

1. **Decisão:** provedor; modelo (pré-pago primeiro ou recorrente); planos e preços; política de reembolso
   (inclui o direito de arrependimento de 7 dias do CDC para compras pela internet).
2. **Conta empresarial** no provedor escolhido (CNPJ, dados bancários, verificação).
3. **Credenciais** de teste e de produção e o **segredo do aviso**, guardados só nas variáveis do servidor.
4. **Cadastrar no provedor** o endereço do aviso: `https://papo-api-u1wu.onrender.com/api/billing/webhook/<provedor>`
   (o endereço oficial não foi alterado) e o endereço de volta `.../app?plus=retorno`.
5. **Escrever o adaptador** do provedor (`server/billing-providers/<nome>.js`, registrado na inicialização), com os
   5 métodos: `verifyWebhook({headers, query, raw})` → `{eventId, kind: 'payment'|'subscription', ref}` (lança erro se
   a assinatura não confere); `fetchPayment(ref)` → `{ref, status, amountCents, currency, checkoutRef,
   subscriptionRef, approvedAt}`; `fetchSubscription(ref)` → `{ref, status, checkoutRef, nextChargeAt}`;
   `createCheckout({checkoutId, plan, returnUrl})` → `{url (https), providerRef}`; `cancelSubscription(ref)`.
   Testar primeiro no **ambiente de teste do provedor**, com o mesmo roteiro de `plus-cobranca.test.js`.
6. **Termos de uso e Política de privacidade:** incluir a assinatura, o provedor como operador de dados de pagamento,
   reembolso e cancelamento.
7. **Fiscal:** emissão de nota fiscal e tributação das vendas (fora do aplicativo).
8. Aplicar a migração 011 no banco de produção **só com autorização** (ela roda sozinha na inicialização do servidor
   publicado; foi aplicada apenas em bancos de teste).

## 10. Limitações e riscos

- Nenhum provedor real integrado; nenhuma cobrança real testada. Não afirmar que "pagamentos funcionam".
- A qualidade de tela do Plus é aplicada no aparelho de quem compartilha (chamada direta); um cliente modificado
  poderia enviar 1080p sem Plus. Afeta só a qualidade da própria transmissão, não dados nem dinheiro.
- Avisos que falharem por o provedor estar fora do ar dependem do **reenvio do provedor** (não há fila própria de
  novas tentativas). Para reconciliar, um administrador pode consultar o provedor pelo painel dele com a referência
  mostrada no painel do Papo.
- Pagamento "em análise" (valor divergente) precisa de decisão manual da equipe no provedor (reembolsar ou corrigir);
  o Papo não libera Plus para ele.
- O período pago é calculado em dias (`plan_days`) a partir da aprovação; renovações de assinatura entram em fila.
  Se o provedor cobrar em datas diferentes, a validade pode diferir alguns dias da "próxima cobrança" informada.
