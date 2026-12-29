# Segurança e LGPD

Este documento descreve o que o Papo **faz**, o que **não** faz e o que falta para abrir ao público. Não é uma auditoria
profissional: antes de crescer, contrate uma.

## O que está implementado (e coberto por testes automáticos)

| Área | Como |
|---|---|
| **Senhas** | scrypt com sal por pessoa; senha nunca é guardada nem registrada em log |
| **Sessões** | token aleatório de 256 bits; o banco guarda só o hash; cookie `__Host-…` + `Secure` + `HttpOnly` + `SameSite=Strict` em HTTPS; trocar/redefinir a senha derruba as outras sessões (e, desde a Etapa 7, desconecta na hora os aparelhos com o Papo aberto) |
| **Dispositivos e sessões** (Etapa 7) | Configurações › Dispositivos e sessões lista as sessões da própria conta (navegador e sistema deduzidos do User-Agent, início e último uso; sem IP, sem token, sem hash). Cada sessão tem um código público aleatório próprio, usado só para encerrá-la; o servidor confere que ela é da pessoa e não venceu (senão 404, a mesma resposta para "não existe" e "é de outra pessoa"), apaga do banco e derruba a conexão em tempo real daquele aparelho. A sessão atual só termina por "Sair" |
| **Quem pode falar com você** (Etapa 7) | Pedidos de amizade (qualquer pessoa / servidores em comum / ninguém) e conversas novas (amigos e servidores em comum / só amigos) conferidos no servidor, **antes** do bloqueio, para a resposta não revelar se a pessoa bloqueou você. Configurações de outra pessoa nunca saem do servidor |
| **Força bruta** | limite por IP e por conta no login (8 tentativas/15 min por conta); limites de cadastro, busca, envio, convites, pedidos de amizade, recuperação de senha (por IP e por e-mail) |
| **CSRF** | token por sessão + cabeçalho `X-Papo` + conferência de `Origin`/`Host` |
| **XSS** | todo texto entra na tela como texto (nunca HTML); CSP estrita (`default-src 'self'`, sem inline); links com `rel="noopener noreferrer nofollow ugc"` |
| **SQL** | consultas parametrizadas; ids numéricos validados no roteador (`\d{1,15}`) |
| **Autorização** | toda rota confere pertencimento/permissão; quem não é membro recebe 404 (não revela que o servidor existe); cargo e posse vêm só do servidor |
| **Uploads** | tipo real por assinatura (bytes), extensão ignorada; HTML/SVG/executáveis recusados; nome aleatório; entrega com `nosniff` + `CSP sandbox`; limite de tamanho por tipo de conta; bucket S3 **privado**, acesso só pelo app com checagem de permissão |
| **Amigos e bloqueio** | bloqueio vale nos dois sentidos para DM, pedido e busca; a resposta não revela quem bloqueou quem; limites de pedidos pendentes e de amigos |
| **Recuperação de senha** | resposta idêntica para e-mail existente ou não; só e-mail **confirmado** recebe link; token aleatório (hash no banco), uso único (`UPDATE … RETURNING`), validade configurável, invalida na troca |
| **Cabeçalhos** | CSP, HSTS (em produção), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, COOP/CORP |
| **Produção** | o servidor **recusa iniciar** sem `DATABASE_URL`, sem `SECURE_COOKIES=1` ou sem S3 válido (ou `ALLOW_LOCAL_STORAGE=1` explícito) |
| **Papo Plus pago** (Etapa 8, desligado) | O servidor é a autoridade: benefícios leem só `users.plus_until`; o Plus pago só nasce de pagamento **aprovado e confirmado consultando o provedor** (o corpo do aviso não é usado); aviso sem assinatura válida → 401; aviso repetido processado uma vez (`billing_events` único); estado do pagamento só anda para a frente; valor/moeda divergentes → "em análise", sem Plus, alerta; provedor fora do ar → 503 e nada muda; reembolso/contestação tiram só aquele período; concessão da equipe e período pago em colunas separadas (o painel não remove Plus pago; reembolso não apaga concessão); nenhum segredo de provedor no app. Nenhum provedor real integrado (`docs/PAPO-PLUS.md`) |
| **Central de denúncias** (Etapa 9) | Só a equipe do Papo (proprietário, administradores e **moderadores do Papo**) acessa `/api/mod/*`; os outros recebem 404. Moderador não acessa `/api/admin/*` (nada de suspender, excluir, Plus ou nomear). Ninguém decide denúncia sobre a própria mensagem; apagar a mensagem exige cargo acima do autor (proprietário > administrador > moderador > conta); as recusas ficam registradas como "negada". Só denuncia quem vê a mensagem (canal privado e conversa alheia: 404). Uma denúncia aberta por mensagem e uma por pessoa (índices únicos parciais; concorrência resolvida no banco). Anexos de mensagens denunciadas ficam guardados como evidência até 180 dias depois da decisão, e só a equipe os abre. O evento em tempo real leva só o número de pendentes, e só para a equipe. Quem denunciou vê a situação, nunca a decisão nem quem decidiu (`docs/MODERACAO.md`) |
| **Envio sem duplicar** (Etapa 9) | Cada mensagem leva um nonce aleatório; o servidor devolve a mensagem existente para o mesmo (autor, nonce) — índice único parcial, também com tentativas simultâneas — e recusa (409) o mesmo nonce em outro canal. O nonce só volta para o autor e é apagado depois de 3 dias. Bloqueios, permissões e limites de envio continuam valendo para cada tentativa. A fila e os rascunhos ficam só no aparelho, por conta, e são apagados ao sair da conta ou quando o servidor encerra a sessão |
| **Registro de atividades do servidor** (Etapa 9) | Só o servidor escreve (não há rota para alterar ou apagar); vê o dono e quem tem gerenciar o servidor, expulsar ou banir (membro comum 403, não membro 404); entradas de canais que a pessoa não vê não chegam a ela (canal apagado: vale o que ele era na hora); nunca guarda conteúdo de mensagem nem código de convite; apagado depois de 180 dias |
| **Friend-PC** (Etapa 10) | Só o dono inicia, troca e encerra a própria transmissão (o estado é de quem pediu). Som da tela exige a permissão de transmitir (403); interação e bloqueios só durante a transmissão (409), zerados ao parar e ao trocar de sessão; perder a permissão no meio encerra a transmissão e desliga as faixas. Ponteiro e marcações vão por canais de dados **dentro das conexões da sala** (a sinalização só passa entre pessoas da mesma sala, então ninguém de fora descobre nem alcança a transmissão); cada aparelho confere cada mensagem com o estado publicado pelo servidor (interação ligada, pessoa não bloqueada, remetente na sala), descarta o formato errado, o tamanho > 8 KB e o excesso (90/s, rajada 180), e só aceita "limpar tudo" do dono da tela. Interação desligada por padrão a cada transmissão (consentimento explícito e revogável). Nada é gravado (sem `MediaRecorder`; marcações só na memória, apagadas ao sair); a captura é só da fonte escolhida; nenhuma entrada de teclado/mouse ou comando vai ao computador de ninguém — não há controle remoto. No app do Windows o som usa a captura que deixa o próprio Papo de fora, para as vozes da chamada não voltarem (`docs/FRIEND-PC.md`) |
| **Notificações push** (Etapa 11) | O servidor só aceita e só envia para endereços de push dos serviços conhecidos (Google/FCM, Mozilla, Microsoft/WNS, Apple), em HTTPS, porta padrão, sem usuário/senha na URL. Antes da Etapa 11 qualquer endereço era aceito, e o servidor do Papo fazia pedidos para onde a pessoa mandasse — inclusive endereços internos da rede (SSRF). Inscrições antigas que não passam na regra são ignoradas no envio. `PUSH_ALLOWED_HOSTS` troca a lista, se for preciso. Teste: `auditoria-final.test.js` |
| **Sair da conta** (Etapa 11) | "Sair" apaga a sessão **e** derruba na hora as conexões em tempo real abertas com ela (outras abas do mesmo navegador recebem o aviso e voltam ao login). Antes, a aba que ficava aberta continuava recebendo mensagens até recarregar. A aba que clicou em "Sair" (identificada pelo `X-Papo-Conn`) não recebe o aviso, porque já vai sozinha para a tela de entrada — com o aviso, havia duas navegações seguidas. Os outros aparelhos da pessoa não são afetados. Teste: `auditoria-final.test.js` |
| **Compressão** (Etapa 11) | O próprio app comprime só os arquivos do site (HTML, JS, CSS, SVG, manifesto) com brotli/gzip. As respostas da API **não** são comprimidas pelo app, para não abrir espaço a ataques que medem o tamanho de respostas com segredo (BREACH). Atenção: o Render (hospedagem atual) comprime **todas** as respostas, inclusive a API (conferido em 2026-12-29), e o `deploy/Caddyfile` faz o mesmo (`encode zstd gzip`). O risco fica baixo porque o cookie é `SameSite=Strict` (outro site não consegue fazer pedidos autenticados para medir respostas), mas o ideal é limitar a compressão aos arquivos do site quando a configuração da hospedagem permitir |
| **App instalado (PWA)** (etapa final) | O Service Worker (`public/sw.js`) **não responde** a nada em `/api/`, `/files/` e `/downloads/`, a pedidos que não sejam GET, a outros endereços nem ao app do Windows: esses pedidos vão direto para a rede, com as mesmas regras de sessão, CSRF, CORS e cache (`no-store`) de antes. Páginas sempre vêm da rede; só quando não há conexão aparece a página "Sem conexão", que não tem dado nenhum de conta. O único cache guarda os 6 arquivos públicos dessa página, baixados sem cookies (`credentials: 'omit'`): mensagens, conversas, arquivos e dados de login nunca passam por ele. Sair da conta, sessão expirada e sessão encerrada em outro aparelho continuam valendo na hora, porque o servidor confere cada pedido. Versão nova: o Service Worker novo apaga os caches antigos do PAPO ao ativar, e quem está com o app aberto vê "Uma versão nova do PAPO está disponível" (com confirmação se estiver numa chamada). A CSP, o CORS e a autenticação **não mudaram** (`worker-src 'self'` e `manifest-src 'self'` já existiam). Testes: `pwa.test.js` e `e2e/pwa.e2e.mjs` |
| **Segredos** | nada no código; tudo por variáveis de ambiente; `.env`/`papo.env` fora do Git; senhas de TURN temporárias (HMAC) |
| **Desktop** | `sandbox` + `contextIsolation`; navegação restrita; permissões de mídia só para o servidor do Papo; HTTPS obrigatório no endereço; certificados inválidos não são ignorados |
| **Infra (arquivos)** | banco sem porta publicada; app sem porta publicada (só o proxy); contêiner sem privilégios (`no-new-privileges`, `cap_drop: ALL`, sistema de arquivos somente leitura); unidade systemd endurecida; coturn bloqueia relay para redes privadas |

