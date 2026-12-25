// Keychain: what the module holds, and the two ways something gets into it.

import { h, pageHead, field, select, statusGrid, render, copyControl, colgroup } from '../ui.js';
import { pageOf, pagerFoot } from '../table.js';
import {
  formatDate, parseShareCode, describeError, toB64Text,
  LABEL_CHARS, DESCR_BYTES, descrBytesFor, b64ByteLength, textByteLength, isAsciiLabel, keyState, signsOnly,
} from '../session.js';
import { qrSvg } from '../qr.js';

// A key that can both sign and exchange keys has to be told which; every other type has
// one use and the module works it out. Order follows what a key is *for*.
const NIST = ['SECP256R1', 'SECP384R1', 'SECP521R1', 'SECP256K1'];
const SIGN = ['ED25519', 'ED448', 'MLDSA44', 'MLDSA65', 'MLDSA87'];
const AGREE = ['CURVE25519', 'CURVE448', 'MLKEM512', 'MLKEM768', 'MLKEM1024'];
const SECRETS = ['AES128', 'AES192', 'AES256', 'SHA2-256', 'SHA2-384', 'SHA2-512', 'SHA3-256', 'SHA3-384', 'SHA3-512'];

const CREATE_TYPES = [
  ['To sign with', SIGN],
  ['For key exchange', AGREE],
  ['Either — you choose below', NIST],
  ['Secrets that only the module uses', SECRETS],
];
const IMPORT_TYPES = [['To verify signatures', SIGN], ['For key exchange', AGREE], ['NIST curves', NIST]];
// What a key may be told to do (API reference 1.3, keymgmt/create `mode`): the words
// say what it is for, the value is what the module is sent. ECDH_RAW and HPKE are for a
// key the module made - an import refuses them (a public key needs neither).
const MODE_TEXT = {
  'ECDH,ExDSA': 'Sign & key exchange',
  ExDSA: 'Sign only',
  ECDH: 'Key exchange only',
  'ECDH_RAW,ExDSA': 'Sign & key exchange, raw secret allowed',
  ECDH_RAW: 'Key exchange, raw secret allowed',
  HPKE: 'HPKE only: opens messages sealed to it',
};
const MODE_HINT = {
  ECDH_RAW: 'The module hands out the raw shared secret of this key even where its policy does not. For key ceremonies only: what is derived from it is only as secret as that.',
  HPKE: 'The private half only opens HPKE messages (RFC 9180). It never gives a shared secret out.',
};
const PRIVATE_ONLY = ['ECDH_RAW', 'ECDH_RAW,ExDSA', 'HPKE'];
const NIST_MODES = ['ECDH,ExDSA', 'ExDSA', 'ECDH', 'ECDH_RAW,ExDSA', 'ECDH_RAW'];
const HPKE_CURVES = ['SECP256R1', 'SECP384R1', 'SECP521R1'];
const opts = (modes, importing) => modes.filter((m) => !(importing && PRIVATE_ONLY.includes(m))).map((m) => [m, MODE_TEXT[m]]);

// A NIST curve signs, exchanges or both, and may release its raw secret or be HPKE only.
// Ed25519 always signs and may exchange as well (as X25519). X25519 / X448 exchange, and
// ML-KEM encapsulates; either may be HPKE only instead. Every other type has one use.
export function usesOf(type, { importing = false } = {}) {
  if (NIST.includes(type)) {
    const modes = HPKE_CURVES.includes(type) ? [...NIST_MODES, 'HPKE'] : NIST_MODES;
    return { opts: opts(modes, importing), hint: 'A NIST curve can sign and exchange keys. The module holds it to what you choose.' };
  }
  if (type === 'ED25519') return { opts: opts(['ExDSA', 'ECDH,ExDSA', 'ECDH_RAW,ExDSA'], importing), hint: 'Ed25519 signs. It can also exchange keys, used as X25519.' };
  if (['CURVE25519', 'CURVE448'].includes(type)) {
    const o = [['', 'Key exchange'], ...opts(['ECDH_RAW', 'HPKE'], importing)];
    return { opts: o, hint: 'Exchanges keys (ECDH).', fixed: o.length === 1 };
  }
  if (type.startsWith('MLKEM')) {
    const o = [['', 'Key encapsulation'], ...opts(['HPKE'], importing)];
    return { opts: o, hint: 'Post-quantum key encapsulation (ML-KEM).', fixed: o.length === 1 };
  }
  const one = SIGN.includes(type) ? 'Sign only' : type.startsWith('AES') ? 'Encrypt inside the module' : 'HMAC inside the module';
  return { opts: [['', one]], hint: 'This type has one use.', fixed: true };
}

