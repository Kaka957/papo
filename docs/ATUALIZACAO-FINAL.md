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

## 9. Polimento visual e funcional (terceira etapa)

### Tela cheia do compartilhamento de tela nas chamadas
Causas encontradas (investigadas no navegador e no app do Windows, comparando com a versão publicada):
- **Destaque pequeno na janela "maximizada"**: o palco antigo reservava espaço demais para a faixa de participantes; a tela
  compartilhada ficava com ~38% da largura (1920×1017 → 735×413). O palco agora dá a área ao destaque e mantém a proporção real
  do vídeo (`object-fit: contain`, centralizado, sem esticar nem cortar).
- **Tela cheia "dentro" da tela cheia quebrava no app do Windows**: com a chamada em tela cheia, abrir um bloco em tela cheia saía
  primeiro e pedia de novo depois de uma espera — o pedido perdia o "gesto do usuário" e a janela ficava em tela cheia do sistema
  sem nada em tela cheia dentro. Agora o bloco entra em tela cheia **no mesmo clique** (aninhada); sair volta um nível; Esc sai de tudo
  e a janela volta ao tamanho de antes (maximizada ou pequena).
- **Regras CSS forçando `100vw/100vh !important`** no bloco em tela cheia foram retiradas (brigavam com as do navegador).
- **Modo acoplado baixo**: o destaque ficava minúsculo (225×127); com pouca altura os participantes vão para uma coluna ao lado
  (414×232 no mesmo espaço).
- **"Espelho infinito"**: quem compartilha a **tela inteira** via a própria tela dentro da chamada (que está na própria tela).
  A prévia fica escondida por padrão (com "Mostrar prévia" / "Esconder a prévia"); janela ou aba continuam com prévia.
- O botão de tela cheia do bloco alterna o ícone e o texto ("Tela cheia" / "Sair da tela cheia").

### Painel do perfil (canto inferior esquerdo)
Clicar no seu avatar/nome abre um painel com banner, avatar (com moldura) e **balão de status**, nome, selo Plus, @usuário,
ID da conta (copiar), atividade atual, **Status** (online, ausente, não perturbe, invisível, status personalizado, atividade),
**Áudio** (microfone, áudio, dispositivos, voz e vídeo) e atalhos **Editar perfil** e **Configurações**. Abre e fecha com
animação, acompanha mudanças com ele aberto e rola por dentro em janelas baixas e no celular. Os botões de microfone, fone e
engrenagem da barra continuam.

**Balão de status**: um balão de pensamento à direita do avatar (no painel, no cartão de perfil e no perfil completo), sem cobrir
a foto; mostra o status personalizado (até 2 linhas; o texto inteiro ao passar o mouse) e a cor do estado; no seu painel,
clicar nele edita o status.

### Molduras de perfil
Seção **Molduras** em Configurações → Perfil, com 8 molduras animadas feitas só com CSS/SVG (sem imagens nem emojis):
- **Gratuitas:** Aurora, Órbita, Sakura.
- **Papo Plus:** Nebulosa, Fênix, Cristal, Neon, Realeza.

Todos experimentam todas (a prévia não salva nada). Exclusiva sem Plus: o botão vira "Equipar" do Plus e abre a apresentação
do Plus (sem pagamento inventado: explica que é concedido pela administração e mostra o ID da conta). Com Plus: equipar e remover
normalmente; a escolha é salva na conta e aparece para todos (lista de membros, conversas, cartões, chamadas), na hora.

**Regras no servidor** (`PATCH /api/me`, campo `avatarFrame`): moldura desconhecida → 400; exclusiva sem Plus ativo → 403. Quando
o Plus vence ou é retirado, o servidor **deixa de devolver** a moldura exclusiva para todos (a escolha fica guardada e volta se o
Plus for renovado); um verificador a cada minuto avisa quem está com o app aberto quando um Plus vence sozinho (isso também corrige
a cor do nome que continuava aparecendo até recarregar). Desempenho: só transformações e opacidade; avatares pequenos (listas e
conversas) ficam parados e animam ao passar o mouse; "reduzir movimento" desliga as animações.

### Outras correções encontradas pelos testes
- O painel do perfil não abria (o clique perdia a referência ao botão antes de carregar o painel) — corrigido antes de qualquer
  publicação; os testes de navegador agora abrem o painel de verdade.
- Textos "null" soltos no painel e na seção Molduras (item opcional vazio) — corrigidos.
- A edição de perfil aberta não percebia o Plus vencer/ser retirado — agora acompanha na hora (sem perder o rascunho).
- O relógio "há quanto tempo" das atividades podia ficar até ~1 s atrasado (mostrava 0:00 com quase 2 s) — agora confere 4x por
  segundo e só mexe na página quando o texto muda.

### Banco de dados
Migration nova `008_molduras.sql`: só acrescenta a coluna `users.avatar_frame` (texto, opcional). Não altera nem apaga dados.

