// Sign-in: waiting for the module, the password form, the phone request.

import { h, mark, render, append, plainHttpBanner, moduleLabel, passwordInput, accountField } from '../ui.js';
import { versionLabel, PRODUCT } from '../version.js';
import { describeError } from '../session.js';
import { veil } from '../shell.js';
import { wordsEntry } from './words.js';

export function renderSignIn(root, session, view) {
  const { state } = session;
  root.className = 'app centered';
  // Until the module has answered and its status is read, which screen it needs is not
  // known: a splash, not a sign-in form that turns into the personalisation a moment later.
  if ((state.phase === 'probing' && (state.attempts === 0 || rebooting(state))) || (state.phase === 'reachable' && !state.status)) {
    return render(root, splash(session));
  }
  const card = state.phase === 'probing' ? waiting(session, view) : form(session, view);
  render(root, h('div.signin', {},
    h('div.brand', {}, mark(40), h('div.masthead', {}, h('span', {}, h('b', {}, PRODUCT), `  ${versionLabel()}`))),
    plainHttpBanner(state),   // DEV-532
    card));
}

/** After a firmware install the module is away up to 45 s; only past a minute is that a fault. */
export const REBOOT_GRACE_MS = 60_000;
export const rebooting = (state) => Boolean(state.rebootingSince) && Date.now() - state.rebootingSince < REBOOT_GRACE_MS;

/** What the splash says the module is restarting for. */
const WHY = { wipe: ' after the wipe', setup: ' with its new configuration', reboot: '' };