/** The field is always there; it can be changed only where the type leaves a choice. */
function usesField(type, { importing = false, onchange = null } = {}) {
  const mode = h('select', { onchange: () => { say(); onchange?.(); } });
  const box = field('What it may do', mode, ' ');
  const hint = box.querySelector('.hint');
  let typeHint = '';
  const say = () => { hint.textContent = MODE_HINT[mode.value.replace(',ExDSA', '')] ?? typeHint; };
  const set = (t, value = null) => {
    const u = usesOf(t, { importing });
    render(mode, ...u.opts.map(([v, text]) => h('option', { value: v }, text)));
    const both = value?.includes('ECDH') && value.includes('ExDSA') ? 'ECDH,ExDSA' : value;   // a share code may say ExDSA,ECDH
    mode.value = u.opts.some(([v]) => v === both) ? both : u.opts[0][0];
    mode.disabled = Boolean(u.fixed);
    typeHint = u.hint;
    say();
  };
  set(type);
  return { box, set, value: () => (mode.disabled ? null : mode.value || null) };
}

// What is left of each field, in the unit the module counts in. A label is
// characters; a description is bytes, and base64 is only how they travel.
const labelCount = (value) => {
  if (!isAsciiLabel(value)) return { text: 'ASCII only, 0x20–0x7F', over: true };
  return { text: `${value.length} / ${LABEL_CHARS}`, over: value.length > LABEL_CHARS };
};
// The description holds 128 bytes, 255 on firmware 1.4 (DEV-548).
let descrMax = DESCR_BYTES;
const b64Count = (value) => {
  const bytes = b64ByteLength(value);
  if (bytes === null) return { text: 'not base64', over: true };
  return { text: `${bytes} / ${descrMax} bytes`, over: bytes > descrMax };
};
const textCount = (value) => {
  const bytes = textByteLength(value);
  return { text: `${bytes} / ${descrMax} bytes`, over: bytes > descrMax };
};

// The key id rides under the label rather than in a column of its own: it is
// what identifies a key everywhere else, and it is too long to truncate twice.
const b64Chars = () => Math.ceil(descrMax / 3) * 4;   // as many base64 characters as the field can fill

const COLUMNS = [
  { id: 'label', label: 'Label' },
  { id: 'type', label: 'Type' },
  { id: 'created', label: 'Created', first: 'desc' },   // a date reads newest-first
  { id: 'where', label: 'Where' },
];
export function renderKeychain(session, view) {
  const keys = session.state.keys;
  descrMax = descrBytesFor(session.state.version?.fwv);

  // Search, sort and paging repaint the table alone, so the caret stays put.
  const listBox = h('div');
  const paintList = () => render(listBox, listCard(session, view, paintList));
  paintList();

  const search = h('input', {
    type: 'search', value: view.q,
    oninput: (e) => { view.q = e.target.value; view.page = 1; paintList(); },
  });

  return [
    pageHead('Keychain', title(keys), 'Private keys are generated in the module and never exported. Apps ask the module to sign or exchange keys; you decide which of them may, and for how long.'),
    view.error ? h('p.error', { role: 'alert' }, view.error) : null,
    view.notice ? h('p.notice', { role: 'status' }, view.notice) : null,
    !keys && view.error ? retryCard(view) : null,
    h('div.between', {},
      h('div', { style: 'width: 360px;' }, field('Search by label or description', search)),
      h('div.row', {},
        h('button.button', { type: 'button', onclick: () => view.showForm('create') }, 'Create key pair'),
        h('button.button.plain', { type: 'button', onclick: () => view.showForm('import') }, 'Import public key'))),
    view.form === 'create' ? createForm(session, view) : null,
    view.form === 'import' ? importForm(view) : null,
    listBox,
  ];
}

