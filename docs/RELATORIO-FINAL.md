# Relatório final — auditoria, otimização e preparação para o lançamento (Etapa 11/11)

Data: 2026-12-29. Máquina: Windows 10 Pro (build 19045), Intel i7-4770 (8 threads), 15 GB, Node 24.14, Chrome 159, Edge 159,
Electron 45.8.2. Branch `atualizacao-final-papo`, último commit `f93c9be`; todas as alterações das Etapas 1–11 estão **sem
commit**, só nesta máquina.

> **Conclusão em uma frase:** o código do PAPO está funcional e coberto por testes; as falhas de segurança achadas nesta
> auditoria foram corrigidas e o que sobra são limites de projeto documentados (seção 3) — mas **o produto ainda não está
> pronto para o lançamento público**: há bloqueadores que dependem da equipe
> (textos jurídicos, prazos de retenção, versão e assinatura do instalador, backup antes das migrações, teste entre dois
> computadores reais). Esta etapa **não** publicou, não fez deploy, não gerou instalador e não tocou no servidor oficial.

Como ler: **Testado** = rodou de verdade nesta máquina e passou. **Simulado** = rodou, mas com uma parte imitada (câmera falsa,
rede ruim simulada, provedor de pagamento de teste). **Não testado** = só revisão de código ou documentação.

---

## 1. Arquitetura final

```
Navegador / app do Windows (Electron 45)
        │  HTTPS, mesma origem para tela e API
        ▼
Servidor Node 24 (HTTP próprio, sem framework) ── tempo real por SSE + POST
        │                       └─ chamadas: WebRTC em malha (P2P, até 6 por sala); o servidor só sinaliza
        ▼
PostgreSQL (dados + arquivos no banco no Render, ou S3 privado)
```

- **Uma instância só.** Conexões em tempo real, salas de voz e limitadores de pedidos vivem na memória do processo
  (`docs/ARQUITETURA.md`, "Limites de arquitetura").
- **Cliente sem build:** módulos ES puros em `papo/public/js`; CSS com tokens (`docs/DESIGN-SYSTEM.md`).
- **App do Windows = janela do servidor oficial** (`https://papo-api-u1wu.onrender.com`), com isolamento total
  (`contextIsolation`, `sandbox`, sem Node na página) e uma ponte mínima (`papoNative`: atividade, foco, tela).
- **Servidor oficial hoje:** responde, mas roda uma versão das Etapas 1–3 (conferido em 2026-12-29 só com leituras públicas:
  `/api/health` responde `storage: "db"`; `/js/plusPage.js` e `/js/friendpc.js`, das Etapas 8 e 10, dão 404).

## 2. Funcionalidades concluídas

| Área | O que existe | Situação |
|---|---|---|
| Contas | cadastro, login, sessões por aparelho (ver e encerrar), troca de senha/e-mail/nome, recuperação por e-mail, exportação e exclusão (LGPD) | Testado (e-mail com captura local; SMTP real não) |
| Servidores e canais | criar, convites, cargos, permissões por canal, canais privados, categorias, banir/expulsar, transferir posse, registro de atividades | Testado |
| Mensagens | enviar sem duplicar (nonce + fila no aparelho), editar, apagar, responder, reagir, mencionar, fixar, busca sem acento, anexos | Testado |
| Conversas diretas e amigos | pedidos, aceitar, bloquear (nos dois sentidos), privacidade de quem pode falar com você | Testado |
| Perfis | cartão, perfil completo, edição com recorte, molduras (3 grátis + 5 Plus), cor do nome, status | Testado |
| Configurações | central própria: conta, perfil, privacidade, sessões, atividade, Plus, aparência (Escuro/Meia-noite/Claro), acessibilidade, notificações, voz e vídeo | Testado |
| Chamadas | voz, vídeo, tela; palco; tela cheia; volume por pessoa | Testado entre navegadores **na mesma máquina** (sem NAT real) |
| Friend-PC | tela + som do computador, qualidade adaptável, ponteiro e marcações com consentimento, sem controle remoto | Testado (som real no app do Windows); **entre dois computadores: não testado** |
| Papo Plus | benefícios conferidos no servidor; concessão pela equipe; página nova | Testado |
| Plus pago | núcleo pronto e **desligado** (nenhum provedor, credencial ou cobrança) | Simulado (provedor de teste local) |
| Denúncias e moderação | central da equipe, moderador do Papo, hierarquia, evidências, "Suas denúncias" | Testado |
| Painel administrativo | Plus, suspensões, exclusões, nomear moderadores/administradores, histórico | Testado |
| Notificações push | inscrição e envio (agora só para serviços de push conhecidos) | Testado com serviço de push local; push real de navegador não |
| App do Windows | janela do servidor, atividade automática, seletor de tela, Friend-PC com som, atualização automática | Testado com o código-fonte; **instalador novo não gerado** |

