// Armazenamento de arquivos enviados. Três implementações com a mesma interface:
//  - db:    dentro do PostgreSQL (padrão; persiste em qualquer hospedagem, inclusive as de disco temporário)
//  - local: pasta DATA_DIR/uploads (só com disco persistente: VPS ou volume montado)
//  - s3:    bucket compatível com S3 (AWS S3, Cloudflare R2, Backblaze B2, MinIO, Wasabi...)
// O acesso sempre passa pelo servidor do Papo (que confere a permissão de cada pessoa); o bucket S3 deve ser PRIVADO.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { config, uploadsDir } from './config.js';

const ID_RE = /^[a-f0-9]{32}$/;
const okId = (id) => ID_RE.test(id || '');

function localStorageDriver() {
  const p = (id) => path.join(uploadsDir, id);
  return {
    kind: 'local',
    async init() { await fsp.mkdir(uploadsDir, { recursive: true }); },
    /** Move um arquivo temporário para o armazenamento definitivo. */
    async put(id, tmpPath) {
      if (!okId(id)) throw new Error('id inválido');
      try { await fsp.rename(tmpPath, p(id)); } catch (e) {
        if (e.code !== 'EXDEV') throw e;
        await fsp.copyFile(tmpPath, p(id));
        await fsp.rm(tmpPath, { force: true });
      }
    },
    async stat(id) {
      if (!okId(id)) return null;
      try { return { size: (await fsp.stat(p(id))).size }; } catch { return null; }
    },
    async read(id, start, end) {
      return fs.createReadStream(p(id), { start, end });
    },
    async remove(id) { if (okId(id)) await fsp.rm(p(id), { force: true }); },
    /** Todos os ids guardados (para varrer arquivos sem registro no banco). */
    async list() {
      const out = [];
      for (const name of await fsp.readdir(uploadsDir)) {
        try {
          const st = await fsp.stat(path.join(uploadsDir, name));
          if (st.isFile()) out.push({ id: name, mtimeMs: st.mtimeMs });
        } catch { /* sumiu */ }
      }
      return out;
    },
  };
}