function title(keys) {
  if (!keys) return 'Reading the keychain.';
  if (!keys.length) return 'The keychain is empty.';
  const count = keys.length === 1 ? 'One key' : `${keys.length} keys`;
  const open = keys.filter((k) => !k.sealed).length;
  if (!open) return `${count}, every private half sealed inside.`;
  return `${count}; ${open === 1 ? 'one is a public key' : `${open} are public keys`} you imported.`;
}

// -- the list -------------------------------------------------------------------------

function listCard(session, view, paintList) {
  const keys = session.state.keys;
  if (!keys) {
    return h('div.card', {},
      h('div.card-head', {}, h('span', {}, 'Keys in the module'), h('span.v', {}, 'reading')),
      h('div.card-body', {}, h('p.soft', {}, 'Asking the module for the keychain. It answers a page at a time.')));
  }
  const found = sortKeys(filterKeys(keys, view.q), view.sort.by, view.sort.dir);
  const page = pageOf(found, view.page, view.pageSize);
  view.page = page.page;

  return h('div.card', {},
    h('div.card-head', {}, h('span', {}, 'Keys in the module'), h('span.v', {}, `${found.length} of ${keys.length}`)),
    found.length
      ? h('div.table-wrap', {}, h('table.fixed', {},
          colgroup(['36%', '20%', '14%', '16%', '14%']),
          h('thead', {}, headerRow(view, paintList)),
          h('tbody', {}, page.rows.flatMap((k) => [row(session, k, view, paintList), view.open === k.kid ? detailRow(session, k, view) : null]))))
      : h('div.card-body', {}, h('p.soft', {}, keys.length ? `Nothing here matches “${view.q}”.` : 'No keys yet. Create a key pair, or import someone else’s public key.')),
    found.length ? pagerFoot(page, view, paintList) : null);
}

function headerRow(view, paintList) {
  const sort = (col) => {
    view.sort = view.sort.by === col.id
      ? { by: col.id, dir: view.sort.dir === 'asc' ? 'desc' : 'asc' }
      : { by: col.id, dir: col.first ?? 'asc' };
    view.page = 1;
    paintList();
  };
  return h('tr', {}, [
    ...COLUMNS.map((col) => {
      const active = view.sort.by === col.id;
      return h('th.sortable', { 'aria-sort': active ? (view.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none' },
        h('button', { type: 'button', onclick: () => sort(col) }, col.label, h('span.arrow', {}, active ? (view.sort.dir === 'asc' ? '▲' : '▼') : '')));
    }),
    h('th', {}),
  ]);
}

/** Firmware 1.4: what limits a key, as tags under where it is - the state first, a phone's approval after. */
function limitTags(k) {
  const st = keyState(k);
  const tags = [];
  if (st === 'disabled') tags.push(h('span.tag.once', {}, 'disabled'));
  else if (st === 'expired') tags.push(h('span.tag.once', {}, `expired ${formatDate(k.exp)}`));
  else if (st === 'not_yet') tags.push(h('span.tag', {}, `from ${formatDate(k.nbf)}`));
  else if (k.exp !== null) tags.push(h('span.tag', {}, `until ${formatDate(k.exp)}`));
  if (k.approvers) tags.push(h('span.tag', {}, 'phone approval'));
  return tags.flatMap((t) => [h('br'), t]);
}

function row(session, k, view, paintList) {
  const open = view.open === k.kid;
  const uses = k.uses.length ? k.uses.join(', ') : k.symmetric ? 'secret' : '—';
  return h(`tr${open ? '.open' : ''}`, { title: descrTitle(k) },
    h('td', {},
      h('b', { style: 'font-weight: 600;' }, k.label || '(no label)'),
      h('br'),
      h('span.muted.mono.sub', {}, `kid ${k.kid}`)),
    h('td.mono', {}, k.algorithm, h('br'), h('span.muted', { style: 'font-size: 12px;' }, uses)),
    h('td', {}, formatDate(k.created)),
    h(`td.${k.sealed ? 'safe' : 'risk'}`, {}, k.sealed ? 'Sealed' : 'Public only', session.fw14 ? limitTags(k) : null),
    h('td.actions', {},
      h('button.button.small.plain', { type: 'button', onclick: () => { open ? view.closeKey() : view.openKey(k.kid); paintList(); } }, open ? 'Less' : 'More')));
}

/** The description is a byte field, so hovering a key offers it both ways it can be read. */
const descrTitle = (k) => (k.descrB64 ? `description\nbase64  ${k.descrB64}\nhex     ${k.descrHex}` : null);

/**
 * The field as something a search box can match: printable ASCII kept, every
 * other byte a space. Used for matching only — it is never put on the page,
 * because a byte that is not text must not be shown as if it were.
 */
const searchable = (bytes) => (bytes ? [...bytes].map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ' ')).join('') : '');