## 3. Segurança

**Como foi auditado:** leitura das rotas do servidor uma a uma (contas, servidores, mensagens, social, sessões, push,
atividade, diagnóstico, cobrança, denúncias, administração, voz, arquivos, tempo real), dos módulos de regra (permissões,
moderação, Plus, cobrança) e do `main.js`/preloads do Electron, procurando: injeção de SQL, XSS, CSRF, IDOR (pegar dado de outra
pessoa trocando um número), escalada de privilégio, contorno de permissão, limites de pedidos, reuso de token, pedidos
duplicados, manipulação pelo cliente, vazamento de informação, concorrência e rotas administrativas expostas. Tudo contra
servidores e bancos **locais**; nada contra o servidor oficial.

**Pontos fortes confirmados** (já cobertos por testes): SQL sempre parametrizado; nenhum `innerHTML` no cliente; CSP estrita;
CSRF com token + cabeçalho + origem; cookie `__Host-` `SameSite=Strict`; senhas com scrypt e tempo constante para conta
inexistente; tokens de e-mail de uso único; arquivos conferidos pelos bytes e entregues com `nosniff` + sandbox; quem não é
membro recebe 404; rotas administrativas dão 404 para quem não é administrador; moderador do Papo sem poderes de
administração (conferido em `denuncias.test.js`: 404 em todas as rotas `/api/admin/*`); proprietário protegido; Electron
isolado (conferido ao vivo: `window.require` e `window.process` não existem na página).

**Falhas encontradas e corrigidas nesta etapa (cada uma com teste de regressão em `papo/test/auditoria-final.test.js`):**

| # | Falha | Risco | Correção |
|---|---|---|---|
| 1 | **SSRF pelas notificações push:** o servidor aceitava qualquer endereço como "serviço de push" e depois fazia pedidos para ele — inclusive para endereços internos (ex.: `127.0.0.1`, `169.254.169.254`, a rede interna da hospedagem) | Alto (alguém logado faria o servidor do Papo bater em serviços internos) | só endereços HTTPS dos serviços de push conhecidos (Google, Mozilla, Microsoft, Apple), porta padrão, sem usuário/senha; inscrições antigas fora da regra são ignoradas no envio; `PUSH_ALLOWED_HOSTS` opcional |
| 2 | **"Sair" não fechava as outras abas da mesma sessão:** a sessão era apagada, mas a conexão em tempo real das abas abertas continuava recebendo mensagens até recarregar | Médio (computador compartilhado) | sair derruba na hora as conexões daquela sessão (menos a da própria aba que clicou, que já vai para o login); outros aparelhos não são afetados |

**Riscos conhecidos que ficam (decisões de projeto, documentados em `docs/SEGURANCA.md`):**
- Chamadas P2P: "mutar pelo servidor", a permissão de falar e o som da tela dependem da cooperação do app (um app modificado
  consegue continuar mandando áudio; vídeo sem permissão é recusado na sinalização). Só um servidor de mídia resolveria.
