// Infra dos testes: sobe um PostgreSQL REAL (embutido) + o servidor do Papo numa porta aleatória,
// e oferece "clientes" independentes (cada um com seus cookies = um computador/navegador diferente).
//
//  TEST_DATABASE_URL=postgres://...   usa um PostgreSQL já existente (ex.: CI, ou o do VPS de homologação)
//  TEST_DB=pglite                     usa PGlite (PostgreSQL em WASM) em vez do PostgreSQL nativo
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';

let pgHandle = null;

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

/**
 * Só o PostgreSQL nativo embutido, sem o servidor (para testes que sobem o Papo como processo separado).
 * Devolve { url, stop } ou null se o PostgreSQL nativo não estiver disponível nesta máquina.
 */
export async function startPostgres() {
  let ep;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'papo-pg-'));
  try {
    const { default: EmbeddedPostgres } = await import('embedded-postgres');
    const port = await freePort();
    const pw = crypto.randomBytes(8).toString('hex');
    ep = new EmbeddedPostgres({ databaseDir: path.join(dir, 'pg'), user: 'papo', password: pw, port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
    await ep.initialise();
    await ep.start();
    await ep.createDatabase('papo_test');
    return {
      url: `postgres://papo:${pw}@127.0.0.1:${port}/papo_test`,
      stop: async () => { await ep.stop().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); },
    };
  } catch (e) {
    await ep?.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
    console.error('[testes] PostgreSQL nativo indisponível:', e.message);
    return null;
  }
}

/** Prepara o ambiente (variáveis) ANTES de importar o servidor. */
async function prepareEnv(extraEnv = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'papo-test-'));
  Object.assign(process.env, {
    PAPO_IGNORE_ENV_FILE: '1',
    DATA_DIR: dataDir,
    REGISTER_LIMIT_PER_HOUR: '100000',
    PUBLIC_URL: 'http://papo.test',
    NODE_ENV: 'test',
    TRUST_PROXY: '1',
    ...extraEnv,
  });
  delete process.env.DATABASE_URL;
  let kind = 'pglite';
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    kind = 'postgres (externo)';
  } else if (process.env.TEST_DB !== 'pglite') {
    try {
      const { default: EmbeddedPostgres } = await import('embedded-postgres');
      const port = await freePort();
      const dir = path.join(dataDir, 'pg');
      const pw = crypto.randomBytes(8).toString('hex');
      const ep = new EmbeddedPostgres({ databaseDir: dir, user: 'papo', password: pw, port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
      await ep.initialise();
      await ep.start();
      await ep.createDatabase('papo_test');
      pgHandle = ep;
      process.env.DATABASE_URL = `postgres://papo:${pw}@127.0.0.1:${port}/papo_test`;
      kind = 'postgres (nativo)';
    } catch (e) {
      console.error('[testes] PostgreSQL nativo indisponível, usando PGlite:', e.message);
    }
  }
  if (kind === 'pglite') process.env.PAPO_DB_MEMORY = '1';
  return { dataDir, kind };
}

/** Sobe tudo e devolve { base, stop, mails, kind, db }. */
export async function startApp(extraEnv = {}, { mail = true } = {}) {
  const { dataDir, kind } = await prepareEnv(extraEnv);
  const dbm = await import('../server/db.js');
  await dbm.initDb();
  await (await import('../server/storage.js')).storage().init();
  const mailer = await import('../server/mailer.js');
  const mails = [];
  if (mail) mailer.setMailTransport({ sendMail: async (m) => { mails.push(m); } });
  const { createServer } = await import('../server/app.js');
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const stop = async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    await dbm.closeDb();
    if (pgHandle) { await pgHandle.stop().catch(() => {}); pgHandle = null; }
    fs.rmSync(dataDir, { recursive: true, force: true });
  };
  return { base, stop, mails, kind, db: dbm, server };
}

let counter = 0;
let ipCounter = 1;
export const uniq = (p = 'u') => `${p}${Date.now().toString(36)}${(counter++).toString(36)}`.toLowerCase().slice(0, 30);

/** Um "computador": guarda cookies, token CSRF e (opcionalmente) uma conexão em tempo real. */
export class Client {
  constructor(base, name = 'cliente') {
    this.base = base;
    this.name = name;
    this.jar = new Map(); // cookies como um navegador: sessão e aparelho ficam lado a lado
    this.csrf = '';
    this.me = null;
    this.events = [];
    this.waiters = [];
    this.connId = '';
    this._sse = null;
    // Cada cliente tem o seu próprio IP (como computadores diferentes). Só vale com TRUST_PROXY=1.
    this.ip = '10.' + ((ipCounter >> 16) & 255) + '.' + ((ipCounter >> 8) & 255) + '.' + (ipCounter++ & 255);
  }

