# Papo Desktop (Windows)

O aplicativo é uma janela (Electron) que abre o **servidor central** do Papo. Não há banco nem servidor dentro do instalador
(`resources/` contém só o `app.asar`, ~2 MB). Sua conta, amigos e mensagens ficam no servidor.

## Qual servidor o app abre

Para quem instala, o fluxo é: **abrir → entrar → usar**. Não existe tela para digitar endereço (a antiga tela "Conectar ao servidor
do Papo" / "Trocar servidor" foi removida, inclusive do primeiro uso e do menu do dono).

Ordem de prioridade (`desktop/appurl.js`):

1. variável de ambiente `PAPO_API_URL` (ou `PAPO_APP_URL`): testes automáticos/administração;
2. servidor embutido no instalador no momento do build (`app-config.json`, via `PAPO_API_URL` no build) — configuração de publicação;
3. o **servidor oficial**: `https://papo-api-u1wu.onrender.com` (`OFFICIAL_SERVER` em `desktop/appurl.js`).

Um servidor salvo por versões antigas em `%APPDATA%\Papo\config.json` (`appUrl`) **não é mais lido** e é apagado na abertura.

Ao abrir, o app mostra **"Conectando ao Papo…"** e consulta `/api/health` antes de abrir o site. O servidor oficial fica no plano
gratuito do Render, que **dorme** depois de 15 minutos sem uso e leva até ~1 minuto para acordar: o app tenta de novo por até
100 segundos (avisando que o servidor está acordando) e só então mostra **"Não foi possível conectar"**, com a explicação,
**"Tentar de novo"** e "Sair".
`PAPO_CONNECT_WAIT_MS` muda o tempo de espera (usado nos testes).

**Regras de segurança do endereço:** só `https://` (`http://` apenas em `localhost`/`127.0.0.1`, para testes); sem usuário/senha na URL;
só a origem é guardada.

## Gerar o instalador

```bat
set PAPO_API_URL=https://app.SEU-DOMINIO
rem opcionais:
set PAPO_LOCK_SERVER=1                                   (o app só abre esse servidor, mesmo com PAPO_API_URL no ambiente)
set PAPO_UPDATE_URL=https://SEU-DOMINIO/downloads        (liga a atualização automática)
npm install
npm run dist
```

Saída em `dist/`: `Papo-Setup-<versão>.exe` (NSIS; atalho, desinstalador), `Papo-portatil-<versão>.exe`, `.blockmap` e, com
`PAPO_UPDATE_URL`, `latest.yml`. `npm run dist:dir` só empacota (mais rápido, para testes). O script restaura `app-config.json` ao
final, então o endereço não fica gravado no repositório.

**Publicar:** `node scripts/publicar-instalador.js --out <pasta de /downloads>` copia os arquivos, calcula SHA-256 e tamanho e
escreve o `latest.json` **por último** (o botão do site nunca aponta para um arquivo ainda ausente).

## Segurança do app

- Janela com `contextIsolation`, `sandbox`, sem `nodeIntegration`.
- Navegação só dentro do servidor configurado e das telas locais; qualquer outro endereço abre no navegador do sistema.
- Câmera, microfone, compartilhamento de tela e notificações **só** para o servidor do Papo aberto (nunca para outro site nem para telas locais).
- A ponte `window.papoDesktop` (usada só nas telas locais) **não existe** no site remoto, e o processo principal ainda confere que
  o pedido vem de uma tela local.
- Certificados inválidos **não** são ignorados.

## Atividade automática (Rich Presence)

Ligada **por padrão** numa instalação nova (Configurações → Atividades); quem desligou continua desligado (a escolha fica salva no
aparelho). Detecta, nesta ordem de prioridade:

1. **Jogos** — lista de executáveis conhecidos + os que a pessoa adicionar (`desktop/activity.js`, `KNOWN_GAMES`), lendo a lista
   de processos a cada 15 s. Jogos do catálogo ganham a **capa oficial** da loja (servida pelo servidor do Papo).
2. **Música** — sessões de mídia do Windows (as mesmas dos controles de mídia): faixa, artista, álbum, posição quando o app
   informa e a **capa do álbum** (lida do Windows uma vez por faixa, reduzida para 128 px). Navegadores só com permissão.
   Sem duração informada, não aparece tempo nem barra.
3. **Aplicativos** — alguns programas em que "estar aberto" diz o que a pessoa faz (VS Code, IDEs, Blender, Photoshop, OBS…;
   `KNOWN_APPS`): "Programando no Visual Studio Code", "Usando Blender". O título das janelas nunca é lido.

Jogo/aplicativo levam o **ícone do próprio programa** (`app.getFileIcon`). Opções: Jogos, Música, nome da música, navegadores,
Aplicativos, Mostrar imagens. A lista de processos nunca sai do PC. Consumo: um `tasklist` a cada 15 s e um PowerShell aberto
enquanto a música estiver ligada (lê as sessões a cada 5 s).

## Atualização automática (estrutura pronta, **não testada ponta a ponta**)

`desktop/updater.js` usa `electron-updater` e só liga quando: app instalado (não portátil, não dev) **e** existe `PAPO_UPDATE_URL`/`updateUrl`.
O builder gera o `latest.yml` e o `.blockmap`; o servidor os serve em `/downloads/` (a rota do app e o nginx/Caddy já os permitem).
Fluxo: publicar a versão nova (aumente `version` no `package.json`) → o app instalado checa 15 s após abrir, baixa e pergunta se
reinicia. A checagem é automática; **Ajuda → Verificar atualizações** (modo do dono) força a checagem. A versão portátil não se atualiza sozinha.

> Não foi possível testar uma atualização real (precisa de duas versões publicadas num servidor https). Teste antes de depender dela.

## Assinatura de código (Windows SmartScreen)

Os instaladores gerados aqui **não são assinados**: o Windows mostrará "O Windows protegeu o computador" na primeira execução
(Mais informações → Executar assim mesmo). Para remover o aviso é preciso um certificado de assinatura de código (OV/EV) emitido
para você/sua empresa, e então configurar o electron-builder (`CSC_LINK`/`CSC_KEY_PASSWORD`, ou `win.certificateSubjectName`).
Sem assinatura, a atualização automática ainda funciona, mas os avisos do SmartScreen continuam. O site mostra o aviso e o SHA-256.

## Desenvolvimento

| Comando | O que faz |
|---|---|
| `npm start` | abre o servidor configurado (o oficial, se não houver outro) |
| `npm run start:local` | sobe `papo/` neste PC (PGlite, só desenvolvimento) e abre nele; não existe em app instalado |
| `npm test` | testes unitários (escolha do servidor, detector de atividade) |
| `npm run test:e2e` | testa o app em Electron de verdade (abre direto no oficial, sem tela de endereço; endereço antigo ignorado; servidor dormindo; offline com "Tentar de novo"; `PAPO_API_URL`) |