- Limitadores de pedidos na memória (zeram ao reiniciar, não valem para várias instâncias).
- O limite de 8 tentativas de login por conta pode ser usado para travar o login de alguém por 15 minutos.
- Cadastro, pedido de amizade e conversa nova revelam se um nome de usuário existe.
- Administradores podem conceder Plus a si mesmos (fica no histórico).
- O Render comprime todas as respostas, inclusive a API (risco teórico BREACH, mitigado pelo cookie `SameSite=Strict`).
- Sem 2FA; sem criptografia de ponta a ponta; IP visível entre participantes de chamada.
- Esta auditoria foi feita por quem desenvolveu: **não substitui um teste de invasão independente**.

## 4. Desempenho

| Medida (servidor local, sem rede real) | Resultado |
|---|---|
| Carga: 500 pessoas em tempo real, 10 salas de 50, 0,1 msg/s/pessoa, 30 s (código final) | ~50 msg/s; 75.050/75.050 entregas; 0 erros; 0 respostas 429; envio p99 14 ms; entrega p99 16 ms; 71 MB de RAM |
| Carga inicial de quem está em 50 servidores | **49 ms → 9 ms** (resposta idêntica; consultas em lote em vez de N+1) |
| Carga inicial com 5 servidores | 8,5 ms → 5,7 ms |
| Arquivos do site por visita sem cache (40 arquivos) | 998 KB → 258 KB com brotli (o Render já comprimia; o ganho vale para hospedagens sem compressão) |
| App do Windows | janela em 1,9 s; site carregado em 2,8 s; 6 processos; 225 MB de memória privada; CPU parada 0,8%; sozinho numa chamada 1,4%; fechar: 0,18 s, nenhum processo sobra |
| Uso contínuo no navegador: trocar de canal, abrir/fechar Configurações e perfil, 25 vezes cada | **antes:** cada troca de canal deixava 4 ouvintes a mais e cada perfil fechado ficava na memória (+208 ouvintes e +275 ouvintes / 2.575 nós em 25 vezes); **depois:** +0 ouvintes, +0 nós, +0 intervalos, memória estável |

Corrigido também:
- **Vazamentos no cliente** (achados pela medição acima, agora com teste): os ouvintes de arrastar e soltar do chat eram
  acrescentados de novo a cada conversa aberta — e por isso **soltar um arquivo depois de visitar várias conversas o anexava
  várias vezes** (medido: 1 arquivo → 10 anexos e 10 envios); e o perfil completo e o cartão de perfil fechados continuavam
  inscritos nos avisos de amigos/conta, segurando a janela inteira na memória.
- O gerador de carga (`papo/scripts/carga.js`) estava quebrado desde o cookie de aparelho (todo pedido depois do cadastro dava
  401) — sem a correção não dava para medir.

Pontos fracos conhecidos (não corrigidos, documentados): chaves estrangeiras sem índice deixam a **exclusão de conta** lenta com
banco grande; `/api/mentions` confere canal por canal; o limite de 20 reações por mensagem pode passar um pouco com cliques
simultâneos; `plus_checkouts`, `billing_events` e as cópias de mensagens denunciadas não têm limpeza automática. Nenhuma
migração nova foi criada nesta etapa.

## 5. Compatibilidade

| Ambiente | Situação |
|---|---|
| Chrome 159 (Windows) | Testado (todos os roteiros de navegador) |
| Edge 159 (Windows) | Testado (Friend-PC e conferências pontuais) |
| App do Windows (Electron 45.8.2, código-fonte) | Testado |
| `Papo.exe` empacotado com as mudanças das Etapas 4–11 | **Não testado** (instalador não gerado: falta autorização) |
| Larguras 1920, 1440, 1366, 1280, 1024, 820, 768, 390, 360 × temas Escuro, Meia-noite, Claro | Testado (emulação de tela no Chrome; 324 combinações na auditoria visual) |
| Celulares e tablets reais, Safari, Firefox, macOS, Linux | **Não testado** |
| Windows 11 | **Não testado** (só Windows 10) |

