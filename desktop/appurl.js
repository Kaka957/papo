'use strict';
// Endereço do servidor do Papo usado pelo app desktop: validação e escolha da origem da configuração.
// Sem dependência do Electron para poder ser testado com `node --test`.

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Valida o que a pessoa digitou (ou veio do build/ambiente) e devolve só a ORIGEM (https://host[:porta]).
 * Regras: HTTPS obrigatório (HTTP só para localhost, em desenvolvimento); sem usuário/senha na URL;
 * sem caminho (o Papo é servido na raiz do domínio).
 */
function normalizeAppUrl(input) {
  let raw = String(input ?? '').trim();
  if (!raw) throw new Error('Informe o endereço do servidor.');
  if (/\s/.test(raw)) throw new Error('O endereço não pode ter espaços.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = 'https://' + raw;
  let u;
  try { u = new URL(raw); } catch { throw new Error('Endereço inválido. Exemplo: https://papo.seudominio.com.br'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Use um endereço que comece com https://');
  if (u.username || u.password) throw new Error('O endereço não pode conter usuário ou senha.');
  if (u.protocol === 'http:' && !LOOPBACK.has(u.hostname)) {
    throw new Error('Por segurança, servidores na internet precisam usar https://. (http:// só é aceito em localhost, para testes.)');
  }
  return u.origin;
}

/** Tenta normalizar; devolve '' em vez de lançar erro. */
function tryNormalize(input) {
  try { return input ? normalizeAppUrl(input) : ''; } catch { return ''; }
}

/**
 * Decide qual servidor usar. Ordem de prioridade:
 *   1. variável de ambiente PAPO_API_URL (ou PAPO_APP_URL)  — administrador/teste
 *   2. servidor escolhido pela pessoa (config.json em %APPDATA%\Papo)
 *   3. servidor embutido no instalador na hora do build (app-config.json)
 * Se o build for "travado" (lockServer), só vale o servidor embutido.
 * Devolve { url, source } — url '' quando ainda não há servidor configurado (primeiro uso).
 */
function resolveAppUrl({ env = {}, user = {}, bundled = {} } = {}) {
  const baked = tryNormalize(bundled.appUrl);
  if (bundled.lockServer && baked) return { url: baked, source: 'build' };
  const fromEnv = tryNormalize(env.PAPO_API_URL || env.PAPO_APP_URL);
  if (fromEnv) return { url: fromEnv, source: 'env' };
  const fromUser = tryNormalize(user.appUrl);
  if (fromUser) return { url: fromUser, source: 'user' };
  if (baked) return { url: baked, source: 'build' };
  return { url: '', source: 'none' };
}

module.exports = { normalizeAppUrl, tryNormalize, resolveAppUrl };
