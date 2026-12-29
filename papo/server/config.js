// Configuração do Papo. Tudo pode ser ajustado por variáveis de ambiente
// ou pelo arquivo "config.env" na raiz do projeto (veja config.env.exemplo).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const envFile = path.join(ROOT, 'config.env');
if (fs.existsSync(envFile) && !process.env.PAPO_IGNORE_ENV_FILE) {
  process.loadEnvFile(envFile);
}

const env = process.env;
const int = (v, d) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? n : d;
};
const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

/**
 * Onde guardar os arquivos enviados. Sem STORAGE definido: 'db' (PostgreSQL).
 * Hospedagens com disco temporário (Render, Railway, Heroku…) apagam a pasta local a cada reinício: lá, mesmo com
 * STORAGE=local, usamos o banco — a menos que exista um disco persistente montado (PERSISTENT_DISK=1).
 */
function resolveStorage() {
  const wanted = (env.STORAGE || 'db').trim().toLowerCase();
  const ephemeralHost = !!(env.RENDER || env.RAILWAY_ENVIRONMENT || env.DYNO);
  if (wanted === 'local' && ephemeralHost && env.PERSISTENT_DISK !== '1') {
    storageNotice = 'STORAGE=local ignorado: esta hospedagem apaga o disco a cada reinício. Arquivos vão para o PostgreSQL (STORAGE=db). Com disco persistente montado, defina PERSISTENT_DISK=1.';
    return 'db';
  }
  return wanted;
}
let storageNotice = '';
export const getStorageNotice = () => storageNotice;

/**
 * Planos do Papo Plus pago (Etapa 8): "id:dias:centavos[:recorrente]", separados por vírgula.
 * Ex.: PLUS_PLANS=mensal:30:1490,anual:365:14900. Plano malformado é ignorado e avisado no início do servidor.
 * O preço precisa ser o MESMO cadastrado no provedor: um pagamento só vale se o provedor confirmar esse valor.
 */
const planNotices = [];
export const getPlanNotices = () => planNotices.slice();
function parsePlans(v) {
  const out = [];
  for (const raw of list(v)) {
    const [id, days, cents, mode, extra] = raw.split(':').map((s) => s.trim());
    const d = Number(days);
    const c = Number(cents);
    const ok = /^[a-z0-9-]{2,20}$/.test(id || '') && Number.isInteger(d) && d >= 1 && d <= 3660
      && Number.isInteger(c) && c >= 100 && c <= 10_000_000 && (!mode || mode === 'recorrente') && extra === undefined
      && !out.some((p) => p.id === id);
    if (!ok) { planNotices.push(`plano do Papo Plus ignorado (use id:dias:centavos[:recorrente]): "${raw}"`); continue; }
    out.push({ id, days: d, priceCents: c, currency: 'BRL', recurring: mode === 'recorrente' });
  }
  return out;
}

/** Lista de STUN: padrão público quando nada foi configurado; "none" desliga. */
function stunList(v) {
  if (String(v || '').trim().toLowerCase() === 'none') return [];
  const l = list(v);
  return l.length ? l : ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'];
}

