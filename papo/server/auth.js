// Senhas (scrypt + salt) e sessões (token aleatório de 256 bits; só o hash SHA-256 vai ao banco).
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.js';
import { get, run } from './db.js';
import { parseCookies } from './http.js';

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
const KEYLEN = 64;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, KEYLEN, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem,
  });
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

// Hash "falso" usado quando o usuário não existe, para o tempo de resposta não revelar isso.
let dummyHash = null;
export async function dummyVerify(password) {
  if (!dummyHash) dummyHash = await hashPassword('senha-que-nao-existe');
  await verifyPassword(password, dummyHash);
  return false;
}

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

// Com HTTPS usamos o prefixo __Host- (o navegador só aceita o cookie se for Secure, Path=/ e sem Domain).
export const COOKIE = config.secureCookies ? '__Host-papo_sessao' : 'papo_sessao';

function cookieHeader(value, maxAgeSec) {
  const parts = [`${COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSec}`];
  if (config.secureCookies) parts.push('Secure');
  return parts.join('; ');
}

/**
 * Resumo do aparelho para a lista de sessões: só o nome do navegador (ou "App do Papo") e do sistema.
 * O texto completo do User-Agent não é guardado (ele identifica o aparelho com detalhes desnecessários).
 */
export function describeClient(ua) {
  const s = String(ua || '').slice(0, 512);
  const platform = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android'
    : /Windows/.test(s) ? 'Windows' : /CrOS/.test(s) ? 'ChromeOS' : /Mac OS X|Macintosh/.test(s) ? 'macOS'
      : /Linux/.test(s) ? 'Linux' : '';
  const client = /Electron\//.test(s) && /papo/i.test(s) ? 'App do Papo'
    : /Edg(A|iOS)?\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /SamsungBrowser\//.test(s) ? 'Samsung Internet'
      : /Firefox\/|FxiOS\//.test(s) ? 'Firefox' : /Chrome\/|CriOS\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : '';
  return { client, platform };
}

export async function createSession(res, userId, req = null) {
  const token = randomToken(32); // 32 bytes = 256 bits
  const t = Date.now();
  const maxAge = config.sessionDays * 86400;
  const { client, platform } = describeClient(req?.headers?.['user-agent']);
  // public_id identifica a sessão na lista "Dispositivos e sessões"; não é o token nem deriva dele.
  await run(
    'INSERT INTO sessions (token_hash, user_id, csrf, created_at, expires_at, last_seen, public_id, client, platform) VALUES (?,?,?,?,?,?,?,?,?)',
    sha256(token), userId, randomToken(32), t, t + maxAge * 1000, t, randomToken(18), client, platform,
  );
  res.setHeader('Set-Cookie', cookieHeader(token, maxAge));
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', cookieHeader('', 0));
}

export function sessionToken(req) {
  const tok = parseCookies(req.headers.cookie)[COOKIE];
  return tok && /^[A-Za-z0-9_-]{43}$/.test(tok) ? tok : null;
}

/**
 * Retorna { session, user } ou null. Renova a sessão (validade deslizante) uma vez por dia e anota o último uso
 * (no máximo a cada 5 minutos) para a lista de sessões mostrar quando cada aparelho foi usado.
 */
export async function loadSession(req, res) {
  const tok = sessionToken(req);
  if (!tok) return null;
  const hash = sha256(tok);
  const s = await get('SELECT * FROM sessions WHERE token_hash = ?', hash);
  if (!s) return null;
  const t = Date.now();
  if (s.expires_at <= t) {
    await run('DELETE FROM sessions WHERE token_hash = ?', hash);
    return null;
  }
  const user = await get('SELECT * FROM users WHERE id = ?', s.user_id);
  if (!user) return null;
  // Conta suspensa: a sessão deixa de valer (as sessões já são apagadas ao suspender; isto cobre qualquer corrida).
  if (Number(user.banned_until) > t) {
    await run('DELETE FROM sessions WHERE user_id = ?', user.id);
    return null;
  }
  const maxAge = config.sessionDays * 86400;
  // Renovada pela última vez = validade menos a duração da sessão. A renovação diária não depende mais de
  // last_seen, que agora é atualizado com mais frequência.
  if (res && t - (s.expires_at - maxAge * 1000) > 86400_000) {
    await run('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?', t, t + maxAge * 1000, hash);
    res.setHeader('Set-Cookie', cookieHeader(tok, maxAge));
    s.renewed = true;
  } else if (t - s.last_seen > 5 * 60_000) {
    await run('UPDATE sessions SET last_seen = ? WHERE token_hash = ?', t, hash);
  }
  s.hash = hash;
  return { session: s, user };
}

export function csrfOk(session, header) {
  if (typeof header !== 'string' || !header) return false;
  const a = Buffer.from(session.csrf);
  const b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const lastLog = new Map();
/** Registro de acesso (Marco Civil art. 15): no máximo 1 por usuário/IP por hora, além de login/cadastro. */
export async function logAccess(user, ip, event, force = false) {
  const key = user.id + '|' + ip;
  const t = Date.now();
  if (!force && t - (lastLog.get(key) || 0) < 3600_000) return;
  lastLog.set(key, t);
  await run('INSERT INTO access_logs (user_id, username, ip, event, created_at) VALUES (?,?,?,?,?)', user.id, user.username, ip, event, t);
}
setInterval(() => {
  const cutoff = Date.now() - 3600_000;
  for (const [k, v] of lastLog) if (v < cutoff) lastLog.delete(k);
}, 600_000).unref();
