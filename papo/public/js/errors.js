// Erros inesperados do app (código que falhou fora de um try/catch): nenhum passa em silêncio.
//  - a pessoa vê uma mensagem compreensível, uma vez só (o mesmo erro repetido não vira uma fila de avisos);
//  - nenhum detalhe interno aparece na tela (pilha, nomes de funções, dados técnicos);
//  - o servidor recebe um diagnóstico técnico LIMPO (tipo, mensagem sem dados pessoais, arquivo:linha), com limite.
// Erros que fazem parte de uma operação (salvar, enviar…) continuam sendo mostrados por quem fez a operação.
import { ApiError, POST } from './api.js';

const SHOWN_FOR = 15_000;      // o mesmo aviso não se repete dentro deste intervalo
const recent = new Map();       // chave do erro -> quando foi mostrado
let reportsLeft = 10;           // relatos por página aberta (o servidor também limita)

/** Cancelamentos e situações esperadas que não são falhas do app. */
function isBenign(err, message) {
  const name = err?.name || '';
  if (name === 'AbortError') return true;                 // navegação ou pedido cancelado de propósito
  if (name === 'NotAllowedError') return true;            // reprodução automática bloqueada, permissão negada pela pessoa
  if (/ResizeObserver loop/i.test(message)) return true;  // aviso do navegador, sem efeito
  if (/^Script error\.?$/.test(message)) return true;     // erro de outro domínio (ex.: extensão do navegador), sem detalhe
  return false;
}

/** Texto para a pessoa: mensagens do servidor já são escritas para ela; o resto vira uma frase genérica. */
function friendlyText(err) {
  if (err instanceof ApiError) return err.message;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'Sem conexão com a internet. Confira a rede e tente de novo.';
  return 'Algo deu errado nesta tela. Tente de novo; se continuar, recarregue a página.';
}

/** Onde o erro aconteceu, só arquivo do site e linha (sem domínio, sem parâmetros). */
function whereFrom(err, source, line, col) {
  if (source) {
    try { return `${new URL(source, location.href).pathname}:${line || 0}:${col || 0}`; } catch { /* abaixo */ }
  }
  const m = /\((?:https?:\/\/[^/)]+)?(\/[^\s)]+?:\d+:\d+)\)/.exec(String(err?.stack || '')) || /at (?:https?:\/\/[^/\s]+)?(\/\S+?:\d+:\d+)/.exec(String(err?.stack || ''));
  return m ? m[1].replace(/[?#][^:]*(?=:\d+:\d+$)/, '') : '';
}

/**
 * Registra um erro inesperado: aviso amigável (sem repetir) e diagnóstico técnico para a equipe.
 * kind: 'error' (exceção solta), 'rejection' (promessa sem tratamento) ou 'listener' (falha ao atualizar uma parte da tela).
 */
export function reportError(err, { kind = 'error', source = '', line = 0, col = 0, quiet = false } = {}) {
  const message = String(err?.message ?? err ?? '');
  if (isBenign(err, message)) return;
  const where = whereFrom(err, source, line, col);
  const key = `${err?.name || 'Error'}|${message}|${where}`;
  const t = Date.now();
  const last = recent.get(key);
  recent.set(key, t);
  if (recent.size > 50) recent.delete(recent.keys().next().value);
  if (last && t - last < SHOWN_FOR) return; // já avisado há pouco: não repete o aviso nem o relato

  // Diagnóstico no console deste aparelho (útil para suporte) — sem dados do usuário além do próprio erro.
  console.error(`[papo] erro inesperado (${kind}) em ${where || 'local desconhecido'}:`, err);

  if (!quiet) import('./ui.js').then(({ toast }) => toast(friendlyText(err), 'error', 6000)).catch(() => {});

  // Erros da API o servidor já conhece; os outros vão (limpos e com limite) para o log do servidor.
  if (err instanceof ApiError || reportsLeft <= 0) return;
  reportsLeft--;
  POST('/api/client-errors', {
    kind, name: err?.name || 'Error', message: message.slice(0, 300), source: where,
    page: location.pathname, stack: String(err?.stack || '').slice(0, 2000),
  }).catch(() => { /* sem sessão ou sem rede: o console deste aparelho já tem o registro */ });
}

/** Liga a captura global (uma vez, no início do app). */
export function installErrorHandlers() {
  window.addEventListener('error', (e) => {
    // Falha ao carregar imagem/arquivo (não é exceção do código) não passa por aqui: só erros de script.
    if (!(e instanceof ErrorEvent)) return;
    reportError(e.error || { name: 'Error', message: e.message }, { kind: 'error', source: e.filename, line: e.lineno, col: e.colno });
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    reportError(r instanceof Error ? r : (r && typeof r === 'object' && 'message' in r ? r : { name: 'Error', message: String(r) }), { kind: 'rejection' });
  });
}
