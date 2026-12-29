# Testes: o que existe, como rodar e o que cobre

Resultados da última execução completa (2026-12-29, etapa final — PWA e central oficial de downloads, Windows 10 build 19045, Node 24, Chrome 159, Edge 159, Electron 45.8.2):

| Conjunto | Comando | Resultado |
|---|---|---|
| Servidor | `cd papo && npm test` | **358/358** (78 grupos; Etapa 12: 337 + 21 de `pwa.test.js`) |
| Navegador real (Chrome), 26 arquivos | `cd papo && npm run test:e2e` | **1124/1124** verificações (Etapa 12: 1018 + 81 de `pwa.e2e.mjs` + 25 de `site-downloads.e2e.mjs`) |
| No Edge: Friend-PC, PWA e central de downloads | `CHROME_PATH=".../msedge.exe" node test/e2e/run.mjs friendpc.e2e.mjs pwa.e2e.mjs site-downloads.e2e.mjs` | **123/123 · 81/81 · 25/25** |
| Desktop: unidade | `npm test` (raiz) | **33/33** |
| Desktop em Electron real: atividade automática · compartilhar tela · Friend-PC com som real | `node desktop/test/activity.e2e.mjs` · `screen.e2e.mjs` · `friendpc.e2e.mjs` (raiz) | **22/22 · 20/20 · 21/21**. `desktop.e2e.mjs` não foi rodado nesta etapa (abre o app no servidor oficial); deu 13/13 numa execução autorizada à parte, no mesmo dia, antes desta etapa |
| `Papo.exe` empacotado de teste (2.1.0, gerado fora do projeto, não distribuído) | roteiro com o Playwright `_electron`, contra um servidor local, com a atualização desligada e perfil temporário | abre na tela de entrada; nome, versão 2.1.0 e ícone conferidos; login funciona |

Novos na etapa final: `papo/test/pwa.test.js` (servidor e lógica: manifesto, pixels dos ícones, Service Worker executado
isolado com cache e rede falsos — nunca responde por `/api/`, `/files/`, `/downloads/`, POST, outros endereços nem pelo app do
Windows —, CSP de `/instalar` e `/offline.html`, `build` de `/api/health` e `PAPO_BUILD_ID`), `papo/test/e2e/pwa.e2e.mjs`
(critérios de instalação do próprio Chrome/Edge, Service Worker, cache, sem internet e volta da internet, sair, sessão
encerrada, aviso de versão nova, Service Worker v1 → v2, `/instalar` com identificação de Android, iPhone no Safari, iPhone em
outro navegador e computador, 8 larguras) e `papo/test/e2e/site-downloads.e2e.mjs` (central de downloads do site com os
cabeçalhos de `site/vercel.json`, resposta do GitHub simulada e com falha, 8 larguras). Detalhes e a separação entre teste
real e simulado em `docs/RELATORIO-PWA-DOWNLOADS.md`.

Ajuste num teste novo (etapa final): na regressão completa, `pwa.e2e.mjs` falhou duas vezes no login do "outro aparelho"
(sozinho, passava). Uma rodada que registrou cada login mostrou **429**: a suíte inteira leva uns 13 minutos, todos os
arquivos usam o mesmo servidor e o mesmo IP (`127.0.0.1`), e os 9 logins dos arquivos anteriores mais os 2 deste passavam do
limite de 10 logins por IP em 15 minutos. No teste, cada pessoa e o "outro aparelho" passaram a ter o próprio IP
(`X-Forwarded-For`, aceito pelo servidor de teste com `TRUST_PROXY=1`, como nos testes do servidor). O limite não mudou.
Quem escrever um teste de navegador novo com vários logins deve fazer o mesmo.

Execução anterior (2026-12-29, Etapa 12 — identidade visual), mantida para comparação:

