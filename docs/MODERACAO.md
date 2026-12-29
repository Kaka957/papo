# Moderação, envio confiável e registro de atividades (Etapa 9)

Este documento descreve as três funcionalidades da Etapa 9:

1. **Central de denúncias**, com o cargo de **moderador do Papo** e a página "Suas denúncias".
2. **Mensagens que não se perdem**: fila de envio persistente, nova tentativa automática sem duplicar e rascunhos por conversa.
3. **Registro de atividades de cada servidor.**

Para cada uma: o que faz, como funciona, permissões, banco de dados, limitações, dependências e custos.

Nenhuma das três usa serviço externo, inteligência artificial ou dependência nova. Tudo roda no próprio servidor do Papo e no PostgreSQL que ele já usa.

---

## 1. Central de denúncias

### O que mudou para quem usa

**Antes**
- "Denunciar mensagem" gravava a denúncia, mas ninguém a via no app.
- Só dava para listá-las e marcá-las como resolvidas pelo terminal (`npm run admin -- denuncias`).
- Denúncias repetidas da mesma pessoa viravam linhas repetidas.

**Agora — para quem denuncia**
- O menu da mensagem (⋯ ou botão direito) envia a denúncia para a **equipe de moderação**, com uma cópia da mensagem.
- Denunciar de novo a mesma mensagem não cria outra denúncia. Aparece o aviso "Você já denunciou esta mensagem".
- Em *Configurações › Privacidade e segurança › Suas denúncias* a pessoa acompanha cada denúncia: **Recebida**, **Em análise** ou **Analisada**. Quando a mensagem foi removida, isso também aparece.
- A pessoa **não vê** o texto da decisão nem quem decidiu.
- Quem foi denunciado não sabe quem denunciou.

**Agora — para a equipe do Papo** (administradores, a conta proprietária e moderadores do Papo)

A seção **Denúncias** nas Configurações tem:
- **Contador** de denúncias esperando análise, ao lado de "Denúncias" e na engrenagem do painel do usuário. Ele se atualiza em tempo real.
- **Filtros:** Pendentes (padrão; a mais antiga primeiro), Em análise, Resolvidas, Rejeitadas e Todas, com "Carregar mais".
- **Detalhe de cada caso:**
  - a cópia da mensagem no momento da denúncia, com os anexos (abrem mesmo que a mensagem tenha sido apagada);
  - se a mensagem continua na conversa, foi editada depois (mostra o texto atual) ou foi apagada;
  - o autor, com o cargo na equipe, se está suspenso e quantas outras denúncias sobre ele já foram resolvidas, rejeitadas ou estão abertas;
  - quem denunciou e o motivo de cada um (repetições aparecem marcadas e não contam);
  - o histórico do caso.
- **Assumir a análise:** o caso fica "Em análise" com o nome de quem assumiu. Outros moderadores veem o caso travado até a pessoa devolvê-lo à fila ou decidir. Administradores podem decidir mesmo assim.
- **Decidir:** *Resolver* ou *Rejeitar (sem violação)*. O motivo é obrigatório (3 a 500 caracteres). *Apagar a mensagem da conversa* pede confirmação. A mensagem some na hora para quem está na conversa; a cópia e os anexos continuam guardados como evidência.
- **Reabrir** um caso decidido, com motivo obrigatório. A decisão anterior continua no histórico.
- **Histórico de moderação:** todas as ações sobre denúncias, da mais recente para a mais antiga. Ninguém altera ou apaga esse histórico pelo app.
- Para administradores: **"Abrir a conta no painel"** leva ao painel administrativo, onde ficam suspensão e exclusão.

**No painel administrativo**
- "Denúncias pendentes" na visão geral leva à central.
- O filtro "Moderadores do Papo" na lista de contas.
- **Tornar moderador do Papo / Remover cargo de moderador**, no detalhe de cada conta comum.
- No histórico, "denúncia #N" abre o caso.

**No terminal:** continua funcionando.
- `denuncias [todas]` e `resolver <caso> [decisão]` agora trabalham com casos.
- `tornar-moderador` e `remover-moderador` são novos.

