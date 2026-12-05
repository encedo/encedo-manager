// Settings: one card in the layout of the personalisation. A folded section per
// thing the module keeps, its summary on the right, each saved on its own. What
// was set once (the key policy, the self-tests) shows the same switches, locked.

import { POLICIES, parseStorageMode, isOwnDomain } from '../session.js';
import { h, field, passwordInput, strengthMeter, sameAs } from '../ui.js';
import { HELP, CC_TESTS, ccSummary, labelled, onSum, fold, laterTag, onceTag, switchRow, drivesEditor, drivesSummary, originEditor } from './parts.js';

/** DoS guard: 0 off, 1..4 s for the whole header block (http_option_dosprot_mode). */
const DOS_LEVELS = [[0, 'off'], [1, '1 s'], [2, '2 s'], [3, '3 s'], [4, '4 s']];
const dosLabel = (v) => (v ? `${v} s` : 'off');

/** The password's derivation cost. Only today's is offered: the others wait for the ctx layout. */
const KDF = [[600_000, '600 000 rounds', 'Sign-in about half a second here, up to two on a phone. The usual choice.'],
  [1_200_000, '1 200 000 rounds', 'Twice the work for someone guessing, and a sign-in twice as slow.']];

export function renderSettings(session, view) {
  const config = session.state.config;
  if (!config) {
    return [
      pageHead('Reading the configuration.'),
      view.error ? h('p.error', { role: 'alert' }, view.error) : null,
      h('div.card', {}, h('div.card-body', {}, h('p.soft', {}, 'Asking the module how it is set up.'))),
    ];
  }
  const ppa = view.hasDrives();
  return [
    pageHead(`${config.user || 'This module'} · ${config.hostname ?? session.currentName()}`,
      session.state.master
        ? 'Unlocked with the master passphrase: what is changed here is authorised by the 24 words.'
        : 'Everything here is stored on the module. Open a section to change it; each one is saved on its own.'),
    h('div.card', {}, h('div.card-body', {}, h('div.stack-s', {},
      owner(view, config),
      password(session, view),
      name(session, view, config),
      options(view, config, ppa),
      webServer(view, config),
      policy(view, config),
      selfTests(session, view),
      ppa ? drives(session, view, config) : null,
      master(session, view),
      wipe(view)))),
  ];
}

const pageHead = (title, lede = null) =>
  h('div.page-head', {}, h('p.eyebrow', {}, 'Settings'), h('h1', {}, title), lede ? h('p', {}, lede) : null);

/** What the last action in a section said, under its buttons. */
function said(view, sec) {
  const m = view.msg;
  if (!m || m.sec !== sec) return null;
  return h(m.kind === 'error' ? 'p.error' : 'p.notice', { role: m.kind === 'error' ? 'alert' : 'status' }, m.text);
}

/** A section that saves: a form inside the fold, the button at its foot. */
function saving(view, sec, onsubmit, body, label) {
  const busy = view.busy === sec;
  return h('form.sec-form', { novalidate: true, onsubmit: (e) => { e.preventDefault(); onsubmit(); } },
    body,
    h('div.row', {}, h('button.button', { type: 'submit', disabled: view.busy ? true : null }, busy ? 'Saving…' : label)),
    said(view, sec));
}

// -- owner ------------------------------------------------------------------------------

function owner(view, config) {
  const d = view.draft('owner');
  const user = h('input', { type: 'text', maxlength: 63, value: d.user, autocomplete: 'off', oninput: (e) => { d.user = e.target.value; } });
  const email = h('input', { type: 'email', maxlength: 63, value: d.email, autocomplete: 'off', oninput: (e) => { d.email = e.target.value; } });
  user.id = 's-user'; email.id = 's-email';
  return fold(view.open, 'owner', 'Owner', null, h('span.sum', {}, [config.user, config.email].filter(Boolean).join(' · ') || '—'),
    saving(view, 'owner', () => view.saveOwner(), h('div.form-grid', {},
      field('Your name', user, 'Shown on this page and on a paired phone.'),
      field(labelled('E-mail', 'email'), email, 'The owner of a name or domain of your own.')), 'Save the owner'));
}

// -- password ---------------------------------------------------------------------------

