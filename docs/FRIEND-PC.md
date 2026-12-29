# Friend-PC — tela, som do computador e interação visual (Etapa 10)

O Friend-PC é o compartilhamento de tela do Papo levado a sério: escolher a tela ou a janela, mandar o **som do computador**
junto (sem devolver as vozes da chamada como eco) e deixar os amigos **apontarem e marcarem** por cima da imagem — sem nunca
mexer no computador de quem compartilha.

Tudo roda **dentro da chamada que já existia** (WebRTC em malha, até 6 pessoas por sala, o servidor só sinaliza). Não há
servidor de mídia novo, serviço pago, gravação nem dependência nova.

## O que cada pessoa vê

**Quem compartilha** ganha uma barra acima do palco (`fpc-sharebar`) com:

| Item | O que diz / faz |
|---|---|
| ● Ao vivo · "Compartilhando a tela inteira / uma janela / uma aba" | o que está indo para os outros |
| Som (`fpc-audio`) | "Com som", "Som pausado" (com o motivo) ou "Sem som"; clicar liga/pausa |
| Interação (`fpc-interact`) | interruptor: desligada por padrão a cada transmissão (consentimento explícito) |
| 👁 N (`fpc-viewers`) | quem está vendo agora, quem não está olhando, e "Pode interagir" pessoa a pessoa |
| Qualidade (`fpc-quality`) | Automática, Texto nítido, Movimento, Economia + o que está saindo de verdade ("720p · 30 qps · reduzida pela conexão") |
| Trocar (`fpc-switch`) | escolhe outra tela/janela sem parar a transmissão |
| Limpar | apaga as marcações de todos (só o dono da tela) |
| Parar (`stop-screen`) | para na hora: todas as faixas de vídeo e som são desligadas |
| Pedidos | "Bia quer apontar na sua tela — Permitir / Agora não" |

**Quem assiste** vê a tela em destaque; o rótulo do bloco mostra **AO VIVO**, a foto e o nome de quem transmite, se há som e a
qualidade recebida. Sobre a imagem fica a barra de ferramentas (`fpc-tools-<id>`): ponteiro, desenhar, destacar uma área,
apontar (sinal), limpar as minhas, esconder as marcações (só para mim) e "Sair" (ou Esc) — sair da interação não para a
transmissão. Com a interação desligada aparece "Interação desligada · Pedir para interagir"; sem permissão, o motivo.

O volume do som da tela é **separado** do volume da voz da pessoa (menu "Som da tela…"), e só vale neste aparelho.

## Como a transmissão funciona

1. `toggleScreen` pede `getDisplayMedia` com o limite do plano que o servidor devolveu ao entrar na sala (Grátis: até
   1280×720 a 30 qps e 2,5 Mbps; Plus: até 1920×1080 a 60 qps e 8 Mbps). Nunca pedimos mais do que isso.
2. A faixa de vídeo e a de som entram **na mesma `MediaStream`** e vão em todas as conexões que já existem
   (`addTrack`, renegociação perfeita). Quem recebe sabe que o som é "da tela" porque ele chega na mesma transmissão do vídeo.
3. **Trocar de janela** reaproveita a mesma transmissão (`replaceTrack`): ninguém perde a conexão, a captura antiga é
   desligada, o som não duplica.
4. **Fim inesperado** (janela fechada, monitor desligado, permissão retirada pelo sistema): a faixa termina, o Papo para a
   transmissão, avisa o motivo e o servidor zera o estado. Medido no app do Windows: 27–29 ms entre fechar a janela e parar.
5. **Queda e volta da conexão / recarregar a página:** cada página tem uma sessão (`rtcSession`) e cada conexão uma geração;
   ao voltar, as conexões e os canais de dados são novos e não há duplicatas (teste: exatamente 2 conexões numa sala de 3).
6. **Sair da chamada, trocar de canal ou perder a permissão de transmitir** encerra a transmissão e o acesso a ela.

### Qualidade inteligente (sem prometer o que não dá)

- O teto é sempre o do plano. Os modos só **reduzem** ou redistribuem: *Texto nítido* (até 30 qps, prioriza detalhe),
  *Movimento* (prioriza fluidez), *Economia* (até 720p, 15 qps, 1 Mbps). *Automática* = comportamento anterior.