**Auditoria visual** (`auditoria-final.e2e.mjs`, capturas de todas as combinações salvas fora do projeto): 12 telas —
conversa de servidor, canal de nome comprido, conversa direta, amigos, perfil, Minha conta, Aparência, Papo Plus, Denúncias,
Painel administrativo, Registro de atividades e palco da chamada — × 9 larguras × 3 temas, com nomes, links e palavras
compridos de propósito. Resultado: nenhuma rolagem lateral, nenhum controle cortado, nenhum texto técnico na tela, contraste AA
em ~30 mil medições, nenhum erro de JavaScript. **Um defeito achado e corrigido:** nas Configurações, uma linha comprida em
Denúncias empurrava o botão de fechar ("ESC") para fora — 6 px cortado em 1024 px e **invisível** em 820 e 768 px. A barra de
abas do Painel administrativo rola de lado no celular de propósito (mostra meia aba seguinte como pista). A identidade azul e
grafite não foi alterada. O Friend-PC tem a própria varredura (7 larguras × 3 temas, `friendpc.e2e.mjs`). Não foram
verificados nesta varredura: cada botão de cada tela clicado um a um (os roteiros de cada etapa cobrem os fluxos principais).

## 6. Testes

| Conjunto | Etapa 10 | Etapa 11 | Tipo |
|---|---|---|---|
| Servidor (`cd papo && npm test`) | 301/301 | **309/309** (+8) | automático, PostgreSQL nativo real |
| Navegador (`cd papo && npm run test:e2e`) | 942/942 (22 arquivos) | **957/957** (23 arquivos; +14 da auditoria visual, +1 em `frames.e2e.mjs`) | Chrome real; câmera/microfone/tela falsos do navegador |
| Friend-PC no Edge | 123/123 | **123/123** | Edge real; mídia falsa |
| Desktop unidade (`npm test`) | 33/33 | **33/33** | automático |
| Electron: servidor/offline · atividade · tela · Friend-PC | 13 · 22 · 20 · 21 | **13 · 22 · 20 · 21** — atividade 18/22 na primeira rodada (logo depois do teste anterior, a música tocada pelo Chrome não apareceu na sessão de mídia do Windows) e **22/22** rodando sozinho | app real; Friend-PC com **som real** nos alto-falantes |

Novos nesta etapa: `papo/test/auditoria-final.test.js` (8 testes: push/SSRF, logout, carga inicial em lote, compressão, Plus em
imagens de servidor) e `papo/test/e2e/auditoria-final.e2e.mjs` (varredura visual: 12 telas × 9 larguras × 3 temas, procurando
rolagem lateral da página e de áreas internas, botão ou texto cortado, "undefined/null/NaN" na tela, contraste abaixo de AA e
erros de JavaScript; e a medição de vazamentos com o teste do anexo duplicado). As correções foram conferidas nos dois sentidos — o
teste passa com a correção e **falha** quando ela é desfeita: push/SSRF, "Sair", ícone animado sem Plus, "ESC" das
Configurações, vazamentos, anexo duplicado e a corrida de "Sair" (abaixo).

**Ajustes em testes existentes (por mudança de comportamento causada por uma correção desta etapa, não para esconder falha):**
- `frames.e2e.mjs`: o teste sai da conta pela API com a aba da Ana aberta. Com a correção de "Sair", essa aba agora volta para
  o login — e a tela de entrada sempre registra no console o 401 de "quem está logado?" e o 404 do instalador local (conferido:
  acontece em qualquer visita a `/entrar` sem sessão). O teste deixa de vigiar o console **só daquela aba** a partir desse
  momento e ganhou uma verificação nova: a aba volta para o login. Os demais vigias de erro continuam.
- Na primeira execução completa, `envio-atividades.e2e.mjs` falhou em "sair" (`ERR_ABORTED`): a própria aba que clicava em
  "Sair" também recebia o aviso e navegava duas vezes. Era defeito da correção, não do teste: a aba que pede para sair ficou de
  fora do aviso (`routes/auth.js`) e o teste do servidor confere isso. Sem essa exclusão a falha se repete 2 de 2 vezes.

## 7. Banco de dados e migrações

- PostgreSQL; esquema por migrações numeradas com checksum (arquivo já aplicado que mude faz o servidor recusar subir).
- 12 migrações. **001–008** existiam até a Etapa 3 (a versão que o servidor oficial aparenta rodar); **009–012** (sessões e notificações; Plus pago; denúncias, registro
  de atividades e nonce) foram testadas **só em bancos de teste**, inclusive partindo de um banco no estado da versão
  publicada (`upgrade.test.js`). Todas só acrescentam colunas, tabelas e índices; nenhuma apaga dados.