export const config = {
  root: ROOT,
  publicDir: path.join(ROOT, 'public'),
  // Versão dos arquivos do app no aviso "versão nova disponível" (PWA). Vazio = resumo do conteúdo de public/ (o normal).
  buildId: String(env.PAPO_BUILD_ID || '').trim().replace(/[^A-Za-z0-9._-]/g, '').slice(0, 64),
  production: env.NODE_ENV === 'production',
  port: int(env.PORT, 3000),
  // 127.0.0.1 = só este computador. Atrás do nginx/Caddy deixe assim.
  host: env.HOST || '127.0.0.1',
  // Em produção guarda só arquivos temporários/locais opcionais. Em dev guarda o PGlite e os uploads.
  dataDir: path.resolve(ROOT, env.DATA_DIR || 'data'),
  // Ligue (1) quando o site estiver em HTTPS: o cookie passa a exigir conexão segura.
  secureCookies: env.SECURE_COOKIES === '1',
  // Ligue (1) só se o Papo estiver atrás de um proxy (nginx/Caddy) que você controla.
  trustProxy: env.TRUST_PROXY === '1',
  // URL pública do app (usada nos links dos e-mails). Ex.: https://app.seudominio.com.br
  publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),

  // ---- Banco de dados ----
  // Produção: PostgreSQL (DATABASE_URL). Desenvolvimento sem DATABASE_URL: PGlite (PostgreSQL embutido, em DATA_DIR/pgdata).
  databaseUrl: env.DATABASE_URL || '',
  dbPoolMax: int(env.DB_POOL_MAX, 20),
  // disable | require | no-verify (TLS sem validar o certificado; evite)
  dbSsl: env.DB_SSL || 'disable',
  dbStatementTimeoutMs: int(env.DB_STATEMENT_TIMEOUT_MS, 15000),

  // ---- Armazenamento de arquivos ----
  // db    = dentro do PostgreSQL (padrão: persiste em qualquer hospedagem, inclusive as de disco temporário)
  // local = pasta DATA_DIR/uploads (só com disco PERSISTENTE: VPS ou volume montado)
  // s3    = bucket compatível com S3 (privado)
  storage: resolveStorage(),
  s3: {
    bucket: env.S3_BUCKET || '',
    region: env.S3_REGION || 'us-east-1',
    endpoint: env.S3_ENDPOINT || '',
    accessKeyId: env.S3_ACCESS_KEY_ID || '',
    secretAccessKey: env.S3_SECRET_ACCESS_KEY || '',
    forcePathStyle: env.S3_FORCE_PATH_STYLE === '1',
    prefix: (env.S3_PREFIX || 'uploads/').replace(/^\/+/, ''),
  },

  // ---- E-mail (recuperação de senha e verificação de e-mail) ----
  smtp: {
    host: env.SMTP_HOST || '',
    port: int(env.SMTP_PORT, 587),
    secure: env.SMTP_SECURE === '1',
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.SMTP_FROM || '',
  },
  resetTokenMinutes: int(env.RESET_TOKEN_MINUTES, 60),

  maxUploadMB: int(env.MAX_UPLOAD_MB, 8),
  plusMaxUploadMB: int(env.PLUS_MAX_UPLOAD_MB, 50),
  maxMessage: int(env.MAX_MESSAGE_CHARS, 2000),
  plusMaxMessage: int(env.PLUS_MAX_MESSAGE_CHARS, 4000),
  maxVoicePerRoom: int(env.MAX_VOICE_PER_ROOM, 6),
  registerPerHour: int(env.REGISTER_LIMIT_PER_HOUR, 10),

  // ---- Papo Plus pago (Etapa 8) ----
  // Desligado por padrão. Só liga com um provedor implementado (server/billing.js) E as credenciais dele no ambiente.
  // Sem isso, o Plus continua concedido só pela equipe e o app não mostra botão de assinar.
  billingProvider: (env.BILLING_PROVIDER || '').trim().toLowerCase(),
  plusPlans: parsePlans(env.PLUS_PLANS),

  // STUN descobre o endereço público de cada pessoa (sem ele, chamadas só funcionam na mesma rede). Nenhum áudio
  // ou vídeo passa pelo STUN. Sem STUN_URLS usamos servidores STUN públicos; STUN_URLS=none desliga.
  stunUrls: stunList(env.STUN_URLS),
  // TURN retransmite a mídia quando a conexão direta é impossível (NAT restrito, redes corporativas).
  // Duas formas: TURN_SECRET (coturn com senhas temporárias) ou TURN_USERNAME/TURN_PASSWORD (serviço TURN com login fixo).
  turnUrls: list(env.TURN_URLS),
  turnSecret: env.TURN_SECRET || '',
  turnUsername: env.TURN_USERNAME || '',
  turnPassword: env.TURN_PASSWORD || '',
  turnTtl: int(env.TURN_TTL_SECONDS, 6 * 3600),

  // ---- Administração ----
  // Ids numéricos das contas administradoras (painel do Papo Plus). Também pode ligar pelo terminal
  // (npm run admin -- tornar-admin <usuario>). Ids, e não nomes: um nome de usuário pode mudar de dono.
  adminUserIds: list(env.ADMIN_USER_IDS).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0),
  // Proprietário principal (controle total; protegido contra ações de outros administradores). Também pelo terminal:
  // npm run admin -- tornar-dono <usuario>.
  ownerUserId: (() => { const n = Number(env.OWNER_USER_ID); return Number.isSafeInteger(n) && n > 0 ? n : 0; })(),
  // Contas novas por aparelho a cada 24 h (o IP já tem o próprio limite: REGISTER_LIMIT_PER_HOUR).
  registerPerDevice: int(env.REGISTER_LIMIT_PER_DEVICE, 3),

  // ---- Rich Presence: capas de jogos ----
  // steam = capa oficial da loja (Steam) dos jogos do catálogo, buscada pelo servidor e guardada em cache (os
  // aparelhos não acessam a Steam diretamente). off = sem capas (mostra o ícone do programa ou um ícone do Papo).
  activityArt: (env.ACTIVITY_ART || 'steam').trim().toLowerCase() === 'off' ? 'off' : 'steam',
  artCdn: (env.ACTIVITY_ART_CDN || 'https://cdn.cloudflare.steamstatic.com/steam/apps').replace(/\/+$/, ''),

  // ---- Notificações push (celular, Mac, navegador fechado) ----
  // Deixe vazio: o Papo gera as chaves sozinho e guarda em DATA_DIR/vapid.json. (npx web-push generate-vapid-keys gera um par.)
  vapid: { publicKey: env.VAPID_PUBLIC_KEY || '', privateKey: env.VAPID_PRIVATE_KEY || '', subject: env.VAPID_SUBJECT || '' },
  // Serviços de push que podem receber notificações (veja server/push.js). Vazio = os dos navegadores (Google,
  // Mozilla, Microsoft e Apple). Só para testes ou um serviço próprio: nomes separados por vírgula.
  pushHosts: list(env.PUSH_ALLOWED_HOSTS).map((h) => h.toLowerCase()),

  // Marco Civil da Internet, art. 15: registros de acesso por 6 meses.
  accessLogDays: int(env.ACCESS_LOG_DAYS, 183),
  sessionDays: int(env.SESSION_DAYS, 30),

  // Altere quando publicar uma nova versão dos Termos/Política (força novo aceite no cadastro).
  termsVersion: env.TERMS_VERSION || '2026-12-05',

  // Download do app desktop (site e tela de login). Arquivos em DOWNLOADS_DIR, servidos em /downloads/.
  downloadsDir: path.resolve(ROOT, env.DOWNLOADS_DIR || path.join('data', 'downloads')),
};

export const uploadsDir = path.join(config.dataDir, 'uploads');

/** Erros de configuração que impedem a inicialização em produção. */
export function configProblems() {
  const p = [];
  if (config.production) {
    if (!config.databaseUrl) p.push('DATABASE_URL (PostgreSQL) é obrigatório em produção.');
    if (!config.secureCookies) p.push('SECURE_COOKIES=1 é obrigatório em produção (HTTPS).');
    if (config.storage === 'local' && env.ALLOW_LOCAL_STORAGE !== '1') {
      p.push('STORAGE=s3 é o recomendado em produção. Para usar o disco do servidor, defina ALLOW_LOCAL_STORAGE=1 (e faça backup da pasta).');
    }
  }
  if (!['db', 'local', 's3'].includes(config.storage)) p.push('STORAGE deve ser "db", "local" ou "s3".');
  if (config.storage === 's3') {
    if (!config.s3.bucket) p.push('S3_BUCKET é obrigatório com STORAGE=s3.');
    if (!config.s3.accessKeyId || !config.s3.secretAccessKey) p.push('S3_ACCESS_KEY_ID e S3_SECRET_ACCESS_KEY são obrigatórios com STORAGE=s3.');
  }
  return p;
}