- O controle de banda do próprio WebRTC reduz a resolução/fps quando a conexão aperta e **recupera sozinho** quando melhora.
  A barra mostra o que está saindo de verdade, lido de `getStats` a cada 2 s, e o motivo ("conexão" ou "processador").
- **Vídeo pausado para quem não está olhando:** quem assiste avisa (canal de dados) quando a aba está escondida ou a tela não
  está no palco; depois de 3 s a transmissão para **só para essa pessoa** (`encodings[0].active = false`) e o som continua.
  Volta na hora quando ela olha de novo. Aparelhos antigos (que não avisam) contam como "olhando".
- **Malha P2P e SFU:** quem compartilha manda uma cópia para cada pessoa (até 5). Em 1080p60 do Plus isso pode chegar a
  ~40 Mbps de envio; o WebRTC reduz cada cópia conforme a conexão, e a pausa acima economiza o que ninguém vê. Para salas
  maiores ou envio mais leve seria preciso um SFU (servidor que recebe uma cópia e distribui) — **não contratado nem
  implementado**; fica registrado como o próximo passo se as salas crescerem.

## Como o som do computador é capturado

O risco principal é o **eco**: a captura do som "do sistema" pega tudo o que sai nos alto-falantes, inclusive as vozes da
chamada que o próprio Papo toca — e elas voltariam para quem falou, com atraso. Por isso o Papo só manda som quando sabe que
as vozes ficaram de fora.

| Onde | Como | Situação no Papo |
|---|---|---|
| **App do Papo para Windows 10 versão 2004+ (build ≥ 19041)** | seletor do Papo com "Incluir o som do computador"; o Electron captura com o dispositivo `loopbackWithoutChrome` (WASAPI *process loopback*, "excluir a árvore de processos do Papo") | **Com som**, direto. **Testado de verdade** (ver abaixo) |
| App do Papo em Windows mais antigo | a opção aparece desligada com o motivo | Sem som (avisado) |
| App do Papo de versão anterior (sem `papoNative.screen`) | o site não pede som | "Atualize o app do Papo…" |
| Chrome/Edge, **uma aba** | a aba manda só o som dela | Com som |
| Chrome/Edge, **tela inteira** com "Compartilhar áudio do sistema" | som de todo o computador, inclusive o Papo | Com som só se o navegador confirmar `restrictOwnAudio`; senão **começa pausado** ("risco de eco") e só vai se a pessoa confirmar "Enviar mesmo assim" |
| Chrome/Edge, janela | o navegador não oferece som | Sem som |
| Firefox, Safari | não enviam som com a tela | "Este navegador não envia o som…" |
| Celulares | não compartilham tela pelo navegador | botão avisa |

Detalhes que valem para todos:
- A captura pede o som **sem** cancelamento de eco, supressão de ruído e controle automático de volume (tratamento de voz
  estraga música e jogo), estéreo quando houver.
- **Nunca simulamos som:** sem faixa capturada, a barra diz "Sem som" e o motivo; se a saída de som do computador muda ou
  some no meio, o estado vira "O som parou de ser capturado".
- O som da tela **não** acende o indicador de "falando" e não se confunde com o microfone (players e volumes separados).
- Pausar o som manda silêncio (a faixa continua, a reconexão é instantânea); parar a transmissão desliga a faixa.
- O som da tela vai a até 128 kbps. Limite conhecido: o WebRTC negocia o Opus em **mono** por padrão — músicas chegam em
  mono. Mudar exige alterar a negociação (SDP) e testar em todos os navegadores; ficou para depois.

**Prova real (app do Windows, este computador, Windows 10 build 19045, Electron 45.8.2):** um tom de 440 Hz tocado por
outro programa chegou à outra pessoa a −24 dB; a voz dela (tom de 1500 Hz), tocada pelo próprio Papo a −43 dB, não voltou —
a medida em 1500 Hz foi igual com e sem a voz (−75 dB × −71 dB, o mesmo ruído de fundo de uma frequência vizinha, −76 dB).
O teste é `npm run test:e2e:friendpc`.

## Ponteiro e marcações

Dois canais de dados WebRTC **negociados** dentro de cada conexão da chamada (nada passa pelo servidor):

