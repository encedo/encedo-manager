// Paired phones: the phones that can answer for the person instead of the
// password, and the way a new one is paired — a QR code on this page, scanned
// by the Encedo Mobile Authenticator, with the module checking the reply.

import { h, pageHead, colgroup } from '../ui.js';
import { formatDate, pairLink, MAX_PHONES } from '../session.js';
import { qrSvg } from '../qr.js';

const STEPS = [
  ['Install Encedo Mobile Authenticator', ' from Google Play or the App Store.'],
  ['Scan this code', ' in the app. It carries a one-time link and a hash of the module’s challenge.'],
  ['Compare the code.', ' After you confirm on the phone it shows six digits; the module takes the phone’s key only when this page shows the same.'],
];

export function renderPhones(session, view) {
  const { state } = session;
  const phones = session.pairedPhones();
  const loading = !state.keys && !view.loadError;      // the phones are keys, read once per session
  const count = phones.length;
  const title = loading ? 'Reading the keychain…'
    : count === 0 ? 'No phone is paired.'
    : count === 1 ? 'One phone can answer for you.'
    : count === 2 ? 'Two phones can answer for you.'
    : `${count} phones can answer for you.`;

  return [
    pageHead('Paired phones', title,
      'A paired phone approves sign-ins and key operations instead of the password. Each one is a key in the keychain and a subscriber at the broker; unpairing removes both.'),
    view.error || view.loadError ? h('p.error', { role: 'alert' }, view.error ?? view.loadError) : null,
    view.notice ? h('p.notice', { role: 'status' }, view.notice) : null,
    phonesCard(session, phones, view, loading),
    pairCard(session, view),
  ];
}

// -- the list ---------------------------------------------------------------------------

function phonesCard(session, phones, view, loading) {
  const { state } = session;
  return h('div.card', {},
    h('div.card-head', {}, h('span', {}, 'Paired'), h('span.v', {}, loading ? 'reading'
      : session.fw14 ? `${phones.filter((p) => p.inKeychain).length} of ${MAX_PHONES} phones`   // DEV-560: the module pairs eight
      : `${phones.length} phone${phones.length === 1 ? '' : 's'}`)),
    phones.length
      ? h('div.table-wrap', {}, h('table.fixed', {},
          colgroup(['30%', '14%', '32%', '24%']),
          h('thead', {}, h('tr', {}, ['Phone', 'Paired', 'Where it is'].map((c) => h('th', {}, c)), h('th', {}))),
          h('tbody', {}, phones.flatMap((p) => [row(session, p, view), view.confirmUnpair === p.pid ? confirmRow(session, p, view) : view.tests[p.pid] && !view.tests[p.pid].busy ? testRow(view.tests[p.pid]) : null]))))
      : h('div.card-body', {}, h('p.soft', {}, loading ? 'The keychain is being read; the phones are in it.' : 'None yet. Pair one below, and phone sign-in is offered first from then on.')),
    h('p.status-note', {},
      state.online === false
        ? 'The Encedo backend is unreachable, so the broker could not be asked which phones it still routes to. What is listed comes from the keychain alone.'
        : 'Phone sign-in is offered first while at least one phone is paired. The password always works. Test sends one phone a push with eight digits; nothing is asked of it.'));
}

function row(session, p, view) {
  const asked = view.confirmUnpair === p.pid;
  const test = view.tests[p.pid];
  const open = asked || (test && !test.busy);
  const approves = session.approvedBy(p.kid).length;   // firmware 1.4: keys that sign only with its approval
  return h(`tr${open ? '.open' : ''}`, {},
    h('td', {},
      h('b', { style: 'font-weight: 600;' }, p.label || '(no name)'),
      h('br'),
      h('span.muted.mono.sub', { title: p.kid ? `kid ${p.kid}` : null }, `pid ${shortPid(p.pid)}`),
      approves ? [h('br'), h('span.tag', {}, `approves ${approves === 1 ? 'one key' : `${approves} keys`}`)] : null),
    h('td', {}, p.created ? formatDate(p.created) : '—'),
    whereCell(p),
    h('td.actions', {},
      // only a phone the broker routes to can be sent a push; once the digits
      // (or why none were sent) are open under the row, the same button closes them
      p.atBroker === true && !asked
        ? test && !test.busy
          ? h('button.button.small.plain', { type: 'button', onclick: () => view.closeTest(p.pid) }, 'Close')
          : h('button.button.small.plain', { type: 'button', disabled: view.busy || test?.busy || null, onclick: () => view.test(p.pid) }, test?.busy ? 'Sending…' : 'Test')
        : null,
      h('button.button.small.plain', { type: 'button', disabled: view.busy || null, onclick: () => (asked ? view.cancelUnpair() : view.askUnpair(p.pid)) }, asked ? 'Keep it' : 'Unpair')));
}