- Quais migrações exatamente estão aplicadas no banco oficial **não foi possível verificar** (de propósito: esta etapa não
  acessa o banco de produção).
- Não há migração "para trás": voltar atrás = restaurar o backup feito antes.

## 8. Infraestrutura

| Item | Situação |
|---|---|
| Render (servidor oficial, plano gratuito) | No ar com versão antiga; dorme depois de 15 min sem uso (acordar leva até ~1 min); disco apagado a cada deploy (por isso arquivos no banco) |
| GitHub Releases `Kaka957/papo` | v2.1.0 é a Latest (2026-12-21); a 2.1.0 não se atualiza sozinha (atualização manual uma vez) |
| Docker Compose, Caddy, nginx, certbot, coturn, systemd, `instalar-ubuntu.sh`, `pg_dump` | **Nunca executados** (não há Linux/VPS aqui); só revisão |
| Domínio próprio | não há: o endereço oficial é um subdomínio do Render |
| S3 | não usado no Render (`storage: "db"`, arquivos no banco) |
| SMTP e TURN reais | **não testados aqui** (exigem credenciais); se estão configurados no Render **não foi verificado** (sem acesso às variáveis, de propósito) |
| Monitoramento | só `/api/health`; sem métricas nem alertas configurados |

## 9. Pendências

### 9.1 Bloqueadores de lançamento

| # | Pendência | Quem decide/faz | Situação conferida em 2026-12-29 |
|---|---|---|---|
| B1 | **Termos de Uso e Política de Privacidade** ainda são modelos com campos `[ENTRE COLCHETES]` (controlador, canal do titular, operadores, país, prazos); revisão por advogado | equipe + jurídico | ainda com `[PRAZO]`, `[PRAZO DOS BACKUPS]` e outros campos |
| B2 | **Prazo de retenção das denúncias** (hoje o caso e a cópia do texto não têm limpeza automática; anexos 180 dias) | equipe + jurídico | não definido; nenhum prazo foi inventado |
| B3 | **Backup do banco oficial** antes de aplicar as migrações 009–012 (e teste de restauração) | equipe | não feito (fora do escopo autorizado) |
| B4 | **Aplicar 009–012 no banco oficial** (rodam sozinhas no deploy) | equipe, com autorização | não aplicado |
| B5 | **Versão do próximo instalador** (o `package.json` continua 2.1.0, já publicada) e **geração do instalador** | equipe | não definido / não gerado |
| B6 | **Teste manual do Friend-PC entre dois computadores físicos** (e uma chamada entre duas redes diferentes, que valida o TURN) | equipe | não feito |
| B7 | **Processo de resposta a incidentes** (LGPD art. 48) e alguém responsável pelas denúncias | equipe | não definido |

### 9.2 Importantes, mas não bloqueadores

- Assinatura de código do instalador (sem ela o SmartScreen avisa).
- Plano pago no Render (ou outra hospedagem) para não dormir; serviço TURN para chamadas atrás de NAT restrito.
- SMTP real (sem ele não há recuperação de senha por e-mail) e SPF/DKIM/DMARC.
- Monitor externo de queda e alerta testado.
- Teste de invasão independente.
- Decisões sobre verificação de idade e 2FA.
- Limitar a compressão às respostas que não são da API, quando a hospedagem permitir.
- Provedor de pagamento, credenciais e webhooks do Plus pago — **só se e quando** a equipe decidir cobrar (hoje desligado).
- Testar em Firefox, Safari, celulares reais e Windows 11.

### 9.3 Melhorias futuras

