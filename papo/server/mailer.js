// Envio de e-mail (verificação de e-mail e recuperação de senha) por SMTP.
// Sem SMTP configurado, o envio fica DESLIGADO — nada é simulado. As rotas avisam isso com clareza.
import { config } from './config.js';

let transport = null;
let override = null; // testes podem injetar um transporte que guarda as mensagens em memória

export const mailEnabled = () => !!override || !!(config.smtp.host && config.smtp.from);

export function setMailTransport(t) { override = t; }

async function getTransport() {
  if (override) return override;
  if (transport) return transport;
  const nodemailer = (await import('nodemailer')).default;
  transport = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    connectionTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return transport;
}

export async function sendMail({ to, subject, text, html }) {
  if (!mailEnabled()) throw new Error('E-mail não configurado (defina SMTP_HOST e SMTP_FROM).');
  const t = await getTransport();
  await t.sendMail({ from: config.smtp.from, to, subject, text, html });
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Layout simples e sóbrio, com a cara do Papo (grafite e o azul principal, Etapa 12). O link também aparece como texto puro. */
export function mailTemplate({ title, intro, buttonText, url, outro }) {
  const text = `${title}\n\n${intro}\n\n${url}\n\n${outro}\n\n— Papo`;
  const html = `<!doctype html><html><body style="margin:0;background:#10141c;font-family:Segoe UI,Arial,sans-serif;color:#dbe1ec">
<div style="max-width:520px;margin:0 auto;padding:32px 24px">
<h1 style="font-size:22px;margin:0 0 16px;color:#f4f7fc">${esc(title)}</h1>
<p style="line-height:1.5">${esc(intro)}</p>
<p style="margin:28px 0"><a href="${esc(url)}" style="background:#2a6af5;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600">${esc(buttonText)}</a></p>
<p style="font-size:13px;color:#a1aabd;word-break:break-all">Se o botão não funcionar, copie este endereço: ${esc(url)}</p>
<p style="font-size:13px;color:#a1aabd;line-height:1.5">${esc(outro)}</p>
</div></body></html>`;
  return { text, html };
}