/** What the Test button got: the eight digits the phone should show, or why nothing was sent. */
function testRow(t) {
  const time = (ms) => new Date(ms).toTimeString().slice(0, 5);
  return h('tr.detail', {}, h('td', { colspan: '4' },
    h('div.detail-body', { style: 'gap: 10px;' }, t.error
      ? h('p.risk', { role: 'alert', style: 'margin: 0;' }, t.error)
      : [h('div.test-res', { role: 'status' }, h('span.soft', {}, `Sent at ${time(t.at)}. The phone should show`), h('span.test-code', {}, `${t.code.slice(0, 4)} ${t.code.slice(4)}`)),
         h('p.soft.measure', { style: 'font-size: 14px;' }, 'If nothing appears within a minute, the push did not reach the phone: check that the Authenticator may show notifications and that the phone is online.')])));
}

/** Where the pairing lives, and whether both halves agree. */
function whereCell(p) {
  if (!p.inKeychain) return h('td.risk', {}, 'Broker only', h('br'), h('span.muted', { style: 'font-size: 12px;' }, 'no key in the module, so it cannot answer'));
  if (p.atBroker === false) return h('td.risk', {}, 'Keychain only', h('br'), h('span.muted', { style: 'font-size: 12px;' }, 'the broker does not route to it'));
  if (p.atBroker === null) return h('td', {}, 'Keychain', h('br'), h('span.muted', { style: 'font-size: 12px;' }, 'broker not asked while offline'));
  return h('td.safe', {}, 'Keychain and broker');
}

function confirmRow(session, p, view) {
  const busy = view.busy === 'unpair';
  // Firmware 1.4: the keys it approves, and whether another phone on each list stays paired
  const effect = session.unpairEffect(p.kid);
  const what = !p.inKeychain
    ? 'The broker stops routing requests to it. There is no key in the module to remove.'
    : p.atBroker === null
      ? 'Its key leaves the module, so it can no longer answer for you. The broker is told when the backend is reachable again; until then it still lists the phone.'
      : 'Its key leaves the module and the broker stops routing requests to it. Pairing the same phone again makes a new key.';
  return h('tr.detail', {}, h('td', { colspan: '4' },
    h('div.detail-body', { style: 'gap: 14px;' },
      h('p.soft.measure', {}, what),
      effect.length ? h('div.stack-s', {},
        h('p.measure', {}, h('b', {}, `${p.label || 'This phone'} approves signing with ${effect.length === 1 ? 'this key' : 'these keys'}:`)),
        h('ul', { style: 'margin: 0 0 0 18px; line-height: 1.7;' }, effect.map(({ key, others }) => others.length
          ? h('li', {}, h('b', {}, key.label || key.kid), ` — ${others.join(', ')} can still approve.`)
          : h('li.risk', {}, h('b', {}, key.label || key.kid), ' — no other phone on its list is paired: this key will never sign again.')))) : null,
      h('div.row', {},
        h('button.button.small.exposed', { type: 'button', disabled: busy || null, onclick: () => view.unpair(p) }, busy ? 'Unpairing…' : effect.some((x) => !x.others.length) ? 'Unpair it anyway' : `Unpair ${p.label || 'this phone'}`),
        h('button.button.small.plain', { type: 'button', disabled: busy || null, onclick: () => view.cancelUnpair() }, 'Keep it')))));
}

const shortPid = (pid) => (pid.length > 14 ? `${pid.slice(0, 6)}…${pid.slice(-4)}` : pid);

// -- pairing ----------------------------------------------------------------------------

