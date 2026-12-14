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

export const config = {
  root: ROOT,
  publicDir: path.join(ROOT, 'public'),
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
  // local = pasta DATA_DIR/uploads (dev, ou um VPS único com disco persistente) | s3 = bucket compatível com S3.
  storage: (env.STORAGE || 'local').toLowerCase(),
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

  stunUrls: list(env.STUN_URLS),
  turnUrls: list(env.TURN_URLS),
  turnSecret: env.TURN_SECRET || '',
  turnTtl: int(env.TURN_TTL_SECONDS, 6 * 3600),

  // ---- Notificações push (celular, Mac, navegador fechado) ----
  // Deixe vazio: o Papo gera as chaves sozinho e guarda em DATA_DIR/vapid.json. (npx web-push generate-vapid-keys gera um par.)
  vapid: { publicKey: env.VAPID_PUBLIC_KEY || '', privateKey: env.VAPID_PRIVATE_KEY || '', subject: env.VAPID_SUBJECT || '' },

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
  if (!['local', 's3'].includes(config.storage)) p.push('STORAGE deve ser "local" ou "s3".');
  if (config.storage === 's3') {
    if (!config.s3.bucket) p.push('S3_BUCKET é obrigatório com STORAGE=s3.');
    if (!config.s3.accessKeyId || !config.s3.secretAccessKey) p.push('S3_ACCESS_KEY_ID e S3_SECRET_ACCESS_KEY são obrigatórios com STORAGE=s3.');
  }
  return p;
}