### Cargos e permissões

Hierarquia da plataforma, conferida no servidor: **proprietário > administrador > moderador do Papo > conta comum** (`staffRank` em `server/plus.js`).

| Quem | Vê a central | Assume e decide | Apaga a mensagem denunciada | Painel administrativo | Nomeia moderador |
|---|---|---|---|---|---|
| Conta comum | não (a API responde 404) | — | — | não | — |
| Moderador do Papo | sim | sim | só se o autor tiver cargo abaixo do seu | **não** (404) | não |
| Administrador | sim | sim (também casos assumidos por outro) | só se o autor tiver cargo abaixo do seu | sim | sim |
| Proprietário | sim | sim | sim (exceto a própria mensagem) | sim | sim |

Regras sempre conferidas no servidor (`server/reports.js`). A interface só esconde o botão; quem decide é o servidor:

- **Conflito de interesse.** Ninguém decide uma denúncia sobre a própria mensagem. A tentativa é recusada (403) e **registrada** como "negada" no histórico.
- **Hierarquia.** Apagar a mensagem exige cargo acima do autor. Um moderador não apaga mensagem de administrador; um administrador não apaga mensagem da conta proprietária. A recusa também é registrada.
- **Moderador não é administrador.** Moderadores não acessam `/api/admin/*`: não suspendem, não excluem contas, não mexem no Papo Plus e não nomeiam ninguém.
- **Proprietário protegido.** Ninguém torna a conta proprietária moderadora nem tira esse cargo dela. Administradores já analisam denúncias e não recebem o cargo de moderador (409).
- **Conta suspensa** não pode ser nomeada moderadora (409).

### Privacidade e evidência

**O que a equipe vê no detalhe**
- A cópia da mensagem, seus anexos, o lugar ("Servidor › #canal" ou "Mensagem direta"), o autor e quem denunciou.
- Não vê outras mensagens da conversa. Numa denúncia de mensagem direta, só a mensagem denunciada.

**Quem pode denunciar**
- Só quem consegue ver a mensagem.
- Em canal privado ou conversa da qual a pessoa não participa, a resposta é 404, como se a mensagem não existisse.
- Não dá para denunciar a própria mensagem nem mensagens do sistema.

**Evidência**
- A cópia do texto fica com a denúncia, como já era antes.
- Os **anexos** da mensagem ficam guardados enquanto o caso está aberto e por **180 dias depois da decisão** (`EVIDENCE_DAYS`). Isso vale mesmo que a mensagem seja apagada ou a conta excluída.
- Nesse período, só a equipe abre esses arquivos (`/files/:id`). Quem via o canal deixa de abrir quando a mensagem some.
- Depois de 180 dias, a limpeza periódica apaga os arquivos.
- A tela "O que o Papo guarda" (Privacidade e segurança) explica isso.
- **Pendência jurídica:** a Política de Privacidade (`papo/public/legal/privacidade.html`) ainda tem `[PRAZO]` para denúncias. O prazo é decisão da equipe, com orientação jurídica; não foi preenchido.
- **Conferido na auditoria da Etapa 11 (2026-12-29):** continua sem prazo. Hoje a **cópia do texto** da mensagem denunciada e o próprio caso **não têm limpeza automática por tempo** (ficam até alguém apagá-los); só os anexos têm os 180 dias acima. Quando a equipe definir o prazo, ele precisa entrar em dois lugares: no texto da Política e numa limpeza periódica no servidor (código novo, a testar em banco local). Nenhum prazo foi inventado.

**Tempo real**
- O evento `mod_reports` (só o número de pendentes) vai **apenas** para contas da equipe.
- Nenhum evento leva o conteúdo da denúncia.

### Denúncias duplicadas e concorrência