## LGPD — mapa de direitos e obrigações

| Tema | Situação |
|---|---|
| Acesso / portabilidade (art. 18, II e V) | **Baixar meus dados** (JSON): conta, e-mail, servidores, mensagens, reações, amigos, bloqueados, arquivos, registros de acesso, denúncias feitas (com a situação de cada uma, desde a Etapa 9) |
| Correção (art. 18, III) | editar perfil, nome de usuário, senha e e-mail |
| Eliminação (art. 18, VI) | **Excluir conta** apaga perfil, mensagens, arquivos, vínculos, amizades e os servidores de que a pessoa é dona |
| Remover só o e-mail | **Configurações → Minha conta → Remover e-mail** |
| Registros de acesso (Marco Civil, art. 15) | guardados por 6 meses (`ACCESS_LOG_DAYS`), **sobrevivem à exclusão da conta** (obrigação legal) e são apagados automaticamente |
| Base legal / finalidades / compartilhamento | descritos em `papo/public/legal/privacidade.html` (modelo a completar) |
| Minimização | e-mail é opcional; não pedimos telefone/documento/localização; sem cookies de publicidade nem rastreadores de terceiros |
| Menores | cadastro exige declaração de 18+; **uma declaração não é verificação de idade** (veja pendências) |
| Incidentes (art. 48) | **processo não definido neste repositório**: defina quem avisa a ANPD e os titulares |
| Operadores e transferência internacional | listar no texto de privacidade: hospedagem, bucket S3, SMTP, TURN, e o país de cada um |

