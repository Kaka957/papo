// Telas de entrada: login, cadastro (com aceite dos Termos e declaração de maioridade),
// recuperação de senha por e-mail e confirmação de e-mail.
import { h, clear } from './dom.js';
import { GET, POST } from './api.js';

export function logo(size = 48, src = '/img/logo.svg') {
  return h('img', { class: 'logo', src, alt: 'Papo', width: size, height: size, draggable: false });
}

let featuresP = null;
/** O que este servidor oferece (ex.: recuperação por e-mail só existe se o envio de e-mails estiver configurado). */
export function getFeatures() {
  featuresP ||= GET('/api/features').catch(() => ({ emailRecovery: false }));
  return featuresP;
}

let downloadP = null;
function getDownload() {
  downloadP ||= fetch('/downloads/latest.json', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => (d && typeof d.file === 'string' && /^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}$/.test(d.file) ? d : null))
    .catch(() => null);
  return downloadP;
}
const isDesktopApp = () => /Electron\//.test(navigator.userAgent);

const MODES = {
  login: '/entrar', register: '/cadastro', forgot: '/esqueci-senha', reset: '/redefinir-senha', verify: '/verificar-email',
};
export function modeFromPath(p = location.pathname) {
  return Object.keys(MODES).find((k) => MODES[k] === p) || 'login';
}

const field = (label, input, help) => h('label', { class: 'field' }, h('span', { class: 'label', text: label }), input, help && h('span', { class: 'help', text: help }));
const brand = () => h('div', { class: 'auth-brand' }, logo(56), h('span', { class: 'wordmark', text: 'Papo' }));
const legal = () => h('p', { class: 'auth-legal muted' },
  h('a', { href: '/termos', target: '_blank', rel: 'noopener', text: 'Termos de Uso' }), ' · ',
  h('a', { href: '/privacidade', target: '_blank', rel: 'noopener', text: 'Privacidade' }));