| Canal | id | Entrega | Uso |
|---|---|---|---|
| `papo-fpc` | 7 | confiável, em ordem | traços, destaques, sinais, limpar, "estou vendo", pedidos |
| `papo-fpc-live` | 8 | sem ordem, sem reenvio (`maxRetransmits: 0`) | ponteiro (o mais novo vale; perdido não faz falta) |

- **Coordenadas normalizadas** (0 a 1) sobre a imagem do vídeo (a área real, sem as faixas pretas): o mesmo ponto da tela
  compartilhada aparece no lugar certo em qualquer tamanho/proporção de janela.
- **Frequência:** ponteiro no máximo 30 envios/s e só quando mexe mais de 0,2% da imagem (a última posição sempre vai);
  parado não manda nada. Traços vão em lotes a cada 50 ms. Medido: 121 movimentos rápidos → 78 envios em 2,6 s.
- **Temporárias:** desenho e destaque somem 8 s depois do último ponto (esmaecendo 1,5 s), o sinal em 2,5 s, o ponteiro
  parado em 5 s. Sem marcações, a animação do canvas para. Nada é guardado: sair da chamada, parar a transmissão ou a pessoa
  sair apaga tudo da memória.
- **Autoria:** cada pessoa tem uma cor (tokens `--annot-1…6`, com halo escuro `--annot-halo`) e o nome junto do ponteiro.
- **É só uma camada visual** (`<canvas>` sobre o `<video>` de quem assiste). A tela real do computador compartilhado
  **não é alterada** e **nenhum comando** vai para o sistema. Quem compartilha vê as marcações na própria prévia (na tela
  inteira a prévia começa escondida para não virar espelho infinito; "Mostrar prévia" a abre).
- Acessível: Esc sai da ferramenta, botões com nome e dica, movimento reduzido torna o sinal estático.

## Desempenho medido

Medição única (2026-12-28) neste computador (i7-4770, Windows 10), Chrome 159 sem janela, duas pessoas, tela de teste a 720p.
"Processamento" = fração do tempo da linha principal da página ocupada (`Performance.getMetrics`, `TaskDuration`), que inclui
o resto do Papo e a decodificação do vídeo:

| Fase (5 s cada) | Quem assiste | Quem compartilha | Mensagens/s |
|---|---|---|---|
| assistindo, sem interação | 5,3% | 7,8% | 0 |
| ponteiro mexendo sem parar | 8,4% | 8,5% | 29,8 (teto 30) |
| desenhando sem parar | 11,2% | 9,2% | 16,2 (lotes de 50 ms) |
| marcações esmaecendo | 5,7% | 7,6% | 0 |
| depois que tudo sumiu | 4,1% | 7,5% | 0 |

- Nenhuma mensagem descartada nessas fases (todas dentro dos limites).
- Memória JavaScript depois de coleta de lixo: 3,4 MB no início → 3,6 MB depois de desenhar; em três ciclos seguidos de
  "desenhar 3 s e esperar sumir" ficou estável (quem compartilha 3.580 → 3.586 → 3.586 KB; quem assiste 3.682 → 3.718 →
  3.726 KB), com zero marcações guardadas e a animação parada no fim de cada ciclo. Sessões de horas não foram medidas.
- Parar a transmissão: nenhuma camada, marcação ou faixa sobra em quem assistia; em quem compartilhava, todas as faixas de
  vídeo e som terminam e os envios saem das conexões (conferido nos testes).
- Pausa para quem não olha: quem não está vendo recebe 0 quadros (contra ~50 de quem vê no mesmo intervalo), e o vídeo volta
  na hora quando a pessoa olha de novo.
- Banda apertada (simulada limitando o envio): o WebRTC caiu para ~5–7 qps mostrando "reduzida pela conexão" e voltou a
  20 qps sozinho quando a limitação saiu.

## Permissões e segurança

