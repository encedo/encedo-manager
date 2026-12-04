// Personalisation: a module out of the box, taken through the steps Manager v1
// took it through — who it belongs to, a password, a name under ence.do, how
// its drives are laid out, what it takes on faith — then the 24 words on paper.

import { h, svg, mark, render, field, copyControl, plainHttpBanner, moduleLabel, toggle, helpButton, passwordInput, strengthMeter, sameAs } from '../ui.js';
import { versionLabel, PRODUCT } from '../version.js';
import { describeError, sectorsToGb, parseStorage, formatBytes, POLICIES, isOwnDomain, isEmail, ipProblem, ORIGIN_MAX } from '../session.js';
import { assessPassword } from '../passmeter.js';
import { progressBody } from './software.js';

/** What the module is doing, in the order it does it, for the progress list. */
const STEPS = [
  ['words', 'Making the master secret', 'Twenty-four words, made in this browser. They are the key the module trusts above the password.'],
  ['init', 'Personalising the module', 'The configuration goes to the module signed by the master key; the module answers with an instance id.'],
  ['format', 'Formatting the drives', 'The module lays out the regular disk and the secure drive.'],
  ['domain', 'Registering the name', 'The Encedo backend issues a certificate for the name you chose.'],
  ['email', 'Waiting for the e-mail link', 'A name of your own is confirmed by a link in the e-mail it is registered with.'],
  ['tls', 'Installing the certificate', 'The module takes the certificate and will answer to the name.'],
];

export function renderPersonalise(root, session, view) {
  const { state } = session;
  root.className = 'app centered';
  const setup = state.setup;
  let card;
  if (setup?.step === 'failed') card = failed(session, view);
  else if (setup?.step === 'done') card = done(session, view);
  else if (setup) card = working(session, view);
  else if (view.step === 'form') card = form(session, view);
  else card = welcome(session, view);
  render(root, h('div.signin.wide', {},
    h('div.brand', {}, mark(40), h('div.masthead', {}, h('span', {}, h('b', {}, PRODUCT), `  ${versionLabel()}`))),
    plainHttpBanner(state),   // DEV-532
    card));
}

