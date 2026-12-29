// Small DOM helpers: element construction and the shared marks and icons.

import { assessPassword, ENFORCE_MIN } from './passmeter.js';
import { checkOrigin, ORIGIN_MAX } from './session.js';

/** h('div.card', { onclick }, child, 'text', ...) — class shorthand in the tag. */
export function h(tag, attrs = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (attrs && typeof attrs === 'object' && !(attrs instanceof Node) && !Array.isArray(attrs)) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  } else {
    children.unshift(attrs);
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function svg(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstChild;
}

export const mark = (size = 36) => svg(
  `<svg viewBox="0 0 64 64" width="${size}" height="${size}" role="img" aria-label="Encedo HEM">
    <rect width="64" height="64" rx="13" fill="#0F5F4B"></rect>
    <rect x="16" y="16" width="32" height="32" rx="7" fill="none" stroke="#AFD2C5" stroke-width="4"></rect>
    <circle cx="32" cy="32" r="6" fill="#F2F8F5"></circle></svg>`);

export const ICONS = {
  overview: '<svg viewBox="0 0 20 20"><rect x="3" y="3" width="14" height="14" rx="2.5"></rect><circle cx="10" cy="10" r="2.2"></circle></svg>',
  keychain: '<svg viewBox="0 0 20 20"><circle cx="7" cy="12" r="3.5"></circle><path d="M9.8 9.8 17 2.6M14 5.6l2 2M11.6 8l1.6 1.6"></path></svg>',
  drive: '<svg viewBox="0 0 20 20"><rect x="3" y="6" width="14" height="9" rx="1.5"></rect><path d="M6 10.5h5"></path><circle cx="14" cy="10.5" r=".9"></circle></svg>',
  phones: '<svg viewBox="0 0 20 20"><rect x="6" y="2" width="8" height="16" rx="1.6"></rect><path d="M9 15.2h2"></path></svg>',
  log: '<svg viewBox="0 0 20 20"><path d="M4 5h12M4 10h12M4 15h7"></path></svg>',
  hardware: '<svg viewBox="0 0 20 20"><rect x="6" y="6" width="8" height="8" rx="1"></rect><path d="M8 3v3M12 3v3M8 14v3M12 14v3M3 8h3M3 12h3M14 8h3M14 12h3"></path></svg>',
  software: '<svg viewBox="0 0 20 20"><path d="M10 3v10M6 9l4 4 4-4M4 17h12"></path></svg>',
  settings: '<svg viewBox="0 0 20 20"><path d="M3 6h14M3 14h14"></path><circle cx="8" cy="6" r="2" fill="var(--ground)"></circle><circle cx="13" cy="14" r="2" fill="var(--ground)"></circle></svg>',
  copy: '<svg viewBox="0 0 20 20"><rect x="7" y="7" width="10" height="10" rx="2"></rect><path d="M13 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"></path></svg>',
  tick: '<svg viewBox="0 0 20 20"><path d="m4 10.5 4 4 8-9"></path></svg>',
};

export const icon = (name) => svg(ICONS[name]);

export function pill(kind, text) {
  return h(`span.pill${kind ? '.' + kind : ''}`, {}, h('i'), text);
}

/**
 * DEV-532: the band every screen carries while a sign-in may go over plain
 * http (a service visit, ?service=1, or a mock on this machine). Rust, because
 * everything exchanged here is handed to the network as it is.
 */
/**
 * The module in a card head or the masthead: fwv and hwv as the module gives them,
 * "Encedo nGINE FW v1.3.1 · PPA rev 2.2". A playground module's hwv carries an
 * instance id (`EPA rev 1.0 @d7df…`) that means nothing there, so it is left off.
 */
export function moduleLabel(state) {
  const v = state.version ?? {};
  const hw = String(v.hwv ?? '').replace(state.playground ? /\s*@\S+$/ : /$^/, '');
  return [v.fwv || null, hw || null].filter(Boolean).join(' · ');
}

export function plainHttpBanner(state) {
  if (!state.plainHttp) return null;
  return h('div.service-band', { role: 'status' },
    h('b', {}, 'Service mode · plain http'),
    h('span', {}, 'Nothing between this browser and the module is encrypted: the tokens and every answer can be read on the way, and a sign-in can be used to guess the password offline. Use it to repair the module’s TLS, then come back over https.'));
}

/** On a phone the eyebrow and the lede go (the section is lit in the nav); `keep` keeps a lede that says what to do. */
export function pageHead(eyebrow, title, lede, { keep = false } = {}) {
  return h('div.page-head', {}, h('p.eyebrow', {}, eyebrow), h('h1', {}, title), lede ? h(keep ? 'p.keep' : 'p', {}, lede) : null);
}

let ids = 0;

/**
 * A labelled control: field('Label', input, 'hint'). Labels the control by id.
 * `copy` puts a copy control in the label row — for a field whose value is data
 * someone will want to take somewhere else, rather than something they typed.
 */
export function field(label, control, hint = null, { copy = false, counter = null } = {}) {
  // A control wrapped in something of its own (a password with its eye) is labelled by the input inside.
  const target = control.matches?.('input, select, textarea') ? control : control.querySelector?.('input, select, textarea') ?? control;
  if (!target.id) target.id = `f${++ids}`;
  const head = copy
    ? h('div.field-head', {}, h('label', { for: target.id }, label), copyControl(() => target.value))
    : h('label', { for: target.id }, label);

  // A counter says how much of the field is spent, in the unit the device uses,
  // and turns rust the moment what is typed no longer fits.
  let count = null;
  if (counter) {
    count = h('span.count');
    const refresh = () => {
      const { text, over } = counter(target.value);
      count.textContent = text;
      count.classList.toggle('over', Boolean(over));
    };
    target.addEventListener('input', refresh);
    refresh();
  }
  const foot = hint || count ? h('div.field-foot', {}, hint ? h('span.hint', {}, hint) : h('span'), count) : null;
  return h('div.field', {}, head, control, foot);
}

/**
 * A control that copies and then says it did. The text is read when the button
 * is pressed, not when it is built, so an edited field copies what it now says.
 * A browser that refuses the clipboard says so instead of failing silently.
 */
export function copyControl(text, { className = 'copy', label = 'Copy', done = 'Copied' } = {}) {
  const read = typeof text === 'function' ? text : () => text;
  const button = h(`button.${className}`, { type: 'button' }, icon('copy'), h('span', {}, label));
  button.addEventListener('click', async () => {
    let ok = true;
    try { await navigator.clipboard.writeText(read()); } catch { ok = false; }
    render(button, icon(ok ? 'tick' : 'copy'), h('span', {}, ok ? done : 'Select it and copy'));
    button.classList.toggle('done', ok);
    setTimeout(() => { render(button, icon('copy'), h('span', {}, label)); button.classList.remove('done'); }, 2000);
  });
  return button;
}

/**
 * A <select>. `options` is a list of values, [value, label] pairs, or
 * ['Group name', [...options]] to make an <optgroup>.
 */
export function select(options, value = null, attrs = {}) {
  const el = h('select', attrs);
  const option = (opt) => {
    const [v, label] = Array.isArray(opt) ? opt : [opt, opt];
    return h('option', { value: v, selected: v === value || null }, label);
  };
  for (const opt of options) {
    if (Array.isArray(opt) && Array.isArray(opt[1])) el.append(h('optgroup', { label: opt[0] }, opt[1].map(option)));
    else el.append(option(opt));
  }
  return el;
}

export function statusGrid(items, { cols = 3 } = {}) {
  return h(cols === 2 ? 'dl.status-grid.cols-2' : 'dl.status-grid', {}, items.map(([dt, dd, cls]) =>
    h('div', {}, h('dt', {}, dt), h(`dd${cls ? '.' + cls : ''}`, {}, dd))));
}

/** Column widths for a table.fixed, as percentages or lengths. */
export const colgroup = (widths) => h('colgroup', {}, widths.map((w) => h('col', { style: `width: ${w};` })));

/**
 * Replace the children of `el`. A field being typed into keeps the caret: the
 * status poll repaints every 15 s, and a field with an id is found again by it.
 */
export function render(el, ...children) {
  queueMicrotask(placeHelp);   // a bubble whose (?) was painted over goes with it
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const typing = active?.id && el.contains(active) && /^(INPUT|TEXTAREA)$/.test(active.tagName)
    ? { id: active.id, start: active.selectionStart, end: active.selectionEnd } : null;
  el.replaceChildren();
  append(el, children);
  if (typing) {
    const again = document.getElementById(typing.id);
    if (again && /^(INPUT|TEXTAREA)$/.test(again.tagName)) {
      again.focus({ preventScroll: true });
      try { if (typing.start != null) again.setSelectionRange(typing.start, typing.end); } catch { /* not a text field */ }
    }
  }
  return el;
}

// -- controls the personalisation and Settings share ------------------------------------

/** An on/off switch. It flips itself and tells `onchange`; nothing repaints under it. */
export function toggle(on, { label, onchange = null, disabled = false } = {}) {
  const b = h('button.switch', { type: 'button', role: 'switch', 'aria-checked': String(Boolean(on)), 'aria-label': label, disabled: disabled || null });
  b.addEventListener('click', () => {
    const next = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', String(next));
    onchange?.(next, b);
  });
  return b;
}

/**
 * The (?) next to a name: what it means opens in a bubble under it, and goes
 * away with a click anywhere else, Escape, or the page repainting under it.
 * One bubble at a time; `content` is what goes in it (nodes, or a function).
 */
let bubble = null, anchor = null;
function closeHelp() {
  bubble?.remove();
  anchor?.setAttribute('aria-expanded', 'false');
  bubble = anchor = null;
}
function placeHelp() {
  if (!bubble || !anchor) return;
  if (!anchor.isConnected) { closeHelp(); return; }
  const r = anchor.getBoundingClientRect(), w = bubble.offsetWidth, vw = document.documentElement.clientWidth;
  const left = Math.max(16, Math.min(r.left - 14, vw - w - 16));
  bubble.style.left = `${left + scrollX}px`;
  bubble.style.top = `${r.bottom + scrollY + 10}px`;
  bubble.style.setProperty('--arrow', `${r.left + r.width / 2 - left - 5}px`);
}
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => { if (bubble && !e.target.closest('.help-bubble, .help-q')) closeHelp(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeHelp(); });
  addEventListener('resize', placeHelp);
}
export function helpButton(content, label = 'What is this?') {
  const b = h('button.help-q', { type: 'button', 'aria-label': label, 'aria-expanded': 'false' }, '?');
  b.addEventListener('click', () => {
    if (anchor === b) { closeHelp(); return; }
    closeHelp();
    anchor = b;
    b.setAttribute('aria-expanded', 'true');
    bubble = h('div.help-bubble', { role: 'dialog', 'aria-label': label }, typeof content === 'function' ? content() : content);
    document.body.append(bubble);
    placeHelp();
  });
  return b;
}