function s3StorageDriver() {
  let client;
  let sdk;
  const key = (id) => config.s3.prefix + id;
  async function c() {
    if (client) return client;
    sdk = await import('@aws-sdk/client-s3');
    client = new sdk.S3Client({
      region: config.s3.region,
      endpoint: config.s3.endpoint || undefined,
      forcePathStyle: config.s3.forcePathStyle,
      // Provedores compatíveis (R2, B2, MinIO, Wasabi) nem sempre aceitam os checksums extras do SDK novo.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      credentials: { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey },
    });
    return client;
  }
  return {
    kind: 's3',
    async init() { await c(); },
    async put(id, tmpPath, { mime } = {}) {
      if (!okId(id)) throw new Error('id inválido');
      const cl = await c();
      const size = (await fsp.stat(tmpPath)).size;
      await cl.send(new sdk.PutObjectCommand({
        Bucket: config.s3.bucket,
        Key: key(id),
        Body: fs.createReadStream(tmpPath),
        ContentLength: size,
        // O tipo real já foi validado por assinatura; o objeto nunca é servido direto ao navegador.
        ContentType: mime || 'application/octet-stream',
        CacheControl: 'private, max-age=31536000, immutable',
      }));
      await fsp.rm(tmpPath, { force: true });
    },
    async stat(id) {
      if (!okId(id)) return null;
      const cl = await c();
      try {
        const r = await cl.send(new sdk.HeadObjectCommand({ Bucket: config.s3.bucket, Key: key(id) }));
        return { size: Number(r.ContentLength) };
      } catch (e) {
        if (e.$metadata?.httpStatusCode === 404 || e.name === 'NotFound') return null;
        throw e;
      }
    },
    async read(id, start, end) {
      const cl = await c();
      const r = await cl.send(new sdk.GetObjectCommand({
        Bucket: config.s3.bucket, Key: key(id), Range: `bytes=${start}-${end}`,
      }));
      return r.Body; // stream legível do Node
    },
    async remove(id) {
      if (!okId(id)) return;
      const cl = await c();
      await cl.send(new sdk.DeleteObjectCommand({ Bucket: config.s3.bucket, Key: key(id) }));
    },
    async list() {
      const cl = await c();
      const out = [];
      let token;
      do {
        const r = await cl.send(new sdk.ListObjectsV2Command({ Bucket: config.s3.bucket, Prefix: config.s3.prefix, ContinuationToken: token }));
        for (const o of r.Contents || []) {
          const id = o.Key.slice(config.s3.prefix.length);
          if (okId(id)) out.push({ id, mtimeMs: o.LastModified?.getTime() || 0 });
        }
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (token);
      return out;
    },
  };
}

// ---------------------------------------------------------------- PostgreSQL
// Os bytes ficam no próprio banco, em pedaços de 1 MiB (tabelas file_objects/file_chunks, migration 006).
// Vantagem: persiste em qualquer hospedagem (inclusive as de disco temporário, como o Render) e entra no backup do
// banco. Leitura com Range busca só os pedaços necessários, um de cada vez (memória baixa mesmo com vídeos).
export const DB_CHUNK = 1024 * 1024;

function dbStorageDriver() {
  let db;
  const q = async () => (db ??= await import('./db.js'));
  return {
    kind: 'db',
    async init() {
      await q();
      await importLocalFiles(this).catch((e) => console.error('[arquivos] importação da pasta local:', e.message));
    },
    async put(id, tmpPath, { mime } = {}) {
      if (!okId(id)) throw new Error('id inválido');
      const { run, tx } = await q();
      const size = (await fsp.stat(tmpPath)).size;
      await tx(async () => {
        await run('INSERT INTO file_objects (id, size, mime, chunk_size, created_at) VALUES (?,?,?,?,?)',
          id, size, mime || 'application/octet-stream', DB_CHUNK, Date.now());
        const fh = await fsp.open(tmpPath, 'r');
        try {
          const count = Math.max(1, Math.ceil(size / DB_CHUNK));
          for (let idx = 0; idx < count; idx++) {
            const pos = idx * DB_CHUNK;
            const buf = Buffer.alloc(Math.max(0, Math.min(DB_CHUNK, size - pos)));
            if (buf.length) await fh.read(buf, 0, buf.length, pos);
            await run('INSERT INTO file_chunks (file_id, idx, data) VALUES (?,?,?)', id, idx, buf);
          }
        } finally { await fh.close(); }
      });
      await fsp.rm(tmpPath, { force: true });
    },
    async stat(id) {
      if (!okId(id)) return null;
      const { get } = await q();
      const r = await get('SELECT size FROM file_objects WHERE id = ?', id);
      return r ? { size: Number(r.size) } : null;
    },
    async read(id, start, end) {
      const { get } = await q();
      const meta = await get('SELECT chunk_size FROM file_objects WHERE id = ?', id);
      const cs = meta?.chunk_size || DB_CHUNK;
      const first = Math.floor(start / cs);
      const last = Math.floor(end / cs);
      async function* chunks() {
        for (let idx = first; idx <= last; idx++) {
          const row = await get('SELECT data FROM file_chunks WHERE file_id = ? AND idx = ?', id, idx);
          if (!row) throw new Error('pedaço do arquivo ausente');
          const buf = Buffer.from(row.data);
          const from = idx === first ? start - idx * cs : 0;
          const to = idx === last ? end - idx * cs + 1 : buf.length;
          yield buf.subarray(from, to);
        }
      }
      return Readable.from(chunks(), { objectMode: false });
    },
    async remove(id) {
      if (!okId(id)) return;
      const { run } = await q();
      await run('DELETE FROM file_objects WHERE id = ?', id);
    },
    async list() {
      const { all } = await q();
      return (await all('SELECT id, created_at FROM file_objects')).map((r) => ({ id: r.id, mtimeMs: Number(r.created_at) }));
    },
  };
}

/**
 * Quem trocou de STORAGE=local para db: copia para o banco os arquivos da pasta local que ainda são usados
 * (avatar, banner, ícone, anexo) e que o banco não tem. Os originais NÃO são apagados.
 */
async function importLocalFiles(drv) {
  let names;
  try { names = await fsp.readdir(uploadsDir); } catch { return 0; }
  names = names.filter(okId);
  if (!names.length) return 0;
  const { all } = await import('./db.js');
  const wanted = new Set((await all(`SELECT u.id FROM uploads u WHERE u.id IN (${names.map(() => '?').join(',')})
    AND NOT EXISTS (SELECT 1 FROM file_objects f WHERE f.id = u.id)`, ...names)).map((r) => r.id));
  let n = 0;
  for (const id of wanted) {
    const tmp = path.join(config.dataDir, 'tmp', 'imp-' + id);
    await fsp.mkdir(path.dirname(tmp), { recursive: true });
    await fsp.copyFile(path.join(uploadsDir, id), tmp);
    await drv.put(id, tmp);
    n++;
  }
  if (n) console.log(`[arquivos] ${n} arquivo(s) da pasta local copiados para o banco.`);
  return n;
}

let driver = null;
/** Driver ativo. Em testes é possível trocar por um driver em memória com setStorageDriver(). */
export function storage() {
  if (!driver) {
    driver = config.storage === 's3' ? s3StorageDriver() : config.storage === 'local' ? localStorageDriver() : dbStorageDriver();
  }
  return driver;
}
export function setStorageDriver(d) { driver = d; }
