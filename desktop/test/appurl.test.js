'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeAppUrl, resolveAppUrl, OFFICIAL_SERVER } = require('../appurl.js');

test('normalizeAppUrl: aceita https e devolve só a origem', () => {
  assert.equal(normalizeAppUrl('https://papo.exemplo.com.br'), 'https://papo.exemplo.com.br');
  assert.equal(normalizeAppUrl('  papo.exemplo.com.br/  '), 'https://papo.exemplo.com.br');
  assert.equal(normalizeAppUrl('https://papo.exemplo.com.br:8443/app?x=1#y'), 'https://papo.exemplo.com.br:8443');
  assert.equal(normalizeAppUrl('HTTPS://Papo.Exemplo.com.br'), 'https://papo.exemplo.com.br');
});

test('normalizeAppUrl: http só em localhost', () => {
  assert.equal(normalizeAppUrl('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(normalizeAppUrl('http://127.0.0.1:3000/'), 'http://127.0.0.1:3000');
  assert.throws(() => normalizeAppUrl('http://papo.exemplo.com.br'), /https/);
  assert.throws(() => normalizeAppUrl('http://192.168.0.10:3000'), /https/);
});

test('normalizeAppUrl: recusa lixo, outros esquemas e credenciais na URL', () => {
  for (const bad of ['', '   ', 'ftp://x.com', 'file:///c:/x', 'javascript:alert(1)', 'https://u:p@papo.com', 'https://a b.com', 'https://', 'data:text/html,hi']) {
    assert.throws(() => normalizeAppUrl(bad), undefined, `deveria recusar: ${JSON.stringify(bad)}`);
  }
});

test('resolveAppUrl: prioridade ambiente > build > oficial', () => {
  const bundled = { appUrl: 'https://oficial.exemplo.com' };
  assert.deepEqual(resolveAppUrl({ env: {}, bundled }), { url: 'https://oficial.exemplo.com', source: 'build' });
  assert.deepEqual(resolveAppUrl({ env: { PAPO_API_URL: 'https://env.exemplo.com' }, bundled }), { url: 'https://env.exemplo.com', source: 'env' });
  assert.equal(resolveAppUrl({ env: { PAPO_APP_URL: 'https://alias.exemplo.com' } }).url, 'https://alias.exemplo.com');
});

test('resolveAppUrl: sem nada configurado usa o servidor oficial (abrir → entrar → usar, sem digitar endereço)', () => {
  assert.equal(OFFICIAL_SERVER, 'https://papo-api-u1wu.onrender.com');
  assert.deepEqual(resolveAppUrl({}), { url: OFFICIAL_SERVER, source: 'official' });
  assert.deepEqual(resolveAppUrl({ env: {}, bundled: { appUrl: '' } }), { url: OFFICIAL_SERVER, source: 'official' });
});

test('resolveAppUrl: endereço salvo por versões antigas ("Trocar servidor") é ignorado', () => {
  assert.deepEqual(resolveAppUrl({ env: {}, user: { appUrl: 'https://meu.exemplo.com' }, bundled: {} }), { url: OFFICIAL_SERVER, source: 'official' });
  assert.deepEqual(resolveAppUrl({ user: { appUrl: 'https://meu.exemplo.com' }, bundled: { appUrl: 'https://oficial.exemplo.com' } }), { url: 'https://oficial.exemplo.com', source: 'build' });
});

test('resolveAppUrl: valores inválidos são ignorados (cai no servidor oficial)', () => {
  assert.deepEqual(resolveAppUrl({ env: { PAPO_API_URL: 'http://evil.com' }, bundled: { appUrl: 'lixo lixo' } }), { url: OFFICIAL_SERVER, source: 'official' });
  assert.deepEqual(resolveAppUrl({ official: '' }), { url: '', source: 'none' });
});

test('resolveAppUrl: build travado ignora o ambiente', () => {
  const bundled = { appUrl: 'https://oficial.exemplo.com', lockServer: true };
  assert.equal(resolveAppUrl({ env: { PAPO_API_URL: 'https://env.exemplo.com' }, bundled }).url, 'https://oficial.exemplo.com');
});
