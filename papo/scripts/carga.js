// Teste de carga do Papo: muitas pessoas conectadas (tempo real) conversando ao mesmo tempo.
//
//   node scripts/carga.js --url http://127.0.0.1:3000 --users 100 --seconds 30 --rate 0.5 --room 25
//
//   --users    pessoas conectadas ao mesmo tempo (cada uma com cadastro, sessão e conexão em tempo real próprios)
//   --room     pessoas por servidor/canal (cada mensagem é entregue a todos da sala)
//   --rate     mensagens por segundo por pessoa (o limite do servidor é 1,2/s por pessoa)
//   --seconds  duração da fase de envio
//
// ATENÇÃO: cria contas e mensagens de verdade. Rode só contra um servidor de TESTE (nunca produção).
// O servidor alvo precisa de TRUST_PROXY=1 e REGISTER_LIMIT_PER_HOUR alto (cada pessoa usa um IP falso via X-Forwarded-For).
// Para um teste pronto, local, com PostgreSQL nativo embutido: node scripts/carga-local.js
import { pathToFileURL } from 'node:url';

const pct = (arr, p) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Vu {
  constructor(base, n) {
    this.base = base;
    this.ip = `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
    this.jar = new Map(); // cookies como um navegador: a sessão e o cookie do aparelho ficam lado a lado
    this.csrf = '';
    this.connId = '';
  }

  get cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }

  async req(method, p, body) {
    const h = { 'X-Papo': '1', 'X-Forwarded-For': this.ip };
    if (this.cookie) h.Cookie = this.cookie;
    if (this.csrf && method !== 'GET') h['X-CSRF-Token'] = this.csrf;
    if (this.connId) h['X-Papo-Conn'] = this.connId;
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const t0 = performance.now();
    const res = await fetch(this.base + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    // Antes guardava só o ÚLTIMO cookie recebido: desde o cookie do aparelho (moderação), o da sessão se perdia no
    // cadastro e todo pedido seguinte dava 401.
    for (const c of res.headers.getSetCookie?.() || []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) this.jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data, ms: performance.now() - t0 };
  }

  async ok(method, p, body) {
    const r = await this.req(method, p, body);
    if (r.status >= 300) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }

  async register(name) {
    await this.ok('POST', '/api/auth/register', { username: name, displayName: name, password: 'carga-senha-123', acceptTerms: true, confirmAdult: true });
    this.id = (await this.ok('GET', '/api/me')).user.id;
    this.csrf = (await this.ok('GET', '/api/me')).csrf;
  }

  /** Conexão em tempo real (SSE), como o navegador. onMessage recebe cada message_create. */
  async connect(onMessage) {
    const ac = new AbortController();
    this.abort = () => ac.abort();
    const res = await fetch(this.base + '/api/events', { headers: { Cookie: this.cookie, 'X-Papo': '1', 'X-Forwarded-For': this.ip }, signal: ac.signal });
    if (res.status !== 200) throw new Error('SSE -> ' + res.status);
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
            if (ev.t === 'hello') { this.connId = ev.d.connId; helloResolve(); } else if (ev.t === 'message_create') onMessage(ev.d);
          }
        }
      } catch { /* encerrada */ }
    })();
    await hello;
  }
}

async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { for (;;) { const k = i++; if (k >= items.length) return; await fn(items[k], k); } }));
}

export async function runLoad({ url, users = 100, room = 25, seconds = 30, rate = 0.5, log = console.log }) {
  const base = url.replace(/\/+$/, '');
  if (rate > 1.1) throw new Error('--rate acima de 1,1 bate no limite de mensagens do servidor (1,2/s por pessoa).');
  const run = Date.now().toString(36);
  const vus = Array.from({ length: users }, (_, n) => new Vu(base, n + 1));

  log(`Preparando ${users} pessoas em ${Math.ceil(users / room)} sala(s)…`);
  const tSetup = performance.now();
  await pool(vus, 8, (vu, n) => vu.register(`c${run}${n}`));
  const rooms = [];
  for (let s = 0; s < users; s += room) rooms.push(vus.slice(s, s + room));
  for (const members of rooms) {
    const [owner, ...rest] = members;
    const { server } = await owner.ok('POST', '/api/servers', { name: 'Carga ' + run });
    const channelId = server.channels.find((c) => c.type === 'text').id;
    const { invite } = await owner.ok('POST', `/api/servers/${server.id}/invites`, { maxUses: 100, expiresIn: 3600 });
    await pool(rest, 8, (vu) => vu.ok('POST', `/api/invites/${invite.code}`, {}));
    members.channelId = channelId;
  }

  const sendMs = []; const readMs = []; const deliverMs = [];
  const st = { sent: 0, limited: 0, errors: 0, delivered: 0, expected: 0, other: {} };
  const roomOf = new Map();
  for (const members of rooms) for (const vu of members) roomOf.set(vu, members);
  let running = true;
  await pool(vus, 25, (vu) => vu.connect((m) => {
    if (typeof m.content === 'string' && m.content.startsWith('L|' + run + '|')) {
      st.delivered++;
      deliverMs.push(Date.now() - Number(m.content.split('|')[3]));
    }
  }));
  log(`Pronto em ${((performance.now() - tSetup) / 1000).toFixed(1)} s. ${users} conexões em tempo real abertas. Enviando por ${seconds} s…`);

  const deadline = Date.now() + seconds * 1000;
  await Promise.all(vus.map(async (vu, idx) => {
    const members = roomOf.get(vu);
    let seq = 0;
    await sleep(Math.random() * (1000 / rate)); // desencontra as pessoas
    let nextRead = Date.now() + 5000 + Math.random() * 5000;
    while (Date.now() < deadline && running) {
      const t0 = Date.now();
      const r = await vu.req('POST', `/api/channels/${members.channelId}/messages`, { content: `L|${run}|${idx}.${seq++}|${t0}` });
      if (r.status === 200) { st.sent++; st.expected += members.length; sendMs.push(r.ms); } else if (r.status === 429) st.limited++; else { st.errors++; st.other[r.status] = (st.other[r.status] || 0) + 1; }
      if (Date.now() > nextRead) {
        const rr = await vu.req('GET', `/api/channels/${members.channelId}/messages?limit=50`);
        if (rr.status === 200) readMs.push(rr.ms); else { st.errors++; st.other[rr.status] = (st.other[rr.status] || 0) + 1; }
        nextRead = Date.now() + 10_000;
      }
      await sleep(Math.max(0, 1000 / rate * (0.7 + Math.random() * 0.6) - (Date.now() - t0)));
    }
  }));
  running = false;
  const waitUntil = Date.now() + 5000;
  while (st.delivered < st.expected && Date.now() < waitUntil) await sleep(100);
  for (const vu of vus) vu.abort?.();

  const res = {
    pessoas: users, salas: rooms.length, pessoasPorSala: room, segundos: seconds, taxaPorPessoa: rate,
    mensagensEnviadas: st.sent, limitadasPor429: st.limited, errosDoServidor: st.errors, outrosStatus: st.other,
    envioMs: { p50: pct(sendMs, 50), p95: pct(sendMs, 95), p99: pct(sendMs, 99), max: pct(sendMs, 100) },
    leituraMs: { p50: pct(readMs, 50), p95: pct(readMs, 95), p99: pct(readMs, 99) },
    entregas: { esperadas: st.expected, recebidas: st.delivered, taxa: st.expected ? +(st.delivered / st.expected).toFixed(5) : null },
    entregaTempoRealMs: { p50: pct(deliverMs, 50), p95: pct(deliverMs, 95), p99: pct(deliverMs, 99), max: pct(deliverMs, 100) },
    mensagensPorSegundo: +(st.sent / seconds).toFixed(1),
  };
  return res;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const arg = (n, d) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : d; };
  const url = arg('--url');
  if (!url) { console.error('Informe --url http://servidor-de-TESTE:porta (veja o cabeçalho deste arquivo).'); process.exit(1); }
  const r = await runLoad({ url, users: +arg('--users', 100), room: +arg('--room', 25), seconds: +arg('--seconds', 30), rate: +arg('--rate', 0.5) });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.errosDoServidor === 0 && (r.entregas.taxa ?? 0) >= 0.999 ? 0 : 1);
}