| Conjunto | Comando | Resultado |
|---|---|---|
| Servidor | `cd papo && npm test` | **337/337** (74 grupos; Etapa 11: 309 + 28 de `identidade-visual.test.js`) |
| Navegador real (Chrome), 24 arquivos | `cd papo && npm run test:e2e` | **1018/1018** verificações (Etapa 11: 957 + 61 de `identidade.e2e.mjs`) |
| Friend-PC no Edge | `CHROME_PATH=".../msedge.exe" node test/e2e/run.mjs friendpc.e2e.mjs` | **123/123** |
| Desktop: unidade | `npm test` (raiz) | **33/33** |
| Desktop em Electron real: servidor oficial, offline · atividade automática · compartilhar tela · Friend-PC com som real | `node desktop/test/desktop.e2e.mjs` · `activity.e2e.mjs` · `screen.e2e.mjs` · `friendpc.e2e.mjs` (raiz) | `desktop.e2e.mjs` **não rodado** na Etapa 12 (abre o app no servidor oficial, e a etapa proibia acesso externo; 13/13 na Etapa 11) · **22/22 · 20/20 · 21/21** (Friend-PC parou em 14/15 numa rodada, com o seletor de telas sem listar a janela de teste a tempo, e deu **21/21** rodando sozinho) |
| Carga local (500 pessoas, 10 salas de 50, 0,1 msg/s, 30 s) | `cd papo && npm run carga -- --users 500 --room 50 --seconds 30 --rate 0.1` | 75.050/75.050 entregas, 0 erros, envio p99 14 ms, entrega p99 16 ms, 71 MB |

Novos na Etapa 12: `papo/test/identidade-visual.test.js` (servidor: traçado único do símbolo, ícones PNG/ICO, avatares
padrão, formas de presença, estrutura da tela, textos novos, emojis do Plus sem o violeta antigo, guia da marca e
inventário de terceiros) e `papo/test/e2e/identidade.e2e.mjs` (símbolo em 16–64 px, avatares em 24 px, 7 larguras × 3
temas sem rolagem lateral e com contraste dos status ≥ 3:1, Tab pela doca, menus, configurações, amigos). Detalhes em
`docs/RELATORIO-IDENTIDADE-VISUAL.md`.

Novos na Etapa 11: `papo/test/auditoria-final.test.js` (servidor: push só para serviços conhecidos/SSRF, "Sair" derruba as abas da
mesma sessão, carga inicial em lote idêntica à visão de cada servidor, compressão dos arquivos do site e API sem compressão,
ícone/banner animado de servidor sem Plus) e `papo/test/e2e/auditoria-final.e2e.mjs` (varredura visual de 12 telas × 9 larguras ×
3 temas e medição de vazamentos; `AUD_TELAS=` roda só algumas partes). `scripts/carga.js` foi corrigido (guardava só o último
cookie e todo pedido depois do cadastro dava 401).

Ajuste num teste existente (Etapa 11): `frames.e2e.mjs` sai da conta pela API com a aba da Ana aberta. Desde a correção de
"Sair", essa aba volta para o login na hora, e a tela de entrada sempre registra no console o 401 de "quem está logado?" e o 404
do instalador local (acontece em qualquer visita a `/entrar` sem sessão). O teste deixa de vigiar o console **só dessa aba** a
partir dali e ganhou a verificação "esta aba volta para o login". Na primeira execução completa da Etapa 11, `frames.e2e.mjs` e
`envio-atividades.e2e.mjs` falharam por causa da correção de "Sair" (o segundo revelou uma corrida real, corrigida no servidor);
os números da tabela acima são da execução seguinte, completa, com tudo corrigido.

Execução anterior (2026-12-28, Etapa 10), mantida para comparação:

| Conjunto | Comando | Resultado |
|---|---|---|
| Servidor | `cd papo && npm test` | **301/301** (62 grupos; Etapa 9: 286 + 9 do Friend-PC + 6 do Design System) |
| Navegador real (Chrome), 22 arquivos (lista em `papo/test/e2e/run.mjs`; o da Etapa 10 é `friendpc.e2e.mjs`) | `cd papo && npm run test:e2e` | **942/942** verificações (Etapa 9: 819 + 123 do Friend-PC) |
| Friend-PC no Edge | `CHROME_PATH=".../msedge.exe" node test/e2e/run.mjs friendpc.e2e.mjs` | **123/123** |
| Desktop: unidade | `npm test` (raiz) | **33/33** |
| Desktop em Electron real: servidor oficial, offline · atividade automática · compartilhar tela · Friend-PC com som real | `node desktop/test/desktop.e2e.mjs` · `activity.e2e.mjs` · `screen.e2e.mjs` · `friendpc.e2e.mjs` (raiz) | **13/13 · 22/22 · 20/20 · 21/21** |

