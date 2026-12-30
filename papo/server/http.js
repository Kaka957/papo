// Utilitários HTTP: erros, JSON, cookies, roteador, cabeçalhos de segurança e limite de requisições.
import { config } from './config.js';

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
export const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };

// Política de segurança de conteúdo (CSP) do aplicativo: só scripts/estilos do próprio site,
// nada embutido (inline), nada de plugins, ninguém pode colocar o Papo dentro de um <iframe>.
export const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
].join('; ');

export function securityHeaders(res) {
  res.setHeader('Content-Security-Policy', APP_CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy',
    'camera=(self), microphone=(self), display-capture=(self), autoplay=(self), fullscreen=(self), geolocation=(), payment=(), usb=(), interest-cohort=()');
  if (config.secureCookies) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

export function sendJson(res, status, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const len = Number(req.headers['content-length'] || 0);
    if (len > limit) {
      reject(new HttpError(413, 'Conteúdo grande demais.'));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'Conteúdo grande demais.'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function readJson(req, limit = 64 * 1024) {
  const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') fail(415, 'Envie os dados como JSON.');
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  try {
    const v = JSON.parse(buf.toString('utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) fail(400, 'JSON inválido.');
    return v;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    fail(400, 'JSON inválido.');
  }
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k && !(k in out)) {
      try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
    }
  }
  return out;
}

export function clientIp(req) {
  if (config.trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff) {
      const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length) return parts[parts.length - 1];
    }
    const real = req.headers['x-real-ip'];
    if (typeof real === 'string' && real) return real.trim();
  }
  return req.socket.remoteAddress || '0.0.0.0';
}

/** Confere se a requisição veio do próprio site (defesa contra CSRF). */
export function checkSameOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') fail(403, 'Origem não permitida.');
  const origin = req.headers.origin;
  if (origin) {
    let host;
    try { host = new URL(origin).host; } catch { fail(403, 'Origem não permitida.'); }
    const expected = (config.trustProxy && req.headers['x-forwarded-host']) || req.headers.host;
    if (!expected || host.toLowerCase() !== String(expected).toLowerCase()) fail(403, 'Origem não permitida.');
  }
}

// ---------------------------------------------------------------- Roteador
const PARAM_RE = {
  code: '([A-Za-z0-9]{4,32})',
  file: '([a-f0-9]{32})',
  sid: '([A-Za-z0-9_-]{16,64})', // identificador público de uma sessão (sessions.public_id)
  provider: '([a-z0-9-]{2,32})', // nome do provedor de pagamento no endereço do webhook
};
export class Router {
  constructor() { this.routes = []; }
  add(method, pattern, handler, opts = {}) {
    const keys = [];
    const src = pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return PARAM_RE[k] || '(\\d{1,15})'; });
    this.routes.push({ method, re: new RegExp('^' + src + '$'), keys, handler, opts });
  }
  get(p, h, o) { this.add('GET', p, h, o); }
  post(p, h, o) { this.add('POST', p, h, o); }
  patch(p, h, o) { this.add('PATCH', p, h, o); }
  put(p, h, o) { this.add('PUT', p, h, o); }
  delete(p, h, o) { this.add('DELETE', p, h, o); }
  match(method, pathname) {
    let pathFound = false;
    for (const r of this.routes) {
      const m = r.re.exec(pathname);
      if (!m) continue;
      if (r.method !== method) { pathFound = true; continue; }
      const params = {};
      r.keys.forEach((k, i) => { params[k] = PARAM_RE[k] ? m[i + 1] : Number(m[i + 1]); });
      return { route: r, params };
    }
    return pathFound ? 'method' : null;
  }
}

// ---------------------------------------------------------- Limite de taxa
/** Janela deslizante simples em memória: no máximo `limit` eventos por `windowMs` por chave. */
export class RateLimiter {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.hits = new Map();
    setInterval(() => this.cleanup(), Math.max(windowMs, 60_000)).unref();
  }
  /** Retorna 0 se permitido, ou os segundos a esperar. */
  check(key, cost = 1) {
    const t = Date.now();
    let arr = this.hits.get(key);
    if (!arr) { arr = []; this.hits.set(key, arr); }
    while (arr.length && arr[0] <= t - this.windowMs) arr.shift();
    if (arr.length + cost > this.limit) return Math.max(1, Math.ceil((arr[0] + this.windowMs - t) / 1000));
    for (let i = 0; i < cost; i++) arr.push(t);
    return 0;
  }
  reset(key) { this.hits.delete(key); }
  cleanup() {
    const t = Date.now();
    for (const [k, arr] of this.hits) {
      while (arr.length && arr[0] <= t - this.windowMs) arr.shift();
      if (!arr.length) this.hits.delete(k);
    }
  }
}

export function limit(limiter, key, message = 'Muitas tentativas. Aguarde um pouco.') {
  const wait = limiter.check(key);
  if (wait) throw new HttpError(429, message, { retryAfter: wait });
}

export const limiters = {
  api: new RateLimiter(900, 60_000),
  login: new RateLimiter(10, 15 * 60_000),
  loginUser: new RateLimiter(8, 15 * 60_000),
  register: new RateLimiter(config.registerPerHour, 60 * 60_000),
  message: new RateLimiter(12, 10_000),
  upload: new RateLimiter(30, 10 * 60_000),
  search: new RateLimiter(30, 60_000),
  invite: new RateLimiter(30, 60_000),
  signal: new RateLimiter(600, 10_000),
  sensitive: new RateLimiter(10, 15 * 60_000),
  report: new RateLimiter(10, 60 * 60_000),
  forgot: new RateLimiter(10, 60 * 60_000),
  forgotEmail: new RateLimiter(3, 60 * 60_000),
  reset: new RateLimiter(20, 15 * 60_000),
  social: new RateLimiter(30, 60_000),
  userSearch: new RateLimiter(30, 60_000),
  activity: new RateLimiter(40, 60_000), // atividade (Rich Presence): troca de música/jogo, com folga
  admin: new RateLimiter(120, 15 * 60_000), // alterações feitas pelo painel de administração
  clientError: new RateLimiter(20, 10 * 60_000), // relatos de erro inesperado vindos do app (só diagnóstico)
  billing: new RateLimiter(10, 15 * 60_000), // abrir pagamento / cancelar assinatura (por conta)
  webhook: new RateLimiter(600, 60_000), // avisos do provedor de pagamento (por provedor)
};
