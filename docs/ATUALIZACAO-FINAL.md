# Atualização final — o que mudou, como foi testado e o que ainda falta

Data: 2026-12-18 · Versão do app desktop: **2.1.0** (2.0.1 na primeira etapa, nunca publicada) · Nada foi publicado: sem deploy,
sem push, sem release.

> As seções 1 a 7 descrevem a primeira etapa. A segunda etapa ("complemento final": painel administrativo completo,
> banimentos, exclusão pelo painel, remoção da tela de endereço, atividade ligada por padrão e Rich Presence com imagens) está na
> **seção 8**. Onde as duas se contradizem, vale a seção 8.

## 1. Perfis: avatares e banners que sumiam

**Causa real:** o servidor oficial roda no Render gratuito, cujo **disco é apagado a cada reinício** (e ele reinicia sozinho
depois de 15 minutos sem uso). Com `STORAGE=local`, os arquivos iam para esse disco: o banco continuava apontando para a imagem,
mas o arquivo já não existia. Confirmado pelo `/api/health` do servidor (`uptime` de poucos segundos a cada acesso).

**Correção:**
- Novo armazenamento **dentro do PostgreSQL** (`STORAGE=db`, agora o padrão): tabelas `file_objects` e `file_chunks`
  (pedaços de 1 MiB, leitura sob demanda, suporte a `Range`). Migration `006_arquivos_admin_plus.sql`.
- No Render/Railway/Heroku, `STORAGE=local` é ignorado (vai para o banco) a menos que exista disco persistente (`PERSISTENT_DISK=1`).
- Arquivos antigos que ainda existam em `data/uploads/` são copiados para o banco ao iniciar.
- Imagens que já tinham sumido: o servidor detecta e volta o perfil/servidor para o padrão, avisando na hora quem está online
  (em vez de mostrar imagem quebrada). A pessoa só precisa enviar de novo.
- Trocar a imagem gera um endereço novo (sem cache velho) e apaga a antiga.
- Tela de Perfil: confere formato e tamanho **antes** de enviar, barra de progresso, erros claros no próprio campo, arrastar e
  soltar, "Remover" só quando há imagem. ID da conta em Minha conta (com "Copiar").

## 2. Chamadas

- **Palco reescrito** (`public/js/voice.js` e CSS): três modos — *chamada* (ocupa a área principal), *acoplado* (acima da conversa,
  altura ajustável arrastando a borda ou pelo teclado) e *mini*. Os blocos são calculados pelo tamanho real da área
  (`ResizeObserver`): continuam inteiros e em 16:9 ao **maximizar, restaurar e redimensionar**; a tela compartilhada em destaque usa
  a proporção real do vídeo. Vídeos pausados pelo navegador voltam a tocar.
- **Tela cheia** do bloco ou da chamada inteira; se quem compartilha para, sai da tela cheia sozinho.
- **Compartilhar tela:** aviso "Você está compartilhando · Parar"; no app do Windows, seletor próprio de tela/janela (já existia).
- **Entrar/sair/reconectar:** cada página tem uma sessão de chamada e cada conexão uma geração. Recarregar a página no meio da
  chamada refaz a ligação sem travar (antes ficava "fantasma" ou sem áudio); fechar a janela sai na hora; monitor de saúde
  reinicia o ICE e, se preciso, a conexão. Estado "Conectando / Reconectando / Sem conexão — Tentar de novo" visível.
- **Áudio/câmera/microfone:** troca automática para o dispositivo padrão quando o escolhido é desconectado; ligar o microfone
  depois de entrar sem ele; mensagens claras de permissão negada/dispositivo ocupado; atalhos Ctrl+Shift+M (microfone) e
  Ctrl+Shift+D (áudio); seletor de microfone e de câmera nos próprios botões; indicador de fala estável.
- **Rede:** STUN público por padrão (antes não havia nenhum: chamadas entre redes diferentes falhavam). TURN por senha fixa
  (`TURN_USERNAME`/`TURN_PASSWORD`) além do coturn (`TURN_SECRET`).