/** Label, description or key id — whatever the person remembers about a key. */
export function filterKeys(keys, q) {
  const needle = String(q ?? '').trim().toLowerCase();
  if (!needle) return keys;
  return keys.filter((k) => `${k.label} ${searchable(k.description)} ${k.descrB64} ${k.descrHex} ${k.kid} ${k.algorithm}`.toLowerCase().includes(needle));
}

/** Sort by one column; equal rows keep a stable order, by label then key id. */
export function sortKeys(keys, by = 'label', dir = 'asc') {
  const sign = dir === 'desc' ? -1 : 1;
  const of = (k) => ({
    label: k.label.toLowerCase(),
    type: k.algorithm.toLowerCase(),
    kid: k.kid,
    created: k.created ?? 0,
    where: k.sealed ? 'sealed' : 'public',
  })[by] ?? '';
  return [...keys].sort((a, b) => {
    const va = of(a), vb = of(b);
    if (va < vb) return -sign;
    if (va > vb) return sign;
    return a.label.localeCompare(b.label) || a.kid.localeCompare(b.kid);
  });
}

// -- create and import ----------------------------------------------------------------

function createForm(session, view) {
  const label = h('input', { type: 'text', maxlength: LABEL_CHARS, required: true });
  const descr = h('input', { type: 'text', maxlength: descrMax });
  const protection = session.fw14 ? protectionBlock(session) : null;
  const uses = usesField('CURVE25519', { onchange: () => protection?.fit(type.value, uses.value()) });
  const type = select(CREATE_TYPES, 'CURVE25519', { onchange: () => { uses.set(type.value); protection?.fit(type.value, uses.value()); } });
  protection?.fit(type.value, uses.value());

  const submit = (e) => {
    e.preventDefault();
    const problem = protection?.problem();
    if (problem) { view.error = problem; view.notice = null; render(say, h('p.error', { role: 'alert' }, problem)); return; }
    view.create({ label: label.value.trim(), type: type.value, mode: uses.value(), descr: toB64Text(descr.value.trim()), ...(protection?.value() ?? {}) });
  };
  const say = h('div');
  // Label and description take the room, type and use what is left (owner, 2026-12-25)
  return formCard(view, 'Create key pair', 'Generated inside the module',
    'The module makes the pair and keeps the private half. Nothing you do here, and nothing an app does later, can get that half out.',
    [field('Label', label, null, { counter: labelCount }), field('Type', type),
     field('Description', descr, 'Stored as bytes: what you type is encoded as UTF-8.', { counter: textCount }), uses.box,
     protection ? h('div', { style: 'grid-column: 1 / -1;' }, protection.box, say) : null],
    view.busy === 'create' ? 'Generating…' : 'Create key pair', submit, { wide: true });
}

