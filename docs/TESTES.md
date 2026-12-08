# Testes: o que existe, como rodar e o que cobre

Resultados da última execução completa (2026-12-08, Windows 10, Node 24, i7-4770 / 15 GB):

| Conjunto | Comando | Resultado |
|---|---|---|
| Servidor (API, segurança, banco, migração, tempo real, S3, e-mail) | `cd papo && npm test` | **76/76** em PostgreSQL nativo (v19, embutido) e **76/76** em PGlite (`TEST_DB=pglite`) |
| Navegador real: amigos, bloqueio, recuperação de senha | `cd papo && npm run test:e2e` | 13/13 |
| Navegador real: chamada com áudio e vídeo (2 navegadores) | idem | 4/4 |
| Desktop: validação de endereço | `npm test` (raiz) | 6/6 |
| Desktop em Electron real (dev **e** `Papo.exe` empacotado) | `npm run test:e2e` (raiz) | 8/8 |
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
- **Banco:** migrations (idempotência e checksum), transações com retry, busca de texto, UTF-8 obrigatório.
- **Migração SQLite → PostgreSQL:** base legada sintética com 3.000+ mensagens: contagem e checksum por tabela, senhas e sessões preservadas, Plus preservado, sequências de ids continuam, dry-run sem efeito, recusa de destino não vazio.
- **Tempo real:** eventos entre dois clientes, reconexão e re-sincronização.

## O que foi verificado fora da suíte (uma vez, manualmente)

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
| Compartilhamento de tela em teste automático | exige seleção de tela; só testado manualmente em versões anteriores |
| Atualização automática do desktop | precisa de duas versões publicadas num servidor https |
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
