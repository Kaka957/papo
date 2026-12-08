// Abre o Chrome/Edge já instalado no computador (sem baixar navegador) para os testes de ponta a ponta.
//   CHROME_PATH=/caminho/do/chrome   força um executável específico
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

export function chromePath() {
  const p = CANDIDATES.find((c) => fs.existsSync(c));
  if (!p) throw new Error('Chrome/Edge não encontrado. Instale o Chrome ou defina CHROME_PATH.');
  return p;
}

/** fakeMedia: câmera e microfone de teste do Chrome (sem aparelhos reais). */
export function launch({ fakeMedia = false } = {}) {
  return chromium.launch({
    executablePath: chromePath(),
    args: fakeMedia ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] : [],
  });
}

export function reporter() {
  const results = [];
  const check = (name, ok, extra = '') => { results.push(!!ok); console.log(ok ? 'OK  ' : 'FALHOU', name, extra); };
  return { check, ok: () => results.every(Boolean), count: () => results.length };
}

export const BASE = process.env.PAPO_URL || 'http://127.0.0.1:3000';