function password(session, view) {
  const d = view.draft('password');
  const masterIn = session.state.master;
  const mk = (id, key, autocomplete) => {
    const box = passwordInput({ value: d[key], autocomplete, id });
    box.querySelector('input').addEventListener('input', (e) => { d[key] = e.target.value; });
    return box;
  };
  // Signed in with the password, the module also wants the current one (firmware DEV-519);
  // with the 24 words it does not - that is how a forgotten password is replaced.
  const current = masterIn ? null : mk('s-pw-current', 'current', 'current-password');
  const next = mk('s-pw-new', 'next', 'new-password');
  const again = mk('s-pw-again', 'again', 'new-password');
  const [a, b] = [next.querySelector('input'), again.querySelector('input')];
  const kdf = h('div.kdf', { role: 'group', 'aria-label': 'Derivation cost' }, KDF.map(([rounds, t, say], i) =>
    h('button', { type: 'button', 'aria-pressed': String(i === 0), disabled: i === 0 ? null : true }, h('b', {}, t), h('span', {}, say))));
  return fold(view.open, 'password', 'Password', null, h('span.sum', {}, 'PBKDF2-SHA256 · 600 000 rounds'),
    saving(view, 'password', () => view.changePassword(), [
      h('p.soft', { style: 'font-size: 14px;' }, 'The password never leaves this page. Changing it ends this session: sign in again with the new one. The 24 words are not touched.'),
      current ? field('Current password', current) : null,
      h('div.field', {}, h('label', { for: a.id }, labelled('New password', 'password')), next, strengthMeter(a)),
      h('div.field', {}, h('label', { for: b.id }, 'New password again'), again, sameAs(a, b)),
      h('div.field', {},
        h('span.field-label', {}, h('span.label-q', {}, labelled('How hard it is to guess offline', 'kdf'), h('span.tag', {}, 'not yet'))),
        kdf,
        h('span.say', {}, 'PBKDF2-SHA256, salted with the module’s identity. Another cost comes with a later firmware and Manager; it will be set together with a new password.')),
    ], 'Change the password'));
}

// -- name and certificate ---------------------------------------------------------------

function name(session, view, config) {
  const host = config.hostname ?? session.currentName();
  const { playground, model, online } = session.state;
  const own = !playground && isOwnDomain(host);
  const cert = playground ? 'the playground’s' : own ? 'yours, imported' : 'from Encedo, renewed by the check-in';
  const rows = [['Name', host], ['Certificate', cert]];
  if (view.hasDrives() && config.ip) rows.push(['USB address', config.ip]);
  if (model === 'epa' && !playground) rows.push(['Technical name', session.currentName()]);
  const busy = view.busy === 'name';

  let actions = null;
  if (own) {
    const crt = h('textarea', { id: 's-crt', rows: 4, spellcheck: 'false', placeholder: '-----BEGIN CERTIFICATE-----', oninput: (e) => { view.crtText = e.target.value; } });
    crt.value = view.crtText ?? '';
    const file = h('input', { type: 'file', hidden: true, accept: '.crt,.cer,.pem,.der', onchange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) view.importCertificate(f); } });
    actions = [
      h('p.soft', { style: 'font-size: 14px;' }, 'A domain of your own: the module makes the key and a certificate request (CSR); you have it signed and import the certificate here.'),
      h('div.row', {},
        h('button.button.plain', { type: 'button', disabled: view.busy ? true : null, onclick: () => view.makeCsr() }, 'Download a certificate request')),
      field('Certificate, PEM', crt),
      h('div.row', {},
        h('button.button', { type: 'button', disabled: view.busy ? true : null, onclick: () => view.importCertificate(crt.value) }, busy ? 'Importing…' : 'Import the certificate'),
        h('button.button.plain', { type: 'button', disabled: view.busy ? true : null, onclick: () => file.click() }, 'From a file'), file)];
  } else if (!playground && /\.ence\.do$/.test(host)) {
    actions = h('div.row', {},
      h('button.button.plain', { type: 'button', disabled: !online || view.busy ? true : null, onclick: () => view.renewCertificate(host.replace(/\.ence\.do$/, '')) }, busy ? 'Asking Encedo…' : 'Get the certificate from Encedo now'),
      online ? null : h('span.mono.muted', { style: 'font-size: 12px;' }, 'api.encedo.com cannot be reached'));
  }
  return fold(view.open, 'name', 'Name and certificate', null, h('span.sum', {}, `${host} · ${playground ? 'the playground’s' : own ? 'your own' : 'Encedo'}`), [
    h('dl.review-kv', {}, rows.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    h('p.say', {}, 'Set at personalisation. Another name means wiping the module and personalising it again.'),
    actions,
    said(view, 'name')]);
}