## Limites honestos (o que o Papo NÃO faz)

- **Sem criptografia de ponta a ponta.** Mensagens e arquivos ficam no servidor; quem o administra tem meios técnicos de ler.
  Chamadas são criptografadas entre os navegadores (DTLS-SRTP), mas sem verificação de identidade de ponta a ponta.
- **Chamadas expõem o IP** dos participantes entre si (P2P). Os Termos avisam.
- **Qualidade do compartilhamento de tela** (720p/1080p) é limitada no navegador; o servidor não vê o vídeo.
- **Ponteiro e marcações do Friend-PC não passam pelo servidor** (vão direto entre os aparelhos da chamada): o servidor valida
  a participação e guarda as permissões, e cada aparelho confere cada mensagem. Um aplicativo modificado consegue desenhar só
  na própria cópia; os outros descartam. Quem assiste sempre pode fotografar ou filmar a própria tela — o Papo não impede
  captura do lado de quem recebe.
- **Som do computador no navegador** (tela inteira no Chrome/Edge) pode levar as vozes da chamada: o Papo começa com ele
  pausado e só envia se a pessoa confirmar. Garantia contra eco só no app do Windows (10 versão 2004+) e em abas.
- **Sem autenticação em dois fatores (2FA)**, sem verificação obrigatória de e-mail no cadastro, sem aviso de entrada em aparelho novo (dá para ver e encerrar as sessões em Configurações › Dispositivos e sessões). O 2FA ficou de fora da Etapa 7 de propósito: fazer direito exige uma chave nova de produção para cifrar os segredos, códigos de recuperação, entrada em duas fases e um processo de suporte — e a interface não mostra nenhum botão de 2FA enquanto isso não existir.
- **Limitadores em memória** (zeram ao reiniciar; não valem entre várias instâncias).
- **O limite de login por conta pode travar a conta por 15 minutos**: quem souber o nome de usuário de alguém consegue errar a senha 8 vezes e impedir o login legítimo por um tempo (o limite existe para barrar adivinhação de senha; é a troca habitual entre os dois riscos). Auditoria da Etapa 11: aceito, a rever se houver abuso.
- **Microfone mutado pelo servidor, "Falar" e som da tela no Friend-PC dependem da cooperação do aplicativo**: as chamadas são P2P, então o servidor tira a permissão, avisa todos e o app oficial desliga as faixas, mas um aplicativo modificado consegue continuar mandando áudio para quem está na sala. Vídeo sem permissão é recusado na sinalização. Só um servidor de mídia (SFU) resolveria por completo.
- **Administradores podem conceder Plus a si mesmos** pelo painel (a ação fica no histórico de administração). É uma decisão de confiança na equipe, não uma falha.
- **Cadastro, pedido de amizade e conversa nova** revelam se um nome de usuário existe (inerente a encontrar pessoas pelo nome).
- **Busca de pessoas** permite descobrir se um nome de usuário existe (inerente a encontrar amigos); há limite de 30 buscas/min e mínimo de 3 letras.
- **Sem moderação automática** de conteúdo e sem hash de imagens ilegais. Desde a Etapa 9 há uma central de denúncias no app (Configurações › Denúncias, para a equipe do Papo), com moderadores do Papo nomeados pela administração; a análise é feita por pessoas. O prazo de guarda das denúncias ainda está como `[PRAZO]` na Política de Privacidade (decisão da equipe).
- **Instaladores sem assinatura de código** (SmartScreen avisa).
- **Atualização automática do desktop** não foi testada com duas versões reais.
- **Backups contêm dados já excluídos** até expirarem.

