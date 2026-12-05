// The 24 words, typed one at a time against the BIP39 list: the matching words
// under the field, the highlighted one taken with Enter, Tab or Space, a word
// that four letters (or the whole of it) settle taken by itself. What is typed
// lives in `st`, so a repaint of the page draws the same state again; a key
// press redraws only this block, never the page.

import { h } from '../ui.js';
import { BIP39_WORDS, validateMnemonic } from '../session.js';

const SET = new Set(BIP39_WORDS);
const SHOWN = 8;          // suggestions at most; the row has room for them and does not move
export const newWords = () => ({ words: Array(24).fill(null), bad: [], cur: 0, typed: '', hl: 0, masked: false, valid: null });

/** `st` from newWords(); `onReady(ok)` is told when the checksum is known (24 words) or not (fewer). */
export function wordsEntry(st, { disabled = false, onReady = () => {} } = {}) {
  const ticks = h('div.w-ticks', { 'aria-hidden': 'true' });
  const label = h('label', { for: 'master-word' });
  const left = h('span');
  const input = h('input.w-input', { id: 'master-word', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', disabled: disabled || null, value: st.typed });
  const sugg = h('div.w-sugg', { 'aria-live': 'polite' });
  const taken = h('div.w-taken', { 'aria-label': 'The words so far' });
  const verdict = h('p.w-verdict', { role: 'status' });
  const mask = h('button.linkish', { type: 'button', 'aria-pressed': String(st.masked), onclick: () => { st.masked = !st.masked; draw(); } });
  const box = h('div.w-entry.field', {},
    h('div.w-head', {}, label, left), ticks, input, sugg, taken,
    h('div.w-foot', {}, h('span.w-keys', {}, 'Enter, Tab or Space takes the highlighted word · ↓ ↑ move it · Backspace on an empty field goes back'), mask),
    verdict);

  const matches = (v) => (v ? BIP39_WORDS.filter((w) => w.startsWith(v)) : []);
  const nextEmpty = (from) => { for (let i = 0; i < 24; i++) { const j = (from + i) % 24; if (!st.words[j]) return j; } return 24; };

  function drawSugg() {
    const v = st.typed.trim().toLowerCase();
    sugg.replaceChildren();
    if (!v) return;
    const m = matches(v);
    if (!m.length) { sugg.append(h('span.w-none', {}, `No word on the list starts with “${v}”.`)); return; }
    st.hl = Math.min(st.hl, Math.min(SHOWN, m.length) - 1);
    m.slice(0, SHOWN).forEach((w, i) => sugg.append(h(i === st.hl ? 'button.w-s.first' : 'button.w-s', {
      type: 'button', tabindex: '-1', onmousedown: (e) => { e.preventDefault(); take(w); },
    }, h('b', {}, w.slice(0, v.length)), w.slice(v.length))));
    if (m.length > SHOWN) sugg.append(h('span.w-more', {}, `+${m.length - SHOWN}`));
  }

  async function draw() {
    const filled = st.words.filter(Boolean).length;
    label.textContent = st.cur < 24 ? `Word ${st.cur + 1} of 24` : 'All 24 words';
    left.textContent = filled === 24 ? 'complete' : `${24 - filled} to go`;
    input.disabled = disabled || st.cur >= 24;
    input.placeholder = st.cur >= 24 ? 'click a word to change it' : 'start typing';
    ticks.replaceChildren(...st.words.map((w, i) => h(`i${st.bad.includes(i) ? '.bad' : i === st.cur ? '.now' : w ? '.on' : ''}`)));
    taken.replaceChildren(...(filled
      ? st.words.map((w, i) => (w ? h(`button${i === st.cur ? '.now' : ''}${st.bad.includes(i) ? '.bad' : ''}`, { type: 'button', disabled: disabled || null, onclick: () => open(i) },
        h('i', {}, String(i + 1)), h('span', {}, w)) : null)).filter(Boolean)
      : [h('span.w-empty', {}, 'The words you take appear here; a click on one changes it.')]));
    taken.classList.toggle('masked', st.masked);
    mask.textContent = st.masked ? 'Show the words' : 'Hide the words';
    mask.setAttribute('aria-pressed', String(st.masked));
    drawSugg();
    // the checksum, once all 24 are in: here, before anything goes to the module
    if (filled < 24) { st.valid = null; verdict.textContent = ''; verdict.className = 'w-verdict'; onReady(false); return; }
    if (st.bad.length) { st.valid = false; verdict.className = 'w-verdict no'; verdict.textContent = `Word ${st.bad.map((i) => i + 1).join(', ')} is not on the list.`; onReady(false); return; }
    const ok = await validateMnemonic(st.words.join(' '));
    st.valid = ok;
    verdict.className = `w-verdict ${ok ? 'ok' : 'no'}`;
    verdict.textContent = ok ? 'The 24 words add up.' : 'The words do not add up: one of them is wrong or out of order. Check them against the printout; nothing was sent to the module.';
    onReady(ok);
  }

  function take(w) {
    st.words[st.cur] = w;
    st.bad = st.bad.filter((i) => i !== st.cur);
    st.typed = ''; st.hl = 0; input.value = '';
    st.cur = nextEmpty(st.cur + 1);
    draw();
    if (st.cur < 24) input.focus();
  }
  function open(i) { st.cur = i; st.typed = st.words[i] ?? ''; st.hl = 0; input.value = st.typed; draw(); input.focus(); input.select(); }

  input.addEventListener('input', () => {
    const raw = input.value;
    if (/\s/.test(raw.trim())) {                        // several words pasted at once
      input.value = ''; st.typed = '';
      for (const t of raw.trim().toLowerCase().split(/\s+/)) {
        if (st.cur >= 24) break;
        st.words[st.cur] = t;
        st.bad = st.bad.filter((i) => i !== st.cur);
        if (!SET.has(t)) st.bad.push(st.cur);
        st.cur = nextEmpty(st.cur + 1);
      }
      draw(); return;
    }
    st.typed = raw; st.hl = 0;
    const v = raw.trim().toLowerCase(), m = matches(v);
    if (m.length === 1 && (m[0] === v || v.length >= 4)) { take(m[0]); return; }   // the whole word, or the four letters that settle it
    drawSugg();
  });
  input.addEventListener('keydown', (e) => {
    const v = input.value.trim().toLowerCase(), m = matches(v), n = Math.min(SHOWN, m.length);
    if ((e.key === 'Enter' || e.key === 'Tab' || e.key === ' ') && m.length) { e.preventDefault(); take(m[Math.min(st.hl, n - 1)]); }
    else if (e.key === ' ' || (e.key === 'Enter' && !v)) e.preventDefault();
    else if (e.key === 'ArrowDown' && n) { e.preventDefault(); st.hl = (st.hl + 1) % n; drawSugg(); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); st.hl = (st.hl + n - 1) % n; drawSugg(); }
    else if (e.key === 'Backspace' && !input.value && st.cur > 0) { e.preventDefault(); open(st.cur - 1); }
  });

  draw();
  return box;
}
