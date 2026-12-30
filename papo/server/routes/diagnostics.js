// Diagnóstico de erros inesperados do app (código do navegador que falhou fora de um try/catch).
// Só dados técnicos vão para o log do servidor: tipo do erro, mensagem limpa e onde aconteceu (arquivo:linha).
// Nada de conteúdo de mensagens, e-mails, tokens, endereços completos ou identificadores de pessoas.
import { limit, limiters } from '../http.js';

const MAX_MSG = 200;
const MAX_FRAMES = 6;

/** Remove o que pode ser dado pessoal ou segredo de um texto técnico. */
export function scrub(text, max = MAX_MSG) {
  return String(text ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/https?:\/\/[^\s)'"]+/gi, (u) => {
      try { return new URL(u).pathname.replace(/\/\d+/g, '/:id'); } catch { return '[url]'; }
    })
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\b(?:Bearer\s+)?[A-Za-z0-9_-]{24,}\b/g, '[token]')
    .replace(/\b[a-f0-9]{16,}\b/gi, '[hex]')
    .replace(/\d{5,}/g, '[n]')
    // trechos entre aspas podem trazer o que a pessoa digitou (ex.: "x" is not valid JSON): só nomes curtos ficam
    .replace(/(["'`])((?:(?!\1).){0,200})\1/g, (m, q, inner) => (/^[\w$.#:-]{1,40}$/.test(inner) ? m : `${q}…${q}`))
    .slice(0, max)
    .trim();
}

/** Só "função (arquivo:linha:coluna)" de cada linha da pilha, com caminhos relativos ao site. */
export function scrubStack(stack) {
  return String(stack ?? '')
    .split('\n')
    .map((l) => l.trim().replace(/\.(m?js)[?#][^\s:)]*(?=:\d+)/, '.$1')) // "app.js?v=2:3:1" → "app.js:3:1"
    .filter((l) => /\.m?js(?::\d+){1,2}\)?$/.test(l))
    .slice(0, MAX_FRAMES)
    .map((l) => scrub(l, 160))
    .join(' | ');
}

export default function register(r) {
  r.post('/api/client-errors', async (ctx) => {
    limit(limiters.clientError, 'cerr:' + ctx.user.id, 'Muitos relatos de erro. Aguarde.');
    const b = await ctx.body(8 * 1024);
    const kind = ['error', 'rejection', 'listener'].includes(b.kind) ? b.kind : 'outro';
    const name = /^[A-Za-z]{1,40}$/.test(String(b.name || '')) ? b.name : 'Error';
    const where = scrub(b.source, 120);
    const page = scrub(b.page, 80);
    console.warn(`[erro no app] tipo=${kind} nome=${name} msg="${scrub(b.message)}" onde=${where || '?'} tela=${page || '?'} pilha=${scrubStack(b.stack) || '-'}`);
    return { ok: true };
  });
}
