# Canais avançados — Discord 2.0 (Papo)

Esta atualização adiciona:

- Limite de participantes por canal de voz (`user_limit`, de 0 a 99). Zero não define um teto específico para o canal; o limite global `MAX_VOICE_PER_ROOM` continua sendo o teto técnico do servidor.
- Permissões por cargo (`member`/`mod`) e por usuário, com estado Herdar/Permitir/Negar. A regra individual é aplicada depois da regra do cargo.
- Permissões aplicadas no servidor: visualizar canal, enviar mensagens, conectar, falar, vídeo, compartilhar tela, gerenciar canal e ignorar o limite configurado no canal.
- Perfis de áudio: 32/64/96/128/192/256 kbps, codec automático/Opus e cancelamento de ruído.
- Perfis de compartilhamento: 720p/1080p/1440p/4K, 15/30/60 FPS, bitrate máximo e limite de transmissões simultâneas.

## Migração

A migration `server/migrations/004_channel_advanced.sql` é aplicada automaticamente pelo mecanismo de migrations existente. Não altere migrations anteriores já aplicadas.

## Limitações técnicas

A arquitetura atual usa WebRTC em malha (conexões diretas entre participantes), não um SFU. Por isso, o valor 0 no limite do canal significa “sem limite específico do canal”, mas não remove o teto global configurado pelo servidor. Além disso, os limites do plano e do navegador podem reduzir a resolução/FPS solicitados. O servidor valida permissões, entrada, transmissões simultâneas e bitrate configurado; a negociação WebRTC ainda depende das capacidades do navegador e da rede.