/**
 * Firmware 1.4: what a new key is held to for good (DEV-489 / DEV-548) - a
 * phone's approval for each signature, the days it may be used, a description
 * nobody can change. Approval is offered only for a key that just signs; with
 * one phone it needs a tick, since the list can never change (owner, 2026-12-25).
 */
function protectionBlock(session) {
  const phones = session.pairedPhones().filter((p) => p.kid);
  const picked = new Set(phones.map((p) => p.kid));
  const approval = h('input', { type: 'checkbox', onchange: () => paint() });
  const lone = h('input', { type: 'checkbox' });
  const ro = h('input', { type: 'checkbox' });
  const from = h('input', { type: 'date' });
  const until = h('input', { type: 'date' });
  const list = h('div.stack-s', { style: 'margin-left: 32px;' });
  const approvalRow = h('label.choice-row', {}, approval, h('span', {}, 'Signing needs a phone’s approval',
    h('small', {}, phones.length
      ? 'The password alone will not sign. Each signature is approved on one of the phones below, for one document.'
      : 'Pair a phone first: the key signs only with the approval of one on its list.')));
  const roRow = h('label.choice-row', {}, ro, h('span', {}, 'Description cannot be changed', h('small')));
  let fits = false;

  function paint() {
    approvalRow.hidden = !fits;
    approval.disabled = !phones.length || null;
    const on = fits && approval.checked;
    render(list, ...(on ? [
      ...phones.map((p) => h('label.choice-row', {},
        h('input', { type: 'checkbox', checked: picked.has(p.kid) || null, onchange: (e) => { if (e.target.checked) picked.add(p.kid); else picked.delete(p.kid); paint(); } }),
        h('span', {}, p.label || 'a phone', h('small', {}, [p.created ? `paired ${formatDate(p.created)}` : null, p.atBroker === false ? 'the broker does not route to it' : null].filter(Boolean).join(' · '))))),
      picked.size === 1
        ? h('label.choice-row', {}, lone, h('span', {}, 'I understand: one phone only',
            h('small.risk', {}, `If ${phones.find((p) => picked.has(p.kid))?.label || 'it'} is unpaired or lost, this key never signs again. The list cannot be changed.`)))
        : h('p.hint', { style: 'font-size: 13px; color: var(--muted); margin: 0;' }, 'The list cannot be changed later. If none of these phones stays paired, the key never signs again.'),
    ] : []));
    ro.checked = on || ro.checked;
    ro.disabled = on || null;
    roRow.querySelector('small').textContent = on ? 'Always on when signing needs a phone’s approval. The label can still change.' : 'The label can still change.';
  }

  const day = (input, next = 0) => {
    if (!input.value) return null;
    const [y, m, d] = input.value.split('-').map(Number);
    return Math.floor(new Date(y, m - 1, d + next).getTime() / 1000);   // midnight here: until a day = from the next one
  };
  const box = h('div.stack-s', { style: 'margin: 6px 0 4px; padding-top: 18px; border-top: 1px solid var(--rule);' },
    h('h2', {}, 'Protection'),
    h('p.soft.measure', {}, 'Fixed when the key is made. Nothing here can be changed afterwards, by you or by an app.'),
    approvalRow, list,
    h('div.form-grid', {},
      field('Usable from', from, 'Optional. Before this day the key does nothing.'),
      field('Usable until', until, 'Optional. After it the key still verifies and decrypts; it no longer signs or encrypts.')),
    roRow);
  paint();
  return {
    box,
    fit(type, mode) { fits = signsOnly(type, mode); paint(); },
    value() {
      const approvers = fits && approval.checked ? phones.filter((p) => picked.has(p.kid)).map((p) => p.kid) : null;
      return { approvers, nbf: day(from), exp: day(until, 1), descrLocked: ro.checked };
    },
    problem() {
      const v = this.value();
      if (v.approvers && !v.approvers.length) return 'Choose at least one phone to approve its signatures.';
      if (v.approvers?.length === 1 && !lone.checked) return 'One phone only: tick that you understand the key never signs again once it is gone.';
      if (v.nbf !== null && v.exp !== null && v.exp <= v.nbf) return 'The last day comes after the first.';
      if (v.exp !== null && v.exp <= Date.now() / 1000) return 'The last day is in the past.';
      return null;
    },
  };
}