- **Uma denúncia aberta por mensagem.** Índice único parcial `report_cases_open_message`: uma mensagem tem no máximo um caso aberto ou em análise.
- **Uma denúncia por pessoa por caso.** Índice único parcial `reports_once_per_case`.
- Duas denúncias simultâneas da mesma mensagem entram no mesmo caso: `INSERT … ON CONFLICT DO NOTHING` seguido de `SELECT … FOR UPDATE`, dentro de uma transação.
- **Decidir duas vezes:** a segunda decisão recebe 409 ("já foi decidida"). O caso é travado (`FOR UPDATE`) durante a decisão.
- **Reabrir** quando já existe outro caso aberto para a mesma mensagem também recebe 409.
- **Denúncias antigas** (feitas antes desta etapa, sem caso) são agrupadas em casos pela limpeza periódica e pelo comando `denuncias`, em lotes e sem repetir o trabalho (`adoptLegacyReports`).
  - Repetições da mesma pessoa ficam marcadas (`duplicate_of`) e não contam.
  - As já "resolvidas" pelo terminal viram casos decididos, com essa observação.

### Banco de dados (migração `012_denuncias_atividades_envio.sql`)

**`users.is_moderator`** — 0 ou 1.

**`report_cases`** — um caso por mensagem enquanto aberto.
- Colunas: mensagem, canal, servidor, autor, lugar, situação, quem assumiu, resultado, decisão, quem decidiu, datas.
- Os ids de mensagem, canal, servidor e autor não têm chave estrangeira, de propósito: o caso sobrevive a apagar a mensagem, o canal ou a conta.

**`reports`** — ganha:
- `case_id`;
- `duplicate_of`.

**`report_files`** — anexos guardados como evidência.

**`admin_actions.case_id`** — liga o histórico ao caso.

Índices:
- situação;
- autor;
- caso;
- quem denunciou;
- denúncias sem caso;
- histórico por caso.

### Rotas

| Método e caminho | O que faz |
|---|---|
| `GET /api/mod/reports?filter=&offset=` | lista (50 por página) e contagem por situação |
| `GET /api/mod/reports/count` | número de pendentes |
| `GET /api/mod/reports/:id` | detalhe e o que a conta pode fazer (`can`) |
| `POST /api/mod/reports/:id/claim` · `release` | assumir · devolver à fila |
| `POST /api/mod/reports/:id/resolve` `{decision, removeMessage}` | resolver |
| `POST /api/mod/reports/:id/reject` `{decision}` | rejeitar |
| `POST /api/mod/reports/:id/reopen` `{reason}` | reabrir |
| `GET /api/mod/history?offset=` | histórico de moderação |
| `GET /api/me/reports` | "Suas denúncias" (só a situação) |
| `POST /api/admin/users/:id/moderator` `{moderator}` | nomear ou remover moderador (administradores) |

Limites:
- As ações usam o mesmo limite do painel administrativo: 120 a cada 15 minutos por conta.
- A lista usa o limite geral da API.

---

## 2. Mensagens que não se perdem

### O problema

Três falhas que existiam antes:

- **Mensagens sumiam numa reconexão.** Ao reconectar, o app recarregava as conversas. As mensagens que ainda estavam saindo ou tinham falhado **sumiam sem aviso**. Elas não eram enviadas e a pessoa não ficava sabendo.
- **Recarregar a página perdia mensagens com erro.** Elas ficavam só na memória da aba.
- **"Tentar de novo" podia duplicar.** Se a resposta do servidor se perdesse, uma nova tentativa podia criar uma cópia. O servidor não reconhecia a repetição.
- **O texto do campo se perdia.** Trocar de canal apagava o que estava escrito no campo de mensagem.

### Como funciona agora

**Servidor — o nonce**
- Cada mensagem enviada pelo app leva um identificador aleatório, o *nonce*.
- O servidor guarda o par (autor, nonce) num índice único parcial: `messages_client_nonce`.
- Se a mesma mensagem chegar de novo, o servidor devolve a mensagem que já existe (`duplicate: true`) em vez de criar outra. Isso vale também para várias tentativas ao mesmo tempo: o `ON CONFLICT DO NOTHING` decide.
- O mesmo nonce em outro canal recebe 409.
- O nonce só volta para o próprio autor. É apagado das mensagens com mais de 3 dias (`NONCE_DAYS`, na limpeza periódica).

