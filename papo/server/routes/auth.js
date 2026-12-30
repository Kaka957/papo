// Rotas de conta: cadastro, login, sessão, perfil, e-mail, recuperação de senha, uploads, exportação e exclusão.
import { mergeSettings, readSettings } from '../settings.js';
import fs from 'node:fs';
import { config } from '../config.js';
import { get, all, run, insert, tx, marks, isUnique } from '../db.js';
import { fail, limit, limiters, readBody } from '../http.js';
import {
  hashPassword, verifyPassword, dummyVerify, createSession, clearSessionCookie, logAccess, sha256, randomToken,
} from '../auth.js';
import * as v from '../validate.js';
import {
  selfUser, publicUser, isPlus, canSeeUser, serializeServerWith, loadServerPartsMany, serverMemberIds, relatedUserIds,
} from '../model.js';
import { emitToUsers, closeUser, closeSessions } from '../realtime.js';
import { broadcastUser, broadcastPresence, emitServer } from '../events.js';
import { receiveToTemp, finalizeUpload, safeFileName, removeFile } from '../uploads.js';
import { PLUS_EMOJIS } from '../plusEmoji.js';
import { frameInfo } from '../frames.js';
import { mailEnabled, sendMail, mailTemplate } from '../mailer.js';
import * as voice from '../voice.js';
import { plusStatus, plusPerks, plusHistory, plusOrigin, reviewsReports } from '../plus.js';
import { pendingCount } from '../reports.js';
import { billingFor, billingAvailable } from '../billing.js';
import { checkRegistration, countRegistration, recordSignals, securityEvent, banInfo, isBanned } from '../moderation.js';
import { deleteAccount } from '../accounts.js';

export function limitsFor(user) {
  const plus = isPlus(user);
  return {
    plus,
    maxMessage: plus ? config.plusMaxMessage : config.maxMessage,
    maxUploadMB: plus ? config.plusMaxUploadMB : config.maxUploadMB,
    screen: plus ? { width: 1920, height: 1080, fps: 60, bitrate: 8_000_000 } : { width: 1280, height: 720, fps: 30, bitrate: 2_500_000 },
    maxVoicePerRoom: config.maxVoicePerRoom,
  };
}

/** Upload ainda não usado por nada e pertencente ao usuário. */
export async function claimUpload(fileId, userId, kinds) {
  const row = await get(`SELECT * FROM uploads WHERE id = ? AND owner_id = ? AND message_id IS NULL AND kind IN (${marks(kinds)})`, fileId, userId, ...kinds);
  if (!row) fail(400, 'Arquivo inválido. Envie a imagem novamente.');
  const used = await get(
    'SELECT 1 FROM users WHERE avatar = ? OR banner = ? UNION ALL SELECT 1 FROM servers WHERE icon = ? OR banner = ? LIMIT 1',
    fileId, fileId, fileId, fileId,
  );
  if (used) fail(400, 'Arquivo já está em uso.');
  return row;
}

/** Apaga um arquivo antigo (avatar/banner/ícone trocado) se mais nada o usa. */
export async function releaseUpload(fileId) {
  if (!fileId) return;
  const used = await get(
    'SELECT 1 FROM users WHERE avatar = ? OR banner = ? UNION ALL SELECT 1 FROM servers WHERE icon = ? OR banner = ? LIMIT 1',
    fileId, fileId, fileId, fileId,
  );
  if (used) return;
  await run('DELETE FROM uploads WHERE id = ? AND message_id IS NULL', fileId);
  if (!(await get('SELECT 1 FROM uploads WHERE id = ?', fileId))) await removeFile(fileId);
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@.]{2,}$/;
function emailValue(raw) {
  if (typeof raw !== 'string') fail(400, 'E-mail inválido.');
  const e = raw.trim().toLowerCase();
  if (e.length > 254 || !EMAIL_RE.test(e)) fail(400, 'E-mail inválido.');
  return e;
}

/** Cria um token de uso único (guarda só o hash) e devolve o token em claro para ir no e-mail. */
async function createEmailToken(userId, purpose, email, minutes) {
  await run("DELETE FROM email_tokens WHERE user_id = ? AND purpose = ?", userId, purpose);
  const token = randomToken(32);
  const t = Date.now();
  await run('INSERT INTO email_tokens (token_hash, user_id, purpose, email, created_at, expires_at) VALUES (?,?,?,?,?,?)',
    sha256(token), userId, purpose, email, t, t + minutes * 60_000);
  return token;
}

