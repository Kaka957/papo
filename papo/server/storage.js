// Armazenamento de arquivos enviados. Duas implementações com a mesma interface:
//  - local: pasta DATA_DIR/uploads (desenvolvimento, ou VPS único com disco persistente)
//  - s3:    bucket compatível com S3 (AWS S3, Cloudflare R2, Backblaze B2, MinIO, Wasabi...)
// O acesso continua passando pelo servidor do Papo (que confere a permissão de cada pessoa);
// o bucket deve ser PRIVADO — nunca público.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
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

let driver = null;
/** Driver ativo. Em testes é possível trocar por um driver em memória com setStorageDriver(). */
export function storage() {
  if (!driver) driver = config.storage === 's3' ? s3StorageDriver() : localStorageDriver();
  return driver;
}
export function setStorageDriver(d) { driver = d; }