**Cliente — a fila de envio (`js/outbox.js`)**
- Cada mensagem enviada fica guardada neste aparelho até o servidor confirmar.
- Fica em `localStorage`, por conta (`papo.outbox.<id>`), com até 50 mensagens.
- **Recarregar a página ou reconectar** junta à conversa as mensagens ainda não confirmadas. As que o servidor já tem (o mesmo nonce na lista) saem da fila.
- **Nova tentativa automática:**
  - Quando: ao abrir o app e a cada reconexão.
  - Como: uma de cada vez, na ordem em que foram escritas.
  - Só para falhas de rede ou do servidor: sem conexão, 408, 429, 500, 502, 503 e 504.
  - Se a primeira falhar sem conexão, as outras esperam.
  - Recusas (sem permissão, bloqueio, mensagem longa demais, anexo que não existe mais) **esperam a pessoa**: *Tentar de novo*, *Editar* ou *Descartar*, como antes.
- A mesma mensagem nunca sai duas vezes ao mesmo tempo. E se saísse, o servidor reconheceria o nonce.
- **A fila guarda no máximo 2 dias**, menos que os 3 dias do nonce no servidor. Por isso uma nova tentativa nunca duplica. Depois de 2 dias, o texto vira rascunho da conversa.
- Mensagem de uma conversa que não existe mais (ou à qual a pessoa perdeu o acesso) sai da fila.

**Cliente — os rascunhos**
- O texto do campo de cada conversa é guardado 0,4 s depois de parar de digitar, e também ao trocar de conversa e ao fechar a página.
- Fica em `papo.drafts.<id>`: até 100 conversas, por até 30 dias.
- Volta ao abrir a conversa. Enviar a mensagem apaga o rascunho.

**Indicadores na lista de canais e conversas**
- **Alerta** (vermelho): a conversa tem mensagem não enviada.
- **Lápis**: a conversa tem rascunho. Não aparece na conversa aberta, onde o texto já está no campo.
- Os dois têm dica e texto para leitores de tela.
- A lista só é redesenhada quando um indicador muda, não a cada mensagem enviada.

**Privacidade**
- A fila e os rascunhos ficam **só neste navegador ou app** e não vão para o servidor.
- São apagados:
  - ao **sair da conta** (o aviso diz quantas mensagens não enviadas serão perdidas);
  - quando o servidor encerra a sessão (saiu em outro aparelho, senha trocada, conta excluída).
- "Restaurar preferências deste aparelho" não mexe neles. A tela explica.

### Limitações
- A resposta (citação) e os anexos que ainda estavam subindo não fazem parte do rascunho. O rascunho guarda só o texto.
- Anexos de uma mensagem que ficou na fila podem ter sido apagados pela limpeza de arquivos não usados. Nesse caso, a nova tentativa é recusada com o motivo, e a pessoa pode descartar a mensagem.
- Se a mensagem ficou na fila e a conversa tem muitas mensagens novas desde então, a confirmação pode aparecer fora da ordem até recarregar a conversa. Não há duplicação.
- Em navegação privada, ou com o armazenamento do navegador bloqueado, a fila e os rascunhos valem só enquanto a aba estiver aberta.

---

## 3. Registro de atividades do servidor

### Para quem usa

*Configurações do servidor › Registro de atividades* mostra quem fez o quê nos últimos **180 dias**:

- **Membros:** expulsões, banimentos (com motivo e quantas mensagens foram apagadas), desbanimentos, mudanças de cargo e transferência de propriedade.
- **Canais:** criação, edição (o que mudou: nome, tópico, permissões, configurações) e exclusão de canais e categorias.
- **Mensagens:** mensagens apagadas, fixadas ou desafixadas por moderadores, e mensagens removidas pela **Moderação do Papo**. Nesse caso, o registro não diz qual pessoa da equipe removeu.
- **Convites:** criação (com usos e validade, **sem o código**) e exclusão.
- **Servidor e cargos:** alterações do servidor e das permissões dos cargos ("Moderadores: perdeu banir").

A tela tem:
- frases legíveis ("@ana apagou uma mensagem de @bia em #geral");
- filtros e "Carregar mais";
- estados de carregando, vazio e erro com "Tentar de novo".