async function sendVerificationEmail(user, email) {
  const token = await createEmailToken(user.id, 'verify', email, 24 * 60);
  const url = `${config.publicUrl}/verificar-email?token=${token}`;
  const m = mailTemplate({
    title: 'Confirme seu e-mail no Papo',
    intro: `Olá, ${user.display_name}! Confirme este endereço para poder recuperar sua conta se esquecer a senha.`,
    buttonText: 'Confirmar e-mail', url,
    outro: 'O link vale por 24 horas. Se você não criou uma conta no Papo, ignore esta mensagem.',
  });
  await sendMail({ to: email, subject: 'Confirme seu e-mail no Papo', ...m });
}

export default function register(r) {
  // --------------------------------------------------- recursos do servidor (público)
  r.get('/api/features', () => ({
    emailRecovery: mailEnabled() && !!config.publicUrl,
    termsVersion: config.termsVersion,
  }), { auth: false });

  // ------------------------------------------------------------ cadastro
  r.post('/api/auth/register', async (ctx) => {
    limit(limiters.register, ctx.ip, 'Muitos cadastros feitos daqui. Tente mais tarde.');
    const b = await ctx.body();
    const username = v.username(b.username);
    const displayName = v.line(b.displayName || username, 'Nome de exibição', { min: 1, max: 32 });
    const password = v.password(b.password);
    const email = b.email ? emailValue(b.email) : null;
    if (b.acceptTerms !== true) fail(400, 'Para criar a conta, aceite os Termos de Uso e a Política de Privacidade.');
    if (b.confirmAdult !== true) fail(400, 'O Papo é permitido apenas para maiores de 18 anos.');
    if (await get('SELECT 1 FROM users WHERE username = ?', username)) fail(409, 'Esse nome de usuário já está em uso.');
    const signals = await checkRegistration(ctx.req, ctx.res, ctx.ip); // contorno de banimento (veja moderation.js)
    const hash = await hashPassword(password);
    const t = Date.now();
    let id;
    try {
      id = await insert(
        `INSERT INTO users (username, display_name, pass_hash, email, terms_version, terms_accepted_at, adult_confirmed_at, created_at)
         VALUES (?,?,?,?,?,?,?,?)`,
        username, displayName, hash, email, config.termsVersion, t, t, t,
      );
    } catch (e) {
      if (isUnique(e)) fail(409, 'Esse nome de usuário já está em uso.');
      throw e;
    }
    const user = await get('SELECT * FROM users WHERE id = ?', id);
    await createSession(ctx.res, user.id, ctx.req);
    await logAccess(user, ctx.ip, 'cadastro', true);
    countRegistration(signals.dev);
    await recordSignals(user.id, ctx.req, ctx.res, ctx.ip);
    if (signals.ipMatch) {
      // Só um alerta para revisão: o mesmo IP pode ser de outra pessoa (casa, escola, operadora).
      await securityEvent('cadastro_ip_suspeito', { userId: user.id, relatedUserId: signals.ipMatch, detail: 'Conta criada de um IP usado recentemente por uma conta suspensa. Não é prova: revise antes de agir.' });
    }
    if (email && mailEnabled() && config.publicUrl) {
      sendVerificationEmail(user, email).catch((e) => console.error('[e-mail] verificação:', e.message));
    }
    return { user: selfUser(user) };
  }, { auth: false });

  // --------------------------------------------------------------- login
  r.post('/api/auth/login', async (ctx) => {
    limit(limiters.login, ctx.ip, 'Muitas tentativas de login. Aguarde alguns minutos.');
    const b = await ctx.body();
    const uname = typeof b.username === 'string' ? b.username.trim().toLowerCase().slice(0, 64) : '';
    const pw = typeof b.password === 'string' ? b.password : '';
    if (!uname || !pw || pw.length > 128) fail(400, 'Informe o nome de usuário e a senha.');
    limit(limiters.loginUser, 'u:' + uname, 'Muitas tentativas para esta conta. Aguarde alguns minutos.');
    const user = await get('SELECT * FROM users WHERE username = ?', uname);
    const ok = user ? await verifyPassword(pw, user.pass_hash) : await dummyVerify(pw);
    if (!ok) fail(401, 'Usuário ou senha incorretos.');
    limiters.loginUser.reset('u:' + uname);
    if (isBanned(user)) {
      // Senha certa, conta suspensa: mostra a tela de suspensão (só para quem sabe a senha) e registra a tentativa.
      await recordSignals(user.id, ctx.req, ctx.res, ctx.ip);
      await logAccess(user, ctx.ip, 'login-suspensa', true);
      await securityEvent('login_suspensa', { userId: user.id, detail: 'Tentativa de entrar numa conta suspensa.' });
      fail(403, 'Sua conta foi suspensa.', { data: { ban: await banInfo(user) } });
    }
    await createSession(ctx.res, user.id, ctx.req);
    await logAccess(user, ctx.ip, 'login', true);
    await recordSignals(user.id, ctx.req, ctx.res, ctx.ip);
    return { user: selfUser(user) };
  }, { auth: false });

  r.post('/api/auth/logout', async (ctx) => {
    await run('DELETE FROM sessions WHERE token_hash = ?', ctx.session.hash);
    clearSessionCookie(ctx.res);
    // Fecha também o tempo real aberto por ESTA sessão (outras abas do mesmo navegador). Antes, uma aba esquecida
    // continuava recebendo mensagens depois de "Sair" até ser recarregada (ex.: num computador compartilhado).
    // As outras abas abertas com esta sessão voltam ao login na hora. A aba que pediu para sair (X-Papo-Conn) fica de fora:
    // ela mesma já vai para a tela de entrada, e um segundo aviso faria duas navegações seguidas.
    closeSessions(ctx.user.id, (h, conn) => h === ctx.session.hash && conn.id !== ctx.connId, { reason: 'logout' });
    return { ok: true };
  });

  r.post('/api/auth/logout-all', async (ctx) => {
    await run('DELETE FROM sessions WHERE user_id = ?', ctx.user.id);
    clearSessionCookie(ctx.res);
    voice.leave(ctx.user.id);
    closeUser(ctx.user.id);
    return { ok: true };
  });

  // ------------------------------------------- recuperação de senha por e-mail
  // Resposta sempre igual (exista a conta ou não) para não revelar quais e-mails estão cadastrados.
  r.post('/api/auth/forgot', async (ctx) => {
    if (!mailEnabled() || !config.publicUrl) {
      fail(503, 'A recuperação de senha por e-mail não está disponível neste servidor. Fale com o suporte.');
    }
    limit(limiters.forgot, ctx.ip, 'Muitos pedidos de recuperação. Aguarde um pouco.');
    const b = await ctx.body();
    const email = emailValue(b.email);
    limit(limiters.forgotEmail, 'fe:' + email, 'Muitos pedidos para este e-mail. Aguarde um pouco.');
    const user = await get('SELECT * FROM users WHERE email = ? AND email_verified_at IS NOT NULL', email);
    if (user) {
      try {
        const token = await createEmailToken(user.id, 'reset', email, config.resetTokenMinutes);
        const url = `${config.publicUrl}/redefinir-senha?token=${token}`;
        const m = mailTemplate({
          title: 'Redefinir sua senha do Papo',
          intro: `Recebemos um pedido para redefinir a senha da conta @${user.username}.`,
          buttonText: 'Escolher nova senha', url,
          outro: `O link vale por ${config.resetTokenMinutes} minutos e só pode ser usado uma vez. Se não foi você, ignore esta mensagem: sua senha continua a mesma.`,
        });
        await sendMail({ to: email, subject: 'Redefinir sua senha do Papo', ...m });
        await logAccess(user, ctx.ip, 'recuperacao-solicitada', true);
      } catch (e) {
        console.error('[e-mail] recuperação:', e.message);
      }
    }
    return { ok: true };
  }, { auth: false });

  r.post('/api/auth/reset', async (ctx) => {
    limit(limiters.reset, ctx.ip, 'Muitas tentativas. Aguarde um pouco.');
    const b = await ctx.body();
    if (typeof b.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(b.token)) fail(400, 'Link inválido ou expirado.');
    const password = v.password(b.password);
    const hash = await hashPassword(password);
    const t = Date.now();
    // "UPDATE ... RETURNING" torna o uso único atômico: só uma requisição consegue consumir o token.
    const used = await get(
      `UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND purpose = 'reset' AND used_at IS NULL AND expires_at > ? RETURNING user_id`,
      t, sha256(b.token), t,
    );
    if (!used) fail(400, 'Link inválido ou expirado. Peça um novo.');
    await tx(async () => {
      await run('UPDATE users SET pass_hash = ? WHERE id = ?', hash, used.user_id);
      await run('DELETE FROM sessions WHERE user_id = ?', used.user_id); // desconecta todos os aparelhos
      await run("DELETE FROM email_tokens WHERE user_id = ? AND purpose = 'reset'", used.user_id);
    });
    voice.leave(used.user_id);
    closeUser(used.user_id);
    const user = await get('SELECT * FROM users WHERE id = ?', used.user_id);
    if (user) await logAccess(user, ctx.ip, 'senha-redefinida', true);
    return { ok: true };
  }, { auth: false });

  r.post('/api/auth/verify-email', async (ctx) => {
    limit(limiters.reset, ctx.ip, 'Muitas tentativas. Aguarde um pouco.');
    const b = await ctx.body();
    if (typeof b.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(b.token)) fail(400, 'Link inválido ou expirado.');
    const t = Date.now();
    const tok = await get(
      `UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND purpose = 'verify' AND used_at IS NULL AND expires_at > ? RETURNING user_id, email`,
      t, sha256(b.token), t,
    );
    if (!tok) fail(400, 'Link inválido ou expirado. Peça um novo nas configurações da conta.');
    try {
      await run('UPDATE users SET email = ?, email_verified_at = ? WHERE id = ?', tok.email, t, tok.user_id);
    } catch (e) {
      if (isUnique(e)) fail(409, 'Este e-mail já está confirmado em outra conta.');
      throw e;
    }
    await run("DELETE FROM email_tokens WHERE user_id = ? AND purpose = 'verify'", tok.user_id);
    return { ok: true };
  }, { auth: false });

  // ---------------------------------------------------------- sessão atual
  r.get('/api/me', (ctx) => ({
    user: selfUser(ctx.user),
    csrf: ctx.session.csrf,
    limits: limitsFor(ctx.user),
    termsVersion: config.termsVersion,
    emailRecovery: mailEnabled() && !!config.publicUrl,
  }));

  r.patch('/api/me', async (ctx) => {
    const b = await ctx.body();
    const u = ctx.user;
    const plus = isPlus(u);
    const sets = [];
    const vals = [];
    const old = [];
    const set = (col, val) => { sets.push(`${col} = ?`); vals.push(val); };
    if ('displayName' in b) set('display_name', v.line(b.displayName, 'Nome de exibição', { min: 1, max: 32 }));
    if ('bio' in b) set('bio', v.text(b.bio, 'Sobre mim', { max: 190 }));
    if ('customStatus' in b) set('custom_status', v.line(b.customStatus, 'Status personalizado', { max: 128 }));
    if ('accentColor' in b) set('accent_color', v.color(b.accentColor, 'Cor de destaque'));
    if ('settings' in b) set('settings', mergeSettings(u.settings, b.settings)); // aparência e privacidade (todos os aparelhos)
    if ('nameColor' in b) {
      const c = v.color(b.nameColor, 'Cor do nome');
      if (c && !plus) fail(403, 'Cor de nome é um benefício do Papo Plus.');
      set('name_color', c);
    }
    if ('avatarFrame' in b) {
      // Moldura: null/'' tira. As exclusivas só com o Plus ativo (conferido aqui, não só escondido na interface).
      const id = b.avatarFrame == null || b.avatarFrame === '' ? null : String(b.avatarFrame);
      const f = id === null ? null : frameInfo(id);
      if (id !== null && !f) fail(400, 'Moldura inválida.');
      if (f?.plus && !plus) fail(403, `A moldura ${f.name} é exclusiva do Papo Plus.`);
      set('avatar_frame', id);
    }
    let presenceChanged = false;
    if ('presence' in b) {
      if (!['online', 'idle', 'dnd', 'invisible'].includes(b.presence)) fail(400, 'Status inválido.');
      presenceChanged = b.presence !== u.presence;
      set('presence', b.presence);
    }
    for (const [field, kind, label] of [['avatar', 'avatar', 'Avatar'], ['banner', 'banner', 'Banner']]) {
      if (!(field in b)) continue;
      const fid = v.fileId(b[field], label);
      if (fid === u[field]) continue;
      if (fid) {
        const up = await claimUpload(fid, u.id, [kind]);
        if (up.animated && !plus) fail(403, `${label} animado é um benefício do Papo Plus.`);
        set(field, fid);
        set(`${field}_animated`, up.animated ? 1 : 0);
      } else {
        set(field, null);
        set(`${field}_animated`, 0);
      }
      old.push(u[field]);
    }
    if (!sets.length) return { user: selfUser(u) };
    await run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, ...vals, u.id);
    for (const f of old) await releaseUpload(f);
    const updated = await get('SELECT * FROM users WHERE id = ?', u.id);
    // Só preferências (tema, escala…): nada muda para os outros; avisa apenas os aparelhos da própria pessoa.
    if (sets.every((s) => s.startsWith('settings '))) emitToUsers([u.id], 'me_update', selfUser(updated));
    else await broadcastUser(u.id);
    if (presenceChanged) await broadcastPresence(u.id);
    return { user: selfUser(updated) };
  });

  r.post('/api/me/password', async (ctx) => {
    limit(limiters.sensitive, 'pw:' + ctx.user.id);
    const b = await ctx.body();
    if (typeof b.current !== 'string' || !(await verifyPassword(b.current, ctx.user.pass_hash))) fail(403, 'Senha atual incorreta.');
    const next = v.password(b.next);
    await run('UPDATE users SET pass_hash = ? WHERE id = ?', await hashPassword(next), ctx.user.id);
    // Desconecta todos os outros aparelhos: apaga as sessões e fecha na hora o tempo real delas (antes, a aba
    // aberta noutro aparelho continuava recebendo eventos até recarregar).
    await run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', ctx.user.id, ctx.session.hash);
    closeSessions(ctx.user.id, (h) => h !== ctx.session.hash, { reason: 'password' });
    return { ok: true };
  });

  r.post('/api/me/username', async (ctx) => {
    limit(limiters.sensitive, 'un:' + ctx.user.id);
    const b = await ctx.body();
    if (typeof b.password !== 'string' || !(await verifyPassword(b.password, ctx.user.pass_hash))) fail(403, 'Senha incorreta.');
    const username = v.username(b.username);
    const taken = await get('SELECT id FROM users WHERE username = ?', username);
    if (taken && taken.id !== ctx.user.id) fail(409, 'Esse nome de usuário já está em uso.');
    try {
      await run('UPDATE users SET username = ? WHERE id = ?', username, ctx.user.id);
    } catch (e) {
      if (isUnique(e)) fail(409, 'Esse nome de usuário já está em uso.');
      throw e;
    }
    await broadcastUser(ctx.user.id);
    return { user: selfUser(await get('SELECT * FROM users WHERE id = ?', ctx.user.id)) };
  });

  // Definir/trocar o e-mail da conta. Só vale (para recuperar a senha) depois de confirmado pelo link.
  r.post('/api/me/email', async (ctx) => {
    limit(limiters.sensitive, 'em:' + ctx.user.id);
    const b = await ctx.body();
    if (typeof b.password !== 'string' || !(await verifyPassword(b.password, ctx.user.pass_hash))) fail(403, 'Senha incorreta.');
    if (!mailEnabled() || !config.publicUrl) fail(503, 'O envio de e-mails não está configurado neste servidor.');
    const email = emailValue(b.email);
    const owner = await get('SELECT id FROM users WHERE email = ? AND email_verified_at IS NOT NULL AND id != ?', email, ctx.user.id);
    if (owner) fail(409, 'Este e-mail já está em uso em outra conta.');
    await run('UPDATE users SET email = ?, email_verified_at = NULL WHERE id = ?', email, ctx.user.id);
    await sendVerificationEmail(ctx.user, email);
    return { ok: true };
  });

  r.post('/api/me/email/resend', async (ctx) => {
    limit(limiters.sensitive, 'emr:' + ctx.user.id);
    if (!mailEnabled() || !config.publicUrl) fail(503, 'O envio de e-mails não está configurado neste servidor.');
    if (!ctx.user.email || ctx.user.email_verified_at) fail(400, 'Não há e-mail pendente de confirmação.');
    await sendVerificationEmail(ctx.user, ctx.user.email);
    return { ok: true };
  });

  // Remover o e-mail da conta (LGPD art. 18): apaga o endereço e qualquer link pendente. Sem e-mail, a senha só se recupera pelo suporte.
  r.delete('/api/me/email', async (ctx) => {
    limit(limiters.sensitive, 'emd:' + ctx.user.id);
    const b = await ctx.body();
    if (typeof b.password !== 'string' || !(await verifyPassword(b.password, ctx.user.pass_hash))) fail(403, 'Senha incorreta.');
    await tx(async () => {
      await run('UPDATE users SET email = NULL, email_verified_at = NULL WHERE id = ?', ctx.user.id);
      await run('DELETE FROM email_tokens WHERE user_id = ?', ctx.user.id);
    });
    return { ok: true };
  });

  // ------------------------------------------------- exclusão (LGPD art. 18)
  r.delete('/api/me', async (ctx) => {
    limit(limiters.sensitive, 'del:' + ctx.user.id);
    const b = await ctx.body();
    if (b.confirm !== 'EXCLUIR') fail(400, 'Digite EXCLUIR para confirmar.');
    if (typeof b.password !== 'string' || !(await verifyPassword(b.password, ctx.user.pass_hash))) fail(403, 'Senha incorreta.');
    await deleteAccount(ctx.user.id);
    clearSessionCookie(ctx.res);
    return { ok: true };
  });

  // ------------------------------------------- exportação (LGPD art. 18, II e V)
  r.get('/api/me/export', async (ctx) => {
    limit(limiters.sensitive, 'exp:' + ctx.user.id);
    const u = ctx.user;
    const data = {
      geradoEm: new Date().toISOString(),
      conta: {
        id: u.id, usuario: u.username, nomeExibicao: u.display_name, bio: u.bio, statusPersonalizado: u.custom_status,
        email: u.email, emailConfirmado: !!u.email_verified_at,
        corDestaque: u.accent_color, corNome: u.name_color, moldura: u.avatar_frame || null, presenca: u.presence,
        criadaEm: new Date(u.created_at).toISOString(),
        termosAceitos: { versao: u.terms_version, em: new Date(u.terms_accepted_at).toISOString() },
        declarouMaioridadeEm: new Date(u.adult_confirmed_at).toISOString(),
        papoPlusAte: u.plus_until ? new Date(u.plus_until).toISOString() : null,
        papoPlusConcedidoPelaEquipeAte: u.plus_grant_until ? new Date(Number(u.plus_grant_until)).toISOString() : null,
        papoPlusPagoAte: u.plus_paid_until ? new Date(Number(u.plus_paid_until)).toISOString() : null,
        configuracoes: readSettings(u.settings),
      },
      servidores: await all(
        'SELECT s.id, s.name AS nome, m.role AS cargo, m.nickname AS apelido, m.joined_at AS "entrouEm" FROM members m JOIN servers s ON s.id = m.server_id WHERE m.user_id = ?',
        u.id,
      ),
      mensagens: await all(
        'SELECT id, channel_id AS canal, content AS conteudo, created_at AS "criadaEm", edited_at AS "editadaEm" FROM messages WHERE author_id = ? ORDER BY id',
        u.id,
      ),
      reacoes: await all('SELECT message_id AS mensagem, emoji, created_at AS em FROM reactions WHERE user_id = ?', u.id),
      amigos: await all(
        `SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END AS usuario, status, created_at AS em
         FROM friendships WHERE user_a = ? OR user_b = ?`, u.id, u.id, u.id,
      ),
      bloqueados: await all('SELECT blocked_id AS usuario, created_at AS em FROM blocks WHERE blocker_id = ?', u.id),
      papoPlusHistorico: await all('SELECT action AS acao, source AS origem, previous_until AS "antes", new_until AS "depois", created_at AS em FROM plus_grants WHERE user_id = ? ORDER BY id', u.id),
      // Denúncias que a pessoa fez (o motivo e a situação; a identidade de quem decidiu não é dela).
      denunciasFeitas: await all(
        `SELECT r.id, r.message_id AS mensagem, r.reason AS motivo, r.created_at AS em, COALESCE(c.status, r.status) AS situacao
         FROM reports r LEFT JOIN report_cases c ON c.id = r.case_id WHERE r.reporter_id = ? ORDER BY r.id`, u.id),
      papoPlusPagamentos: await all(
        `SELECT id, plan AS plano, status AS situacao, amount_cents AS "valorCentavos", currency AS moeda, approved_at AS "aprovadoEm",
                period_start AS "periodoInicio", period_end AS "periodoFim", created_at AS em FROM plus_payments WHERE user_id = ? ORDER BY id`, u.id),
      arquivos: await all('SELECT id, kind AS tipo, name AS nome, mime, size AS bytes, created_at AS em FROM uploads WHERE owner_id = ?', u.id),
      sessoesAtivas: (await get('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?', u.id)).c,
      registrosDeAcesso: await all('SELECT ip, event AS evento, created_at AS em FROM access_logs WHERE user_id = ? ORDER BY id DESC LIMIT 5000', u.id),
    };
    const body = JSON.stringify(data, null, 2);
    ctx.res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="papo-meus-dados.json"',
      'Cache-Control': 'no-store',
    });
    ctx.res.end(body);
  });

  // Papo Plus da própria conta: situação, de onde vem (equipe ou pagamento), benefícios (todos conferidos pelo
  // servidor), histórico, e assinatura/pagamentos (só o que o provedor confirmou). Nada daqui libera benefício:
  // cada envio é conferido de novo no servidor.
  r.get('/api/me/plus', async (ctx) => ({
    status: plusStatus(ctx.user.plus_until),
    origin: plusOrigin(ctx.user),
    perks: plusPerks(),
    limits: limitsFor(ctx.user),
    history: await plusHistory(ctx.user.id),
    billing: await billingFor(ctx.user.id),
    howToGet: billingAvailable() ? 'assinatura' : 'manual', // sem provedor: concedido pela equipe do Papo
  }));

  // ------------------------------------------------------------ perfis
  r.get('/api/users/:userId', async (ctx) => {
    const target = await get('SELECT * FROM users WHERE id = ?', ctx.params.userId);
    if (!target || !(await canSeeUser(ctx.user.id, target.id))) fail(404, 'Usuário não encontrado.');
    const mutualServers = await all(
      `SELECT s.id, s.name, s.icon FROM members a JOIN members b ON a.server_id = b.server_id JOIN servers s ON s.id = a.server_id
       WHERE a.user_id = ? AND b.user_id = ? ORDER BY s.name LIMIT 50`,
      ctx.user.id, target.id,
    );
    return { user: publicUser(target, ctx.user.id), mutualServers };
  });

  // ----------------------------------------------------------- uploads
  // Corpo da requisição = bytes do arquivo. ?kind=avatar|banner|icon|attachment&name=arquivo.ext
  r.post('/api/uploads', async (ctx) => {
    limit(limiters.upload, 'up:' + ctx.user.id, 'Muitos envios. Aguarde alguns minutos.');
    const kind = ctx.query.get('kind');
    if (!['avatar', 'banner', 'icon', 'attachment'].includes(kind)) fail(400, 'Tipo de envio inválido.');
    const lim = limitsFor(ctx.user);
    const maxMB = kind === 'attachment' ? lim.maxUploadMB : Math.min(lim.maxUploadMB, lim.plus ? 16 : 8);
    const { tmp, size } = await receiveToTemp(ctx.req, maxMB * 1048576);
    const info = await finalizeUpload(tmp, size, { imagesOnly: kind !== 'attachment' });
    if (info.animated && kind !== 'attachment' && !lim.plus) {
      await removeFile(info.id);
      fail(403, 'Imagens animadas no perfil e no servidor são um benefício do Papo Plus.');
    }
    const name = safeFileName(ctx.query.get('name'));
    try {
      await run(
        'INSERT INTO uploads (id, owner_id, kind, mime, size, name, width, height, animated, storage, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        info.id, ctx.user.id, kind, info.mime, size, name, info.width, info.height, info.animated ? 1 : 0, config.storage, Date.now(),
      );
    } catch (e) {
      await removeFile(info.id); // não deixa objeto órfão se o registro falhou
      throw e;
    }
    return { id: info.id, name, mime: info.mime, size, width: info.width, height: info.height, animated: info.animated };
  });

  // Descarta um upload ainda não usado (o usuário removeu o anexo antes de enviar).
  r.delete('/api/uploads/:file', async (ctx) => {
    const row = await get('SELECT * FROM uploads WHERE id = ? AND owner_id = ? AND message_id IS NULL', ctx.params.file, ctx.user.id);
    if (row) await releaseUpload(row.id);
    return { ok: true };
  });

  // ---------------------------------------------------- carga inicial
  r.get('/api/bootstrap', async (ctx) => {
    const uid = ctx.user.id;
    await recordSignals(uid, ctx.req, ctx.res, ctx.ip); // aparelho/IP desta conta (só HMAC), contra contorno de banimento
    const serverRows = await all(
      'SELECT s.*, m.role AS m_role, m.nickname AS m_nick, m.user_id AS m_uid, m.joined_at AS m_joined FROM members m JOIN servers s ON s.id = m.server_id WHERE m.user_id = ? ORDER BY m.joined_at',
      uid,
    );
    // Estrutura de todos os servidores lida de uma vez (4 consultas), depois a visão desta pessoa em cada um.
    const parts = await loadServerPartsMany(serverRows.map((s) => s.id));
    const servers = serverRows.map((s) => serializeServerWith(s, { role: s.m_role, nickname: s.m_nick, user_id: s.m_uid }, parts.get(s.id)));

    const dmRows = await all(
      `SELECT c.id, (SELECT MAX(id) FROM messages WHERE channel_id = c.id) AS last_id,
              (SELECT user_id FROM dm_members WHERE channel_id = c.id AND user_id != ?) AS other_id
       FROM dm_members d JOIN channels c ON c.id = d.channel_id WHERE d.user_id = ?`,
      uid, uid,
    );
    const others = dmRows.map((d) => d.other_id).filter(Boolean);
    const otherUsers = others.length ? await all(`SELECT * FROM users WHERE id IN (${marks(others)})`, ...others) : [];
    const om = new Map(otherUsers.map((u) => [u.id, publicUser(u, uid)]));
    const dms = dmRows
      .map((d) => ({ id: d.id, recipient: d.other_id ? om.get(d.other_id) || null : null, lastMessageId: d.last_id || 0 }))
      .sort((a, b) => b.lastMessageId - a.lastMessageId || b.id - a.id);

    const textChannelIds = [];
    for (const s of servers) for (const c of s.channels) if (c.type === 'text') textChannelIds.push(c.id);
    const dmIds = dms.map((d) => d.id);
    const allIds = [...textChannelIds, ...dmIds];
    const lastIds = {};
    const readStates = {};
    const visibleIds = new Set(allIds); // leitura e menções só de canais que a pessoa vê hoje
    if (allIds.length) {
      for (const row of await all(`SELECT channel_id, MAX(id) AS last FROM messages WHERE channel_id IN (${marks(allIds)}) GROUP BY channel_id`, ...allIds)) {
        lastIds[row.channel_id] = row.last;
      }
      for (const row of await all('SELECT channel_id, last_read_id FROM read_states WHERE user_id = ?', uid)) {
        if (!visibleIds.has(row.channel_id)) continue;
        readStates[row.channel_id] = { lastReadId: row.last_read_id, mentions: 0 };
      }
      for (const row of await all(
        `SELECT m.channel_id, COUNT(*) AS c FROM mentions m LEFT JOIN read_states r ON r.user_id = m.user_id AND r.channel_id = m.channel_id
         WHERE m.user_id = ? AND m.message_id > COALESCE(r.last_read_id, 0) GROUP BY m.channel_id`, uid,
      )) {
        if (!visibleIds.has(row.channel_id)) continue; // menções antigas de um canal que a pessoa não vê mais
        readStates[row.channel_id] = readStates[row.channel_id] || { lastReadId: 0, mentions: 0 };
        readStates[row.channel_id].mentions = row.c;
      }
      if (dmIds.length) {
        for (const row of await all(
          `SELECT m.channel_id, COUNT(*) AS c FROM messages m LEFT JOIN read_states r ON r.user_id = ? AND r.channel_id = m.channel_id
           WHERE m.channel_id IN (${marks(dmIds)}) AND m.author_id != ? AND m.id > COALESCE(r.last_read_id, 0) GROUP BY m.channel_id`,
          uid, ...dmIds, uid,
        )) {
          readStates[row.channel_id] = readStates[row.channel_id] || { lastReadId: 0, mentions: 0 };
          readStates[row.channel_id].mentions = row.c;
        }
      }
    }
    const voiceIds = [];
    for (const s of servers) for (const c of s.channels) if (c.type === 'voice') voiceIds.push(c.id);
    return {
      user: selfUser(ctx.user),
      csrf: ctx.session.csrf,
      limits: limitsFor(ctx.user),
      servers,
      dms,
      lastMessageIds: lastIds,
      readStates,
      voiceStates: voice.statesForChannels([...voiceIds, ...dmIds]),
      // Notificações por servidor (Configurações > Notificações): { [serverId]: 'all' | 'mentions' | 'none' }
      notifyPrefs: Object.fromEntries((await all('SELECT server_id, level FROM notify_prefs WHERE user_id = ?', uid)).map((r) => [r.server_id, r.level])),
      plusEmojis: PLUS_EMOJIS,
      billing: { available: billingAvailable() }, // a assinatura pelo app só aparece quando há provedor configurado
      // Só para quem analisa denúncias (equipe do Papo): quantas estão esperando. Atualizado ao vivo (mod_reports).
      ...(reviewsReports(ctx.user) ? { modPending: await pendingCount() } : {}),
      iceServers: voice.iceServers(uid),
      emailRecovery: mailEnabled() && !!config.publicUrl,
    };
  });
}

// Usado pelos testes e pelo script de administração para apagar arquivos órfãos sem esperar.
export { readBody };
