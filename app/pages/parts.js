// What the personalisation and Settings share: the (?) texts, the folded
// sections, the drives editor and the web origins as chips.

import { h, svg, toggle, helpButton } from '../ui.js';
import { ORIGIN_MAX } from '../session.js';

export const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="1.5"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3"></path></svg>';

/** What a (?) opens: a name, a few sentences, whether it can change later, the field it sets. */
export const HELP = {
  password: ['Password', 'It makes the everyday key here, in this browser. The module sees a signed challenge, never the password. Someone who records a sign-in can try passwords against it offline, so it has to be long: three uncommon words, or twelve characters with capitals, a digit and a symbol. A password off a breach list is refused, however it is dressed up.', 'later', 'cfg.userkey'],
  email: ['E-mail', 'Kept on the module. With the backend it confirms a name under ence.do and lets Encedo reach you about this module.', 'later', 'cfg.email'],
  name: ['Name', 'The module answers to this name over https. Under ence.do, api.encedo.com does the rest: it points the name at the module (a PPA’s USB address, an EPA’s technical name under cloud.ence.do) and issues the certificate. Names on the broker’s list are ready; a name of your own is checked for being free first.', 'later', 'cfg.hostname · gen_csr · broker domain/register'],
  domain: ['A domain outside ence.do', 'For those who run their own DNS and certificate authority. You add one record to your DNS; the module makes a key and a certificate request (CSR), you have it signed and import the certificate. Until then the module answers with a certificate browsers do not trust.', 'later', 'cfg.hostname · gen_csr · system/config tls.crt'],
  ip: ['Address on the USB network', 'The module’s own address. With a name of your own, change it when it collides with one of your networks; a prefix length may follow, as in 10.7.0.1/24.', 'later', 'cfg.ip'],
  trusted_ts: ['Time from Encedo', 'The module has no clock after a power-up. With this on, it takes the time from api.encedo.com at check-in.', 'later', 'cfg.trusted_ts'],
  trusted_backend: ['Remote management', 'Lets the backend carry instructions to this module, such as reporting it stolen or a remote wipe. Nothing goes through unless you ask for it.', 'later', 'cfg.trusted_backend'],
  allow_bridge: ['Bridge mode', 'The module answers at the same name under go.ence.do as well, through Encedo’s bridge, from anywhere, not only over USB. Off, it refuses a request to that name.', 'later', 'cfg.allow_bridge'],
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
  dnsd: ['DNS on the USB network', 'The module answers DNS for its own name on the USB network, so a browser finds it with no internet and no entry in the hosts file.', 'later', 'cfg.dnsd'],
  cc: ['Self-tests', 'While it works, the module runs its self-tests again: the algorithms against known answers, the random number generator, the temperature and the key storage. A test that fails stops the module. With all four on it is in CC mode, the Common Criteria configuration; a test off keeps a module running where that test would have stopped it.', 'once', 'cfg.cc_mode'],
  cc_kat: ['Known-answer tests', 'Every algorithm is run against fixed vectors; a wrong answer stops the module.', 'once', 'cfg.cc_mode · bit 1'],
  cc_trng: ['Random number generator', 'The entropy and health of the hardware generator every key is drawn from.', 'once', 'cfg.cc_mode · bit 2'],
  cc_temp: ['Temperature', 'Out of the range the chip is specified for, the module stops.', 'once', 'cfg.cc_mode · bit 4'],
  cc_repo: ['Key storage integrity', 'Every record of the keychain is checked at power-up and in a health check.', 'once', 'cfg.cc_mode · bit 8'],
  hsts: ['HSTS', 'Over https the module tells the browser to refuse plain http to it for 180 days. Off only while something has to reach it over plain http.', 'later', 'cfg.http_option_hsts'],
  dosprot: ['DoS guard', 'A client gets this long to send the whole header of its request; one that is slower is cut off. It keeps a slow or idle connection from holding the module. A slow network may need more time.', 'later', 'cfg.http_option_dosprot_mode'],
  kdf: ['Derivation cost', 'How many rounds of PBKDF2-SHA256 turn the password into the key, salted with the module’s identity. More rounds make each guess dearer for someone with a recorded sign-in, and every sign-in as much slower.', 'later', 'cfg.ctx'],
};

/** The four runtime self-tests: bit set in cc_mode = that test off (0 = CC mode). */
export const CC_TESTS = [['cc_kat', 1], ['cc_trng', 2], ['cc_temp', 4], ['cc_repo', 8]];
export const ccSummary = (mode) => {
  const off = CC_TESTS.filter(([, bit]) => mode & bit).length;
  return off === 0 ? 'all on · CC mode' : off === CC_TESTS.length ? 'all off' : `${off} off · not CC mode`;
};

const helpBody = ([name, text, when, api]) => [
  h('h3', {}, name), h('p.soft', {}, text),
  h('div.row', {}, h(`span.tag${when === 'once' ? '.once' : ''}`, {}, when === 'once' ? 'set once' : 'change later in Settings')),
  h('span.mono.muted', { style: 'font-size: 11.5px;' }, api)];
export const q = (key) => helpButton(() => helpBody(HELP[key]), `What is “${HELP[key][0]}”?`);
export const labelled = (text, key) => h('span.label-q', {}, text, q(key));

/** "all on", "Raw ECDH off", ... — what a folded section holds, in its summary. */
export const onSum = (pairs) => {
  const off = pairs.filter(([, on]) => !on).map(([name]) => name);
  return off.length === 0 ? 'all on' : off.length === pairs.length ? 'all off' : `${off.join(', ')} off`;
};