// -- options ----------------------------------------------------------------------------

const TRUST = ['trusted_ts', 'trusted_backend', 'allow_keysearch'];

function options(view, config, ppa) {
  const d = view.draft('options');
  const keys = ppa ? [...TRUST, 'dnsd'] : TRUST;
  const sum = h('span.sum');
  const show = () => { sum.textContent = `${keys.filter((k) => d[k]).length} of ${keys.length} on · ${view.fixedOrigins().length + d.origins.length} web origins`; };
  const origins = originEditor({
    fixed: () => view.fixedOrigins(), list: d.origins, add: (raw) => view.addOrigin(raw), remove: (i) => view.removeOrigin(i), text: () => view.originText(),
    onchange: show,
  });
  show();
  return fold(view.open, 'options', 'Options', laterTag(), sum,
    saving(view, 'options', () => view.saveOptions(), [
      h('div.switch-group', {}, keys.map((k) => switchRow(k, d[k], (v) => { d[k] = v; show(); }))),
      h('div.field', {}, h('span.field-label', {}, labelled('Allowed web origins', 'origin')), origins),
    ], 'Save the options'));
}

// -- web server -------------------------------------------------------------------------

function webServer(view, config) {
  const d = view.draft('web');
  const sum = h('span.sum');
  const show = () => { sum.textContent = `HSTS ${d.hsts ? 'on' : 'off'} · DoS guard ${dosLabel(d.dos)}`; };
  const levels = h('div.levels', { role: 'group', 'aria-label': 'DoS guard' }, DOS_LEVELS.map(([v, t]) =>
    h('button', { type: 'button', 'aria-pressed': String(d.dos === v), onclick: (e) => {
      d.dos = v;
      for (const b of e.target.parentElement.children) b.setAttribute('aria-pressed', String(b === e.target));
      show();
    } }, t)));
  show();
  return fold(view.open, 'web', 'Web server', laterTag(), sum,
    saving(view, 'web', () => view.saveWeb(), [
      h('div.switch-group', {}, switchRow('hsts', d.hsts, (v) => { d.hsts = v; show(); })),
      h('div.field', {}, h('span.field-label', {}, labelled('DoS guard', 'dosprot')), levels,
        h('span.say', {}, 'How long a client has to send its request headers before the connection is closed.')),
    ], 'Save the web server'));
}

// -- set once ---------------------------------------------------------------------------

function policy(view, config) {
  const on = new Set(Array.isArray(config.policy) ? config.policy : []);
  return fold(view.open, 'policy', 'Key policy', onceTag(), h('span.sum', {}, onSum(POLICIES.map(([k]) => [HELP[k][0], on.has(k)]))), [
    h('p.say', {}, 'Chosen at personalisation. Changing it means wiping the module.'),
    h('div.switch-group', {}, POLICIES.map(([k]) => switchRow(k, on.has(k), null, { disabled: true })))]);
}

function selfTests(session, view) {
  const mode = session.state.status?.cc_mode;
  const known = typeof mode === 'number';
  return fold(view.open, 'cc', labelled('Self-tests', 'cc'), onceTag(), h('span.sum', {}, known ? ccSummary(mode) : 'not reported'), known
    ? [h('p.say', {}, 'Which self-tests run while the module works. All on is CC mode. Chosen at personalisation.'),
      h('div.switch-group', {}, CC_TESTS.map(([k, bit]) => switchRow(k, !(mode & bit), null, { disabled: true })))]
    : h('p.say', {}, 'This firmware does not report its self-tests.'));
}

// -- drives (PPA) -----------------------------------------------------------------------

