// Chamadas à API. Toda requisição que altera algo leva o token CSRF e o cabeçalho X-Papo.
let csrf = '';
let connId = '';
export function setCsrf(t) { csrf = t || ''; }
export function setConnId(id) { connId = id || ''; }
export function getConnId() { return connId; }

export class ApiError extends Error {
  /** data: o corpo JSON da resposta de erro (ex.: { ban } quando a conta está suspensa). */
  constructor(message, status, data = null) { super(message); this.status = status; this.data = data; }
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

export async function api(method, path, body) {
  const headers = { 'X-Papo': '1' };
  if (method !== 'GET') headers['X-CSRF-Token'] = csrf;
  if (connId) headers['X-Papo-Conn'] = connId;
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new ApiError('Sem conexão com o servidor.', 0);
  }
  let data = null;
  const type = res.headers.get('content-type') || '';
  if (type.includes('application/json')) {
    try { data = await res.json(); } catch { data = null; }
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) onUnauthorized();
    throw new ApiError(data?.error || `Erro ${res.status}`, res.status, data);
  }
  return data;
}

/** POST que sobrevive ao fechamento da página (ex.: sair da chamada ao fechar a janela). Não espera resposta. */
export function beacon(path, body = {}) {
  try {
    fetch(path, {
      method: 'POST', keepalive: true, credentials: 'same-origin',
      headers: { 'X-Papo': '1', 'X-CSRF-Token': csrf, 'Content-Type': 'application/json', ...(connId ? { 'X-Papo-Conn': connId } : {}) },
      body: JSON.stringify(body),
    }).catch(() => {});
  } catch { /* página já fechando */ }
}

export const GET = (p) => api('GET', p);
export const POST = (p, b = {}) => api('POST', p, b);
export const PATCH = (p, b = {}) => api('PATCH', p, b);
export const PUT = (p, b = {}) => api('PUT', p, b);
export const DELETE = (p, b) => api('DELETE', p, b);

/** Envia um arquivo (corpo = bytes). Usa XHR para mostrar o progresso. */
export function upload(kind, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/uploads?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(file.name || 'arquivo')}`);
    xhr.setRequestHeader('X-Papo', '1');
    xhr.setRequestHeader('X-CSRF-Token', csrf);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.responseType = 'json';
    if (onProgress) xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response);
      else reject(new ApiError(xhr.response?.error || `Erro ${xhr.status}`, xhr.status));
    };
    xhr.onerror = () => reject(new ApiError('Falha de rede ao enviar o arquivo.', 0));
    xhr.send(file);
  });
}

export const fileUrl = (id) => `/files/${id}`;
