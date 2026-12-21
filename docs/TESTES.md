# Testes: o que existe, como rodar e o que cobre

Resultados da última execução completa (2026-12-18, terceira etapa + conclusão do armazenamento no PostgreSQL, Windows 10, Node 24, i7-4770 / 15 GB):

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
- **Moderação (`moderation.test.js`):** proprietário reconhecido e protegido; hierarquia (administrador não mexe no proprietário nem em outros administradores; tentativas negadas registradas); motivo obrigatório e duração válida; banir desconecta na hora (com os dados da suspensão), revoga sessões em todos os aparelhos, apaga as inscrições de push e recusa o login com os dados da tela de suspensão; permanente, retirada manual e **expiração automática**; sessão que escapou por corrida não vale; aparelho de conta banida não cria contas (contas existentes ainda entram nele); mesmo IP só gera alerta; limite por aparelho; exclusão definitiva sem órfãos (contagem tabela a tabela, bytes da imagem apagados) e histórico sem dados pessoais; histórico sem rota de alteração.
- **Rich Presence com imagens (`activityArt.test.js`):** capa só para jogos do catálogo (nome exato normalizado, nada de "parecido"), o aparelho não escolhe a capa, cache do CDN, lista fechada de IDs (não é proxy aberto), resposta que não é imagem descartada, só logado; imagem enviada conferida por tipo/tamanho/assinatura, endereço por hash, liberada da memória quando não é mais usada.
- **Molduras de perfil (`frames.test.js`):** catálogo igual no app e no servidor (8: 3 gratuitas, 5 Plus); conta gratuita equipa as gratuitas e recebe 403 nas 5 do Plus (e 400 em moldura inventada), sem mexer na que já estava salva; conta Plus equipa e remove as 8 e outra pessoa vê cada uma; a escolha continua depois de sair e entrar (e em outro aparelho) e entra na exportação de dados; Plus vencido: ninguém vê mais a exclusiva, a escolha fica guardada, não dá para equipar outra exclusiva (gratuita sim) e volta ao renovar; quem está com o app aberto recebe o perfil sem a moldura quando o Plus vence sozinho (uma vez só).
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
| Celular / Safari / Firefox | só Chrome/Edge (Chromium) foi usado |

## Como rodar tudo

```bash
cd papo && npm install && npm test          # servidor
cd papo && npm run test:e2e                 # navegador (precisa de Chrome ou Edge; CHROME_PATH opcional)
cd papo && npm run carga -- --users 100 --seconds 30
npm install && npm test && npm run test:e2e # desktop (na raiz)
```