function drives(session, view, config) {
  const total = view.totalGb();
  const now = view.drivesNow();
  const sum = h('span.sum', {}, drivesSummary(now, total));
  const m = parseStorageMode(config.storage_mode);
  const kv = h('dl.review-kv', {},
    h('dt', {}, 'Regular disk'), h('dd', {}, `${now.disk0Gb} GB, ${m.show ? (m.rw ? 'shown, writable' : 'shown, read-only') : 'hidden'}`),
    h('dt', {}, 'Secure drive'), h('dd', {}, `${total - now.disk0Gb} GB, ${m.xts ? 'XTS' : 'CTR'}`));
  if (!view.drivesOpen) {
    return fold(view.open, 'drives', labelled('Drives', 'drives'), null, sum, [
      kv,
      h('p.say', {}, 'Changing the split or the cipher formats both drives. What is on them is lost; the keys in the keychain are not.'),
      h('div.row', {}, h('button.button.plain', { type: 'button', disabled: view.busy ? true : null, onclick: () => view.openDrives() }, 'Change the drives…')),
      said(view, 'drives')]);
  }
  const d = view.draft('drives');
  const typed = h('input.mono', { id: 's-format', type: 'text', placeholder: 'FORMAT', spellcheck: 'false', autocomplete: 'off', value: d.typed ?? '', oninput: (e) => { d.typed = e.target.value; } });
  const busy = view.busy === 'drives';
  return fold(view.open, 'drives', labelled('Drives', 'drives'), null, sum, [
    drivesEditor(d, total),
    h('p.error', {}, 'Both drives are formatted. Everything on them is lost; the keys in the keychain are not.'),
    field('Type FORMAT to be sure', typed),
    h('div.row', {},
      h('button.button.exposed', { type: 'button', disabled: view.busy ? true : null, onclick: () => view.changeDrives() }, busy ? 'Formatting…' : 'Format the drives'),
      h('button.button.plain', { type: 'button', disabled: busy || null, onclick: () => view.closeDrives() }, 'Keep them as they are')),
    said(view, 'drives')]);
}

// -- the 24 words and the wipe ----------------------------------------------------------

function master(session, view) {
  if (session.state.master) {
    return fold(view.open, 'master', 'Master passphrase', null, h('span.sum', {}, '24 words · in use'),
      h('p.say', {}, 'The settings are authorised with the master secret, not the password, until this token expires or you sign out.'));
  }
  const words = h('textarea', { id: 's-words', rows: 3, placeholder: 'the twenty-four words, separated by spaces', spellcheck: 'false', autocomplete: 'off', oninput: (e) => { view.words = e.target.value; } });
  words.value = view.words ?? '';
  const busy = view.busy === 'master';
  return fold(view.open, 'master', 'Master passphrase', null, h('span.sum', {}, '24 words'),
    h('form.sec-form', { onsubmit: (e) => { e.preventDefault(); view.useMaster(words.value); } },
      h('p.soft', { style: 'font-size: 14px;' }, 'The words are the master secret itself. Type them here to authorise what follows with the master key instead of the password; a mistyped word is named before anything is sent.'),
      field('The 24 words', words),
      h('div.row', {}, h('button.button.plain', { type: 'submit', disabled: view.busy ? true : null }, busy ? 'Checking…' : 'Unlock the settings with them')),
      said(view, 'master')));
}

function wipe(view) {
  const busy = view.busy === 'wipe';
  const typed = h('input.mono', { id: 's-wipe', type: 'text', placeholder: 'WIPE', spellcheck: 'false', autocomplete: 'off' });
  return fold(view.open, 'wipe', 'Wipe the module', null, h('span.sum', {}, 'there is no undoing this'), [
    h('p.soft', { style: 'font-size: 14px;' }, 'Every key the module made goes, and no copy of a private key exists anywhere else. Both drives go with them, and everything on this page. What is left is a module as it came from the factory, waiting to be personalised with new words.'),
    view.confirmWipe
      ? [field('Type WIPE to be sure', typed),
        h('div.row', {},
          h('button.button.exposed', { type: 'button', disabled: busy || null, onclick: () => view.wipe(typed.value) }, busy ? 'Wiping…' : 'Wipe it'),
          h('button.button.plain', { type: 'button', onclick: () => view.cancelWipe() }, 'Keep everything'))]
      : h('div.row', {}, h('button.button.exposed', { type: 'button', onclick: () => view.askWipe() }, 'Wipe the module')),
    said(view, 'wipe')], { className: '.danger' });
}

export { TRUST };
