// Validação e limpeza de textos vindos do navegador.
import { fail } from './http.js';

// Caracteres de controle e de inversão de direção (usados para disfarçar nomes/links).
const CONTROL_LINE = /[\u0000-\u001f\u007f-\u009f​‎‏‪-‮⁦-⁩﻿]/g;
const CONTROL_MULTI = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f‪-‮⁦-⁩﻿]/g;

/** Texto de uma linha: remove controles, junta espaços, corta pontas. */
export function line(v, field, { min = 0, max = 100 } = {}) {
  if (v == null) v = '';
  if (typeof v !== 'string') fail(400, `${field}: valor inválido.`);
  const s = v.normalize('NFC').replace(CONTROL_LINE, '').replace(/\s+/g, ' ').trim();
  if (s.length < min) fail(400, min <= 1 ? `${field} é obrigatório.` : `${field} precisa de pelo menos ${min} caracteres.`);
  if (s.length > max) fail(400, `${field} pode ter no máximo ${max} caracteres.`);
  return s;
}

/** Texto de várias linhas (mensagens, bio). */
export function text(v, field, { min = 0, max = 2000 } = {}) {
  if (v == null) v = '';
  if (typeof v !== 'string') fail(400, `${field}: valor inválido.`);
  const s = v.normalize('NFC').replace(/\r\n?/g, '\n').replace(CONTROL_MULTI, '').replace(/\n{4,}/g, '\n\n\n').trim();
  if (s.length < min) fail(400, `${field} é obrigatório.`);
  if (s.length > max) fail(400, `${field} pode ter no máximo ${max} caracteres.`);
  return s;
}

export function username(v) {
  if (typeof v !== 'string') fail(400, 'Nome de usuário inválido.');
  const s = v.trim().toLowerCase();
  if (!/^[a-z0-9_.]{2,32}$/.test(s) || /^\.|\.$|\.\./.test(s)) {
    fail(400, 'Nome de usuário: 2 a 32 caracteres, só letras minúsculas sem acento, números, "_" e "." (sem ponto no início, no fim ou repetido).');
  }
  return s;
}

export function password(v) {
  if (typeof v !== 'string' || v.length < 8) fail(400, 'A senha precisa de pelo menos 8 caracteres.');
  if (v.length > 128) fail(400, 'A senha pode ter no máximo 128 caracteres.');
  return v;
}

export function color(v, field) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) fail(400, `${field}: cor inválida (use #RRGGBB).`);
  return v.toLowerCase();
}

export function id(v, field) {
  const n = typeof v === 'string' ? Number(v) : v;
  if (!Number.isSafeInteger(n) || n <= 0) fail(400, `${field}: identificador inválido.`);
  return n;
}

export function optId(v, field) {
  return v == null || v === '' ? null : id(v, field);
}

export function fileId(v, field) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || !/^[a-f0-9]{32}$/.test(v)) fail(400, `${field}: arquivo inválido.`);
  return v;
}

export function bool(v) { return v === true; }

const EMOJI_RE = /^(?:[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}‍️⃣#*0-9])+$/u;
/** Emoji de reação: emoji Unicode ou emoji extra do Plus ("px:nome"). */
export function emoji(v, plusNames) {
  if (typeof v !== 'string' || !v || v.length > 32) fail(400, 'Emoji inválido.');
  if (v.startsWith('px:')) {
    if (!plusNames.has(v.slice(3))) fail(400, 'Emoji inválido.');
    return v;
  }
  if (!EMOJI_RE.test(v) || !/[\p{Extended_Pictographic}\p{Regional_Indicator}⃣]/u.test(v)) fail(400, 'Emoji inválido.');
  return v;
}
