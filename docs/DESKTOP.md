# Papo Desktop (Windows)

O aplicativo é uma janela (Electron) que abre o **servidor central** do Papo. Não há banco nem servidor dentro do instalador
(`resources/` contém só o `app.asar`, ~2 MB). Sua conta, amigos e mensagens ficam no servidor.

## Qual servidor o app abre

Ordem de prioridade (`desktop/appurl.js`):

1. variável de ambiente `PAPO_API_URL` (ou `PAPO_APP_URL`): administrador/testes;
2. servidor escolhido pela pessoa (tela de primeiro uso ou **Trocar servidor** na tela sem conexão; o menu Arquivo só existe no modo do dono, veja LEIA-ME; guardado em `%APPDATA%\Papo\config.json`);
3. servidor embutido no instalador no momento do build (`app-config.json`).

Sem nada configurado, o app mostra a tela **"Conectar ao servidor do Papo"** (valida o endereço consultando `/api/health`).
Se o servidor estiver fora do ar, mostra a tela **"Não foi possível conectar"** com "Tentar de novo".

**Regras de segurança do endereço:** só `https://` (`http://` apenas em `localhost`/`127.0.0.1`, para testes); sem usuário/senha na URL;
só a origem é guardada.

## Gerar o instalador

```bat
set PAPO_API_URL=https://app.SEU-DOMINIO
rem opcionais:
set PAPO_LOCK_SERVER=1                                   (o app só abre esse servidor; some o "Trocar servidor")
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
| `npm start` | abre o servidor configurado (pergunta se não houver) |
| `npm run start:local` | sobe `papo/` neste PC (PGlite, só desenvolvimento) e abre nele; não existe em app instalado |
| `npm test` | testes unitários da validação de endereço |
| `npm run test:e2e` | testa o app em Electron de verdade (primeiro uso, endereço inválido, offline, `PAPO_API_URL`) |