/** A folded section that remembers, in `open`, whether it was open across repaints. */
export function fold(open, key, title, tag, sum, inside, { className = '' } = {}) {
  return h(`details.advanced${className}`, { open: open[key] || null, 'data-sec': key, ontoggle: (e) => { open[key] = e.target.open; } },
    h('summary', {}, h('span.row', { style: 'gap: 8px;' }, title, tag), sum), h('div.advanced-in', {}, inside));
}
export const laterTag = () => h('span.tag', {}, 'change later');
export const onceTag = () => h('span.tag.once', {}, 'set once');

/**
 * What bridge mode gives, under its switch. The firmware puts the second name in a CSR
 * only when one is made: at personalisation, yes; turned on later, with the next one.
 */
export const bridgeNote = (name, { later = false } = {}) => h('p.say', {}, 'Bridge mode: also reachable as ', h('span.mono', {}, name), ', through Encedo’s bridge, from anywhere. ',
  later ? 'The next certificate the module asks for carries both names.' : 'The module puts both names in its certificate.');

/** A switch with its name and (?), from HELP. */
export const switchRow = (key, on, onchange, { disabled = false, name = HELP[key][0] } = {}) =>
  h('div.switch-row', {}, h('span.name', {}, name), q(key), toggle(on, { label: disabled ? `${name}, set once` : name, disabled, onchange }));

/**
 * The split of the card as a bar: rust is what the computer sees, green what
 * stays sealed. `f` is { disk0Gb, show, rw, xts } and is changed in place.
 */
export function drivesEditor(f, total, { onchange = null } = {}) {
  const reg = h('div.reg'), sec = h('div.sec');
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
    range.setAttribute('aria-valuetext', `${gb} GB regular, ${total - gb} GB secure`);
    for (const p of presets) p.setAttribute('aria-pressed', String(Number(p.dataset.gb) === gb));
    onchange?.();
  };
  range.addEventListener('input', () => set(Number(range.value)));
  const rw = toggle(f.rw && f.show, { label: 'Regular disk writable', disabled: !f.show, onchange: (v) => { f.rw = v; onchange?.(); } });
  const show = toggle(f.show, { label: 'Show the regular disk', onchange: (v) => { f.show = v; if (!v) { f.rw = false; rw.setAttribute('aria-checked', 'false'); } rw.disabled = !v; onchange?.(); } });
  const cipher = h('span.seg', {}, [['CTR', false], ['XTS', true]].map(([t, x]) =>
    h('button', { type: 'button', 'aria-pressed': String(f.xts === x), onclick: (e) => { f.xts = x; for (const b of e.target.parentElement.children) b.setAttribute('aria-pressed', String(b === e.target)); set(f.disk0Gb); } }, t)));
  set(f.disk0Gb);
  return [
    h('div.split', {},
      h('span.field-label', {}, labelled(`Split of the ${total} GB card`, 'split')),
      h('div.split-bar', { 'aria-hidden': 'true' }, reg, sec),
      range,
      h('div.split-ticks', {}, h('span', {}, '1 GB'), h('span', {}, `${total - 1} GB`)),
      h('div.row', { style: 'gap: 6px;' }, presets)),
    h('div.switch-group', {},
      h('div.switch-row', {}, h('span.name', {}, 'Show the regular disk when plugged in'), q('show'), show),
      h('div.switch-row', {}, h('span.name', {}, 'Regular disk writable'), q('rw'), rw),
      h('div.switch-row', {}, h('span.name', {}, 'Secure drive cipher'), q('xts'), cipher))];
}
export const drivesSummary = (f, total) => `${f.disk0Gb} / ${total - f.disk0Gb} GB · ${f.xts ? 'XTS' : 'CTR'}`;

/**
 * The CORS list as chips. `fixed()` are the hosts the list has to carry in
 * front (this page, the module's name) and cannot be removed; `list` is what
 * the owner keeps, changed through `add(raw)` (an error text or null) and
 * `remove(i)`; `text()` is the whole list as the module will store it.
 */
export function originEditor({ fixed, list, add, remove, text, onchange = null, id = null, hold = {} }) {
  const chips = h('div.chips', {});
  const count = h('span.count');
  const err = h('span.say.bad', { 'aria-live': 'polite' });
  const draw = () => {
    chips.replaceChildren(
      ...fixed().map((o) => h('span.chip.fixed', { title: 'Added because the list would shut it out: the Manager there could not reach the module' }, o, svg(LOCK))),
      ...list.map((o, i) => h('span.chip', {}, o, h('button', { type: 'button', 'aria-label': `Remove ${o}`, onclick: () => { remove(i); draw(); } }, '×'))));
    const n = text().length;
    count.textContent = `${n} / ${ORIGIN_MAX}`;
    count.classList.toggle('over', n > ORIGIN_MAX);
    onchange?.();
  };
  // `hold.adding` keeps what is typed but not added yet, and `id` the focus, across a repaint
  const input = h('input', { id, type: 'text', placeholder: 'app.example.com or *.example.com', spellcheck: 'false', autocapitalize: 'off', 'aria-label': 'Add a web origin', value: hold.adding ?? '' });
  const doAdd = () => { const problem = add(input.value); err.textContent = problem ?? ''; if (!problem) { input.value = ''; hold.adding = ''; draw(); } input.focus(); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
  input.addEventListener('input', () => { err.textContent = ''; hold.adding = input.value; });
  draw();
  return [
    chips,
    h('div.origin-add', {}, input, h('button.button.small.plain', { type: 'button', onclick: doAdd }, 'Add')),
    h('div.row', { style: 'justify-content: space-between;' }, err, count)];
}