Ajuste num teste existente (Etapa 10): `call-layout.e2e.mjs` confere que nada cobre a imagem em tela cheia. A camada de marcações
do Friend-PC fica de propósito sobre o vídeo; o teste passou a aceitá-la **só** se estiver transparente (nenhum pixel pintado) e
sem pegar cliques — qualquer outra coisa por cima continua reprovando.

O que cada etapa acrescentou está em [REDESIGN.md](REDESIGN.md). A tabela abaixo é a execução de 2026-12-18 (terceira etapa +
conclusão do armazenamento no PostgreSQL, i7-4770 / 15 GB), mantida como histórico do que cada conjunto cobre:

| Conjunto | Comando | Resultado |
|---|---|---|
| Servidor (API, segurança, banco, migrações, tempo real, S3, e-mail, arquivos no banco, Plus/administração, moderação, Rich Presence com imagens, molduras de perfil, **atualização do banco da versão publicada no Render**) | `cd papo && npm test` | **130/130** em PostgreSQL nativo (embutido) |
| Navegador real (Chrome): 11 roteiros — amigos, layout/celular, social, mensagens, perfil (avatar/banner), chamada com áudio/vídeo/tela, palco da chamada (**tela cheia do compartilhamento: preenche na proporção, redimensionar em tela cheia, sem congelar, sair e voltar, tela cheia aninhada, prévia da própria tela inteira escondida, coluna lateral no modo acoplado**), Papo Plus e administração, moderação, capas de atividade, **molduras e painel do perfil (8 molduras, conta gratuita × Plus, apresentação do Plus, 403 pela API, outra pessoa vê na hora, sair e entrar, Plus retirado e renovado, balão de status, celular e janela baixa, desempenho)** | `cd papo && npm run test:e2e` | **243/243** verificações |
| Desktop: escolha do servidor (sem tela de endereço; endereço antigo ignorado) + detector de atividade (jogos, aplicativos, música, ícones, capas) | `npm test` (raiz) | 18/18 |
| Desktop em Electron real: abre direto o servidor oficial (sem tela de endereço), endereço salvo por versão antiga ignorado e apagado, servidor "dormindo", offline com "Tentar de novo" | `npm run test:e2e` (raiz) | 13/13 (código-fonte) e 13/13 (`Papo.exe` 2.1.0 empacotado, `PAPO_EXE=…`) |
| Desktop: compartilhar tela (seletor, tela inteira, janela, cancelar) + maximizar/restaurar/redimensionar durante a chamada + **tela cheia real da janela (preenche na proporção, sair pelo botão, aninhada, Esc de verdade, volta maximizada ou ao tamanho pequeno)** | `npm run test:e2e:tela` (raiz) | **20/20** |
| Desktop: atividade automática — **ligada por padrão**, jogo com capa oficial e ícone do programa, aplicativo, **música real numa sessão de mídia do Windows com a capa do álbum**, "Aplicativos"/"Mostrar imagens", escolha salva respeitada | `npm run test:e2e:atividade` (raiz; usa o Chrome para a música) | 22/22 |
| Carga local | `cd papo && npm run carga -- --users 500 --room 50 --seconds 30 --rate 0.1` | veja [ARQUITETURA.md](ARQUITETURA.md) |

Os testes do servidor sobem um PostgreSQL **real** (embutido, descartável) e o Papo numa porta aleatória, com **clientes independentes**
(cada um com cookies, CSRF e IP próprios), como computadores diferentes. Também aceitam `TEST_DATABASE_URL=postgres://…` para rodar
contra um PostgreSQL de homologação.

## O que os testes do servidor cobrem