| Regra | Onde é garantida |
|---|---|
| Só o dono inicia, troca e encerra a própria transmissão | o estado da tela é do próprio participante (`/api/voice/state` só altera quem pediu) |
| Para participar é preciso estar autorizado na chamada | entrada na sala com a permissão do canal (já existente); sinalização só entre pessoas da mesma sala |
| Som da tela exige a permissão de transmitir (STREAM) | servidor: 403 sem a permissão; ao perdê-la no meio, a transmissão para e as faixas são desligadas |
| Interação e bloqueios só existem durante a transmissão | servidor: 409 sem transmissão; zerados ao parar e ao trocar de sessão; lista de bloqueados validada (até 10) |
| Só participantes enviam ponteiros e marcações | os canais de dados só existem dentro das conexões da sala; cada aparelho descarta mensagens de quem não está na sala |
| Revogação e remoção valem na hora | cada mensagem é conferida com o estado **publicado pelo servidor** (interação ligada, pessoa não bloqueada); quem sai ou é removido perde a conexão e os canais |
| "Limpar tudo" só pelo dono da tela | conferido em quem recebe (forjar a mensagem não adianta) |
| Mensagens inválidas ou em excesso | até 8 KB por mensagem, formato conferido, 90/s por pessoa (rajada 180), até 120 pontos por mensagem, 1500 por traço, 40 marcações por pessoa |
| Pedido para interagir | no máximo um a cada 10 s por pessoa |
| Sem gravação | nenhum `MediaRecorder`, nada salvo em disco ou no navegador (teste automático confere) |
| Sem captura fora do que foi escolhido | só a fonte escolhida no seletor; o seletor do app mostra miniaturas só para a própria janela local |
| Consentimento explícito e revogável | interação desligada a cada nova transmissão; o interruptor e "Pode interagir" valem na hora |

Como o ponteiro e as marcações vão direto entre os aparelhos, o servidor não vê cada mensagem: ele **valida a participação**
(quem está na sala) e **guarda as permissões** (interação, bloqueios), e cada aparelho confere cada mensagem com esse estado.
Um participante modificado só consegue desenhar na própria cópia da tela — os outros descartam o que ele não pode mandar.

**Não existe e não deve existir:** controle remoto, teclado ou mouse de outra pessoa, execução de comandos, acesso a
arquivos, instalação de programas, acesso sem consentimento.

## Limitações conhecidas

- Som do computador com garantia contra eco só no **app do Windows (10 versão 2004+)** e em **abas** do Chrome/Edge.
- O som da tela é mono (padrão do WebRTC).
- Salas de até 6 pessoas (malha P2P); quem compartilha envia uma cópia por pessoa.
- Na tela inteira, quem compartilha só vê as marcações abrindo a prévia.
- O "Compartilhar áudio do sistema" do Chrome começa desmarcado na tela inteira (é o navegador que decide).
- A pausa para quem não está olhando depende de a outra pessoa ter a versão nova (as antigas contam como "olhando").
- O app do Windows precisa de um **instalador novo** para ter o som do computador (as versões anteriores continuam
  compartilhando a tela, sem som, e o site avisa para atualizar).

## Como testar

| Comando | O que prova |
|---|---|
| `cd papo && npm test` | regras do servidor (`test/friendpc.test.js`) e as regras de código e tema (`test/design-tokens.test.js`, bloco Etapa 10) |
| `cd papo && node test/e2e/run.mjs friendpc.e2e.mjs` | 3 pessoas em Chromium: som (simulado pelo navegador de teste), pedido/permissão, dois ponteiros em proporções diferentes, marcações, bloqueio, mensagens inválidas e em excesso, pausa para quem não olha, qualidade e banda apertada (simulada), troca de janela, recarregar, troca de canal, saída, permissão revogada, 7 larguras, 3 temas, parar e erros de permissão. `SHOTS=pasta` salva as capturas |
| `npm run test:e2e:friendpc` (raiz) | **hardware real** no app do Windows: seletor com som, som de outro programa chega, a voz da chamada não volta, som desligado, marcação pelo canal de dados, fechar a janela compartilhada. Toca dois tons curtos nos alto-falantes |
| `npm run test:e2e:tela` (raiz) | seletor do app com miniaturas reais, tela inteira e janela (já existia) |

Teste manual recomendado antes de publicar: duas pessoas em computadores diferentes, uma no app do Windows tocando um vídeo
com som e falando, a outra no Chrome; conferir que o vídeo é ouvido e que a própria voz não volta; apontar e desenhar;
fechar a janela compartilhada.
