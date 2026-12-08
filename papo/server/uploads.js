// Envio e entrega de arquivos.
// - O tipo é descoberto pelos primeiros bytes do arquivo (a "assinatura"), nunca pela extensão.
// - Só aceitamos uma lista fechada de tipos. SVG e HTML são recusados (podem conter scripts).
// - O arquivo é salvo com nome aleatório e SEM extensão (disco do servidor ou bucket S3 privado), fora da pasta pública.
// - Na entrega: Content-Type fixo, nosniff, CSP "sandbox" e download forçado para o que não é mídia.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { config } from './config.js';
import { HttpError } from './http.js';
import { storage } from './storage.js';

const ascii = (buf, start, len) => buf.toString('latin1', start, start + len);

/** Descobre o tipo real a partir do conteúdo. Retorna { mime, image } ou null. */
export function sniff(buf) {
  if (buf.length >= 8 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) return { mime: 'image/png', image: true };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', image: true };
  if (buf.length >= 6 && (ascii(buf, 0, 6) === 'GIF87a' || ascii(buf, 0, 6) === 'GIF89a')) return { mime: 'image/gif', image: true };
  if (buf.length >= 12 && ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 4) === 'WEBP') return { mime: 'image/webp', image: true };
  if (buf.length >= 12 && ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 4) === 'WAVE') return { mime: 'audio/wav' };
  if (buf.length >= 5 && ascii(buf, 0, 5) === '%PDF-') return { mime: 'application/pdf' };
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 3 || buf[2] === 5) && (buf[3] === 4 || buf[3] === 6)) return { mime: 'application/zip' };
  if (buf.length >= 12 && ascii(buf, 4, 4) === 'ftyp') {
    const brand = ascii(buf, 8, 4);
    if (/^M4A |^M4B /.test(brand)) return { mime: 'audio/mp4' };
    if (/^(isom|iso2|iso4|iso5|iso6|mp41|mp42|avc1|M4V |dash|MSNV|3gp4|3gp5)/.test(brand)) return { mime: 'video/mp4' };
    return null;
  }
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return { mime: 'video/webm' };
  if (buf.length >= 4 && ascii(buf, 0, 4) === 'OggS') return { mime: 'audio/ogg' };
  if (buf.length >= 3 && ascii(buf, 0, 3) === 'ID3') return { mime: 'audio/mpeg' };
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && (buf[1] & 0x06) !== 0) return { mime: 'audio/mpeg' };
  // Texto puro: UTF-8 válido e sem bytes nulos. Sempre entregue como download text/plain.
  if (buf.length > 0 && !buf.includes(0)) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(trimPartialUtf8(buf));
      return { mime: 'text/plain' };
    } catch { /* binário desconhecido */ }
  }
  return null;
}

// Evita recusar texto válido cortado no meio de um caractere multibyte.
function trimPartialUtf8(buf) {
  let end = buf.length;
  for (let i = 1; i <= 3 && end - i >= 0; i++) {
    const b = buf[end - i];
    if ((b & 0xc0) === 0x80) continue;
    const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
    if (need > i) end -= i;
    break;
  }
  return buf.subarray(0, end);
}

/** Largura, altura e se é animada (GIF com 2+ quadros, APNG, WebP animado). */
export function imageInfo(buf, mime) {
  try {
    if (mime === 'image/png') {
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      let animated = false;
      let off = 8;
      while (off + 8 <= buf.length) {
        const len = buf.readUInt32BE(off);
        const type = ascii(buf, off + 4, 4);
        if (type === 'acTL') { animated = true; break; }
        if (type === 'IDAT' || type === 'IEND') break;
        off += 12 + len;
      }
      return { width, height, animated };
    }
    if (mime === 'image/gif') {
      const width = buf.readUInt16LE(6);
      const height = buf.readUInt16LE(8);
      let off = 13;
      const flags = buf[10];
      if (flags & 0x80) off += 3 * (1 << ((flags & 7) + 1));
      let frames = 0;
      while (off < buf.length && frames < 2) {
        const b = buf[off];
        if (b === 0x3b) break;
        if (b === 0x21) {
          off += 2;
          while (off < buf.length && buf[off] !== 0) off += buf[off] + 1;
          off += 1;
        } else if (b === 0x2c) {
          frames++;
          const f = buf[off + 9];
          off += 10;
          if (f & 0x80) off += 3 * (1 << ((f & 7) + 1));
          off += 1; // tamanho mínimo do código LZW
          while (off < buf.length && buf[off] !== 0) off += buf[off] + 1;
          off += 1;
        } else break;
      }
      return { width, height, animated: frames > 1 };
    }
    if (mime === 'image/jpeg') {
      let off = 2;
      while (off + 9 < buf.length) {
        if (buf[off] !== 0xff) { off++; continue; }
        const marker = buf[off + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
        const len = buf.readUInt16BE(off + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { height: buf.readUInt16BE(off + 5), width: buf.readUInt16BE(off + 7), animated: false };
        }
        off += 2 + len;
      }
      return { width: null, height: null, animated: false };
    }
    if (mime === 'image/webp') {
      const chunk = ascii(buf, 12, 4);
      if (chunk === 'VP8X') {
        const animated = (buf[20] & 0x02) !== 0;
        const width = 1 + buf.readUIntLE(24, 3);
        const height = 1 + buf.readUIntLE(27, 3);
        return { width, height, animated };
      }
      if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, animated: false };
      if (chunk === 'VP8L') {
        const b = buf.readUInt32LE(21);
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1, animated: false };
      }
    }
  } catch { /* cabeçalho truncado */ }
  return { width: null, height: null, animated: false };
}