- Corrigido texto "null" que aparecia na barra da chamada.

## 3. Papo Plus e administração

- **Página do Plus** (Configurações → Papo Plus) com dados do servidor: ativo/vencido/permanente, dias restantes, os 7 benefícios
  reais, os limites atuais da conta, histórico e como conseguir (sem pagamento inventado).
- **Painel de administração** (Configurações → Administração, só para administradores): resumo, busca por nome ou ID, filtros
  (com Plus, vencem em 7 dias, vencidos), conceder/estender dias, definir data, tornar permanente, remover, motivo e histórico
  (quem fez e quando). A pessoa vê a mudança na hora.
- **Segurança:** a permissão é conferida no servidor a cada pedido (`/api/admin/*` responde 404 para quem não é administrador),
  exige a sessão e o token CSRF, tem limite de frequência e fica no registro de acessos. Nenhuma senha, token ou chave no app.
  Administradores: `npm run admin -- tornar-admin <usuario>` ou `ADMIN_USER_IDS` (útil no Render, sem terminal).
- Pagamento: **não existe**. O histórico (`plus_grants.source`) já aceita `payment` para uma integração futura.

## 4. App desktop

- Usa **automaticamente** o servidor oficial `https://papo-api-u1wu.onrender.com`: abrir → entrar → usar. A tela pedindo
  endereço não aparece mais. (Na segunda etapa, "Trocar servidor" também foi removido: veja a seção 8.)
- Tela **"Conectando ao Papo…"** que espera o servidor do Render acordar (até 100 s, explicando a demora) antes de mostrar erro.
- Configuração de publicação preservada (`build-desktop.js`, `app-config.json`, electron-builder).

## 5. Outras correções

- `server_update` mandava a estrutura completa do servidor para **todos** os membros, **incluindo canais privados** que a pessoa
  não podia ver, e perdia as configurações avançadas dos canais. Agora cada membro recebe só o que pode ver.
- Permissões por **pessoa** em canais eram sempre recusadas (expressão regular errada no servidor). Corrigido.
- Menu de configurações: campo de busca e ícones estavam sem estilo.
- Teste de presença "invisível" falhava às vezes por uma corrida no próprio teste. Corrigido no teste (não desativado).

## 6. Limitações conhecidas

- **NAT restrito:** sem um servidor TURN, quem está atrás de NAT simétrico (algumas operadoras 4G, redes corporativas) não
  conecta em chamadas. Configure `TURN_URLS` + credenciais (veja `config.env.exemplo`).
- **Chamadas em malha (P2P):** no máximo 6 pessoas por sala; cada pessoa envia o próprio vídeo para cada outra.
- **Áudio do sistema** no compartilhamento de tela não é enviado (risco de eco; fica para uma próxima versão).
- **Render gratuito:** o primeiro acesso depois de 15 min parado leva até ~1 min. Os arquivos ocupam espaço no PostgreSQL:
  acompanhe o limite do plano (ou use `STORAGE=s3`).
- **Imagens que já sumiram** antes desta versão não podem ser recuperadas: voltam ao padrão e precisam ser enviadas de novo.
- Chamadas atravessando NAT reais, Safari/Firefox e celular não foram testados (ver TESTES.md).

## 7. Para colocar no ar (quando você autorizar)

1. No Render, conferir `STORAGE=db` (ou apagar a variável) e definir **`OWNER_USER_ID=<seu ID>`** (sua conta vira a proprietária).
2. Fazer o deploy do servidor (as migrations 006 e 007 rodam sozinhas ao iniciar).
3. Distribuir o instalador gerado em `dist/` (ver DESKTOP.md / `publicar-instalador.js`).

## 8. Segunda etapa — complemento final

### O que já existia e foi aproveitado
Papo Plus (concessão, prazos, histórico, benefícios conferidos no servidor), painel de Plus, exclusão de conta pela própria pessoa
(LGPD), registros de acesso, detecção de jogos e música no Windows, cartão de atividade, tela "Conectando…", servidor oficial
como padrão. Nada disso foi recriado: foi estendido.