- **Contas:** cadastro, login, sessão, troca de senha (derruba outras sessões), troca de nome de usuário, exportação e exclusão (LGPD).
- **Servidores:** criar, convites (inclusive **concorrência**: `max_uses` com várias pessoas ao mesmo tempo), cargos, permissões, banimento, expulsão, transferência de posse.
- **Mensagens:** criar, editar, apagar, responder, reagir, mencionar, fixar, busca sem acento, leitura/não lidas, DMs.
- **Social:** pedido de amizade (inclusive pedidos cruzados), aceitar, recusar, remover, bloquear/desbloquear, busca de pessoas, bloqueio impedindo DM.
- **E-mail:** confirmação, recuperação de senha de ponta a ponta (com captura do e-mail), uso único do link, expiração, limite por e-mail, não revelar contas, remover e-mail; **sem SMTP** o servidor informa que o recurso está indisponível.
- **Segurança:** força bruta, SQL injection, XSS, CSRF/origem, escalada de privilégio, acesso de quem está fora do servidor, cabeçalhos.
- **Uploads:** tipo real por assinatura, limites, quem pode baixar (membros do canal/DM), imagens animadas só com Plus, limpeza de órfãos.
- **Armazenamento S3:** SDK oficial contra um emulador S3 local (envio, leitura com `Range`, remoção, limpeza, falta de credenciais).
- **Banco:** migrations (idempotência e checksum; checksum igual com LF ou CRLF, alteração real recusada), transações com retry, busca de texto, UTF-8 obrigatório.
- **Migração SQLite → PostgreSQL:** base legada sintética com 3.000+ mensagens: contagem e checksum por tabela, senhas e sessões preservadas, Plus preservado, sequências de ids continuam, dry-run sem efeito, recusa de destino não vazio.
- **Tempo real:** eventos entre dois clientes, reconexão e re-sincronização.
- **Arquivos no PostgreSQL (`STORAGE=db`):** avatar/banner continuam depois de apagar a pasta de dados (como o disco do Render), em outra sessão; troca gera endereço novo e apaga o antigo; arquivo em vários pedaços com `Range`; imagem perdida volta ao padrão e avisa quem está online.
- **Atualização do banco existente (`upgrade.test.js`):** banco no estado da versão publicada (migrations 001–005 com os mesmos registros do migrador publicado, arquivos no disco) aberto pelo Papo novo como **processo separado** com as variáveis do Render (`NODE_ENV=production`, `RENDER=true`, `STORAGE=local` antigo): aplica 006–008, checksums conferidos, contas/mensagens/Plus/e-mail intactos, sessão antiga continua válida, arquivos ainda no disco copiados para o banco (byte a byte, originais preservados), imagens já perdidas voltam ao padrão (anexo perdido não apaga a mensagem), envio novo vai para o banco em 2 pedaços; **reinício com a pasta de dados apagada** e `STORAGE=db`: avatar e banner continuam em outro aparelho e para outra pessoa; sem `STORAGE` também usa o banco; disco local com pasta vazia só avisa e não zera ninguém.
- **Papo Plus e administração:** só administradores (404 para os outros, CSRF obrigatório), conceder/estender/definir data/permanente/remover com histórico, **expiração automática (benefícios e limites voltam ao normal, filtro "expirados")**, regras de validação, aviso na hora para a pessoa, sem escalada de privilégio pelo app.
- **Papo Plus pago (`plus-cobranca.test.js`, Etapa 8):** com um provedor de pagamento DE TESTE (sem rede, sem dinheiro): indisponível sem provedor, pedido e reaproveitamento, aprovado com tempo real, aviso repetido, assinaturas inválidas, corpo do aviso ignorado (sempre consulta o provedor), recusado, falha de comunicação (503) e nova tentativa, valor/moeda divergentes, fila de pagamentos com reembolso e contestação, estado só para a frente, expiração, assinatura recorrente com cancelamento, exclusão de conta, manipulação pelo cliente, separação concessão da equipe × período pago, exportação LGPD. No navegador: `e2e/plus.e2e.mjs` (página, compra simulada, ativação ao vivo, cancelamento, 7 larguras, 3 temas). Detalhes em `docs/PAPO-PLUS.md`.
- **Moderação (`moderation.test.js`):** proprietário reconhecido e protegido; hierarquia (administrador não mexe no proprietário nem em outros administradores; tentativas negadas registradas); motivo obrigatório e duração válida; banir desconecta na hora (com os dados da suspensão), revoga sessões em todos os aparelhos, apaga as inscrições de push e recusa o login com os dados da tela de suspensão; permanente, retirada manual e **expiração automática**; sessão que escapou por corrida não vale; aparelho de conta banida não cria contas (contas existentes ainda entram nele); mesmo IP só gera alerta; limite por aparelho; exclusão definitiva sem órfãos (contagem tabela a tabela, bytes da imagem apagados) e histórico sem dados pessoais; histórico sem rota de alteração.
- **Rich Presence com imagens (`activityArt.test.js`):** capa só para jogos do catálogo (nome exato normalizado, nada de "parecido"), o aparelho não escolhe a capa, cache do CDN, lista fechada de IDs (não é proxy aberto), resposta que não é imagem descartada, só logado; imagem enviada conferida por tipo/tamanho/assinatura, endereço por hash, liberada da memória quando não é mais usada.
- **Molduras de perfil (`frames.test.js`):** catálogo igual no app e no servidor (8: 3 gratuitas, 5 Plus); conta gratuita equipa as gratuitas e recebe 403 nas 5 do Plus (e 400 em moldura inventada), sem mexer na que já estava salva; conta Plus equipa e remove as 8 e outra pessoa vê cada uma; a escolha continua depois de sair e entrar (e em outro aparelho) e entra na exportação de dados; Plus vencido: ninguém vê mais a exclusiva, a escolha fica guardada, não dá para equipar outra exclusiva (gratuita sim) e volta ao renovar; quem está com o app aberto recebe o perfil sem a moldura quando o Plus vence sozinho (uma vez só).
- **Central de denúncias (`denuncias.test.js`, Etapa 9):** quem pode ver a central (conta comum, moderador do Papo, administrador, proprietário; 404 para os outros, também nas rotas do painel); denunciar só o que se vê (canal privado e DM alheia dão 404); denúncias repetidas e **simultâneas** viram um caso só e não contam duas vezes; trava de análise entre moderadores; conflito de interesse e hierarquia recusados e registrados; decidir duas vezes dá 409; reabrir; anexos guardados como evidência depois de apagar a mensagem e a conta, abertos só pela equipe e apagados 180 dias depois da decisão; "Suas denúncias" sem a decisão; aviso em tempo real só para a equipe; nomear e remover moderador (proprietário protegido, conta suspensa recusada). `upgrade.test.js` confere que as denúncias antigas viram casos sem perder nada.
- **Envio sem duplicar e registro de atividades (`envio-atividades.test.js`, Etapa 9):** a mesma mensagem enviada de novo (inclusive com anexo e com 5 pedidos simultâneos) vira uma linha só, sem outro aviso em tempo real; o mesmo `nonce` em outro canal dá 409; o `nonce` só volta para o autor e é apagado depois de 3 dias; o registro de cada servidor grava as ações de membros, canais, convites, mensagens e cargos, esconde o que aconteceu em canal privado de quem não o vê, e responde 403 para quem não modera.
- **Friend-PC (`friendpc.test.js`, Etapa 10):** som, interação, bloqueios e tipo de captura chegam para a sala, com ids inválidos, repetidos e a própria pessoa limpos e lista fora do formato ou com mais de 10 recusada (400); som e interação só dentro da própria transmissão (409), parar zera tudo; ninguém altera nem encerra a transmissão de outra pessoa; sem a permissão de transmitir não há som (403) e perdê-la no meio encerra a transmissão; perder o acesso ao canal, ser expulso ou sair avisa os outros e corta a sinalização; chamada privada: quem está fora não descobre, não entra e não sinaliza; reconexão da mesma página não duplica e uma página nova encerra a antiga; a sinalização não carrega interação (campos estranhos descartados); conversa direta com bloqueio impede a chamada.
- **Chamadas (sinalização):** recarregar a página no meio da chamada (sessão nova manda os outros refazerem a conexão; mesma sessão não derruba ninguém), STUN padrão.
- **Estrutura por membro:** canal privado não vaza no `server_update`; permissões por pessoa em canais.

