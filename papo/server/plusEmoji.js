// Pacote de emojis extras do Papo Plus (desenhos próprios em public/emoji/plus/*.svg).
export const PLUS_EMOJIS = [
  { name: 'papo_oi', label: 'Oi' },
  { name: 'papo_riso', label: 'Risada' },
  { name: 'papo_amor', label: 'Amor' },
  { name: 'papo_uau', label: 'Uau' },
  { name: 'papo_triste', label: 'Triste' },
  { name: 'papo_bravo', label: 'Bravo' },
  { name: 'papo_legal', label: 'Legal' },
  { name: 'papo_pensando', label: 'Pensando' },
  { name: 'papo_sono', label: 'Sono' },
  { name: 'papo_piscada', label: 'Piscadinha' },
  { name: 'papo_ok', label: 'Ok' },
  { name: 'papo_fogo', label: 'Fogo' },
  { name: 'papo_estrela', label: 'Estrela' },
  { name: 'papo_coroa', label: 'Coroa' },
  { name: 'papo_cafe', label: 'Café' },
  { name: 'papo_trofeu', label: 'Troféu' },
  { name: 'papo_pulo', label: 'Pulinho (animado)', animated: true },
  { name: 'papo_coracao', label: 'Coração batendo (animado)', animated: true },
  { name: 'papo_brilho', label: 'Brilho (animado)', animated: true },
  { name: 'papo_festa', label: 'Festa (animado)', animated: true },
  { name: 'papo_aceno', label: 'Aceno (animado)', animated: true },
  { name: 'papo_girando', label: 'Girando (animado)', animated: true },
];
export const PLUS_EMOJI_NAMES = new Set(PLUS_EMOJIS.map((e) => e.name));
export const FLAG_PLUS_EMOJI = 1; // a mensagem pode exibir emojis do Plus (autor era Plus ao enviar)
export const PLUS_TOKEN_RE = /:(papo_[a-z]+):/g;