### Permissões e privacidade

**Quem vê:** o dono e quem tem *gerenciar o servidor*, *expulsar* ou *banir* (a mesma regra da aba, conferida em `server/audit.js`).
- Membro comum recebe 403; quem não é membro, 404.

**Canais privados**
- Uma entrada de um canal que a pessoa não vê não chega a ela.
- Se o canal foi apagado, vale o que ele era na hora: canal fechado aos membros só aparece para o dono.

**O que o registro não guarda**
- o conteúdo das mensagens;
- o código dos convites.

**Quem escreve:** só o servidor. Não existe rota para alterar ou apagar uma entrada. Uma falha ao registrar não desfaz a ação, que já aconteceu; vai só para o log do servidor.

### Banco e rota
- **`server_audit`**: servidor, quem fez (id e rótulo), ação, alvo (id e rótulo), canal, se o canal era privado, detalhe e data.
  - Índices: (servidor, id) e data.
  - Apagado sozinho depois de 180 dias (`AUDIT_DAYS`, na limpeza periódica).
- **`GET /api/servers/:id/audit?type=&offset=`**: 50 por página, com o limite de buscas (30 por minuto).

---

## Desempenho e custos

**Consultas**
- Todas as consultas novas usam índices próprios.
- As listas são paginadas (50 por página).
- A contagem de pendentes conta poucas linhas (`GROUP BY status`, com índice).

**Armazenamento**
- Cada denúncia, entrada do registro ou nonce ocupa poucos bytes.
- O registro e os nonces são limpos sozinhos.
- Os anexos de denúncias são o único item que pode crescer. Mesmo assim, são só os anexos de mensagens denunciadas, por no máximo 180 dias depois da decisão.

**Tráfego e tempo real**
- Um evento pequeno (`mod_reports`) para a equipe a cada denúncia ou decisão.
- Os rascunhos não geram tráfego.

**Migração** (`ALTER TABLE … ADD COLUMN` sem valor calculado e índices parciais)
- Não reescreve tabelas grandes.
- `messages.client_nonce` não tem `CHECK`, de propósito: um `CHECK` faria o banco ler a tabela inteira de mensagens ao migrar. O formato é conferido no código.

**Custos:** nenhum serviço pago, nenhuma dependência nova, nenhuma rede externa.

---

## Testes

**Servidor**
- `papo/test/denuncias.test.js` (12 testes):
  - acesso por cargo;
  - moderador fora do painel;
  - nomeação e histórico;
  - duplicadas e concorrência;
  - canais privados e mensagens diretas;
  - assumir, travar e devolver;
  - decisão com remoção em tempo real;
  - conflito de interesse;
  - hierarquia;
  - dados inválidos e reabertura;
  - evidência com mensagem e conta apagadas, e a limpeza depois de 180 dias;
  - exportação e visão geral.
- `papo/test/envio-atividades.test.js` (9 testes):
  - nonce com uma só mensagem e um só evento;
  - anexos e 5 envios simultâneos;
  - formatos inválidos;
  - o nonce só volta para o autor e some depois de 3 dias;
  - bloqueio continua valendo;
  - quem vê o registro;
  - o que entra (sem conteúdo nem código);
  - canal privado escondido;
  - retenção de 180 dias;
  - nenhuma rota de escrita.
- `upgrade.test.js`: denúncias antigas viram casos.
- `design-tokens.test.js`, bloco da Etapa 9:
  - sem HTML de texto;
  - toda classe `dn-`, `ra-` e `ob-` com estilo;
  - fila por conta, apagada ao sair;
  - a fila dura menos que o nonce;
  - o nonce do app é aceito pelo servidor.

**Navegador**
- `e2e/denuncias.e2e.mjs` e `e2e/envio-atividades.e2e.mjs`: os roteiros completos, inclusive sem conexão, recarregar a página, reconexão, sem duplicar, sair da conta, celular de 360 e 390 px e telas de até 1920 px.
- `e2e/design-system.e2e.mjs`: contraste AA da central, do detalhe e do registro nos três temas.
