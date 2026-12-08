# Segurança e LGPD

Este documento descreve o que o Papo **faz**, o que **não** faz e o que falta para abrir ao público. Não é uma auditoria
profissional: antes de crescer, contrate uma.

## O que está implementado (e coberto por testes automáticos)

| Área | Como |
|---|---|
| **Senhas** | scrypt com sal por pessoa; senha nunca é guardada nem registrada em log |
| **Sessões** | token aleatório de 256 bits; o banco guarda só o hash; cookie `__Host-…` + `Secure` + `HttpOnly` + `SameSite=Strict` em HTTPS; trocar/redefinir a senha derruba as outras sessões |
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
| **Segredos** | nada no código; tudo por variáveis de ambiente; `.env`/`papo.env` fora do Git; senhas de TURN temporárias (HMAC) |
| **Desktop** | `sandbox` + `contextIsolation`; navegação restrita; permissões de mídia só para o servidor do Papo; HTTPS obrigatório no endereço; certificados inválidos não são ignorados |
| **Infra (arquivos)** | banco sem porta publicada; app sem porta publicada (só o proxy); contêiner sem privilégios (`no-new-privileges`, `cap_drop: ALL`, sistema de arquivos somente leitura); unidade systemd endurecida; coturn bloqueia relay para redes privadas |

## LGPD — mapa de direitos e obrigações

| Tema | Situação |
|---|---|
| Acesso / portabilidade (art. 18, II e V) | **Baixar meus dados** (JSON): conta, e-mail, servidores, mensagens, reações, amigos, bloqueados, arquivos, registros de acesso |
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
- **Sem autenticação em dois fatores (2FA)**, sem verificação obrigatória de e-mail no cadastro, sem detecção de dispositivos novos.
- **Limitadores em memória** (zeram ao reiniciar; não valem entre várias instâncias).
- **Busca de pessoas** permite descobrir se um nome de usuário existe (inerente a encontrar amigos); há limite de 30 buscas/min e mínimo de 3 letras.
- **Sem moderação automática** de conteúdo, sem hash de imagens ilegais, sem painel de moderação web (denúncias via `npm run admin -- denuncias`).
- **Instaladores sem assinatura de código** (SmartScreen avisa).
- **Atualização automática do desktop** não foi testada com duas versões reais.
- **Backups contêm dados já excluídos** até expirarem.

## Antes de abrir ao público (checklist)

1. Revisão **jurídica** de Termos e Privacidade (preencher controlador, DPO/canal do titular, operadores, país, prazos).
2. Definir o **processo de resposta a incidentes** e a política de retenção de backups.
3. Canal de **denúncias** funcionando e alguém responsável por responder rápido.
4. Decidir sobre **verificação de idade** (ECA Digital) e sobre **2FA**.
5. **Pentest/auditoria** independente, principalmente: autorização por rota, uploads, fluxos de e-mail/senha, sinalização de chamadas.
6. Habilitar **versionamento e criptografia** no bucket; restringir a chave S3 ao bucket do Papo (permissão mínima).
7. SPF, DKIM e DMARC do domínio de e-mail.
8. Aplicar atualizações de segurança do SO/Docker regularmente (`unattended-upgrades` no Ubuntu).
9. Conferir o login por SSH do VPS: só chave, sem senha, sem root (fail2ban opcional).