export function renderAuth(root, onDone, mode = modeFromPath()) {
  clear(root);
  const switchTo = (m, e) => {
    e?.preventDefault();
    const q = m === 'reset' || m === 'verify' ? '' : location.search;
    history.replaceState(null, '', MODES[m] + q);
    renderAuth(root, onDone, m);
  };
  const link = (m, text) => h('a', { href: MODES[m], text, on: { click: (e) => switchTo(m, e) } });
  const screen = (card) => root.append(h('div', { class: 'auth-screen' }, h('div', { class: 'auth-bg', attrs: { 'aria-hidden': 'true' } }), card));

  if (mode === 'forgot') return screen(forgotCard(link));
  if (mode === 'reset') return screen(resetCard(link));
  if (mode === 'verify') return screen(verifyCard(link));

  const err = h('div', { class: 'form-error', attrs: { role: 'alert' } });
  const isReg = mode === 'register';

  const username = h('input', { class: 'input', name: 'username', autocomplete: 'username', required: true, maxLength: 32, attrs: { autocapitalize: 'none', spellcheck: 'false' } });
  const password = h('input', { class: 'input', type: 'password', name: 'password', autocomplete: isReg ? 'new-password' : 'current-password', required: true, maxLength: 128 });
  const displayName = h('input', { class: 'input', name: 'displayName', maxLength: 32, autocomplete: 'nickname' });
  const email = h('input', { class: 'input', type: 'email', name: 'email', autocomplete: 'email', maxLength: 254, attrs: { autocapitalize: 'none', spellcheck: 'false' } });
  const password2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', maxLength: 128 });
  const adult = h('input', { type: 'checkbox', name: 'adult' });
  const terms = h('input', { type: 'checkbox', name: 'terms' });
  const submit = h('button', { class: 'btn primary block', type: 'submit', text: isReg ? 'Criar conta' : 'Entrar' });
  const emailBox = h('div'); // preenchido quando soubermos se o servidor envia e-mails
  const forgotBox = h('div', { class: 'auth-forgot' });
  const dlBox = h('p', { class: 'auth-download muted' });

  const form = h('form', { class: 'auth-card', attrs: { novalidate: true } },
    brand(),
    h('h1', { text: isReg ? 'Criar uma conta' : 'Que bom te ver de novo!' }),
    h('p', { class: 'muted center', text: isReg ? 'Leva menos de um minuto.' : 'Entre para continuar a conversa.' }),
    field('Nome de usuário', username, isReg ? 'Letras minúsculas sem acento, números, "_" e ".". Ex.: ana_souza' : null),
    isReg && field('Nome de exibição (opcional)', displayName, 'É como as pessoas vão te ver. Pode ter acentos e espaços.'),
    isReg && emailBox,
    field('Senha', password, isReg ? 'Pelo menos 8 caracteres.' : null),
    !isReg && forgotBox,
    isReg && field('Confirme a senha', password2),
    isReg && h('label', { class: 'check' }, adult, h('span', { text: 'Declaro que tenho 18 anos ou mais.' })),
    isReg && h('label', { class: 'check' }, terms, h('span', {},
      'Li e aceito os ',
      h('a', { href: '/termos', target: '_blank', rel: 'noopener', text: 'Termos de Uso' }),
      ' e a ',
      h('a', { href: '/privacidade', target: '_blank', rel: 'noopener', text: 'Política de Privacidade' }),
      '.')),
    err,
    submit,
    h('p', { class: 'auth-switch' },
      isReg ? 'Já tem uma conta? ' : 'Ainda não tem conta? ',
      link(isReg ? 'login' : 'register', isReg ? 'Entrar' : 'Cadastre-se')),
    dlBox,
    legal(),
  );

  getFeatures().then((f) => {
    if (!form.isConnected) return;
    if (isReg && f.emailRecovery) emailBox.append(field('E-mail (opcional)', email, 'Serve para recuperar sua senha se você esquecê-la. Você receberá um link para confirmar o endereço.'));
    if (!isReg) {
      forgotBox.append(f.emailRecovery
        ? link('forgot', 'Esqueceu a senha?')
        : h('span', { class: 'muted small', text: 'Esqueceu a senha? Fale com o suporte do servidor.' }));
    }
  });
  if (!isDesktopApp()) {
    getDownload().then((d) => {
      if (!d || !form.isConnected) return;
      dlBox.append('Prefere o aplicativo? ', h('a', { href: '/downloads/' + encodeURIComponent(d.file), text: `Baixar para Windows${d.version ? ' (v' + d.version + ')' : ''}` }));
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    if (isReg) {
      if (password.value !== password2.value) { err.textContent = 'As senhas não conferem.'; return; }
      if (!adult.checked) { err.textContent = 'O Papo é permitido apenas para maiores de 18 anos.'; return; }
      if (!terms.checked) { err.textContent = 'Para criar a conta, aceite os Termos de Uso e a Política de Privacidade.'; return; }
    }
    submit.disabled = true;
    try {
      if (isReg) {
        await POST('/api/auth/register', {
          username: username.value, displayName: displayName.value || undefined, password: password.value,
          email: email.value.trim() || undefined,
          acceptTerms: terms.checked, confirmAdult: adult.checked,
        });
      } else {
        await POST('/api/auth/login', { username: username.value, password: password.value });
      }
      onDone();
    } catch (ex) {
      err.textContent = ex.message;
      submit.disabled = false;
    }
  });

  screen(form);
  setTimeout(() => username.focus(), 30);
}

// ----------------------------------------------------------- esqueci a senha
function forgotCard(link) {
  const err = h('div', { class: 'form-error', attrs: { role: 'alert' } });
  const email = h('input', { class: 'input', type: 'email', autocomplete: 'email', required: true, maxLength: 254, attrs: { autocapitalize: 'none', spellcheck: 'false', 'data-testid': 'forgot-email' } });
  const submit = h('button', { class: 'btn primary block', type: 'submit', text: 'Enviar link' });
  const body = h('div');
  const form = h('form', { class: 'auth-card', attrs: { novalidate: true } },
    brand(),
    h('h1', { text: 'Recuperar senha' }),
    body);
  const ask = () => {
    clear(body);
    body.append(
      h('p', { class: 'muted center', text: 'Digite o e-mail confirmado da sua conta. Se ele existir, enviaremos um link para escolher uma nova senha.' }),
      field('E-mail', email), err, submit,
      h('p', { class: 'auth-switch' }, link('login', 'Voltar para entrar')));
  };
  ask();
  getFeatures().then((f) => {
    if (f.emailRecovery || !form.isConnected) return;
    clear(body);
    body.append(
      h('p', { class: 'muted center', text: 'A recuperação de senha por e-mail não está disponível neste servidor. Fale com o suporte para redefinir sua senha.' }),
      h('p', { class: 'auth-switch' }, link('login', 'Voltar para entrar')));
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    if (!email.value.trim()) { err.textContent = 'Informe o e-mail.'; return; }
    submit.disabled = true;
    try {
      await POST('/api/auth/forgot', { email: email.value.trim() });
      clear(body);
      body.append(
        h('p', { class: 'center', attrs: { role: 'status', 'data-testid': 'forgot-sent' }, text: 'Pronto! Se esse e-mail estiver cadastrado e confirmado, o link já está a caminho. Confira também a caixa de spam.' }),
        h('p', { class: 'muted center small', text: 'O link vale por pouco tempo e só pode ser usado uma vez.' }),
        h('p', { class: 'auth-switch' }, link('login', 'Voltar para entrar')));
    } catch (ex) { err.textContent = ex.message; submit.disabled = false; }
  });
  return form;
}

// ------------------------------------------------------------ nova senha
function resetCard(link) {
  const token = new URLSearchParams(location.search).get('token') || '';
  const err = h('div', { class: 'form-error', attrs: { role: 'alert' } });
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true, maxLength: 128, attrs: { 'data-testid': 'reset-pw' } });
  const pw2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true, maxLength: 128 });
  const submit = h('button', { class: 'btn primary block', type: 'submit', text: 'Salvar nova senha' });
  const body = h('div');
  const form = h('form', { class: 'auth-card', attrs: { novalidate: true } }, brand(), h('h1', { text: 'Escolha uma nova senha' }), body);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    body.append(
      h('p', { class: 'muted center', text: 'Este link não é válido. Peça um novo.' }),
      h('p', { class: 'auth-switch' }, link('forgot', 'Pedir novo link')));
    return form;
  }
  history.replaceState(null, '', MODES.reset); // tira o token da barra de endereço (ele já está guardado aqui)
  body.append(
    h('p', { class: 'muted center', text: 'Depois de salvar, todos os aparelhos conectados à sua conta serão desconectados.' }),
    field('Nova senha', pw, 'Pelo menos 8 caracteres.'), field('Confirme a nova senha', pw2), err, submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    if (pw.value !== pw2.value) { err.textContent = 'As senhas não conferem.'; return; }
    submit.disabled = true;
    try {
      await POST('/api/auth/reset', { token, password: pw.value });
      clear(body);
      body.append(
        h('p', { class: 'center', attrs: { role: 'status', 'data-testid': 'reset-done' }, text: 'Senha alterada! Agora é só entrar com a nova senha.' }),
        h('p', { class: 'auth-switch' }, link('login', 'Entrar')));
    } catch (ex) { err.textContent = ex.message; submit.disabled = false; }
  });
  setTimeout(() => pw.focus(), 30);
  return form;
}

// ----------------------------------------------------- confirmação de e-mail
function verifyCard(link) {
  const token = new URLSearchParams(location.search).get('token') || '';
  const body = h('div', {}, h('p', { class: 'muted center', text: 'Confirmando…' }));
  const card = h('div', { class: 'auth-card' }, brand(), h('h1', { text: 'Confirmação de e-mail' }), body);
  const done = (ok, text) => {
    clear(body);
    body.append(
      h('p', { class: ok ? 'center' : 'form-error', attrs: { role: 'status', 'data-testid': ok ? 'verify-ok' : 'verify-fail' }, text }),
      h('p', { class: 'auth-switch' }, h('a', { href: '/app', text: 'Ir para o Papo' })));
  };
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) { done(false, 'Este link não é válido.'); return card; }
  history.replaceState(null, '', MODES.verify);
  POST('/api/auth/verify-email', { token })
    .then(() => done(true, 'E-mail confirmado! Agora ele pode ser usado para recuperar sua senha.'))
    .catch((e) => done(false, e.message));
  return card;
}