## O que foi verificado fora da suíte (uma vez, manualmente)

- **Atualização com o código publicado de verdade** (commit `92662e8`, extraído do Git): a versão publicada cria contas e grava avatar/banner no disco; reiniciada com o disco apagado, o banco aponta para a imagem e `/files` responde 404 (o defeito original, reproduzido); a versão nova abre o **mesmo** PostgreSQL com o `STORAGE=local` antigo, aplica 006–008, mantém sessões e dados, volta as imagens perdidas ao padrão, grava os envios novos no banco e, depois de outro reinício com disco apagado, entrega avatar e banner byte a byte. Rodado duas vezes: cópia publicada com LF (como no Render) e com CRLF (clone no Windows) — a segunda falhava antes da correção do checksum.

- Servidor em `NODE_ENV=production` com **só** as dependências de produção (como a imagem Docker): recusa configuração insegura, usa PostgreSQL, HSTS, cookie `__Host-`.
- Instalador NSIS: instalação silenciosa, execução do app instalado, desinstalação sem sobras.
- Site (`site/`) em Chrome: botão de download com e sem instalador publicado, SHA-256 do arquivo baixado = o exibido, layout de celular sem rolagem horizontal, imagens, âncoras.
- Backup do banco (PGlite) + **restauração** real: 4 usuários, 8 mensagens e 3 amizades voltaram.