  /** Cabeçalho Cookie (todos os cookies guardados). Atribuir '' apaga todos; atribuir "k=v" guarda esse cookie. */
  get cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  set cookie(val) {
    if (!val) { this.jar.clear(); return; }
    for (const part of String(val).split(/;\s*/)) { const i = part.indexOf('='); if (i > 0) this.jar.set(part.slice(0, i), part.slice(i + 1)); }
  }

  async raw(method, p, { body, headers = {}, rawBody } = {}) {
    const h = { 'X-Papo': '1', 'X-Forwarded-For': this.ip, ...headers };
    if (this.cookie) h.Cookie = this.cookie;
    if (this.csrf && method !== 'GET') h['X-CSRF-Token'] = this.csrf;
    if (this.connId) h['X-Papo-Conn'] = this.connId;
    let payload = rawBody;
    if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(this.base + p, { method, headers: h, body: payload, redirect: 'manual' });
    const set = res.headers.getSetCookie?.() || [];
    for (const c of set) {
      const [pair] = c.split(';');
      const [k, v] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
      if (/Max-Age=0/i.test(c) || v === '') this.jar.delete(k);
      else this.jar.set(k, v);
    }
    return res;
  }

  async api(method, p, body, opts = {}) {
    const res = await this.raw(method, p, { body, ...opts });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }

  /** Chama a API e exige sucesso (2xx). */
  async ok(method, p, body) {
    const r = await this.api(method, p, body);
    if (r.status < 200 || r.status >= 300) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }
  get(p) { return this.ok('GET', p); }
  post(p, b = {}) { return this.ok('POST', p, b); }
  patch(p, b = {}) { return this.ok('PATCH', p, b); }
  put(p, b = {}) { return this.ok('PUT', p, b); }
  del(p, b) { return this.ok('DELETE', p, b); }

  async register(username = uniq(), password = 'senha-forte-123', extra = {}) {
    const r = await this.api('POST', '/api/auth/register', {
      username, displayName: username, password, acceptTerms: true, confirmAdult: true, ...extra,
    });
    if (r.status !== 200) throw new Error(`register -> ${r.status} ${JSON.stringify(r.data)}`);
    this.username = username;
    this.password = password;
    this.me = r.data.user;
    await this.refreshCsrf();
    return this;
  }

  async login(username = this.username, password = this.password) {
    const r = await this.api('POST', '/api/auth/login', { username, password });
    if (r.status !== 200) throw new Error(`login -> ${r.status} ${JSON.stringify(r.data)}`);
    this.me = r.data.user;
    await this.refreshCsrf();
    return this;
  }

  async refreshCsrf() {
    const r = await this.api('GET', '/api/me');
    this.csrf = r.data.csrf;
    return r.data;
  }

  /** Abre a conexão em tempo real (SSE) como o navegador faria e junta os eventos recebidos. */
  async connect() {
    const ac = new AbortController();
    const res = await fetch(this.base + '/api/events', { headers: { Cookie: this.cookie, 'X-Papo': '1', 'X-Forwarded-For': this.ip }, signal: ac.signal });
    if (res.status !== 200) throw new Error('SSE -> ' + res.status);
    this._sse = ac;
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let helloResolve;
    const hello = new Promise((r) => { helloResolve = r; });
    (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const chunk = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const line = chunk.split('\n').find((l) => l.startsWith('data: '));
            if (!line) continue;
            const ev = JSON.parse(line.slice(6));
            if (ev.t === 'hello') { this.connId = ev.d.connId; helloResolve(); continue; }
            this.events.push(ev);
            this.waiters = this.waiters.filter((w) => !w(ev));
          }
        }
      } catch { /* conexão encerrada */ }
    })();
    await hello;
    return this;
  }

  disconnect() { this._sse?.abort(); this._sse = null; this.connId = ''; }

  /** Espera um evento (já recebido ou futuro) que satisfaça o filtro. */
  waitFor(type, pred = () => true, timeoutMs = 5000) {
    const hit = this.events.find((e) => e.t === type && pred(e.d));
    if (hit) return Promise.resolve(hit.d);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name}: evento "${type}" não chegou em ${timeoutMs} ms`)), timeoutMs);
      this.waiters.push((ev) => {
        if (ev.t === type && pred(ev.d)) { clearTimeout(timer); resolve(ev.d); return true; }
        return false;
      });
    });
  }

  async upload(kind, bytes, name = 'arquivo.bin') {
    const r = await this.api('POST', `/api/uploads?kind=${kind}&name=${encodeURIComponent(name)}`, undefined, {
      rawBody: bytes, headers: { 'Content-Type': 'application/octet-stream' },
    });
    return r;
  }
}

/** PNG 1x1 válido. */
export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
