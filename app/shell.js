// The frame every signed-in page is drawn in: the sidebar, the masthead, and
// the modal that covers them both while the module is waiting on a phone.

import { ROUTES, href } from './router.js';
import { h, mark, icon, render, plainHttpBanner, moduleLabel, passwordInput } from './ui.js';
import { versionLabel, PRODUCT } from './version.js';
import { describeScope } from './session.js';

export function renderShell(root, { session, config, route, content, modal = null }) {
  const { state } = session;
  const host = session.urls.hem.replace(/^https?:\/\//, '');
  // DEV-534: a newer Manager on the release site, said on every screen
  const offer = session.managerOffer();
  const managerNote = offer.state === 'offer' ? 'Manager update available'
    : offer.state === 'reload' ? 'New Manager installed: reload this page' : null;
  // a firmware the backend offers, said in the same place: on Overview alone it was missed (owner, 2026-12-06)
  const firmwareNote = !state.playground && state.health?.newfws ? 'Firmware update available' : null;
  root.className = 'app';
  const name = state.config?.hostname || state.status?.hostname || host;
  render(root,
    h('aside.sidebar', {},
      h('div.brand', {}, mark(36), h('div.name', {}, h('b', {}, 'Encedo HEM'), h('span', {}, 'Manager'))),
      // a playground module takes no firmware and its Manager is the playground's: no Software
      h('nav.nav', { 'aria-label': 'Sections' }, ROUTES.filter((r) => !(state.playground && r.id === 'software')).map((r) =>
        h(`a${r.id === route.id ? '.active' : ''}`, { href: href(r), 'aria-current': r.id === route.id ? 'page' : null }, icon(r.id), h('span', {}, r.label)))),
      h('div.sidebar-foot', {},
        h('span.host', {}, name),
        // the address only when it is not the name; DEV-534: a page hosted elsewhere is not 'served by the module'
        h('span.where', {}, name === host ? config.where : `${host} · ${config.where}`),
        // on a phone the name and the dots go, the links stay beside the module's name (style.css)
        h('span.account', {}, h('span.who', {}, `${state.config?.user ?? 'signed in'} · `),
          // signed in with the phone, a way to the password at any time (owner, 2026-12-10)
          state.mode === 'phone' ? h('a', { href: '#', id: 'use-password', onclick: (e) => { e.preventDefault(); session.switchToPassword().catch(() => {}); } }, 'Use the password') : null,
          state.mode === 'phone' ? h('span.sep', {}, ' · ') : null,
          h('a', { href: '#', onclick: (e) => { e.preventDefault(); session.signOut(); } }, 'Sign out')))),
    h('main.main', {},
      plainHttpBanner(state),   // DEV-532
      // On a phone only what needs doing stays: an update, no backend (owner, 2026-12-13).
      // The versions are on Hardware and Software, the phone sign-in beside Sign out.
      h(`div.masthead${!firmwareNote && !managerNote && state.online !== false ? '.calm' : ''}`, {},
        h('span.versions', {}, h('b', {}, PRODUCT), `  ${versionLabel()}`),
        h('span.state', {},
          h('span.module', {}, moduleLabel(state)),
          state.online === false ? h('span.offline', {}, moduleLabel(state) ? h('span.sep', {}, ' · ') : null, 'air-gapped') : null,   // only what is wrong is said
          state.mode === 'phone' ? h('span.phone-mode', {}, moduleLabel(state) || state.online === false ? ' · ' : '', 'signed in with the phone') : null,
          firmwareNote ? h('a.update-note', { href: '#/software', id: 'firmware-update' }, firmwareNote) : null,
          managerNote ? h('a.update-note', { href: '#/software', id: 'manager-update' }, managerNote) : null)),
      content),
    modal);
  labelCells(root);
  keepActiveInView(root, route.id);
}

/**
 * On a phone a table row is drawn as a card, and each value carries its
 * column's name above it (style.css, max-width 640px). The names come from the
 * table's own header, so no page has to say them twice.
 */
function labelCells(root) {
  for (const table of root.querySelectorAll('.table-wrap table')) {
    const names = [...table.querySelectorAll('thead th')].map((th) => {
      const copy = th.cloneNode(true);
      copy.querySelectorAll('.arrow').forEach((a) => a.remove());   // the sort mark is not part of the name
      return copy.textContent.trim();
    });
    for (const tr of table.querySelectorAll('tbody tr:not(.detail)')) {
      [...tr.children].forEach((td, i) => { if (names[i]) td.dataset.label = names[i]; else delete td.dataset.label; });
    }
  }
}

/** On a phone the sections are one row that scrolls sideways. Every paint draws
 *  it anew, so: a new screen brings the open section into view; a repaint of the
 *  same screen puts the row back where the person left it. */
let navAt = { route: null, left: 0 };
function keepActiveInView(root, routeId) {
  const nav = root.querySelector('.nav');
  if (!nav) return;
  nav.addEventListener('scroll', () => { navAt.left = nav.scrollLeft; }, { passive: true });
  if (nav.scrollWidth <= nav.clientWidth) return;
  if (routeId === navAt.route) { nav.scrollLeft = navAt.left; return; }
  const active = nav.querySelector('a.active');
  navAt = { route: routeId, left: active ? Math.max(0, active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2) : 0 };
  nav.scrollLeft = navAt.left;
}

/**
 * What the person sees while their phone is being asked: which operation, how
 * long it has, and a way to give up. It sits over the page, with the page
 * behind it blurred, because nothing else can happen until the phone answers.
 */
export function askingModal(asking) {
  return asking.kind === 'password' ? passwordModal(asking) : phoneModal(asking);
}

/**
 * The password, for this operation. Shown when the person did not ask for it
 * to be remembered — every scope is a question, and the question says what it
 * is for. The tick here is the same offer as the one on the sign-in form, for
 * somebody who has changed their mind.
 */
function passwordModal(asking) {
  const pwBox = passwordInput({ id: 'scope-password', autocomplete: 'current-password', autofocus: true, required: true });
  const pw = pwBox.querySelector('input');
  const keep = h('input', { id: 'scope-remember', type: 'checkbox' });
  const submit = (ev) => { ev.preventDefault(); if (pw.value) asking.submit(pw.value, keep.checked); };
  return veil('password-title',
    h('form', { onsubmit: submit },
      h('div.card-head', {}, h('span', {}, 'Your password'), h('span.v', {}, [asking.scope].flat().join(' '))),
      h('div.card-body', {},
        h('div.stack-s', {},
          h('p.eyebrow', {}, 'Authorise'),
          h('h1', { id: 'password-title' }, asking.why === 'switch' ? 'Use the password?' : 'Allow this?'),
          asking.why === 'switch'
            ? h('p.soft', { style: 'font-size: 15.5px;' },
              'From here on the password authorises what you do, not the phone. Your password stays in this browser: it derives a key here, and the module sees a signed challenge.')
            : h('p.soft', { style: 'font-size: 15.5px;' },
              'The module wants your approval to ',
              h('b', { style: 'font-weight: 600; color: var(--ink);' }, describeScope(asking.scope)),
              '. Your password stays in this browser: it derives a key here, and the module sees a signed challenge.'),
          asking.why === 'user'
            ? h('p.soft', { style: 'font-size: 15.5px;' }, 'You signed in with the phone, but the module takes only the password for its settings and its phones: a phone does not manage phones.')
            : null),
        h('div.field', {}, h('label', { for: 'scope-password' }, 'Password'), pwBox),
        h('label.tick', { for: 'scope-remember' }, keep, h('span', {}, 'Do not ask again this session')),
        h('div.row', {},
          h('button.button', { type: 'submit' }, 'Allow'),
          h('button.button.plain', { type: 'button', onclick: () => asking.cancel() }, 'Cancel')))));
}

function phoneModal(asking) {
  const left = Math.max(0, Math.ceil((asking.until - Date.now()) / 1000));
  return veil('asking-title',
    h('div.card-head', {}, h('span', {}, 'Confirm on your phone'), h('span.v', {}, `${left} s left`)),
    h('div.card-body', {},
      h('div.stack-s', {},
        h('p.eyebrow', {}, 'Waiting for the phone'),
        h('h1', { id: 'asking-title' }, 'Approve this on your phone.'),
        h('p.soft', { style: 'font-size: 15.5px;' },
          'The module wants your approval to ',
          h('b', { style: 'font-weight: 600; color: var(--ink);' }, describeScope(asking.scope)),
          '. The request is on the phones paired with it. Approve it on one of them and this page carries on; decline it there, or cancel here, and nothing happens.')),
      h('div.row', {},
        h('button.button.plain', { type: 'button', autofocus: true, onclick: () => asking.cancel() }, 'Cancel'),
        h('button.button.plain', { type: 'button', id: 'asking-password', onclick: () => asking.usePassword() }, 'Use password instead'),
        h('span.mono.muted', { style: 'font-size: 12px;' }, asking.scope))));
}

/** The broker refused to unpair a phone; the key can still go. */
export function anywayModal({ phone, error }, phones) {
  return veil('anyway-title',
    h('div.card-head', {}, h('span', {}, 'The backend said no'), h('span.v', {}, phone.label || phone.pid)),
    h('div.card-body', {},
      h('div.stack-s', {},
        h('p.eyebrow', {}, 'Unpair'),
        h('h1', { id: 'anyway-title' }, 'Do it anyway?'),
        h('p.soft', { style: 'font-size: 15.5px;' }, error),
        h('p.soft', { style: 'font-size: 15.5px;' }, phone.kid
          ? 'The key is what lets the phone answer for you, and the key is in the module. Going on removes it from the keychain and leaves the broker as it is.'
          : 'There is no key in the module for this phone, so there is nothing else to remove.')),
      h('div.row', {},
        h('button.button.exposed', { type: 'button', disabled: !phone.kid || null, onclick: () => phones.unpairAnyway() }, 'Do it anyway'),
        h('button.button.plain', { type: 'button', autofocus: true, onclick: () => phones.keepAfterAll() }, 'Leave it'))));
}

export const veil = (labelledBy, ...children) => h('div.veil', {},
  h('div.card.lifted.asking', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': labelledBy }, ...children));