const head = (session, right) =>
  h('div.card-head', {}, h('span', {}, session.urls.hem.replace(/^https?:\/\//, '')), h('span.v', {}, right ?? moduleLabel(session.state)));

// -- welcome ----------------------------------------------------------------------------

/** A playground module keeps the name it was registered under; this is that name. */
const playgroundHost = (session) => (session.state.playground ? new URL(session.urls.hem).hostname : null);

function welcome(session, view) {
  const { state } = session;
  const online = state.online === true;
  const pg = playgroundHost(session);
  return h('div.card.lifted', {},
    head(session),
    h('div.card-body', {},
      h('div.stack-s', {},
        h('p.eyebrow', {}, 'Personalisation'),
        h('h1', {}, 'This module is new.'),
        h('p.soft', { style: 'font-size: 15.5px;' }, 'Personalisation sets the owner, the name and the recovery words. It takes about a minute and is done once.')),
      h('div.steps', {},
        step('01', 'Owner and password.', ' The password does not leave this browser.'),
        pg
          ? step('02', 'Name and settings.', ` The name ${pg} and its certificate are fixed. The settings have defaults.`)
          : online
            ? step('02', 'Name and settings.', ' Choose a name under ence.do. Encedo sets up the DNS record and the certificate. The settings have defaults.')
            : step('02', 'Name and settings.', ` The backend cannot be reached. The module keeps the name ${session.currentName()}. The settings have defaults.`),
        step('03', 'Recovery words.', ' Write down the 24 words. They are the only way in without the password. No copy is kept.')),
      state.update ? null : state.playground ? startRow(session, view) : software(session, view)),   // a playground module takes no firmware
    state.update ? progressBody(state.update, view.software) : null);   // an update in flight takes the place of the buttons
}

const startRow = (session, view) => h('div.row', {},
  h('button.button', { type: 'button', disabled: session.state.update ? true : null, onclick: () => view.start() }, 'Start'),
  session.state.online === false ? h('span.mono.muted', { style: 'font-size: 12px;' }, 'air-gapped') : null);   // only what is wrong is said

/**
 * Software before the first use, as v1 allowed: an unpersonalised module takes an
 * update without a token. What the check-in and the release site offer is said
 * above Start; a file, firmware or Manager, is under Advanced options.
 */
function software(session, view) {
  const { state } = session;
  const sw = view.software;
  const firmware = state.health?.newfws || null;
  const offer = session.managerOffer();
  const manager = offer.state === 'offer' ? offer.latest : null;
  const epa = state.model === 'epa';   // an EPA keeps no Manager
  const input = h('input', { type: 'file', hidden: true, onchange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) sw.pickFile(f, input.dataset.kind); } });
  const pick = (kind) => { input.dataset.kind = kind; input.accept = kind === 'manager' ? '.tar,application/x-tar' : '.bin,.hex,application/octet-stream'; input.click(); };
  const KIND = { firmware: 'firmware', manager: 'Manager' };
  return h('div.stack-s', {},
    firmware || manager ? h('div.update-offer', { role: 'status' },
      h('p', {}, [firmware ? `Firmware ${firmware}` : null, manager ? `Manager ${manager.version}` : null].filter(Boolean).join(' and '),
        firmware && manager ? ' are available.' : ' is available.', ' Install before personalising.'),
      h('div.row', {},
        firmware ? h('button.button.plain', { type: 'button', onclick: () => sw.install('firmware', firmware) }, `Install firmware ${firmware}`) : null,
        manager ? h('button.button.plain', { type: 'button', onclick: () => sw.install('manager', manager) }, `Install Manager ${manager.version}`) : null)) : null,
    sw.error ? h('p.error', { role: 'alert' }, sw.error) : null,
    sw.notice ? h('p.notice', { role: 'status' }, sw.notice) : null,
    sw.file
      ? h('div.stack-s', {},
          h('div.row', {},
            h('button.button.exposed', { type: 'button', onclick: () => sw.installFile() }, `Install ${KIND[sw.fileKind]}`),
            h('button.button.plain', { type: 'button', onclick: () => sw.dropFile() }, 'Leave it')),
          h('p.note.mono', { style: 'overflow-wrap: anywhere;' }, `${sw.file.name} · ${formatBytes(sw.file.size)} · SHA-256 ${sw.fileSha ?? '…'}`))
      : startRow(session, view),
    input,
    sw.file ? null : h('button.linkish', { type: 'button', 'aria-expanded': String(Boolean(view.advanced)), onclick: () => { view.advanced = !view.advanced; view.repaint(); } },
      view.advanced ? 'Hide advanced options' : 'Advanced options', h('span.opt', {}, 'for advanced users only')),
    view.advanced && !sw.file ? h('div.row', {},
      h('button.button.plain', { type: 'button', onclick: () => pick('firmware') }, 'Firmware from a file'),
      epa ? null : h('button.button.plain', { type: 'button', onclick: () => pick('manager') }, 'Manager from a file')) : null);
}

const step = (n, lead, rest) => h('div.step', {}, h('span.step-n', {}, n), h('p', {}, h('b', {}, lead), rest));

// -- the form: four short steps -------------------------------------------------------------

/** What a (?) opens: a name, a few sentences, whether it can change later, the field it sets. */
const HELP = {
  password: ['Password', 'It makes the everyday key here, in this browser. The module sees a signed challenge, never the password. Someone who records a sign-in can try passwords against it offline, so it has to be long: three uncommon words, or twelve characters with capitals, a digit and a symbol. A password off a breach list is refused, however it is dressed up.', 'later', 'cfg.userkey'],
  email: ['E-mail', 'Kept on the module. With the backend it confirms a name under ence.do and lets Encedo reach you about this module.', 'later', 'cfg.email'],
  name: ['Name', 'The module answers to this name over https. Under ence.do, api.encedo.com does the rest: it points the name at the module (a PPA’s USB address, an EPA’s technical name under cloud.ence.do) and issues the certificate. Names on the broker’s list are ready; a name of your own is checked for being free first.', 'later', 'cfg.hostname · gen_csr · broker domain/register'],
  domain: ['A domain outside ence.do', 'For those who run their own DNS and certificate authority. You add one record to your DNS; the module makes a key and a certificate request (CSR), you have it signed and import the certificate. Until then the module answers with a certificate browsers do not trust.', 'later', 'cfg.hostname · gen_csr · system/config tls.crt'],
  ip: ['Address on the USB network', 'The module’s own address. With a name of your own, change it when it collides with one of your networks; a prefix length may follow, as in 10.7.0.1/24.', 'later', 'cfg.ip'],
  trusted_ts: ['Time from Encedo', 'The module has no clock after a power-up. With this on, it takes the time from api.encedo.com at check-in.', 'later', 'cfg.trusted_ts'],
  trusted_backend: ['Remote management', 'Lets the backend carry instructions to this module, such as reporting it stolen or a remote wipe. Nothing goes through unless you ask for it.', 'later', 'cfg.trusted_backend'],
  allow_keysearch: ['Key search without a token', 'An application can look a key up by its description before it signs in.', 'later', 'cfg.allow_keysearch'],
  raw_ecdh_enabled: ['Raw ECDH', 'ECDH may hand back the raw shared secret, not only a key derived from it inside the module. Some protocols need it; the secret then leaves the module.', 'once', 'cfg.policy · raw_ecdh_enabled'],
  pubkey_in_search: ['Public keys in a search', 'A key search may return the public half of each key it finds.', 'once', 'cfg.policy · pubkey_in_search'],
  pubkey_in_list: ['Public keys in the list', 'The key list may carry the public half of every key.', 'once', 'cfg.policy · pubkey_in_list'],
  drives: ['Drives', 'The card in the module is split once: a regular disk the computer sees, and a secure drive that opens only after you sign in. A different split later means wiping the module.', 'once', 'cfg.storage_disk0size · cfg.storage_mode'],
  split: ['Split of the card', 'How the card is shared between the regular disk and the secure drive. A quarter for the regular disk suits most people.', 'once', 'cfg.storage_disk0size'],
  show: ['Show the regular disk', 'On: the computer sees the regular disk as soon as the module is plugged in, like a USB stick. Off: it stays hidden.', 'once', 'cfg.storage_mode'],
  rw: ['Regular disk writable', 'Off: the computer can read the regular disk but not change it, for tools and papers that must stay as they are.', 'once', 'cfg.storage_mode'],
  xts: ['Secure drive cipher', 'How the secure drive is encrypted. CTR is the faster on this card; XTS is the common choice for disks. Either keeps the data unreadable without the module.', 'once', 'cfg.storage_mode'],
  origin: ['Allowed web origins', 'Which web pages may talk to the module from a browser (CORS). A host, host:port, or *.domain for one level of subdomain. Other pages get 412. The module keeps 127 characters.', 'later', 'cfg.origin'],
};
const PAGE_NAMES = { you: 'You', name: 'Name', settings: 'Settings', check: 'Check' };
const TITLES = {
  you: ['Who it belongs to', 'The password stays in this browser.'],
  name: ['Its name', null],
  settings: ['Settings', 'The usual settings are chosen already. Open a section only to change it.'],
  check: ['Check and personalise', 'Next, the module makes its keys and you write down 24 words.'],
};
const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="1.5"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3"></path></svg>';

function form(session, view) {
  const page = view.current;
  const [title, lede] = TITLES[page];
  const next = h('button.button', { type: 'submit', disabled: view.busy || null }, page === 'check' ? 'Personalise the module' : 'Next');
  if (page === 'check') next.classList.add('go');
  const refresh = () => { if (page !== 'check') next.disabled = Boolean(view.problem()); };
  const body = { you: youStep, name: nameStep, settings: settingsStep, check: checkStep }[page](session, view, refresh);
  const pages = view.pages();

  const card = h('form.card.lifted.setup-card', { novalidate: true, onsubmit: (e) => { e.preventDefault(); if (page === 'check') view.submit(); else view.next(); } },
    head(session, `step ${view.page + 1} of ${pages.length}`),
    h('div.card-body', {},
      h('ol.setup-steps', {}, pages.map((p, i) => h('li', {
        class: i < view.page ? 'done' : i === view.page ? 'now' : null,
        'aria-current': i === view.page ? 'step' : null,
        onclick: () => view.goto(p),
      }, `${i + 1} · ${PAGE_NAMES[p]}`))),
      h('div.stack-s', {}, h('p.eyebrow', {}, 'Personalisation'), h('h1', {}, title), lede ? h('p.soft', {}, lede) : null),
      view.error ? h('p.error', { role: 'alert' }, view.error) : null,
      body),
    h('div.card-foot.setup-foot', {},
      h('button.button.plain', { type: 'button', onclick: () => view.prev() }, view.page === 0 ? 'Cancel' : 'Back'),
      next));
  refresh();
  return h('div.setup', {}, card);
}

const helpBody = ([name, text, when, api]) => [
  h('h3', {}, name), h('p.soft', {}, text),
  h('div.row', {}, h(`span.tag${when === 'once' ? '.once' : ''}`, {}, when === 'once' ? 'set once' : 'change later in Settings')),
  h('span.mono.muted', { style: 'font-size: 11.5px;' }, api)];
const q = (key) => helpButton(() => helpBody(HELP[key]), `What is “${HELP[key][0]}”?`);
const labelled = (text, key) => h('span.label-q', {}, text, q(key));

function youStep(session, view, refresh) {
  const f = view.form;
  const pg = playgroundHost(session);
  const user = h('input', { type: 'text', value: f.user, autocomplete: 'nickname', oninput: (e) => { f.user = e.target.value; refresh(); } });
  const email = h('input', { type: 'email', value: f.email, autocomplete: 'email', placeholder: 'optional', oninput: (e) => { f.email = e.target.value; } });
  const pw = passwordInput({ value: f.password, autocomplete: 'new-password' });
  const pw2 = passwordInput({ value: f.password2, autocomplete: 'new-password' });
  const [a, b] = [pw.querySelector('input'), pw2.querySelector('input')];
  a.addEventListener('input', () => { f.password = a.value; });
  b.addEventListener('input', () => { f.password2 = b.value; });
  return h('div.stack', {},
    field('Your name', user),
    field(labelled('E-mail', 'email'), email, pg ? null : 'Optional. Required for a name or domain of your own.'),
    h('div.field', {}, h('label', { for: a.id || (a.id = 'f-password') }, labelled('Password', 'password')), pw, strengthMeter(a, { onchange: refresh })),
    h('div.field', {}, h('label', { for: b.id || (b.id = 'f-password2') }, 'Password again'), pw2, sameAs(a, b, { onchange: refresh })));
}

const NAME_STATE = { checking: 'checking', free: '✓ free', taken: '× taken', bad: '× not a name', error: '× no answer', claimed: '✓ yours' };

function nameStep(session, view, refresh) {
  const f = view.form;
  const mode = view.mode();
  const parts = [];

  if (mode === 'list') {
    parts.push(h('div.field', {},
      h('span.field-label', {}, labelled('Name', 'name')),
      h('div.choices', { role: 'radiogroup', 'aria-label': 'Name' },
        view.predefs.map((p) => h('button.choice', { type: 'button', role: 'radio', 'aria-checked': String(f.prefix === p), onclick: () => { f.prefix = p; view.repaint(); } }, `${p}.ence.do`)),
        h('button.choice.own', { type: 'button', role: 'radio', 'aria-checked': 'false', onclick: () => view.setMode('ence') }, 'My own…'))));
  }
  if (mode === 'ence') {
    if (!view.epa) {
      parts.push(h('div.field', {},
        h('span.field-label', {}, labelled('Name', 'name')),
        h('div.choices', { role: 'radiogroup', 'aria-label': 'Name' },
          view.predefs.map((p) => h('button.choice', { type: 'button', role: 'radio', 'aria-checked': 'false', onclick: () => { f.prefix = p; view.setMode('list'); } }, `${p}.ence.do`)),
          h('button.choice.own', { type: 'button', role: 'radio', 'aria-checked': 'true' }, 'My own…'))));
    }
    parts.push(ownName(session, view, refresh));
  }
  if (mode === 'keep') {
    parts.push(h('div.field', {},
      h('label', { for: 'f-host' }, labelled('Name', 'name')),
      h('input', { id: 'f-host', type: 'text', value: session.currentName(), readonly: true }),
      h('span.locked', {}, svg(LOCK), 'kept: a new name under ence.do needs api.encedo.com')));
  }
  if (mode === 'domain') {
    const rec = h('code', {}, view.dnsRecord());
    const say = h('span.say', { 'aria-live': 'polite' });
    const domain = h('input', { id: 'f-domain', type: 'text', value: f.domain, placeholder: 'hsm.example.com', autocapitalize: 'off', spellcheck: 'false',
      oninput: (e) => { f.domain = e.target.value.trim().toLowerCase(); rec.textContent = view.dnsRecord(); const bad = f.domain && !isOwnDomain(f.domain); say.textContent = bad ? 'A full domain name outside ence.do, up to 55 characters.' : ''; say.className = `say ${bad ? 'bad' : ''}`; refresh(); } });
    parts.push(
      h('div.field', {}, h('label', { for: 'f-domain' }, labelled('Your domain', 'domain')), domain, say),
      h('div.field', {}, h('span.field-label', {}, 'Add to your DNS'),
        h('div.dns-rec', {}, rec, copyControl(() => rec.textContent.replace(/\s+/g, ' '))),
        h('span.say', {}, 'Then, after the personalisation: the module’s certificate request (CSR) to sign, and the certificate to import.')));
    view.onDomainIp = () => { rec.textContent = view.dnsRecord(); };
  }

  if (view.ipShown()) {
    const say = h('span.say', { 'aria-live': 'polite' });
    const show = () => { const p = ipProblem(f.ip); say.textContent = p || `The module at ${f.ip.trim().split('/')[0]}; your computer gets an address next to it.`; say.className = `say ${p ? 'bad' : 'ok'}`; };
    const ip = h('input', { id: 'f-ip', type: 'text', value: f.ip, inputmode: 'decimal', spellcheck: 'false', style: 'max-width: 220px;',
      oninput: (e) => { f.ip = e.target.value; show(); view.onDomainIp?.(); refresh(); } });
    show();
    parts.push(h('div.field', {}, h('label', { for: 'f-ip' }, labelled('Address on the USB network', 'ip')), ip, say));
  }

  // A name of the owner's own is registered to an e-mail: the owner of the name. A name from the list is not.
  if (view.needsEmail()) {
    const say = h('span.say', { 'aria-live': 'polite' });
    const show = () => { const bad = f.email.trim() && !isEmail(f.email); say.textContent = bad ? 'Not an e-mail address.' : mode === 'domain' ? 'Required. The owner of the domain, kept on the module.' : 'Required. The name is registered to it.'; say.className = `say ${bad ? 'bad' : ''}`; };
    const email = h('input', { id: 'f-email2', type: 'email', value: f.email, autocomplete: 'email', oninput: (e) => { f.email = e.target.value; show(); refresh(); } });
    show();
    parts.push(h('div.field', {}, h('label', { for: 'f-email2' }, labelled('E-mail', 'email')), email, say));
  }

  const back = !view.online ? 'keep' : view.epa ? 'ence' : 'list';
  parts.push(mode === 'domain'
    ? h('button.linkish', { type: 'button', onclick: () => view.setMode(back) }, '← Back to a name under ence.do')
    : h('button.linkish', { type: 'button', onclick: () => view.setMode('domain') }, 'A domain outside ence.do', h('span.opt', {}, 'for advanced users only')));
  return h('div.stack', {}, parts);
}

/** A name under ence.do of the owner's own: one box, what api.encedo.com said inside it. */
function ownName(session, view, refresh) {
  const f = view.form;
  const st = h('span.st', { 'aria-live': 'polite' });
  const say = h('span.say');
  const claim = h('div', {});
  const box = h('div.namebox', {});
  const base = view.epa ? 'Asked of api.encedo.com. It points the name at the module’s technical name and issues the certificate.'
    : 'Asked of api.encedo.com. It points the name at the address below and issues the certificate.';
  const show = () => {
    const c = view.nameCheck;
    box.dataset.st = c ?? '';
    st.replaceChildren(...(c === 'checking' ? [h('i.spin'), 'checking'] : NAME_STATE[c] ? [NAME_STATE[c]] : []));
    say.textContent = c === 'bad' ? 'Lower-case letters, digits and dashes; no dash at either end.'
      : c === 'error' ? view.nameError
        : c === 'claimed' ? `After the personalisation api.encedo.com sends a link to the e-mail ${f.own}.ence.do is registered with. Open it, and the personalisation goes on.`
          : c === 'taken' ? '' : base;
    say.className = `say ${c === 'bad' || c === 'error' ? 'bad' : c === 'claimed' ? 'ok' : ''}`;
    claim.replaceChildren(...(c === 'taken' ? [h('div.claim', {},
      h('p', {}, h('b', {}, `${f.own}.ence.do`), ' is someone’s already. If it is yours, api.encedo.com sends a link to the e-mail it is registered with. Open it, and the personalisation goes on with this name.'),
      h('div.row', {}, h('button.button.small', { type: 'button', onclick: () => view.claim() }, 'It is mine: send the link'), h('span.muted', { style: 'font-size: 12.5px;' }, 'or choose another name')))] : []));
    refresh();
  };
  const input = h('input', { id: 'f-own', type: 'text', value: f.own, placeholder: 'chris', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': 'own-say',
    oninput: (e) => view.typedOwn(e.target.value) });
  say.id = 'own-say';
  box.append(input, h('span.suf', {}, '.ence.do'), st);
  view.onName = show;
  show();
  return h('div.field', {},
    h('label', { for: 'f-own' }, view.epa ? labelled('Name', 'name') : 'Your name under ence.do'),
    box, say, claim,
    view.epa ? h('span.locked', {}, `technical name ${session.currentName()} · read from the address this Manager uses`) : null);
}

/** "all on", "Raw ECDH off", ... — what a folded section holds, in its summary. */
const onSum = (pairs) => {
  const off = pairs.filter(([, on]) => !on).map(([name]) => name);
  return off.length === 0 ? 'all on' : off.length === pairs.length ? 'all off' : `${off.join(', ')} off`;
};

function fold(view, key, title, tag, sum, inside) {
  return h('details.advanced', { open: view.open[key] || null, ontoggle: (e) => { view.open[key] = e.target.open; } },
    h('summary', {}, h('span.row', { style: 'gap: 8px;' }, title, tag), sum), h('div.advanced-in', {}, inside));
}
const laterTag = () => h('span.tag', {}, 'change later');
const onceTag = () => h('span.tag.once', {}, 'set once');

function settingsStep(session, view, refresh) {
  const f = view.form;
  const policy = new Set(f.policy ?? []);
  const optSum = h('span.sum'), polSum = h('span.sum');
  const showSums = () => {
    optSum.textContent = onSum(['trusted_ts', 'trusted_backend', 'allow_keysearch'].map((k) => [HELP[k][0], f[k]]));
    polSum.textContent = onSum(POLICIES.map(([k]) => [HELP[k][0], policy.has(k)]));
  };
  const row = (key, on, set) => h('div.switch-row', {}, h('span.name', {}, HELP[key][0]), q(key), toggle(on, { label: HELP[key][0], onchange: (v) => { set(v); showSums(); } }));
  showSums();
  return h('div.stack-s', {},
    fold(view, 'options', 'Options', laterTag(), optSum,
      h('div.switch-group', {}, ['trusted_ts', 'trusted_backend', 'allow_keysearch'].map((k) => row(k, f[k], (v) => { f[k] = v; })))),
    fold(view, 'policy', 'Key policy', onceTag(), polSum,
      h('div.switch-group', {}, POLICIES.map(([k]) => row(k, policy.has(k), (v) => { if (v) policy.add(k); else policy.delete(k); f.policy = [...policy]; })))),
    view.hasDrives() ? drives(session, view) : null,
    originBlock(view, refresh));
}

/** The split of the card as a bar: rust is what the computer sees, green what stays sealed. */
function drives(session, view) {
  const f = view.form;
  const disks = parseStorage(session.state.status);
  const totalSectors = disks.reduce((sum, d) => sum + d.bytes / 512, 0);
  const total = Math.max(2, sectorsToGb(totalSectors));
  const reg = h('div.reg'), sec = h('div.sec'), sum = h('span.sum');
  const range = h('input', { type: 'range', min: '1', max: String(total - 1), step: '1', value: String(f.disk0Gb), 'aria-label': 'Regular disk in GB' });
  const presets = [['¼', 0.25], ['½', 0.5], ['¾', 0.75]].map(([t, x]) => {
    const gb = Math.min(total - 1, Math.max(1, Math.round(total * x)));
    return h('button.preset', { type: 'button', 'data-gb': gb, onclick: () => { range.value = String(gb); set(gb); } }, `${t} regular`);
  });
  const set = (gb) => {
    f.disk0Gb = gb;
    reg.style.width = `${(gb / total) * 100}%`;
    reg.textContent = `regular ${gb} GB`;
    sec.textContent = `secure ${total - gb} GB`;
    sum.textContent = `${gb} / ${total - gb} GB · ${f.xts ? 'XTS' : 'CTR'}`;
    range.setAttribute('aria-valuetext', `${gb} GB regular, ${total - gb} GB secure`);
    for (const p of presets) p.setAttribute('aria-pressed', String(Number(p.dataset.gb) === gb));
  };
  range.addEventListener('input', () => set(Number(range.value)));
  const rw = toggle(f.rw && f.show, { label: 'Regular disk writable', disabled: !f.show, onchange: (v) => { f.rw = v; } });
  const show = toggle(f.show, { label: 'Show the regular disk', onchange: (v) => { f.show = v; if (!v) { f.rw = false; rw.setAttribute('aria-checked', 'false'); } rw.disabled = !v; } });
  const cipher = h('span.seg', {}, [['CTR', false], ['XTS', true]].map(([t, x]) =>
    h('button', { type: 'button', 'aria-pressed': String(f.xts === x), onclick: (e) => { f.xts = x; for (const b of e.target.parentElement.children) b.setAttribute('aria-pressed', String(b === e.target)); set(f.disk0Gb); } }, t)));
  set(f.disk0Gb);
  return fold(view, 'drives', labelled('Drives', 'drives'), onceTag(), sum, [
    h('div.split', {},
      h('span.field-label', {}, labelled(`Split of the ${total} GB card`, 'split')),
      h('div.split-bar', { 'aria-hidden': 'true' }, reg, sec),
      range,
      h('div.split-ticks', {}, h('span', {}, '1 GB'), h('span', {}, `${total - 1} GB`)),
      h('div.row', { style: 'gap: 6px;' }, presets)),
    h('div.switch-group', {},
      h('div.switch-row', {}, h('span.name', {}, 'Show the regular disk when plugged in'), q('show'), show),
      h('div.switch-row', {}, h('span.name', {}, 'Regular disk writable'), q('rw'), rw),
      h('div.switch-row', {}, h('span.name', {}, 'Secure drive cipher'), q('xts'), cipher))]);
}

/** The CORS list as chips: what this page and the module's name need is fixed in front, the rest removable. */
function originBlock(view, refresh) {
  const f = view.form;
  const sum = h('span.sum');
  const chips = h('div.chips', {});
  const count = h('span.count');
  const err = h('span.say.bad', { 'aria-live': 'polite' });
  const draw = () => {
    chips.replaceChildren(
      ...view.fixedOrigins().map((o) => h('span.chip.fixed', { title: 'Added because the list would shut it out: the Manager there could not reach the module' }, o, svg(LOCK))),
      ...f.origins.map((o, i) => h('span.chip', {}, o, h('button', { type: 'button', 'aria-label': `Remove ${o}`, onclick: () => { view.removeOrigin(i); draw(); } }, '×'))));
    const n = view.origin().length;
    count.textContent = `${n} / ${ORIGIN_MAX}`;
    count.classList.toggle('over', n > ORIGIN_MAX);
    sum.textContent = `${view.fixedOrigins().length + f.origins.length} entries`;
    refresh();
  };
  const input = h('input', { type: 'text', placeholder: 'app.example.com or *.example.com', spellcheck: 'false', autocapitalize: 'off', 'aria-label': 'Add a web origin' });
  const add = () => { const problem = view.addOrigin(input.value); err.textContent = problem ?? ''; if (!problem) { input.value = ''; draw(); } input.focus(); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  input.addEventListener('input', () => { err.textContent = ''; });
  draw();
  return fold(view, 'origin', labelled('Allowed web origins', 'origin'), null, sum, [
    chips,
    h('div.origin-add', {}, input, h('button.button.small.plain', { type: 'button', onclick: add }, 'Add')),
    h('div.row', { style: 'justify-content: space-between;' }, err, count)]);
}

function checkStep(session, view) {
  const f = view.form;
  const yes = (b) => (b ? 'on' : h('span.muted', {}, 'off'));
  const section = (titleText, page, rows, tag = null) => h('section.review', {},
    h('div.group-head', {}, h('h3', {}, titleText, tag ? ' ' : null, tag), h('button.link', { type: 'button', onclick: () => view.goto(page) }, 'Edit')),
    h('dl.review-kv', {}, rows.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
  const pol = POLICIES.map(([k]) => `${HELP[k][0]} ${f.policy?.includes(k) ? 'on' : 'off'}`).join(' · ');
  const mode = view.mode();
  const cert = mode === 'domain' ? 'yours: the module makes the request, you import the certificate'
    : mode === 'fixed' ? 'the playground’s' : mode === 'keep' ? 'the one it has now' : 'from Encedo, automatically';
  const disk = view.hasDrives() ? (() => {
    const total = sectorsToGb(parseStorage(session.state.status).reduce((sum, d) => sum + d.bytes / 512, 0));
    return [['Drives', `${f.disk0Gb} GB regular, ${f.show ? (f.rw ? 'writable' : 'read-only') : 'hidden'} · ${Math.max(0, total - f.disk0Gb)} GB secure, ${f.xts ? 'XTS' : 'CTR'}`]];
  })() : [];
  const nameRows = [['Name', view.hostname()], ['Certificate', cert]];
  if (view.hasDrives()) nameRows.push(['Address', view.ip()]);
  if (mode === 'domain') nameRows.push(['Your DNS', h('span.mono', {}, view.dnsRecord())]);
  else if (view.epa && mode === 'ence') nameRows.push(['Points at', `${session.currentName()}, set by Encedo`]);
  if (view.nameCheck === 'claimed' && mode === 'ence') nameRows.push(['Confirmed by', 'a link to the e-mail the name is registered with']);
  return h('div', {},
    section('You', 'you', [['Name', f.user.trim()], ['E-mail', f.email.trim() || h('span.muted', {}, 'none')], ['Password', '••••••••••']]),
    session.state.playground ? null : section('Name', 'name', nameRows),
    section('Changeable options', 'settings', [['Time from Encedo', yes(f.trusted_ts)], ['Remote management', yes(f.trusted_backend)], ['Key search, no token', yes(f.allow_keysearch)], ['Web origins', h('span.mono', {}, view.origin())]]),
    section('Permanent', 'settings', [['Key policy', pol], ...disk], h('span.tag.once', {}, 'cannot change later')));
}

// -- working ----------------------------------------------------------------------------

function working(session, view) {
  const setup = session.state.setup;
  const mode = setup.fields?.nameMode ?? (setup.fields?.custom ? 'ence' : 'list');
  const online = session.state.online === true && !session.state.playground && (mode === 'list' || mode === 'ence');   // only a name under ence.do is registered
  const custom = online && mode === 'ence';
  const order = STEPS.filter(([id]) => (online || (id !== 'domain' && id !== 'tls' && id !== 'email')) && (custom || id !== 'email') && ((session.state.model !== 'epa' && !session.state.playground) || id !== 'format'));
  const current = order.findIndex(([id]) => id === setup.step);
  return h('div.card.lifted', {},
    head(session, 'step 2 of 2'),
    h('div.card-body', {},
      h('div.stack-s', {},
        h('p.eyebrow', {}, 'Personalisation'),
        h('h1', {}, 'Working.'),
        h('p.soft', { style: 'font-size: 15.5px;' }, 'Leave the module plugged in. This takes about a minute.')),
      h('div.steps', {}, order.map(([id, lead, rest], i) => {
        const state = i < current ? 'done' : i === current ? 'now' : 'later';
        let detail = rest;
        if (id === 'email' && state === 'now') detail = setup.status === 'email_confirmed' ? ' Confirmed. The certificate is on its way.' : ' Open the link in the e-mail from Encedo, sent to the address the name is registered with. This page goes on by itself.';
        return h('div.step', { 'data-state': state },
          h('span.step-n', {}, state === 'done' ? '✓' : state === 'now' ? '●' : '○'),
          h('p', { style: state === 'later' ? 'color: var(--muted);' : '' }, h('b', {}, lead + (state === 'now' ? '…' : '')), state === 'later' ? '' : ' ' + detail.trim()));
      }))));
}

// -- done -------------------------------------------------------------------------------

function done(session, view) {
  const { state } = session;
  const r = state.setup.result;
  const own = Boolean(r.ownDomain);
  const facts = h('dl.facts', {},
    h('div', {}, h('dt', {}, 'Name'), h('dd', {}, r.hostname)),
    h('div', {}, h('dt', {}, 'Owner'), h('dd', {}, state.setup.fields.user)),
    h('div', {}, h('dt', {}, 'Serial number'), h('dd', {}, r.config?.devid ?? '—')),
    h('div', {}, h('dt', {}, 'Certificate'), h('dd', {}, state.playground ? 'the playground’s' : own ? (r.tls ? 'imported' : 'yours, to import') : r.tls ? 'installed' : 'not yet: later, from Settings')),
    h('div.wide', {}, h('dt', {}, 'Instance ID'), h('dd', {}, r.instanceid ?? '—')));
  const words = h('div.words', { 'aria-label': 'The 24 words' }, String(r.words).trim().split(/\s+/).map((w) => h('span', {}, w)));
  let n = 0;
  const part = (title, ...body) => h('div.part', {}, h('span.part-n', {}, `${++n} · ${title}`), body);
  return h('div.card.lifted', {},
    head(session, 'personalised'),
    h('div.card-body', {},
      h('div.stack-s', {},
        h('p.eyebrow', {}, 'Personalisation'),
        h('h1', {}, 'The module is yours.'),
        h('p.soft', { style: 'font-size: 15.5px;' }, 'Put the 24 words on paper before you go on. Nobody else has them: not this browser after you leave, not Encedo.')),
      view.error ? h('p.error', { role: 'alert' }, view.error) : null,
      facts,
      part('Master passphrase', h('div.field-head', {}, h('span'), copyControl(r.words)), words),
      part('Proof of Personalisation',
        h('p.soft', {}, 'One A4 page: the words, what was set and the ids the module answers with. Print it and keep it with your papers.'),
        h('div.row', {},
          h('button.button', { type: 'button', onclick: () => view.print() }, 'Print it'),
          h('button.button.plain', { type: 'button', onclick: () => view.download() }, 'Download the PDF'),
          view.printed ? h('span.mono.muted', { style: 'font-size: 12px;' }, 'on its way to paper') : null)),
      own ? certificatePart(session, view, part) : null,
      h('div.row', { style: 'border-top: 1px solid var(--rule); padding-top: 18px;' },
        h('button.button.go', { type: 'button', disabled: !view.printed || view.busy === 'finish' || null, onclick: () => view.finish() },
          view.busy === 'finish' ? 'One moment…' : r.rebootRequired ? `Reboot and open ${r.hostname}` : 'Continue to sign-in'),
        view.printed ? null : h('span.soft', { style: 'font-size: 14px;' }, `Print or download the proof first${own ? '; the certificate can wait for Settings' : ''}.`))));
}

/** A domain of the owner's own: the request to have signed, and the certificate to import before the restart. */
function certificatePart(session, view, part) {
  const r = session.state.setup.result;
  const fields = session.state.setup.fields;
  const record = session.state.model === 'epa' ? `${r.hostname}  CNAME  ${session.currentName()}` : `${r.hostname}  A  ${String(fields.ip ?? '').split('/')[0]}`;
  if (view.crt.done || r.tls) {
    return part(`Certificate for ${r.hostname}`, h('p.say.ok', {}, 'Imported. After the restart the module answers with it.'));
  }
  const text = h('textarea.crt-paste', { placeholder: '-----BEGIN CERTIFICATE-----', spellcheck: 'false', oninput: (e) => { view.crt.text = e.target.value; } }, view.crt.text);
  const file = h('input', { type: 'file', accept: '.pem,.crt,.cer,.der', hidden: true, onchange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) view.importCrt(f); } });
  return part(`Certificate for ${r.hostname}`,
    h('p.soft.measure', {}, 'In your DNS: ', h('span.mono', {}, record), '. The module made a key for the name and a request for its certificate. Have it signed by your certificate authority and import the result here, before the restart. It can wait: Settings takes it too.'),
    h('div.row', {},
      h('button.button.small', { type: 'button', onclick: () => view.downloadCsr() }, 'Download the request (CSR)'),
      copyControl(() => view.csrPem())),
    h('div.field', {},
      h('label', {}, 'Signed certificate ', h('span.muted', { style: 'font-weight: 400; font-size: 12.5px;' }, 'PEM or DER, chain allowed')),
      text, file,
      view.crt.error ? h('p.error', { role: 'alert' }, view.crt.error) : null,
      h('div.row', {},
        h('button.button.small.plain', { type: 'button', onclick: () => file.click() }, 'Choose a file…'),
        h('button.button.small', { type: 'button', disabled: view.busy === 'crt' || null, onclick: () => view.importCrt(view.crt.text) }, view.busy === 'crt' ? 'Importing…' : 'Import the certificate'))));
}

// -- failed -----------------------------------------------------------------------------

function failed(session, view) {
  const setup = session.state.setup;
  const rolled = !setup.result?.token;
  return h('div.card.lifted', {},
    head(session, 'not personalised'),
    h('div.card-body', {},
      h('div.stack-s', {},
        h('p.eyebrow', {}, 'Personalisation'),
        h('h1', {}, 'That did not go through.'),
        h('p.soft', { style: 'font-size: 15.5px;' }, describeError(setup.error)),
        h('p.soft', {}, rolled
          ? 'Nothing was written to the module. Try again, or check the module and the network first.'
          : 'The module was partly set up. Starting again wipes it back to how it came out of the box, then shows the form once more.')),
      h('div.row', {},
        h('button.button', { type: 'button', disabled: view.busy === 'rollback' || null, onclick: () => view.retry() }, view.busy === 'rollback' ? 'Wiping…' : 'Start again'))));
}