export function safeFileName(raw) {
  let name = String(raw || '').normalize('NFC');
  name = name.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '');
  name = name.replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '').trim();
  if (name.length > 100) {
    const ext = path.extname(name).slice(0, 12);
    name = name.slice(0, 100 - ext.length) + ext;
  }
  return name || 'arquivo';
}

export const newFileId = () => crypto.randomBytes(16).toString('hex');
// Recebimento temporário (fora do armazenamento definitivo e fora da pasta pública).
const tmpDir = () => path.join(config.dataDir, 'tmp');

/** Grava o corpo da requisição num arquivo temporário respeitando o limite de bytes. */
export async function receiveToTemp(req, maxBytes) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > maxBytes) throw new HttpError(413, `Arquivo grande demais (máximo ${(maxBytes / 1048576).toFixed(0)} MB).`);
  await fsp.mkdir(tmpDir(), { recursive: true });
  const tmp = path.join(tmpDir(), 'up-' + crypto.randomBytes(12).toString('hex'));
  let size = 0;
  const counter = new Transform({
    transform(chunk, _enc, cb) {
      size += chunk.length;
      if (size > maxBytes) cb(new HttpError(413, `Arquivo grande demais (máximo ${(maxBytes / 1048576).toFixed(0)} MB).`));
      else cb(null, chunk);
    },
  });
  try {
    await pipeline(req, counter, fs.createWriteStream(tmp, { flags: 'wx', mode: 0o600 }));
  } catch (e) {
    await fsp.rm(tmp, { force: true });
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'Falha ao receber o arquivo.');
  }
  if (size === 0) {
    await fsp.rm(tmp, { force: true });
    throw new HttpError(400, 'Arquivo vazio.');
  }
  return { tmp, size };
}

/** Lê o arquivo temporário, valida o tipo e move para o nome definitivo. */
export async function finalizeUpload(tmp, size, { imagesOnly }) {
  const fh = await fsp.open(tmp, 'r');
  let head;
  try {
    // Imagens são lidas inteiras (para contar quadros de GIF); o resto, só o começo.
    const probe = Buffer.alloc(Math.min(size, 65536));
    await fh.read(probe, 0, probe.length, 0);
    const kind = sniff(probe);
    if (!kind) throw new HttpError(415, 'Tipo de arquivo não permitido.');
    if (imagesOnly && !kind.image) throw new HttpError(415, 'Envie uma imagem PNG, JPEG, GIF ou WebP.');
    let info = { width: null, height: null, animated: false };
    if (kind.image) {
      head = size <= 64 * 1048576 ? await fh.readFile() : probe;
      info = imageInfo(head, kind.mime);
      if (info.width && info.height && (info.width > 12000 || info.height > 12000)) {
        throw new HttpError(415, 'Imagem com dimensões grandes demais.');
      }
    }
    await fh.close();
    const id = newFileId();
    await storage().put(id, tmp, { mime: kind.mime });
    return { id, mime: kind.mime, image: !!kind.image, ...info };
  } catch (e) {
    await fh.close().catch(() => {});
    await fsp.rm(tmp, { force: true });
    throw e;
  }
}

const INLINE = /^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm)|audio\/(mpeg|ogg|wav|mp4))$/;

/** Entrega um arquivo com cabeçalhos seguros e suporte a Range (para vídeo/áudio). */
export async function serveFile(req, res, row, forceDownload) {
  const stat = await storage().stat(row.id);
  if (!stat) throw new HttpError(404, 'Arquivo não encontrado.');
  const inline = !forceDownload && INLINE.test(row.mime);
  const type = row.mime === 'text/plain' ? 'text/plain; charset=utf-8' : row.mime;
  const encoded = encodeURIComponent(row.name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const asciiName = row.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const headers = {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encoded}`,
    'Cache-Control': 'private, max-age=31536000, immutable',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Accept-Ranges': 'bytes',
  };
  const range = req.headers.range;
  let start = 0;
  let end = stat.size - 1;
  let status = 200;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1; }
      else { start = Math.max(0, stat.size - Number(m[2])); }
      if (start > end || start >= stat.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    }
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  const stream = await storage().read(row.id, start, end);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy?.());
  stream.pipe(res);
}

export async function removeFile(id) {
  if (!/^[a-f0-9]{32}$/.test(id || '')) return;
  await storage().remove(id);
}
