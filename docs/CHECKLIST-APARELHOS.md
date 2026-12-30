# Validação em aparelhos reais (PWA do PAPO)

Status: **nenhum item foi executado**. Os testes automáticos só simulam celulares.

Pré-requisito: app publicado. Endereços: site `https://paposite-bay.vercel.app`, app `https://papo-api-u1wu.onrender.com`.
Use uma conta de teste, não a conta principal. O primeiro acesso pode levar cerca de 1 minuto (servidor dormindo).

Anote em cada linha: OK, FALHOU (com print) ou NÃO SE APLICA.

**Bloqueia o lançamento:** falha em qualquer item marcado com (B). Os demais podem ser corrigidos depois.

## Android (Chrome atualizado)

Aparelho: ______________  Android: ______  Data: ______

| # | Passo | Esperado | Resultado |
|---|---|---|---|
| A1 (B) | Site → "Instalar no Android" | Abre a página de instalação na aba Android | |
| A2 (B) | Tocar em "Instalar o PAPO" (ou ⋮ → Instalar app) | O PAPO aparece na tela inicial | |
| A3 | Olhar o ícone | Símbolo azul, nome "PAPO", sem corte nem borda branca | |
| A4 (B) | Abrir pelo ícone | Sem barra do navegador; login ou conversas | |
| A5 (B) | Entrar, enviar e receber mensagem com o teclado aberto | Campo de texto visível; mensagem chega | |
| A6 | Entrar numa chamada de voz | Pede o microfone; áudio nos dois sentidos | |
| A7 (B) | Sair da conta e apertar "voltar" | Nada da conta aparece | |
| A8 | Ligar e desligar o modo avião | Mostra "Sem conexão" e volta sozinho | |
| A9 | Ativar notificações e fechar o app | A notificação chega | |

## iPhone (Safari, iOS 16.4 ou mais novo)

Aparelho: ______________  iOS: ______  Data: ______

| # | Passo | Esperado | Resultado |
|---|---|---|---|
| I1 (B) | No Safari: site → "Abrir no Safari do iPhone" | Passos do iPhone na tela | |
| I2 (B) | Compartilhar → Adicionar à Tela de Início → Adicionar | Ícone "PAPO" azul na Tela de Início | |
| I3 (B) | Abrir pelo ícone, de pé e deitado | Tela cheia; nada atrás do entalhe ou da barra inferior | |
| I4 (B) | Entrar (pode pedir login de novo), conversar com o teclado | Campo de texto visível; mensagem chega | |
| I5 (B) | Fechar o app de verdade e abrir de novo | Continua conectado | |
| I6 (B) | Sair da conta e voltar | Nada da conta aparece | |
| I7 | Chamada de voz | Áudio nos dois sentidos | |
| I8 | Modo avião e volta | Mostra "Sem conexão" e volta sozinho | |
| I9 | Abrir o site pelo Chrome do iPhone e pelo Instagram | Aviso para abrir no Safari | |
| I10 | Ativar notificações no app instalado e fechar | A notificação chega | |

## Aviso de versão nova (depois do próximo deploy do app)

| # | Passo | Esperado | Resultado |
|---|---|---|---|
| V1 | Deixar o app instalado aberto, publicar uma mudança e voltar a ele | "Uma versão nova do PAPO está disponível" | |