function importForm(view) {
  const label = h('input', { type: 'text', maxlength: LABEL_CHARS, required: true });
  const descr = h('input.mono', { type: 'text', maxlength: b64Chars(), placeholder: 'base64, or leave it empty', spellcheck: 'false' });
  const pubkey = h('textarea', { required: true, placeholder: 'base64 or hex' });
  const uses = usesField('ED25519', { importing: true });
  const type = select(IMPORT_TYPES, 'ED25519', { onchange: () => uses.set(type.value) });

  const code = h('textarea', { placeholder: 'Paste a share code here to fill this form in' });
  const said = h('span.hint');
  const useCode = () => {
    try {
      const filled = parseShareCode(code.value);
      label.value = filled.label;
      descr.value = filled.descrB64;
      pubkey.value = filled.pubkey;
      type.value = filled.type;
      uses.set(type.value, filled.mode);
      said.className = 'hint';
      said.textContent = filled.note ? `From whoever sent it: ${filled.note}` : 'Filled in from the share code.';
    } catch (e) {
      said.className = 'error';
      said.textContent = describeError(e);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    view.import({ label: label.value.trim(), type: type.value, mode: uses.value(), pubkey: pubkey.value, descr: descr.value.trim() });
  };
  return formCard(view, 'Import public key', 'Someone else’s half',
    'An imported key is public: the module can verify signatures with it and exchange keys with it, and anyone who reads the module learns nothing they could not already know.',
    [field('Label', label, null, { counter: labelCount }), field('Type', type),
     field('Description (base64)', descr, 'The field as bytes — a share code fills it in.', { counter: b64Count }), uses.box,
     h('div', { style: 'grid-column: 1 / -1;' }, field('Public key', pubkey, 'Raw bytes for 25519/448, a compressed SEC1 point for the NIST curves.', { copy: true })),
     h('div', { style: 'grid-column: 1 / -1;' }, field('Share code', code, null),
       h('div.row', { style: 'margin-top: 10px;' }, h('button.button.small.plain', { type: 'button', onclick: useCode }, 'Read the share code'), said))],
    view.busy === 'import' ? 'Importing…' : 'Import public key', submit);
}

function formCard(view, head, eyebrow, lede, fields, action, submit, { wide = false } = {}) {
  return h('form.card.lifted', { onsubmit: submit },
    h('div.card-head', {}, h('span', {}, head), h('span.v', {}, eyebrow)),
    h('div.card-body', {},
      h('p.soft.measure', {}, lede),
      h(wide ? 'div.form-grid.wide-first' : 'div.form-grid', {}, fields),
      h('div.row', {},
        h('button.button', { type: 'submit', disabled: view.busy || null }, action),
        h('button.button.plain', { type: 'button', onclick: () => view.closeForm() }, 'Cancel'))));
}

// -- one key, opened under its own row ------------------------------------------------

function detailRow(session, key, view) {
  const detail = view.detail?.kid === key.kid ? view.detail : null;
  return h('tr.detail', {}, h('td', { colspan: String(COLUMNS.length + 1) },
    h('div.detail-body', {},
      h('div.card', {}, statusGrid([
        ['Type', key.algorithm],
        ['May be used to', key.uses.length ? key.uses.join(' and ') : key.symmetric ? 'work inside the module' : '—'],
        ['Where', key.sealed ? 'Sealed in the module' : 'Public only', key.sealed ? '' : 'risk'],
        ['Key id', key.kid],
        ['Created', formatDate(key.created)],
        ['Last changed', formatDate(key.updated)],
        ...(session.fw14 ? limitCells(session, key) : []),
      ])),
      publicKeyBlock(key, detail),
      renameBlock(key, view),
      key.symmetric ? null : shareBlock(session, key, detail, view),
      session.fw14 && !key.system ? inUseBlock(key, view) : null,
      deleteBlock(key, view))));
}

/** Firmware 1.4: the state, the days and the phones of a key, three more cells of its grid. */
function limitCells(session, key) {
  const st = keyState(key);
  const state = { disabled: ['Disabled', 'risk'], expired: ['Expired', 'risk'], not_yet: ['Not usable yet', ''], in_use: ['In use', 'safe'] }[st];
  const days = key.nbf === null && key.exp === null ? 'Always'
    : `${key.nbf !== null ? formatDate(key.nbf) : 'from the start'} – ${key.exp !== null ? formatDate(key.exp) : 'no end'}`;
  const cells = [['State', state[0], state[1]], ['Usable', days]];
  if (key.approvers) {
    const names = new Map(session.pairedPhones().filter((p) => p.kid).map((p) => [p.kid, p.label || 'a phone']));
    const listed = key.approvers.map((kid) => names.get(kid) ?? 'a phone no longer paired');
    cells.push(['Signs only with approval of', listed.join(', '), key.approvers.some((kid) => names.has(kid)) ? '' : 'risk']);
  }
  return cells;
}

/** Firmware 1.4: disable a key without deleting it, and enable it again (DEV-489). */
function inUseBlock(key, view) {
  const busy = view.busy === 'enable';
  return h('div.stack-s', { style: 'border-top: 1px solid var(--rule); padding-top: 18px;' },
    h('h2', {}, 'In use'),
    h('p.soft.measure', {}, key.enabled
      ? 'A disabled key stays in the module and can be enabled again. Nothing can sign, decrypt or exchange with it meanwhile; it can still be listed, renamed and attested.'
      : 'This key is disabled: the module refuses every use of it. Enable it to use it again.'),
    h('div.row', {}, h('button.button.small.plain', { type: 'button', disabled: busy || null, onclick: () => view.setEnabled(key.kid, !key.enabled) },
      busy ? 'Saving…' : key.enabled ? 'Disable this key' : 'Enable this key')));
}

function publicKeyBlock(key, detail) {
  if (key.symmetric) return h('p.soft', {}, 'A secret key has no public half. It never leaves the module in any form.');
  if (!detail) return h('p.soft', {}, 'Reading the public key from the module…');
  return h('div.stack-s', {},
    h('div.field-head', {}, h('h2', {}, 'Public key'), copyControl(detail.pubkey)),
    h('p.blob', {}, detail.pubkey || '—'));
}

function renameBlock(key, view) {
  const editing = view.editing === key.kid;
  const saving = view.busy === 'rename';
  const label = h('input', { type: 'text', maxlength: LABEL_CHARS, value: key.label, readonly: !editing || null });
  const descr = h('input.mono', { type: 'text', maxlength: b64Chars(), value: key.descrB64, readonly: !editing || key.descrLocked || null, spellcheck: 'false' });
  return h('form.stack-s', { onsubmit: (e) => { e.preventDefault(); if (editing) view.rename(key.kid, label.value.trim(), descr.value); } },
    h('h2', {}, key.descrLocked ? 'Label' : 'Label and description'),
    h('p.soft', {}, key.descrLocked
      ? 'The description was fixed when the key was made; only the label can change.'
      : 'The only parts of a key that can change. The key itself cannot.'),
    h('div.form-grid', {},
      field('Label', label, null, { copy: true, counter: editing ? labelCount : null }),
      field('Description (base64)', descr,
        editing ? 'The field exactly as the module has it, so binary survives an edit.' : null,
        { copy: true, counter: editing && !key.descrLocked ? b64Count : null })),
    h('div.row', {}, editing
      ? [h('button.button.small', { type: 'submit', disabled: saving || null }, saving ? 'Saving…' : 'Save'),
         h('button.button.small.plain', { type: 'button', disabled: saving || null, onclick: () => view.cancelEdit() }, 'Cancel')]
      : h('button.button.small.plain', { type: 'button', onclick: () => view.startEdit(key.kid) }, 'Edit')));
}

function shareBlock(session, key, detail, view) {
  // Kept on the view, so making the code (which repaints) does not empty the fields.
  const note = h('input', { type: 'text', maxlength: 120, placeholder: 'What this key is for', value: view.shareNote ?? '', oninput: (e) => { view.shareNote = e.target.value; } });
  const email = h('input', { type: 'text', inputmode: 'email', spellcheck: 'false', autocapitalize: 'off', placeholder: 'bob@example.com', value: view.shareEmail ?? '', oninput: (e) => { view.shareEmail = e.target.value; } });
  const share = view.share?.kid === key.kid ? view.share : null;
  const online = session.state.online;

  return h('div.stack-s', {},
    h('h2', {}, 'Share the public half'),
    h('p.soft.measure', {}, 'A share code carries this key’s public half, its type and a note — nothing secret. Scan it off the screen with a phone, send it by e-mail through Encedo, or copy it and pass it on yourself.'),
    h('div.form-grid', {}, field('Note', note), field('Send to', email, online ? 'The code goes through api.encedo.com.' : 'The backend is unreachable; the code and the QR still work.')),
    h('div.row', {},
      h('button.button.small.plain', { type: 'button', disabled: !detail || null, onclick: () => view.makeShare(key, detail?.pubkey, note.value) }, share ? 'Make it again' : 'Make a share code'),
      h('button.button.small', { type: 'button', disabled: !online || !detail || view.busy === 'share' || null, onclick: () => view.emailShare(key, detail?.pubkey, note.value, email.value.trim()) }, view.busy === 'share' ? 'Sending…' : 'Send by e-mail')),
    share ? shareResult(share) : null);
}

function shareResult(share) {
  let qr;
  try {
    qr = qrSvg(share.text, { size: 260 });
  } catch (e) {
    qr = h('p.error', {}, `The share code is too long for a QR code (${share.text.length} characters). Copy it instead.`);
  }
  return h('div.share-out', {},
    h('div.stack-s', {},
      h('div.field-head', {}, h('span.name', {}, 'Share code'), copyControl(share.text)),
      h('p.blob', {}, share.text)),
    h('figure.qr', {}, qr, h('figcaption', {}, 'Point a phone at this. It carries the same code.')));
}

function deleteBlock(key, view) {
  const asked = view.confirmDelete === key.kid;
  return h('div.stack-s', { style: 'border-top: 1px solid var(--rule); padding-top: 18px;' },
    h('h2', {}, 'Delete'),
    h('p.soft.measure', {}, key.sealed
      ? 'Deleting takes the private half with it. Anything signed with this key stays verifiable only if someone kept the public half; anything encrypted to it becomes unreadable.'
      : 'Deleting removes this public key from the module. You can import it again from the same bytes.'),
    asked
      ? h('div.row', {},
          h('button.button.small.exposed', { type: 'button', disabled: view.busy === 'delete' || null, onclick: () => view.remove(key.kid) }, view.busy === 'delete' ? 'Deleting…' : 'Delete for good'),
          h('button.button.plain.small', { type: 'button', onclick: () => view.cancelDelete() }, 'Keep it'))
      : h('div.row', {}, h('button.button.small.exposed', { type: 'button', onclick: () => view.askDelete(key.kid) }, 'Delete this key')));
}

/**
 * The keychain could not be read — a refused password, a module that went
 * away. Whatever it was, the way out is to ask again, and there is nothing
 * else on this page until it works.
 */
function retryCard(view) {
  return h('div.card', {},
    h('div.card-body', {},
      h('p.soft.measure', {}, 'The keys could not be read. Nothing has changed on the module.'),
      h('div.row', {}, h('button.button', { type: 'button', onclick: () => view.retry() }, 'Try again'))));
}