## O que NÃO foi testado (e por quê)

| Item | Motivo |
|---|---|
| `docker compose`, imagem Docker, Caddy, nginx, certbot, coturn, systemd, `instalar-ubuntu.sh` | não há Docker/Linux/VPS aqui; só checagem de sintaxe (YAML/shell) e revisão |
| `pg_dump`/`pg_restore` (`backup.sh`, `backup.js` em modo PostgreSQL) | cliente PostgreSQL não instalado aqui |
| SMTP real, S3 real, DNS/HTTPS reais | exigem credenciais e domínio |
| Chamada atravessando NAT/firewall (TURN) | os dois navegadores do teste estão na mesma máquina |
| Atualização automática do desktop | precisa de duas versões publicadas num servidor https |
| Painel e banimentos no servidor oficial | o servidor oficial ainda roda a versão antiga (nada foi publicado); tudo foi testado contra servidores locais |
| Capas reais da Steam pelo servidor | os testes usam uma "loja" falsa local; os 59 IDs e as 59 imagens do CDN real foram conferidos uma vez, à mão (API pública da loja + download do `header.jpg`) |
| Leitura de capa de álbum do Spotify/Media Player | testada de verdade com uma sessão de mídia do Chrome (Media Session); outros apps publicam pela mesma API do Windows, mas não foram abertos aqui |
| Carga com milhares de conexões, banco em outra máquina, vários dias de uso | fora do alcance de uma máquina de desenvolvimento |
| Teste de penetração independente | não substituível por testes do próprio autor |
| Celular / Safari / Firefox | só Chrome/Edge (Chromium) foi usado. O PWA (etapa final) foi testado com largura e identificação de celular simuladas no Chrome e no Edge; nenhum Android ou iPhone físico, e nenhum Safari (WebKit). Lista do que testar no aparelho: `docs/RELATORIO-PWA-DOWNLOADS.md`, seção 8 |
| Instalação real do PWA no sistema e o modo "app instalado" | instalar de verdade criaria atalhos no Windows desta máquina; os critérios de instalação foram conferidos pelo próprio navegador, e a emulação de `display-mode: standalone` não funciona nesta versão do Chrome (o teste avisa em vez de fingir que passou) |
| Friend-PC: som do computador **real** no Chrome/Edge (aba com som, tela inteira com "Compartilhar áudio do sistema") | o navegador de teste usa um seletor falso com som silencioso: só o caminho do som (faixa, envio, volume, pausar, fim, risco de eco) foi provado. O som real foi provado no app do Windows (`desktop/test/friendpc.e2e.mjs`) |
| Friend-PC entre dois computadores e redes diferentes | todos os participantes do teste estão nesta máquina; a latência do ponteiro numa internet real não foi medida |
| Friend-PC no macOS e no Linux | não há essas máquinas aqui |
| Friend-PC no `Papo.exe` empacotado | o instalador novo não foi gerado (publicação não autorizada); testado com o código-fonte em Electron 45.8.2 |

## Como rodar tudo

```bash
cd papo && npm install && npm test          # servidor
cd papo && npm run test:e2e                 # navegador (precisa de Chrome ou Edge; CHROME_PATH opcional)
cd papo && npm run carga -- --users 100 --seconds 30
npm install && npm test && npm run test:e2e # desktop (na raiz)
```