const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a10 10 0 0 0 5.4-1.6"></path><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"></path></svg>';

/**
 * A password field with an eye. The eye shows or hides every password of the
 * same form at once, so the two copies of a new one can be compared by sight.
 */
// Which password fields (by id) were shown with the eye: a repaint draws them shown again.
const SHOWN = new Set();
const showPw = (box, show) => {
  const input = box.querySelector('input'), e = box.querySelector('.eye');
  input.type = show ? 'text' : 'password';
  if (input.id) { if (show) SHOWN.add(input.id); else SHOWN.delete(input.id); }
  e.setAttribute('aria-pressed', String(show));
  e.setAttribute('aria-label', show ? 'Hide the password' : 'Show the password');
  e.replaceChildren(svg(show ? EYE_OFF : EYE));
};

/**
 * The account a password manager saves the password under: the module's name, hidden. Without
 * it a browser takes the text field before the password - "Your name" - for the account.
 */
export function accountField(name) {
  return h('input', { type: 'text', name: 'username', autocomplete: 'username', value: name, hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
}

export function passwordInput(attrs = {}) {
  const input = h('input', { type: 'password', spellcheck: 'false', autocapitalize: 'off', 'data-pw': '', ...attrs });
  const eye = h('button.eye', { type: 'button', 'aria-label': 'Show the password', 'aria-pressed': 'false' }, svg(EYE));
  eye.addEventListener('click', () => {
    const show = eye.getAttribute('aria-pressed') !== 'true';
    const scope = eye.closest('form') ?? eye.parentElement;
    for (const other of scope.querySelectorAll('.pw')) showPw(other, show);
  });
  const box = h('div.pw', {}, input, eye);
  if (input.id && SHOWN.has(input.id)) showPw(box, true);
  return box;
}

const STRENGTH = ['Too weak.', 'Weak.', 'Good.', 'Strong.'];
export const PASSWORD_HINT = 'Three uncommon words, or 12 characters with capitals, a digit and a symbol.';
const ADVICE = {
  common: 'One of the passwords people try first.',
  short: 'At least 12 characters.',
  'few-words': 'Three uncommon words, or capitals, digits and a symbol with more than one word and a year.',
  patterns: 'Repeats and keyboard runs count for little.',
  'one-class': 'Make it longer, or mix in capitals, digits or symbols.',
  ok: '',
};
export const passwordAccepted = (pw) => assessPassword(pw).score >= ENFORCE_MIN;

/** Four bars and a line under a new password, kept up to date as it is typed. */
export function strengthMeter(input, { onchange = null } = {}) {
  const bars = h('div.meter', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'));
  const say = h('span.say', { 'aria-live': 'polite' });
  const refresh = () => {
    const pw = input.value;
    if (!pw) { bars.dataset.level = ''; say.textContent = PASSWORD_HINT; say.className = 'say'; }
    else {
      const { score, advice } = assessPassword(pw);
      bars.dataset.level = String(score);
      say.textContent = `${STRENGTH[score]} ${ADVICE[advice] ?? ''}`.trim();
      say.className = `say ${score >= ENFORCE_MIN ? 'ok' : score === 0 ? 'bad' : ''}`;
    }
    onchange?.();
  };
  input.addEventListener('input', refresh);
  refresh();
  return h('div.strength', {}, bars, say);
}

/** Under the second copy of a new password: the same or not. */
export function sameAs(first, second, { onchange = null } = {}) {
  const say = h('span.say', { 'aria-live': 'polite' });
  const refresh = () => {
    const ok = first.value === second.value;
    say.textContent = second.value ? (ok ? 'The same.' : 'Not the same as above.') : '';
    say.className = `say ${second.value ? (ok ? 'ok' : 'bad') : ''}`;
    onchange?.();
  };
  first.addEventListener('input', refresh);
  second.addEventListener('input', refresh);
  refresh();
  return say;
}

/**
 * The CORS list as one line of text, with what the module keeps (127
 * characters) counted and the format checked while it is typed. `mustAllow`
 * are the hosts that have to stay on it: the page this Manager runs on and
 * the module's own name; a list without them would shut this Manager out.
 * The input carries `originOk()` for the form to ask before it sends.
 */
export function originField(label, value, { mustAllow = [], hint = null, oninput = null } = {}) {
  const input = h('input.mono', { type: 'text', value, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off' });
  const problem = h('span.say.bad', { 'aria-live': 'polite' });
  const check = () => checkOrigin(input.value, { mustAllow: typeof mustAllow === 'function' ? mustAllow() : mustAllow });
  const refresh = () => {
    const c = check();
    problem.textContent = c.empty ? 'An empty list lets no page in.'
      : c.bad.length ? `${c.bad.map((e) => `“${e}”`).join(', ')}: not a host, host:port or *.domain.`
        : c.missing.length ? `${c.missing.join(', ')} would be shut out, and the Manager there with it.`
          : '';
    input.setAttribute('aria-invalid', String(!c.ok));
    oninput?.(input.value, c);
  };
  input.addEventListener('input', refresh);
  input.originOk = () => check().ok;
  const f = field(label, input, hint, { counter: (v) => { const n = v.trim().length; return { text: `${n} / ${ORIGIN_MAX}`, over: n > ORIGIN_MAX }; } });
  f.append(problem);
  refresh();
  return f;
}