### Limitações desta etapa
- Desempenho medido numa GPU integrada antiga (Intel HD 4600): 60 quadros/s com até 16 molduras animadas ao mesmo tempo; 24
  ficam no limite (49–60) e 48 caem para ~20–28. No app isso não acontece (só avatares grandes animam — cartão, painel, edição —
  e as listas ficam paradas até passar o mouse); no uso real medido: 60 quadros/s, sem tarefas longas.
- O servidor oficial ainda roda a versão anterior (nada foi publicado): as molduras só funcionam depois de publicar o servidor.
- A tela cheia do sistema no app do Windows foi testada com Esc enviado de verdade à janela; o atalho F11 não faz parte do Papo.

## 10. Armazenamento persistente de avatares e banners — conclusão e compatibilidade com o banco existente

A correção da seção 1 (arquivos dentro do PostgreSQL) foi revisada de ponta a ponta e validada contra um banco **criado pela
versão publicada** (commit `92662e8`, migrations 001–005, arquivos no disco com `STORAGE=local`), como o do Render hoje.

**Valor de `STORAGE` no Render em produção: `db`.** (Apagar a variável tem o mesmo efeito, mas deixá-la explícita evita dúvida.)
Não defina `PERSISTENT_DISK` nem `ALLOW_LOCAL_STORAGE` no Render.

### O que foi encontrado e corrigido
- **Checksum das migrations dependia do fim de linha.** O mesmo commit tem LF no Linux (Render) e CRLF numa cópia do Windows com
  `core.autocrlf` (o padrão do Git/GitHub Desktop no Windows). O checksum era calculado sobre os bytes do arquivo, então rodar o
  Papo — ou `npm run admin` — de um clone no Windows contra o banco de produção era **recusado** ("migration … foi ALTERADA"),
  e o contrário também. Agora o checksum ignora o fim de linha e aceita os dois formatos já gravados; uma alteração de verdade
  continua sendo recusada. O banco do Render (gravado com LF) não muda nada.
- **Verificação de imagens perdidas** (roda ao subir e a cada 15 min): no modo `db` virou **uma consulta só**, em vez de uma por
  imagem (com muitas contas pesaria no banco).
- **Trava no modo disco (`STORAGE=local` com disco persistente):** se **nenhuma** imagem for encontrada (pasta errada, volume não
  montado), o servidor só avisa no log e não zera as imagens de ninguém. Antes, um `DATA_DIR` errado apagaria as referências de
  todos, sem volta.
- `deploy/backup.sh` ainda tratava "sem `STORAGE`" como disco local; agora o padrão é `db` (os arquivos já entram no `pg_dump`).

### Ajustes em dois testes de navegador (sem afrouxar nada)
Durante a validação, duas verificações falharam uma vez cada por medirem cedo demais (passavam ao repetir): "minimizar deixa a
chamada compacta" lia a altura logo após o clique, e o estresse de 16 molduras contava os quadros da primeira pintura das camadas.
Agora a primeira espera o palco encolher (até 3 s) e a segunda aquece 1 s antes de medir; os limites (260 px; 50 quadros/s em 2 s)
continuam os mesmos. Três execuções seguidas da segunda: 60 quadros/s.

### O que acontece no primeiro deploy (validado com o código publicado de verdade)
1. As migrations 006, 007 e 008 são aplicadas sozinhas; as 001–005 são aceitas (checksums conferidos). Contas, servidores,
   membros, mensagens, Plus, e-mails e **sessões abertas** continuam (ninguém precisa entrar de novo).
2. Com o `STORAGE=local` antigo ainda configurado, o servidor detecta o Render, usa o banco e escreve no log
   `STORAGE=local ignorado…`. `GET /api/health` responde `"storage":"db"`.
3. Avatares/banners/ícones cujo arquivo já não existe voltam ao padrão (sem imagem quebrada) e quem está online vê na hora.
   Isso inclui **as imagens enviadas ao servidor antigo desde o último reinício dele**: o deploy começa com um disco novo e a
   versão publicada não tem como entregá-las ao banco. As pessoas precisam enviar de novo, uma única vez.
4. A partir daí, todo envio vai para o PostgreSQL e sobrevive a reinícios, deploys e ao "dormir" do Render.

### Limites a acompanhar
- Os arquivos ocupam espaço no PostgreSQL (envio de até 8 MB, 50 MB com Plus). Acompanhe o uso do banco no painel do Render; se
  os anexos crescerem muito, `STORAGE=s3` (bucket privado) é a saída sem mudar o app.
- O banco PostgreSQL do plano gratuito do Render tem limite de espaço e prazo de validade definidos pelo Render. Confira no painel
  se o seu banco é gratuito e quando vence: se o banco for apagado, **tudo** se perde (contas, mensagens e, agora, as imagens).