- Índices nas chaves estrangeiras (exclusão de conta com banco grande) — migração nova, testar em banco local.
- Limpeza automática de `plus_checkouts`, `billing_events` e (com prazo definido) das denúncias.
- Ícone/banner animado de servidor sumir **ao vivo** quando o Plus termina (hoje some na próxima carga).
- Duas partes das Configurações (lista de bloqueados em Privacidade e a aba Atividade) ainda cancelam as inscrições só no
  próximo aviso, como o perfil fazia: segura pouca memória e só até o próximo aviso; a medição de vazamentos cobriu a aba
  Minha conta, não todas as abas.
- Servidor de mídia (SFU) para salas maiores e permissões de áudio garantidas no servidor.
- Várias instâncias (eventos por `LISTEN/NOTIFY` ou Redis; limitadores no Redis); métricas.
- Índice `pg_trgm` para a busca de pessoas por nome de exibição.

## 10. Limitações (o que o PAPO não faz)

Sem criptografia de ponta a ponta; chamadas expõem o IP entre participantes; máximo de 6 pessoas por chamada; sem moderação
automática de conteúdo; sem 2FA; uma instância só; o app do Windows depende do servidor oficial estar no ar; o Friend-PC não
dá controle remoto (de propósito: sem teclado, mouse, arquivos ou comandos no computador de ninguém).

## 11. Procedimento de publicação (quando autorizado — nada disto foi executado)

1. **Decidir** os bloqueadores B1, B2, B5 e B7.
2. **Commit** das Etapas 1–11 no branch `atualizacao-final-papo`, revisão e **push** (só com autorização).
3. **Backup do banco oficial** e teste de restauração em outro lugar (B3).
4. **Conferir as variáveis do Render** (`docs/PUBLICACAO.md`, seção 5.1): `STORAGE=db`, `OWNER_USER_ID`; **não** definir
   `PUSH_ALLOWED_HOSTS`; nenhuma variável nova obrigatória.
5. **Deploy do servidor.** As migrações 009–012 rodam sozinhas na subida (B4). Conferir `/api/health` e o log das migrações.
6. **Testes de fumaça no ar:** cadastro, login, servidor, canal, mensagem, DM, amizade, chamada entre duas redes, denúncia,
   painel administrativo, Plus concedido pela equipe.
7. **Instalador:** trocar a versão em `package.json`, `npm run dist` **fora** da pasta `dist/` onde estão os artefatos 2.1.0
   publicados, testar o `Papo.exe` empacotado (`PAPO_EXE=… npm run test:e2e`), publicar no GitHub Releases com instalador,
   `.blockmap` e `latest.yml`, marcar como Latest (`docs/DESKTOP.md`).
8. **Teste do Friend-PC entre dois computadores** com o instalador novo (B6).
9. **Voltar atrás, se preciso:** código anterior + restaurar o backup do passo 3.

## 12. Lista de conferência do lançamento

- [ ] Termos e Privacidade preenchidos e revisados por advogado; `TERMS_VERSION` atualizado
- [ ] Prazo de retenção das denúncias definido, escrito na Privacidade e com limpeza no servidor
- [ ] Processo de incidentes e responsável pelas denúncias definidos
- [ ] Commit, revisão e push autorizados
- [ ] Backup do banco oficial feito, copiado para fora e restaurado em teste
- [ ] Deploy feito; `/api/health` ok; migrações 009–012 aplicadas sem erro
- [ ] Testes de fumaça no ar (lista do passo 6)
- [ ] Chamada entre duas redes diferentes funciona (TURN)
- [ ] Versão do instalador definida; instalador gerado, testado empacotado e publicado com `latest.yml`
- [ ] Friend-PC entre dois computadores: tela e som chegam, a própria voz não volta, ponteiro e marcações funcionam
- [ ] Monitor externo de queda configurado
- [ ] (Se for cobrar) provedor de pagamento escolhido, testado no ambiente de teste dele, Termos com pagamento e reembolso

---

Documentos relacionados: `docs/SEGURANCA.md`, `docs/ARQUITETURA.md`, `docs/TESTES.md`, `docs/PUBLICACAO.md`,
`docs/DESKTOP.md`, `docs/FRIEND-PC.md`, `docs/MODERACAO.md`, `docs/PAPO-PLUS.md`, `docs/DESIGN-SYSTEM.md`, `docs/REDESIGN.md`.