function pairCard(session, view) {
  const { state } = session;
  const pairing = view.pairing;
  if (pairing) return pairingCard(pairing, view);

  const offline = state.online === false;
  // Firmware 1.4 (DEV-560): eight is the most; the ninth is refused with a 409 after the code is scanned
  if (session.fw14 && session.pairedPhones().filter((p) => p.inKeychain).length >= MAX_PHONES) {
    return h('div.card', {},
      h('div.card-head', {}, h('span', {}, 'Pair a phone'), h('span.v', {}, `${MAX_PHONES} of ${MAX_PHONES} paired`)),
      h('div.card-body', {},
        h('p.measure', {}, 'Eight phones are paired, the most the module takes. Unpair one to pair another.'),
        h('div.row', {}, h('button.button', { type: 'button', disabled: true }, 'Pair a phone'))));
  }
  return h('div.card', {},
    h('div.card-head', {}, h('span', {}, 'Pair a phone'), h('span.v', {}, offline ? 'needs the backend' : 'about a minute')),
    h('div.card-body', {},
      h('div.steps', {}, STEPS.map(([lead, rest], i) => step(i, lead, rest))),
      h('div.row', {},
        h('button.button', { type: 'button', disabled: offline || view.busy || null, onclick: () => view.pair() }, 'Pair a phone'),
        offline ? h('span.soft', { style: 'font-size: 14px;' }, 'Pairing needs the Encedo backend, and it is unreachable.') : null)));
}

function pairingCard(pairing, view) {
  if (pairing.code) return codeCard(pairing, view);
  const left = Math.max(0, Math.ceil((pairing.deadline - Date.now()) / 1000));
  let qr = null;
  if (pairing.qrText) {
    try { qr = qrSvg(pairing.qrText, { size: 260 }); }
    catch { qr = h('p.error', {}, 'The pairing data does not fit in a QR code.'); }
  }
  return h('div.card', {},
    h('div.card-head', {}, h('span', {}, 'Pair a phone'), h('span.v', {}, pairing.qrText ? `${left} s left` : 'asking the module')),
    h('div.card-body', {},
      h('div.share-out', {},
        h('div.stack', {},
          h('div.steps', {}, STEPS.map(([lead, rest], i) => step(i, lead, rest))),
          h('div.row', {},
            h('button.button.plain', { type: 'button', onclick: () => view.cancelPair() }, 'Cancel'),
            h('span.mono.muted', { style: 'font-size: 12px;' }, pairing.qrText ? 'Waiting for the phone' : 'Asking the module for a challenge…'))),
        pairing.qrText
          ? h('div.stack-s', {},
              h('figure.qr', {}, qr, h('figcaption', {}, 'One-time. It stops working when the timer runs out or you cancel.')),
              copyLink(pairing.qrText))
          : null)));
}

/** The phone has answered: the same six digits on both screens, or the pairing stops here. */
function codeCard(pairing, view) {
  const code = `${pairing.code.slice(0, 3)} ${pairing.code.slice(3)}`;
  const waiting = !pairing.decide;
  return h('div.card', {},
    h('div.card-head', {}, h('span', {}, 'Pair a phone'), h('span.v', {}, 'compare the code')),
    h('div.card-body', {},
      h('div.stack', {},
        h('p', {}, 'The phone shows a pairing code under Paired. Is it this one?'),
        h('p.mono', { style: 'font-size: 32px; letter-spacing: .08em; margin: 0;' }, code),
        h('p.soft', { style: 'font-size: 14px;' }, 'Another code means another phone answered the QR code. Stop, and the module never takes its key.'),
        h('div.row', {},
          h('button.button.exposed', { type: 'button', disabled: waiting || null, onclick: () => view.codeMatches(false) }, 'No, stop'),
          h('button.button', { type: 'button', disabled: waiting || null, onclick: () => view.codeMatches(true) }, waiting ? 'Pairing…' : 'Yes, the same')))));
}

/**
 * On the phone that is to be paired there is nothing to scan the code with:
 * a touch screen gets a link that opens Authenticator with the same data, and
 * everyone gets Copy link, for Paste code in the app.
 */
function copyLink(text) {
  const touch = globalThis.matchMedia?.('(pointer: coarse)').matches;
  const button = h('button.button.plain.small', { type: 'button', onclick: async () => {
    let ok = true;
    try { await navigator.clipboard.writeText(text); } catch { ok = false; }
    button.textContent = ok ? 'Copied' : 'Copying is blocked here';
    setTimeout(() => { button.textContent = 'Copy link'; }, 2500);
  } }, 'Copy link');
  return h('div.stack-s', { style: 'align-items: center; text-align: center;' },
    h('div.row', { style: 'justify-content: center;' },
      touch ? h('a.button.small', { href: pairLink(text) }, 'Open in Authenticator') : null,
      button),
    h('span.note', {}, touch ? 'On this phone? Open it in Authenticator, or copy it and choose Paste code there.' : 'On the phone itself? Copy it, then choose Paste code in Authenticator.'));
}

const step = (i, lead, rest) => h('div.step', {}, h('span.step-n', {}, String(i + 1).padStart(2, '0')), h('p', {}, h('b', {}, lead), rest));