## Antes de abrir ao público (checklist)

1. Revisão **jurídica** de Termos e Privacidade (preencher controlador, DPO/canal do titular, operadores, país, prazos).
2. Definir o **processo de resposta a incidentes** e a política de retenção de backups.
3. Canal de **denúncias** funcionando e alguém responsável por responder rápido.
4. Decidir sobre **verificação de idade** (ECA Digital) e sobre **2FA**.
5. **Pentest/auditoria** independente, principalmente: autorização por rota, uploads, fluxos de e-mail/senha, sinalização de chamadas. A auditoria da Etapa 11 (`docs/RELATORIO-FINAL.md`) foi feita pela própria equipe de desenvolvimento e **não substitui** uma auditoria independente.
6. Habilitar **versionamento e criptografia** no bucket; restringir a chave S3 ao bucket do Papo (permissão mínima).
7. SPF, DKIM e DMARC do domínio de e-mail.
8. Aplicar atualizações de segurança do SO/Docker regularmente (`unattended-upgrades` no Ubuntu).
9. Conferir o login por SSH do VPS: só chave, sem senha, sem root (fail2ban opcional).
10. **Antes de ligar a assinatura do Plus:** credenciais e segredo do aviso só nas variáveis do servidor; adaptador do provedor testado no ambiente de teste dele com o roteiro de `plus-cobranca.test.js`; Termos e Privacidade com pagamento, reembolso e o provedor como operador (lista completa em `docs/PAPO-PLUS.md`, seção 9).