### O que foi adicionado
- **Proprietário** (`users.is_owner` / `OWNER_USER_ID` / `npm run admin -- tornar-dono`): controle total, protegido contra os
  outros administradores. Hierarquia conferida no servidor; tentativas proibidas respondem 403 e ficam no histórico como "negada".
- **Painel administrativo** com seções Visão geral, Usuários, Papo Plus, Banimentos, Exclusão de contas, Histórico e Segurança.
  Ver perfil (banner, foto, bio, status), data de criação, situação, Plus, histórico de banimentos, contas relacionadas, cargo
  (só o proprietário muda).
- **Banimentos** (sem "expulsar" à parte no painel; a expulsão de *servidor* que os donos de servidor já tinham continua como era):
  1/7/30 dias, personalizado ou permanente; motivo obrigatório; resumo antes de confirmar; desconexão na hora em todos os
  aparelhos, sessões e tokens de e-mail apagados, login recusado (conferido no servidor em todo pedido); expiração automática;
  retirada manual pelo painel ou pelo terminal (`dessuspender`).
- **Tela "Sua conta foi suspensa"** (login recusado ou desconexão ao vivo): motivo, data, duração, liberação ou aviso de
  permanente, contagem regressiva; nunca um erro genérico.
- **Antibanimento com privacidade:** cookie de aparelho protegido (o banco guarda só HMAC); aparelho de conta banida não cria
  contas novas; limite de contas por aparelho por dia; IP **só gera alerta** (nunca bloqueia sozinho); alertas na seção Segurança;
  sinais apagados com o tempo.
- **Exclusão definitiva pelo painel** com duas confirmações (motivo + digitar o nome de usuário): mesma exclusão real da LGPD
  (inclui os bytes das imagens), desconexão imediata, histórico sem dados pessoais ("conta excluída #ID").
- **Histórico administrativo** só de leitura (não existe rota para alterar/apagar), com quem, o quê, em quem, quando, motivo e
  resultado.
- **App desktop:** a tela de endereço do servidor ("Conectar ao servidor do Papo" / "Trocar servidor") foi **removida** — inclusive
  do primeiro uso, da tela offline e do menu do dono. Endereço salvo por versões antigas é ignorado e apagado. Falha de conexão:
  explicação + "Tentar de novo".
- **Atividade automática ligada por padrão** (respeita quem já desligou), agora também com **aplicativos** (VS Code, Blender, OBS…).
- **Rich Presence com imagens:** capa oficial da loja para 59 jogos do catálogo (cada ID conferido na API pública da Steam),
  buscada e guardada em cache pelo servidor; ícone do próprio programa; capa do álbum lida do Windows; fallback para o ícone do
  Papo; nada de imagem "parecida", tempo inventado ou app que não está aberto.

### Banco de dados
Migration nova `007_moderacao.sql` (só acrescenta colunas/tabelas: `users.is_owner`, `users.banned_until`, `account_bans`,
`admin_actions`, `app_meta`, `device_links`, `ip_signals`, `security_events`). Não altera nem apaga dados existentes; as
migrations anteriores não foram tocadas (checksum preservado).

### Limitações desta etapa
- O ID da **sua** conta não é conhecido aqui: é preciso definir `OWNER_USER_ID` no Render (ou rodar `tornar-dono`).
- Cookie de aparelho: quem limpa os cookies ou usa outro navegador/PC escapa do bloqueio de cadastro; por isso o IP gera alerta para
  um administrador avaliar. Não há impressão digital do navegador (por privacidade).
- Capas oficiais só para os jogos do catálogo; jogos fora dele mostram o ícone do executável (no app do Windows) ou o do Papo.
- Música: depende do app de música publicar a sessão de mídia no Windows (Spotify, Media Player, navegadores etc. publicam).
- A prioridade entre aplicativos segue a ordem da lista (ex.: com VS Code e Blender abertos, aparece "Programando no VS Code").