function splash(session) {
  const { state } = session;
  const host = session.urls.hem.replace(/^https?:\/\//, '');
  return h('div.splash', { role: 'status', 'aria-live': 'polite' },
    mark(56),
    h('div.masthead', {}, h('span', {}, h('b', {}, PRODUCT), `  ${versionLabel()}`)),
    h('p.mono.muted', {}, rebooting(state)
      ? `${host} is restarting${WHY[state.rebootWhy] ?? ' into the new firmware'} · ${Math.floor((Date.now() - state.rebootingSince) / 1000)} s`
      : `Connecting to ${host}…`));
}

function head(left, right) {
  return h('div.card-head', {}, h('span', {}, left), h('span.v', {}, right));
}

function waiting(session, view) {
  const { state } = session;
  return h('div.card.lifted', {},
    head(session.urls.hem.replace(/^https?:\/\//, ''), 'no answer yet'),
    h('div.card-body', {},
      h('div.stack-s', {},
        h('p.eyebrow', {}, 'Waiting'),
        h('h1', {}, 'Looking for the module.'),
        h('p.soft', {}, 'The Manager asks the module for its version every two seconds. Plug the PPA in, or check that this browser is on its network.'),
        // a browser reports a refused origin (412 without CORS headers) as no answer at all
        location.origin !== new URL(session.urls.hem).origin
          ? h('p.soft', {}, `A module that is up but does not list ${location.host} among its allowed web origins looks the same from here. Open it from a page it allows and add this one in Settings.`)
          : null),
      h('div.row', {}, h('button.button.plain', { type: 'button', onclick: () => view.changeAddress() }, 'Change address')),
      h('p.note', {}, `${session.urls.hem} · attempt ${state.attempts}${state.lastError ? ' · ' + describeError(state.lastError) : ''}`)));
}

// The password on the left, always; the phone on the right only when a paired
// phone was found (on the module, or by the broker) and the broker is there to ask it.
function buttons(session, view) {
  const { state } = session;
  const local = view.local;
  return h('div.row', {},
    h('button.button', { type: 'submit', disabled: local.busy || null }, local.busy ? 'Unlocking…' : 'Use the password'),
    state.online && state.paired === true
      ? h('button.button.plain', { type: 'button', disabled: local.busy || null, onclick: () => view.signInWithPhone() }, 'Ask the phone')
      : null);
}

/**
 * The form, the account and the password field are made once and kept while the sign-in is on
 * screen; only what is around them is drawn again (owner, 2026-12-29). A browser offers to save
 * a password when the form it was typed into leaves the page after the request: drawn anew at
 * every repaint, it left at once, and a wrong password was offered for saving as well.
 */
function keptForm(view) {
  const local = view.local;
  const pwBox = passwordInput({ id: 'password', autocomplete: 'current-password', required: true });
  const pw = pwBox.querySelector('input');
  // v1 asked for the password at every operation and offered to stop asking;
  // this is the same offer, made once, before any of them.
  const keep = h('input', { id: 'remember', type: 'checkbox', onchange: (e) => { local.remember = e.target.checked; } });
  const account = accountField('');
  const submit = async (ev) => {
    ev.preventDefault();
    await view.signIn(pw.value, keep.checked);
    if (local.error) pw.value = '';   // refused: the form stays, empty, for another go
  };
  return { form: h('form.card.lifted', { onsubmit: submit }), account, pwBox, pw, keep };
}

function form(session, view) {
  const { state } = session;
  const local = view.local;   // { busy, error, phone: { pending, cancel, secondsLeft }, kept }
  const kept = local.kept ??= keptForm(view);
  const { account, pwBox, pw, keep } = kept;
  account.value = session.moduleName();
  pw.disabled = Boolean(local.busy);
  keep.checked = Boolean(local.remember);

  const phoneRow = local.phone
    ? h('div.row', {},
        h('button.button.plain', { type: 'button', onclick: () => view.cancelPhone() }, 'Use password instead'),
        h('span.mono.muted', { style: 'font-size: 12px;' }, 'Confirm on your phone'))
    : buttons(session, view);

  kept.form.replaceChildren();
  append(kept.form, [
    head(session.urls.hem.replace(/^https?:\/\//, ''), moduleLabel(state)),
    h('div.card-body', {},
      h('div.stack-s', {},
        h('p.eyebrow', {}, state.online === false ? 'Air-gapped' : 'The module answered'),
        h('h1', {}, local.phone ? 'Confirm on your phone.' : 'Unlock the Manager.'),
        h('p.soft', { style: 'font-size: 15.5px;' }, local.phone
          ? 'A request went to the phones paired with this module. Approving it on one of them signs you in here.'
          : 'Your password never leaves this browser. It derives a key here; the module only sees a signed challenge.')),
      local.phone ? null : h('div.stack-s', {},
        h('div.field', {},
          account,
          h('label', { for: 'password' }, 'Password'), pwBox),
        h('div.tick-row', {},
          h('label.tick', { for: 'remember' }, keep, h('span', {}, 'Remember the password for this session')),
          h('button.linkish', { type: 'button', onclick: () => view.lostPassword() }, 'Lost password?'))),
      phoneRow)]);
  return [kept.form,
    // modals sit outside the form: the lost-password one is a form of its own
    local.error ? errorModal(local.error, () => view.dismissError()) : null,
    local.lost ? lostModal(view) : null];
}

/** A failed sign-in stops everything until it is read. */
function errorModal(message, close) {
  return veil('signin-error-title',
    h('div.card-head', {}, h('span', {}, 'Sign-in'), h('span.v', {}, 'failed')),
    h('div.card-body', {},
      h('div.stack-s', {},
        h('h1', { id: 'signin-error-title' }, 'Not signed in.'),
        h('p.soft', { role: 'alert', style: 'font-size: 15.5px;' }, message)),
      h('div.row', {}, h('button.button', { type: 'button', autofocus: true, onclick: close }, 'OK'))));
}

/** The 24 words from the proof of personalisation, when the password is lost: typed one at a time. */
function lostModal(view) {
  const lost = view.local.lost;
  const { busy, error } = lost;
  const go = h('button.button', { type: 'submit', disabled: busy || !lost.words.valid || null }, busy ? 'Signing in…' : 'Sign in');
  const { entry, taken } = wordsEntry(lost.words, { disabled: busy, onReady: (ok) => { go.disabled = busy || !ok; } });
  return veil('lost-title',
    h('form', { onsubmit: (e) => { e.preventDefault(); if (lost.words.valid) view.signInWithMaster(lost.words.words.join(' ')); } },
      h('div.card-head', {}, h('span', {}, 'Lost password'), h('span.v', {}, '24 words')),
      h('div.card-body', {},
        h('div.stack-s', {},
          h('h1', { id: 'lost-title' }, 'Sign in with the 24 words.'),
          h('p.soft', { style: 'font-size: 15.5px;' }, 'Type the words from the proof of personalisation, in order. Then set a new password.')),
        entry,
        error ? h('p.error', { role: 'alert' }, error) : null,
        h('div.row', {},
          go,
          h('button.button.plain', { type: 'button', disabled: busy || null, onclick: () => view.closeLost() }, 'Cancel')),
        taken)));
}
