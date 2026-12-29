// Browser smoke test: drive the real page in headless Chromium over the
// DevTools protocol against the mock, sign in, unlock a drive, and take
// screenshots. No dependencies beyond Node 22+ (global WebSocket) and Chromium.
//
//   node dev/smoke.mjs [out-dir] [chromium-binary]

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { createServer, MASTER_WORDS } from './serve.mjs';
const NEW_PW = 'copper heron winter oath';   // the password section 8 changes to: above the floor

const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

const outDir = path.resolve(process.argv[2] ?? '.');
const chromium = process.argv[3] ?? process.env.CHROMIUM ?? '/usr/bin/chromium-browser';
const DEBUG_PORT = await freePort();
setTimeout(() => { console.error('FAIL timed out after 150 s'); process.exit(2); }, 150_000).unref();

let id, pending, logs, send;
const server = await createServer({ approveAfter: 2 });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
// MANAGER_PATH=/dist/ runs the same smoke against the built bundle.
const url = `${base}${process.env.MANAGER_PATH ?? '/'}?hem=${base}/mock&broker=${base}/mockbroker&releases=${base}/mockpages&attest=${base}/mockattest`;

const profile = await fs.mkdtemp(path.join(outDir, '.chrome-'));
const chrome = spawn(chromium, ['--headless=new', '--disable-gpu', '--no-sandbox', `--user-data-dir=${profile}`, `--remote-debugging-port=${DEBUG_PORT}`, '--window-size=1440,900', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });

chrome.on('error', () => {});   // a snap-confined Chromium cannot be signalled; Browser.close does the job
const fail = async (msg) => {
  console.error('FAIL', msg);
  try { console.error('page:', await evaluate(`JSON.stringify({ h1: document.querySelector('h1')?.textContent, errors: [...document.querySelectorAll('.error')].map(e => e.textContent), url: location.href })`)); } catch { /* gone */ }
  if (logs.length) console.error('console:', logs.slice(-20).join('\n'));
  await cleanup(); process.exit(1);
};
async function cleanup() {
  try { await Promise.race([send('Browser.close'), new Promise((r) => setTimeout(r, 1500))]); } catch { /* already gone */ }
  try { chrome.kill(); } catch { /* EACCES under snap */ }
  server.close();
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
}

// wait for the devtools endpoint
let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json(); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
}
if (!targets) await fail('chromium did not open the devtools port');
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });

id = 0; pending = new Map(); logs = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
  if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
};
send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value; };
const waitFor = async (expression, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await evaluate(expression)) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
/** A real mouse click, for the few things a synthetic .click() is not allowed to do. */
const clickAt = async (expression) => {
  const box = await evaluate(`(() => {
    const el = ${expression};
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  if (!box) await fail('nothing to click for ' + expression);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  }
};
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); await fs.writeFile(path.join(outDir, name), Buffer.from(r.data, 'base64')); console.log('screenshot', name); };

await send('Runtime.enable'); await send('Page.enable');
await send('Page.navigate', { url });

// 1. sign-in form appears once the mock answered
if (!(await waitFor(`!!document.querySelector('#password')`))) await fail('sign-in form did not appear');
if (!(await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Ask the phone')`))) await fail('prepare() did not finish (no phone button)');
await shot('smoke-signin.png');

// 2. wrong password is refused
// the form typed into stays on the page while the module is asked and after a refusal: a browser
// takes a form that leaves after the request for a sign-in and offers to save the password
if ((await evaluate(`document.querySelector('input[autocomplete=username]')?.value`)) !== 'my.ence.do') await fail('the account a password is saved under is not the module\'s name');
await evaluate(`window.__signInForm = document.querySelector('form'); new MutationObserver(() => { if (!window.__signInForm.isConnected) window.__formLeft = true; }).observe(document.body, { childList: true, subtree: true }); document.querySelector('#password').value = 'nope'; document.querySelector('form').requestSubmit(); true`);
if (!(await waitFor(`document.body.textContent.includes('The password is not correct.')`))) await fail('wrong password was not refused');
if (!(await evaluate(`document.querySelector('form') === window.__signInForm && !window.__formLeft`))) await fail('the sign-in form was drawn anew: a browser would offer to save the wrong password');
if ((await evaluate(`document.querySelector('#password').value`)) !== '') await fail('a refused password stays in the field');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'OK')?.click(); true`);

// 3. right password signs in and the overview renders
if (!(await evaluate(`document.querySelector('#remember').checked`))) await fail('the password tick should start ticked');
await evaluate(`document.querySelector('#password').value = 'demo'; document.querySelector('form').requestSubmit(); true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'The module is sealed and reachable.'`))) await fail('overview did not render after sign-in');
if ((await evaluate(`location.hash`)) !== '#/') await fail('the address did not move on after the sign-in');
if (!(await waitFor(`document.body.textContent.includes('· update available')`))) await fail('update flag missing on overview');
await shot('smoke-overview.png');

// 4. secure drive: unlock read-write, then lock
await evaluate(`location.hash = '#/drive'; true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'Two drives, all sealed.'`))) await fail('drive page did not render');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Unlock read-write').click(); true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'One drive is on the host.'`))) await fail('unlock did not change the drive state');
await shot('smoke-drive.png');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Lock').click(); true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'Two drives, all sealed.'`))) await fail('lock did not change the drive state');

// 5. keychain: paging, sorting, search, a key opened under its own row, a share
//    code with its QR, and a key created and deleted again
await evaluate(`location.hash = '#/keychain'; true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === '14 keys; 2 are public keys you imported.'`))) await fail('keychain did not render');
if (!(await waitFor(`document.querySelectorAll('tbody tr:not(.detail)').length === 10`))) await fail('the first page is not ten rows');
if (!(await evaluate(`document.body.textContent.includes('Showing 1–10 of 14')`))) await fail('no word of what is shown');
await shot('smoke-keychain.png');

// paging
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Next').click(); true`);
if (!(await waitFor(`document.querySelectorAll('tbody tr:not(.detail)').length === 4`))) await fail('the second page is not four rows');
if (!(await evaluate(`document.body.textContent.includes('page 2 of 2')`))) await fail('the page counter is missing');
await evaluate(`(() => {
  const size = document.querySelector('.card-foot select');
  size.value = '0'; size.dispatchEvent(new Event('change', { bubbles: true })); return true;
})()`);
if (!(await waitFor(`document.querySelectorAll('tbody tr:not(.detail)').length === 14`))) await fail('“All of them” did not show all of them');

// sorting
const firstLabel = `document.querySelector('tbody tr td b')?.textContent`;
if (await evaluate(firstLabel) !== "Ann's Pixel") await fail('the table does not start sorted by label');
await evaluate(`[...document.querySelectorAll('th button')].find(b => b.textContent.startsWith('Created')).click(); true`);
if (!(await waitFor(`${firstLabel} === 'oidc-p384'`))) await fail('sorting by date did not put the newest first');
await evaluate(`[...document.querySelectorAll('th button')].find(b => b.textContent.startsWith('Created')).click(); true`);
if (!(await waitFor(`${firstLabel} === 'old-attestation'`))) await fail('clicking the same column again did not reverse it');
await evaluate(`[...document.querySelectorAll('th button')].find(b => b.textContent.startsWith('Label')).click(); true`);

// search
await evaluate(`(() => {
  const q = document.querySelector('input[type=search]');
  q.focus(); q.value = 'wg-peer'; q.dispatchEvent(new Event('input', { bubbles: true })); return true;
})()`);
if (!(await waitFor(`document.querySelectorAll('tbody tr:not(.detail)').length === 1`))) await fail('search did not filter the table');
if (!(await evaluate(`document.activeElement === document.querySelector('input[type=search]')`))) await fail('search box lost the caret');
if (!(await evaluate(`document.body.textContent.includes('1 of 14')`))) await fail('the count does not follow the search');

// a key opens under its own row
await evaluate(`(() => {
  const q = document.querySelector('input[type=search]');
  q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('tbody tr td.actions button').click(); return true;
})()`);
if (!(await waitFor(`[...document.querySelectorAll('h2')].some(el => el.textContent === 'Public key')`))) await fail('the public key did not arrive');
if (!(await evaluate(`document.querySelector('tbody tr').nextElementSibling?.classList.contains('detail')`))) await fail('the details are not under the row that opened them');
if (!(await evaluate(`[...document.querySelectorAll('td.actions button')].some(b => b.textContent === 'Less')`))) await fail('the open row does not offer to close');
if (!(await evaluate(`document.body.textContent.includes('Sealed in the module')`))) await fail('key details missing');
if (!(await evaluate(`(() => {
  const row = document.querySelector('tbody tr');
  const field = [...document.querySelectorAll('.detail-body input')][1];
  return /^[A-Za-z0-9+/]+={0,2}$/.test(field.value) && row.title.includes(field.value) && row.title.includes('hex');
})()`))) await fail('the row does not offer the same description the field holds');
if (!(await evaluate(`document.querySelector('tbody tr .sub').textContent.startsWith('kid ')`))) await fail('the key id is not under the label');

// the copy control on a field takes what the field says. The clipboard needs a
// focused page and a real click, so this is the one place the test uses both.
await send('Browser.grantPermissions', { origin: base, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
await send('Page.bringToFront');
await clickAt(`[...document.querySelectorAll('.detail-body .field-head')].find(f => f.textContent.startsWith('Label'))?.querySelector('button.copy')`);
if (!(await waitFor(`[...document.querySelectorAll('button.copy')].some(b => b.textContent.includes('Copied'))`))) await fail('the copy control did not say it had copied');
if (await evaluate(`navigator.clipboard.readText()`) !== "Ann's Pixel") await fail('the label did not reach the clipboard');

// a share code, and the QR that carries it to a phone
if (!(await waitFor(`![...document.querySelectorAll('button')].find(b => b.textContent === 'Make a share code')?.disabled`))) await fail('the share button stayed disabled');
await evaluate(`(() => {
  const note = [...document.querySelectorAll('.detail-body input')].find(i => i.placeholder === 'What this key is for');
  note.value = 'for the laptop';
  [...document.querySelectorAll('button')].find(b => b.textContent === 'Make a share code').click(); return true;
})()`);
if (!(await waitFor(`!!document.querySelector('figure.qr svg')`))) await fail('no QR code');
if (!(await evaluate(`document.querySelector('figure.qr svg path').getAttribute('d').length > 500`))) await fail('the QR code is empty');
await evaluate(`document.querySelector('.detail-body').scrollIntoView({ block: 'start' }); true`);
await shot('smoke-key.png');

// the share code goes round: import it back as somebody else's public key
const shareCode = await evaluate(`document.querySelector('.share-out .blob').textContent`);
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Import public key').click(); true`);
if (!(await waitFor(`!!document.querySelector('form.card textarea')`))) await fail('the import form did not open');
// a public key takes no ECDH_RAW and no HPKE, and the label suggests nothing
if (!(await evaluate(`(() => {
  const f = document.querySelector('form.card');
  const [type, mode] = f.querySelectorAll('select');
  const pick = (t) => { type.value = t; type.dispatchEvent(new Event('change')); return [mode.disabled, [...mode.options].map(o => o.value).join('|')]; };
  const seen = [pick('SECP256R1'), pick('CURVE25519'), pick('MLKEM768'), pick('ED25519')];
  return JSON.stringify(seen) === JSON.stringify([[false, 'ECDH,ExDSA|ExDSA|ECDH'], [true, ''], [true, ''], [false, 'ExDSA|ECDH,ExDSA']])
    && !f.querySelector('input[type=text]').placeholder;
})()`))) await fail('the import form offers a mode a public key cannot take, or suggests a label');
await evaluate(`(() => {
  const form = document.querySelector('form.card');
  const code = [...form.querySelectorAll('textarea')].find(t => t.placeholder.startsWith('Paste a share code'));
  code.value = ${JSON.stringify(shareCode)};
  [...form.querySelectorAll('button')].find(b => b.textContent === 'Read the share code').click();
  return true;
})()`);
if (!(await waitFor(`(() => {
  const form = document.querySelector('form.card');
  const pubkey = form.querySelector('textarea');
  return pubkey.value.length > 20 && form.querySelector('input').value === "Ann's Pixel";
})()`))) await fail('the share code did not fill the import form in');
await evaluate(`(() => {
  const form = document.querySelector('form.card');
  form.querySelector('input').value = 'ann (imported)';
  form.requestSubmit();
  return true;
})()`);
if (!(await waitFor(`document.querySelector('h1')?.textContent.startsWith('15 keys')`))) await fail('the imported key is not in the list');
if (!(await evaluate(`(() => {
  const row = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes('ann (imported)'));
  return row && row.textContent.includes('Public only');
})()`))) await fail('the imported key is not marked public only');
await evaluate(`(() => {
  const row = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes('ann (imported)'));
  row.querySelector('td.actions button').click(); return true;
})()`);
if (!(await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Delete this key')`))) await fail('the imported key does not open');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Delete this key').click(); true`);
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Delete for good').click(); true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent.startsWith('14 keys')`))) await fail('the imported key was not deleted');

// create and delete
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Create key pair').click(); true`);
if (!(await waitFor(`[...document.querySelectorAll('form.card label')].some(l => l.textContent.startsWith('What it may do'))`))) await fail('the create form did not open');
if (await evaluate(`[...document.querySelectorAll('form.card input, input[type=search]')].some(i => /wg-|WireGuard/.test(i.placeholder))`)) await fail('a field still suggests WireGuard');
// what it may do: always shown, changeable only where the type leaves a choice
if (!(await evaluate(`(() => {
  const f = document.querySelector('form.card');
  const [type, mode] = f.querySelectorAll('select');
  const pick = (t) => { type.value = t; type.dispatchEvent(new Event('change')); return [mode.disabled, [...mode.options].map(o => o.value).join('|')]; };
  const seen = [pick('AES256'), pick('ED25519'), pick('SECP256K1'), pick('MLKEM768'), pick('CURVE25519'), pick('SECP256R1')];
  return JSON.stringify(seen) === JSON.stringify([[true, ''], [false, 'ExDSA|ECDH,ExDSA|ECDH_RAW,ExDSA'],
    [false, 'ECDH,ExDSA|ExDSA|ECDH|ECDH_RAW,ExDSA|ECDH_RAW'], [false, '|HPKE'], [false, '|ECDH_RAW|HPKE'],
    [false, 'ECDH,ExDSA|ExDSA|ECDH|ECDH_RAW,ExDSA|ECDH_RAW|HPKE']]);
})()`))) await fail('what a key may do is not offered by type (API 1.3 keymgmt/create mode)');
// every mode of a P-256 key in view at once, for the screenshot; HPKE picked to show its hint
await evaluate(`(() => { const m = document.querySelectorAll('form.card select')[1]; m.value = 'HPKE'; m.dispatchEvent(new Event('change')); m.size = m.options.length; return true; })()`);
if (!(await evaluate(`document.querySelector('form.card').textContent.includes('only opens HPKE messages')`))) await fail('the HPKE mode does not say what it means');
await shot('smoke-keychain-modes.png');
await evaluate(`(() => { const m = document.querySelectorAll('form.card select')[1]; m.size = 0; m.value = 'ECDH,ExDSA'; m.dispatchEvent(new Event('change')); return true; })()`);
await evaluate(`(() => {
  const f = document.querySelector('form.card');
  const [label, descr] = f.querySelectorAll('input[type=text]');
  label.value = 'smoke-key';
  descr.value = 'made by the smoke test';
  f.requestSubmit(); return true;
})()`);
if (!(await waitFor(`document.querySelector('h1')?.textContent.startsWith('15 keys')`))) await fail('the new key is not in the list');
if (!(await evaluate(`document.body.textContent.includes('Created. The module keeps the private half.')`))) await fail('no word of the new key');

await evaluate(`(() => {
  const q = document.querySelector('input[type=search]');
  q.value = 'smoke-key'; q.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('tbody tr td.actions button').click(); return true;
})()`);
// label and description are read-only until Edit unlocks them
if (!(await waitFor(`document.querySelector('.detail-body input')?.readOnly === true`))) await fail('the label was editable before Edit');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Edit').click(); true`);
if (!(await waitFor(`document.querySelector('.detail-body input')?.readOnly === false`))) await fail('Edit did not unlock the fields');
const counters = await evaluate(`[...document.querySelectorAll('.detail-body .count')].map(c => c.textContent).join(' | ')`);
if (!counters.includes('/ 64') || !counters.includes('/ 128 bytes')) await fail('the fields do not say how much room is left: ' + counters);
await evaluate(`document.querySelector('.detail-body form').scrollIntoView({ block: 'center' }); true`);
await shot('smoke-edit.png');
await evaluate(`(() => {
  const input = document.querySelector('.detail-body input');
  input.value = 'zażółć'; input.dispatchEvent(new Event('input', { bubbles: true })); return true;
})()`);
if (!(await waitFor(`[...document.querySelectorAll('.detail-body .count')].some(c => c.textContent.includes('ASCII only') && c.classList.contains('over'))`))) await fail('a label outside ASCII was not called out');
await evaluate(`(() => {
  const form = [...document.querySelectorAll('.detail-body form')].find(f => f.textContent.includes('Label and description'));
  form.querySelector('input').value = 'smoke-key-2';
  form.requestSubmit(); return true;
})()`);
if (!(await waitFor(`[...document.querySelectorAll('tbody tr td b')].some(b => b.textContent === 'smoke-key-2')`))) await fail('the new label did not reach the table');
if (!(await evaluate(`document.body.textContent.includes('Saved.')`))) await fail('no word that it saved');
if (!(await waitFor(`document.querySelector('.detail-body input')?.readOnly === true`))) await fail('the fields stayed unlocked after saving');

if (!(await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Delete this key')`))) await fail('no delete button');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Delete this key').click(); true`);
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Delete for good').click(); true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent.startsWith('14 keys')`))) await fail('the key was not deleted');

// 6. operation log: the index, one file verified in the browser, then all of them
await evaluate(`location.hash = '#/log'; true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === '7 log files, none read yet.'`))) await fail('the log index did not render');
if (!(await evaluate(`document.body.textContent.includes('The module signed a fresh nonce with it')`))) await fail('the logger key is not vouched for');
if (!(await evaluate(`document.querySelectorAll('tbody tr:not(.detail)').length === 7`))) await fail('the log files are not listed');
// The newest file is the session the module is still writing: the device does not list
// it (it names it `current`) and refuses it with a 409.
await evaluate(`document.querySelector('tbody tr td.actions button').click(); true`);
if (!(await waitFor(`document.body.textContent.includes('still being written')`))) await fail('the open file is not reported as open');
if (!(await evaluate(`document.body.textContent.includes('hands a file over once that session ends')`))) await fail('and it does not say why');
await evaluate(`document.querySelector('tbody tr td.actions button').click(); true`);

await evaluate(`[...document.querySelectorAll('tbody tr:not(.detail)')][1].querySelector('td.actions button').click(); true`);
if (!(await waitFor(`document.body.textContent.includes('entries verified')`))) await fail('the file did not verify');
if (!(await waitFor(`document.querySelectorAll('tr.detail tbody tr').length > 5`))) await fail('the entries are not shown');
if (!(await evaluate(`document.body.textContent.includes('Encedo nGINE FW')`))) await fail('the file does not say which firmware wrote it');
if (!(await evaluate(`document.body.textContent.includes('Clock set to')`))) await fail('an entry is not read into words');
if (!(await evaluate(`/Signature created \\([0-9a-f]{32}\\)/.test(document.body.textContent)`))) await fail('a key id in an entry is not rendered');
if (!(await evaluate(`document.body.textContent.includes('Log file read')`))) await fail('the opaque entry is not named');
// Entries from before the clock was set are dated from the file's own start.
if (!(await evaluate(`document.body.textContent.includes('Written before the clock was set')`))) await fail('the computed times are not explained');
if (!(await evaluate(`(() => {
  const first = document.querySelector('tr.detail tbody tr td:nth-child(2)');
  return /^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2} \\*$/.test(first.textContent.trim()) && first.title.includes('after the module started');
})()`))) await fail('the first entry is not dated with an asterisk');
await evaluate(`document.querySelector('tr.detail').scrollIntoView({ block: 'center' }); true`);
await shot('smoke-log.png');

await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Check every file')).click(); true`);
if (!(await waitFor(`document.body.textContent.includes('One file does not match its signature.')`, 20000))) await fail('checking every file did not find the edited one');
if (!(await evaluate(`document.body.textContent.includes('Fails at entry')`))) await fail('the edited file is not marked in the list');
if (!(await evaluate(`document.querySelector('h1')?.textContent.includes('one does not match its signature')`))) await fail('the heading does not report it');
if (!(await evaluate(`document.body.textContent.includes('still being written')`))) await fail('checking every file lost the open one');

// 6b. paired phones: the two in the keychain, one of them unknown to the broker;
//     a new one paired through the QR code; then one unpaired
await evaluate(`location.hash = '#/phones'; true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'Two phones can answer for you.'`))) await fail('the phones did not render');
// the broker's list comes when the page shows (DEV-535)
if (!(await waitFor(`document.body.textContent.includes('Keychain only')`))) await fail('the phone the broker does not know is not marked');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Pair a phone').click(); true`);
if (!(await waitFor(`!!document.querySelector('figure.qr svg')`))) await fail('the pairing QR did not appear');
if (!(await evaluate(`/\\d+ s left/.test(document.querySelector('.card-head .v')?.textContent ?? '') || [...document.querySelectorAll('.card-head .v')].some(v => /\\d+ s left/.test(v.textContent))`))) await fail('the pairing timer is not shown');
await shot('smoke-phones-pairing.png');
// the phone answers: the page shows its six-digit code and waits for the person
if (!(await waitFor(`/^\\d{3} \\d{3}$/.test([...document.querySelectorAll('p.mono')].map(p => p.textContent).find(t => /^\\d{3} \\d{3}$/.test(t)) ?? '')`, 15000))) await fail('the pairing code was not shown');
await shot('smoke-phones-code.png');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Yes, the same').click(); true`);
if (!(await waitFor(`document.body.textContent.includes('Paired. The phone is a key in the keychain now')`, 15000))) await fail('the mock phone did not pair');
if (!(await waitFor(`document.querySelector('h1')?.textContent === '3 phones can answer for you.'`))) await fail('the new phone is not listed');
// the connection test: eight digits under the row; a second one within the minute is refused
if (await evaluate(`[...document.querySelectorAll('tbody tr:not(.detail)')].find(r => r.textContent.includes('Keychain only'))?.textContent.includes('Test')`)) await fail('a phone the broker does not route to offers a test');
await evaluate(`[...document.querySelectorAll('tbody tr:not(.detail)')][0].querySelector('td.actions button').click(); true`);
if (!(await waitFor(`/^\\d{4} \\d{4}$/.test(document.querySelector('.test-code')?.textContent ?? '')`))) await fail('the test did not show the eight digits');
await shot('smoke-phones-test.png');
// while the digits are open, the button closes them
const firstAction = `[...document.querySelectorAll('tbody tr:not(.detail)')][0].querySelector('td.actions button')`;
if ((await evaluate(`${firstAction}.textContent`)) !== 'Close') await fail('the open test result has no Close');
await evaluate(`${firstAction}.click(); true`);
if (!(await waitFor(`!document.querySelector('.test-code') && ${firstAction}.textContent === 'Test'`))) await fail('Close did not fold the test result away');
await evaluate(`${firstAction}.click(); true`);
if (!(await waitFor(`document.body.textContent.includes('one test a minute per phone')`))) await fail('a second test within the minute was not refused');
await evaluate(`${firstAction}.click(); true`);
if (!(await waitFor(`!document.querySelector('tr.detail')`))) await fail('Close did not fold the refusal away');
await evaluate(`[...document.querySelectorAll('tbody tr:not(.detail)')][0].querySelector('td.actions button:last-child').click(); true`);
if (!(await waitFor(`!!document.querySelector('tr.detail')`))) await fail('unpair did not ask first');
await shot('smoke-phones.png');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Unpair Ann')).click(); true`);
if (!(await waitFor(`document.body.textContent.includes('is unpaired: its key is gone')`))) await fail('the phone did not unpair');
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'Two phones can answer for you.'`))) await fail('the list did not shrink');
// The phone the broker does not know: the broker answers 404, the page asks, and on yes the key goes anyway.
await evaluate(`[...document.querySelectorAll('tbody tr:not(.detail)')].find(r => r.textContent.includes('Work iPhone')).querySelector('td.actions button').click(); true`);
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Unpair Work iPhone').click(); true`);
if (!(await waitFor(`document.querySelector('.veil h1')?.textContent === 'Do it anyway?'`))) await fail('the broker refusal did not ask');
if (!(await evaluate(`document.body.textContent.includes('refused to unpair it (HTTP 404)')`))) await fail('the modal does not say what the broker said');
await shot('smoke-phones-anyway.png');
await evaluate(`[...document.querySelectorAll('.veil button')].find(b => b.textContent === 'Leave it').click(); true`);
if (!(await waitFor(`!document.querySelector('.veil') && document.body.textContent.includes('Work iPhone')`))) await fail('leaving it did not keep the phone');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Unpair Work iPhone').click(); true`);
if (!(await waitFor(`document.querySelector('.veil h1')?.textContent === 'Do it anyway?'`))) await fail('the second refusal did not ask');
await evaluate(`[...document.querySelectorAll('.veil button')].find(b => b.textContent === 'Do it anyway').click(); true`);
if (!(await waitFor(`document.body.textContent.includes('can no longer answer: its key is gone')`))) await fail('doing it anyway did not remove the key');
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'One phone can answer for you.'`))) await fail('the list did not shrink after doing it anyway');

// 7. hardware: what the module says about itself, its own health check, the
//    tokens this browser holds, and the reboot it will not do without asking twice
await evaluate(`location.hash = '#/hardware'; true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'The module reports nothing wrong.'`))) await fail('the hardware page did not render');
if (!(await evaluate(`document.body.textContent.includes('PPA rev 2.2')`))) await fail('the model is missing');
if (!(await evaluate(`document.body.textContent.includes('Encedo nGINE FW v1.3.0')`))) await fail('the firmware version is missing');
if (!(await evaluate(`/\\d+(\\.\\d+)? °C/.test(document.body.textContent)`))) await fail('no temperature');
if (!(await evaluate(`[...document.querySelectorAll('.status-grid > div')].some(d => d.querySelector('dt').textContent === 'CC mode' && d.querySelector('dd').textContent === '0')`))) await fail('CC mode is not in the grid');
if (await evaluate(`document.body.textContent.includes('Also reported') || !!document.querySelector('svg[aria-label^="Temperature"]')`)) await fail('the list of other fields or the temperature line is still there');
// software and attestation: folded, the CIDs inside, and the attestation checked in the browser and by the (mock) service
if (await evaluate(`document.querySelector('details[data-sec="software"]').open`)) await fail('the software card should start folded');
await evaluate(`(() => { const d = document.querySelector('details[data-sec="software"]'); d.open = true; d.dispatchEvent(new Event('toggle')); return true; })()`);
if (!(await evaluate(`document.body.textContent.includes('Release CID') && document.body.textContent.includes('bafybeigdyrztmock')`))) await fail('the firmware release CID is missing');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Attest the module').click(); true`);
if (!(await waitFor(`document.body.textContent.includes('Signed by the module’s device key') && document.body.textContent.includes('Known to Encedo')`, 15000))) await fail('the attestation did not check out');
if (!(await evaluate(`document.body.textContent.includes('The module returned no device certificate.') && document.querySelector('details[data-sec="software"] .sum').textContent.endsWith('attested, confirmed by Encedo')`))) await fail('the attestation result is not told');

await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Run the health check').click(); true`);
if (!(await waitFor(`document.body.textContent.includes('found nothing wrong')`))) await fail('the health check did not report');
if (!(await evaluate(`document.body.textContent.includes('Known-answer test') && document.body.textContent.includes('Last entropy test')`))) await fail('the counters are not named');
await evaluate(`window.scrollTo(0, 0); true`);
await shot('smoke-hardware.png');

if (!(await evaluate(`document.body.textContent.includes('system:config')`))) await fail('the tokens this browser holds are not listed');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Forget them').click(); true`);
if (!(await waitFor(`document.body.textContent.includes('The next operation asks you again')`))) await fail('forgetting the tokens said nothing');
if (!(await evaluate(`document.body.textContent.includes('None. The next thing you ask for')`))) await fail('the token list did not empty');

await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Reboot the module').click(); true`);
if (!(await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Leave it running')`))) await fail('reboot went ahead without asking twice');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Leave it running').click(); true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'The module reports nothing wrong.'`))) await fail('cancelling the reboot did not return the page');

// 8. settings: one card of folded sections, each saved on its own - the owner,
//    the options (DNS on the USB network), the web server, the self-tests read
//    back, what was set at personalisation shown to read at the foot, the wipe guard, and a password
//    change under the floor, then one that ends the session
await evaluate(`location.hash = '#/settings'; true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'Ann · my.ence.do'`))) await fail('the settings did not render');
const openSec = (key) => evaluate(`(() => { const d = document.querySelector('details[data-sec="${key}"]'); d.open = true; d.dispatchEvent(new Event('toggle')); return true; })()`);
const secSum = (key) => `(document.querySelector('details[data-sec="${key}"] .sum')?.textContent ?? '')`;
const secSays = (key, text) => `!!document.querySelector('details[data-sec="${key}"]')?.textContent.includes(${JSON.stringify(text)})`;

await openSec('owner');
await evaluate(`(() => {
  const user = document.querySelector('#s-user');
  user.value = 'Ann R'; user.dispatchEvent(new Event('input', { bubbles: true }));
  user.form.requestSubmit(); return true;
})()`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'Ann R · my.ence.do'`))) await fail('the owner did not save, or the page did not read it back');

if (!(await waitFor(`${secSum('options')}.startsWith('4 of 5 on')`))) await fail('the options summary is wrong: ' + await evaluate(secSum('options')));
await openSec('options');
await evaluate(`(() => {
  const sec = document.querySelector('details[data-sec="options"]');
  sec.querySelector('button.switch[aria-label="DNS on the USB network"]').click();
  sec.querySelector('form').requestSubmit(); return true;
})()`);
if (!(await waitFor(`${secSum('options')}.startsWith('5 of 5 on') && ${secSays('options', 'Saved.')}`))) await fail('DNS on the USB network did not save');

// the web server is part of the options (owner, 2026-12-06)
if (await evaluate(`!!document.querySelector('details[data-sec="web"]')`)) await fail('the web server is still a section of its own');
await evaluate(`(() => {
  const sec = document.querySelector('details[data-sec="options"]');
  [...sec.querySelectorAll('.levels button')].find(b => b.textContent === '3 s').click();
  sec.querySelector('form').requestSubmit(); return true;
})()`);
if (!(await waitFor(`${secSum('options')}.endsWith('DoS guard 3 s') && ${secSays('options', 'Saved.')}`))) await fail('the DoS guard did not save');
if (!(await evaluate(`${secSum('cc')} === 'all on · CC mode' && [...document.querySelectorAll('details[data-sec="cc"] button.switch')].every(b => b.disabled)`))) await fail('the self-tests are not shown, locked');
if (!(await evaluate(`[...document.querySelectorAll('details[data-sec="policy"] button.switch')].every(b => b.disabled)`))) await fail('the key policy can be changed');

if (await evaluate(`!!document.querySelector('details[data-sec="master"]')`)) await fail('the 24 words are still a section of Settings');

await openSec('drives');
if (await evaluate(`!!document.querySelector('details[data-sec="drives"] .sec-form, details[data-sec="drives"] .button, details[data-sec="name"] .button, details[data-sec="name"] textarea')`)) await fail('the drives or the certificate can be changed in Settings');
if (!(await evaluate(`!!document.querySelector('[data-card="once"] details[data-sec="drives"]') && !!document.querySelector('[data-card="once"] details[data-sec="policy"]') && !!document.querySelector('[data-card="once"] details[data-sec="name"]')`))) await fail('what was set at personalisation is not at the foot of Settings');
await openSec('name');
await shot('smoke-settings.png');

await openSec('wipe');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Wipe the module').click(); true`);
if (!(await waitFor(`!!document.querySelector('input[placeholder="WIPE"]')`))) await fail('the wipe did not ask to be confirmed');
await evaluate(`(() => {
  document.querySelector('input[placeholder="WIPE"]').value = 'yes go on';
  [...document.querySelectorAll('button')].find(b => b.textContent === 'Wipe it').click(); return true;
})()`);
if (!(await waitFor(`document.body.textContent.includes('Type WIPE to confirm')`))) await fail('the wipe accepted something other than WIPE');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Keep everything').click(); true`);

await openSec('password');
const typePw = (next, again) => evaluate(`(() => {
  for (const [id, v] of [['s-pw-current', 'demo'], ['s-pw-new', ${JSON.stringify(next)}], ['s-pw-again', ${JSON.stringify(again)}]]) { const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); }
  document.getElementById('s-pw-new').form.requestSubmit(); return true;
})()`);
await typePw(NEW_PW, NEW_PW + ' x');
if (!(await waitFor(`document.body.textContent.includes('The two new passwords are not the same.')`))) await fail('two different passwords were accepted');
await typePw('demo2', 'demo2');
if (!(await waitFor(`document.body.textContent.includes('The new password is too easy to guess.')`))) await fail('a password under the floor was accepted');
await typePw(NEW_PW, NEW_PW);
if (!(await waitFor(`!!document.querySelector('#password')`))) await fail('changing the password did not end the session');
await evaluate(`document.querySelector('#password').value = 'demo'; document.querySelector('form').requestSubmit(); true`);
if (!(await waitFor(`document.body.textContent.includes('The password is not correct.')`))) await fail('the old password still worked');
await evaluate(`document.querySelector('#remember').checked = true; document.querySelector('#password').value = '${NEW_PW}'; document.querySelector('form').requestSubmit(); true`);
if (!(await waitFor(`!!document.querySelector('.sidebar')`))) await fail('the new password did not sign in');
// Signing in again lands on the page that was open.
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'Ann R · my.ence.do'`))) await fail('the settings did not come back after signing in again');
await evaluate(`location.hash = '#/'; true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'The module is sealed and reachable.'`))) await fail('the overview did not come back');

// 8b. on a phone (390 px): every screen fits the width, the open section is in
//     view in the row of sections, and a table row is a card under its column names
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
for (const r of ['', 'keychain', 'drive', 'phones', 'log', 'hardware', 'software', 'settings']) {
  const name = r || 'overview';
  await evaluate(`location.hash = '#/${r}'; true`);
  if (!(await waitFor(`document.querySelector('.nav a.active')?.getAttribute('href') === '#/${r}'`))) await fail(`${name} did not open on a phone`);
  await new Promise((res) => setTimeout(res, 700));
  const wide = await evaluate(`document.documentElement.scrollWidth`);
  if (wide > 390) await fail(`${name} is wider than a phone: ${wide} px`);
  if (!(await evaluate(`(() => { const n = document.querySelector('.nav'), a = n.querySelector('a.active'); return a.offsetLeft >= n.scrollLeft - 1 && a.offsetLeft + a.offsetWidth <= n.scrollLeft + n.clientWidth + 1; })()`))) await fail(`${name}: the open section is out of view in the row`);
  await shot(`smoke-phone-${name}.png`);
}
//     what is said elsewhere is not said on a phone: the versions, the eyebrow, the lede, a section's summary;
//     the top bar is one line with Sign out on it
const shown = (sel) => `[...document.querySelectorAll('${sel}')].some(e => e.offsetParent !== null)`;
for (const sel of ['.masthead .versions', '.masthead .module', '.page-head .eyebrow', '.page-head > p', '.brand .name', '.sidebar-foot .where', 'details.advanced .sum']) {
  if (await evaluate(shown(sel))) await fail(`${sel} is still shown on a phone`);
}
if (!(await evaluate(`(() => { const h = document.querySelector('.sidebar-foot .host').getBoundingClientRect(), o = [...document.querySelectorAll('.sidebar-foot a')].find(a => a.textContent === 'Sign out').getBoundingClientRect(); return o.width > 0 && Math.abs(h.top - o.top) < 8; })()`))) await fail('Sign out is not on the line of the module name');
await evaluate(`location.hash = '#/phones'; true`);
if (!(await waitFor(`document.querySelector('.table-wrap tbody tr:not(.detail) td:nth-child(2)')?.dataset.label === 'Paired'`))) await fail('a phone row is not labelled for a card');
if (await evaluate(`getComputedStyle(document.querySelector('.table-wrap thead')).display !== 'none'`)) await fail('a table keeps its header row on a phone');
await send('Emulation.clearDeviceMetricsOverride');
await evaluate(`location.hash = '#/settings'; true`);   // where section 8 left the page: what follows starts from there
if (!(await waitFor(`document.querySelector('.nav a.active')?.getAttribute('href') === '#/settings'`))) await fail('settings did not open again');

// 9. sign out returns to the form
await evaluate(`[...document.querySelectorAll('a')].find(a => a.textContent === 'Sign out').click(); true`);
if (!(await waitFor(`!!document.querySelector('#password')`))) await fail('sign out did not return to the form');

// 9a. the 24 words, typed against the BIP39 list: four letters take a word, a paste fills the rest,
//     the checksum holds the button until the words add up, and they sign in onto the password
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Lost password?').click(); true`);
if (!(await waitFor(`!!document.querySelector('#master-word')`))) await fail('the 24 words did not open');
const W = MASTER_WORDS.split(' ');
const typeWord = (text) => evaluate(`(() => { const i = document.querySelector('#master-word'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await typeWord(W[0].slice(0, 4));
if (!(await waitFor(`document.querySelector('.w-head label').textContent === 'Word 2 of 24'`))) await fail('four letters did not take the first word');
await typeWord('ab');
if (!(await evaluate(`document.querySelectorAll('.w-sugg .w-s').length === 8 && getComputedStyle(document.querySelector('.w-row')).height === '34px'`))) await fail('the suggestions are not eight in a row of fixed height');
await typeWord([...W.slice(1, 23), W[0]].join(' '));   // the wrong last word: the checksum says so
if (!(await waitFor(`document.querySelector('.w-verdict')?.textContent.startsWith('The words do not add up') && document.querySelector('.veil button[type="submit"]').disabled`))) await fail('a wrong checksum was let through');
await evaluate(`document.querySelectorAll('.w-taken button')[23].click(); true`);
await typeWord(W[23]);
await evaluate(`(() => { const i = document.querySelector('#master-word'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()`);
if (!(await waitFor(`document.querySelector('.w-verdict')?.textContent === 'The 24 words add up.' && !document.querySelector('.veil button[type="submit"]').disabled`))) await fail('the right words did not add up');
await shot('smoke-words.png');
await evaluate(`document.querySelector('.veil form').requestSubmit(); true`);
if (!(await waitFor(`document.body.textContent.includes('Signed in with the 24 words') && document.querySelector('details[data-sec="password"]')?.open`, 15000))) await fail('the 24 words did not sign in onto the password');
await evaluate(`location.hash = '#/'; true`);
await evaluate(`[...document.querySelectorAll('a')].find(a => a.textContent === 'Sign out').click(); true`);
if (!(await waitFor(`!!document.querySelector('#password')`))) await fail('sign out after the 24 words did not return to the form');

// 9b. without the tick, a page that needs a token asks for the password, says
//     what for, and stops asking once "do not ask again" is answered
if (await evaluate(`document.querySelector('#remember').checked`)) await fail('signing out should have unticked it');
await evaluate(`document.querySelector('#password').value = '${NEW_PW}'; document.querySelector('form').requestSubmit(); true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'The module is sealed and reachable.'`))) await fail('unticked sign-in did not get in');
// the sign-in token is keymgmt:list (owner, 2026-12-14): the keychain opens on it, the log asks
await evaluate(`location.hash = '#/keychain'; true`);
if (!(await waitFor(`!document.querySelector('.veil') && document.querySelectorAll('tbody tr').length > 0`, 10000))) await fail('the keychain did not open on the sign-in token');
await evaluate(`location.hash = '#/log'; true`);
if (!(await waitFor(`document.querySelector('.veil h1')?.textContent === 'Allow this?'`))) await fail('the log did not ask for the password');
// typed into, the field stays: nothing repaints under the question (2026-11-25 on a PPA it was cleared every second)
await evaluate(`window.__pw = document.querySelector('#scope-password'); window.__pw.value = 'typing'; true`);
await new Promise((r) => setTimeout(r, 2500));
if (!(await evaluate(`document.querySelector('#scope-password') === window.__pw && window.__pw.value === 'typing'`))) await fail('the password question was redrawn while it was typed into');
if (!(await evaluate(`document.body.textContent.includes('read the operation log')`))) await fail('the question does not say what it is for');
await shot('smoke-password-scope.png');
await evaluate(`document.querySelector('#scope-password').value = 'wrong'; document.querySelector('.veil form').requestSubmit(); true`);
if (!(await waitFor(`document.body.textContent.includes('The password is not correct.')`))) await fail('a wrong password at a scope was not reported');
if (!(await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Try again')`))) await fail('a refused password left no way back');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Try again').click(); true`);
if (!(await waitFor(`document.querySelector('.veil h1')?.textContent === 'Allow this?'`))) await fail('it did not ask again after the wrong one');
await evaluate(`document.querySelector('#scope-remember').checked = true; document.querySelector('#scope-password').value = '${NEW_PW}'; document.querySelector('.veil form').requestSubmit(); true`);
if (!(await waitFor(`!document.querySelector('.veil') && document.querySelector('h1')?.textContent.startsWith('7 log files')`, 10000))) await fail('the log did not open after the password');
await evaluate(`location.hash = '#/settings'; true`);
if (!(await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Wipe the module')`, 10000))) await fail('the settings asked again after "do not ask again"');
if (await evaluate(`!!document.querySelector('.veil')`)) await fail('and it should not have asked at all');
await evaluate(`location.hash = '#/'; [...document.querySelectorAll('a')].find(a => a.textContent === 'Sign out').click(); true`);
if (!(await waitFor(`!!document.querySelector('#password')`))) await fail('sign out did not return to the form');

// 10. signed in with the phone, a page that needs a token asks the phone and says so
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Ask the phone').click(); true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'Confirm on your phone.'`))) await fail('the phone sign-in did not start');
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'The module is sealed and reachable.'`, 15000))) await fail('the mock phone did not approve the sign-in');
if (!(await evaluate(`document.body.textContent.includes('signed in with the phone')`))) await fail('the masthead does not say how');
await evaluate(`location.hash = '#/log'; true`);
if (await evaluate(`document.body.textContent.includes('does not match its signature')`)) await fail('the last session\'s log notice survived the sign-out');
if (!(await waitFor(`!!document.querySelector('.card.asking')`))) await fail('the log page did not ask the phone');
if (!(await evaluate(`document.body.textContent.includes('read the operation log')`))) await fail('the banner does not say what for');
await shot('smoke-asking.png');
if (!(await waitFor(`!document.querySelector('.card.asking')`, 15000))) await fail('the banner did not go once the phone answered');
if (!(await waitFor(`document.querySelector('h1')?.textContent === '7 log files, none read yet.'`))) await fail('the log index did not render after the phone answered');
await evaluate(`location.hash = '#/drive'; true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'Two drives, all sealed.'`))) await fail('drive page did not render');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Unlock read-write').click(); true`);
if (!(await waitFor(`!!document.querySelector('.card.asking')`))) await fail('the unlock did not ask the phone');
await evaluate(`document.querySelector('.card.asking button').click(); true`);
if (!(await waitFor(`!document.querySelector('.card.asking') && document.body.textContent.includes('Cancelled.')`))) await fail('cancelling the request did not say so');
// a request on the phone answered with the password instead (owner, 2026-12-10)
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Unlock read-write').click(); true`);
if (!(await waitFor(`!!document.querySelector('#asking-password')`))) await fail('the phone request offers no password');
await evaluate(`document.querySelector('#asking-password').click(); true`);
if (!(await waitFor(`document.querySelector('.veil h1')?.textContent === 'Allow this?' && document.body.textContent.includes('unlock disk0 read-write')`))) await fail('"Use password instead" did not ask for the password');
await evaluate(`document.querySelector('#scope-password').value = '${NEW_PW}'; document.querySelector('.veil form').requestSubmit(); true`);
if (!(await waitFor(`!document.querySelector('.veil') && !document.body.textContent.includes('Two drives, all sealed.')`, 10000))) await fail('the drive did not unlock with the password');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Lock').click(); true`);   // the lock asks for storage:disk0 again: the phone
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'Two drives, all sealed.'`, 15000))) await fail('the drive did not lock again');
// the phones take the password: the module refuses a phone's token for them (role U)
await evaluate(`location.hash = '#/phones'; true`);
if (!(await waitFor(`document.querySelector('.veil h1')?.textContent === 'Allow this?' && document.body.textContent.includes('a phone does not manage phones')`, 15000))) await fail('the phones did not ask for the password, saying why');
await shot('smoke-phones-password.png');
await evaluate(`document.querySelector('#scope-password').value = '${NEW_PW}'; document.querySelector('.veil form').requestSubmit(); true`);
if (!(await waitFor(`!document.querySelector('.veil') && / can answer for you\.$/.test(document.querySelector('h1')?.textContent ?? '') && !document.body.textContent.includes('The module did not allow this')`, 15000))) await fail('the phones did not list after the password');
// and the session goes over to the password from the sidebar
await evaluate(`document.querySelector('#use-password').click(); true`);
if (!(await waitFor(`document.querySelector('.veil h1')?.textContent === 'Use the password?'`))) await fail('"Use the password" did not ask');
await evaluate(`document.querySelector('#scope-password').value = '${NEW_PW}'; document.querySelector('.veil form').requestSubmit(); true`);
if (!(await waitFor(`!document.querySelector('.veil') && !document.body.textContent.includes('signed in with the phone') && !document.querySelector('#use-password')`, 10000))) await fail('the session did not go over to the password');
await evaluate(`[...document.querySelectorAll('a')].find(a => a.textContent === 'Sign out').click(); true`);
if (!(await waitFor(`!!document.querySelector('#password')`))) await fail('sign out did not return to the form');

// 11. a module out of the box: wipe this one from Settings, then personalise it
//     through the form, get the proof, and sign in with the new password
await evaluate(`location.hash = '#/'; document.querySelector('#remember').checked = true; document.querySelector('#password').value = '${NEW_PW}'; document.querySelector('form').requestSubmit(); true`);   // step 8 changed it
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'The module is sealed and reachable.'`))) await fail('could not sign in again for the wipe');
await evaluate(`location.hash = '#/settings'; true`);
if (!(await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Wipe the module')`))) await fail('the settings did not render');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Wipe the module').click(); true`);
if (!(await waitFor(`(() => {
  const input = [...document.querySelectorAll('input')].find(i => i.placeholder === 'WIPE' || i.getAttribute('aria-label') === 'WIPE') ?? [...document.querySelectorAll('.card')].find(c => c.textContent.includes('Wipe it'))?.querySelector('input');
  if (!input) return false;
  input.value = 'WIPE'; input.dispatchEvent(new Event('input', { bubbles: true }));
  [...document.querySelectorAll('button')].find(b => b.textContent === 'Wipe it').click(); return true;
})()`))) await fail('the wipe could not be confirmed');
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'This module is new.'`, 15000))) await fail('the wiped module did not show the welcome');
await shot('smoke-personalise-welcome.png');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Start').click(); true`);
// four short steps: who, the name, the settings, the check
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'Who it belongs to'`))) await fail('the form did not open on its first step');
// an empty step is not passed: Next stays off until it is filled in
if (!(await evaluate(`[...document.querySelectorAll('.setup-foot button')].find(b => b.textContent === 'Next')?.disabled`))) await fail('an empty first step can be passed');
const fillYou = (password) => evaluate(`(() => {
  const form = document.querySelector('form.setup-card');
  const set = (input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
  const inputs = [...form.querySelectorAll('input')];
  set(inputs.find(i => i.autocomplete === 'nickname'), 'Ann');
  set(inputs.find(i => i.inputMode === 'email'), 'ann@example.com');
  for (const pw of inputs.filter(i => i.autocomplete === 'new-password')) set(pw, ${JSON.stringify(password)});
  return true;
})()`);
await fillYou('demo2');   // too weak: the floor refuses it
if (!(await evaluate(`[...document.querySelectorAll('.setup-foot button')].find(b => b.textContent === 'Next')?.disabled`))) await fail('a weak password passes the floor');
await fillYou('orbit walnut lantern meadow');
if (!(await waitFor(`![...document.querySelectorAll('.setup-foot button')].find(b => b.textContent === 'Next')?.disabled`))) await fail('a strong password is refused');
await shot('smoke-personalise-form.png');
const nextStep = (title) => evaluate(`document.querySelector('form.setup-card').requestSubmit(); true`)
  .then(() => waitFor(`document.querySelector('h1')?.textContent === ${JSON.stringify(title)}`));
if (!(await nextStep('Its name'))) await fail('the name step did not open');
if (!(await waitFor(`[...document.querySelectorAll('button.choice')].some(b => b.textContent === 'dev.ence.do')`))) await fail('the names from the broker are not offered');
await evaluate(`[...document.querySelectorAll('button.choice')].find(b => b.textContent === 'dev.ence.do').click(); true`);
if (!(await nextStep('Settings'))) await fail('the settings step did not open');
if (!(await nextStep('Check and personalise'))) await fail('the check step did not open');
if (!(await evaluate(`document.body.textContent.includes('dev.ence.do') && !/strong|good/.test([...document.querySelectorAll('dd')].map(d => d.textContent).join(' '))`))) await fail('the check does not show the name, or shows the password strength');
await evaluate(`document.querySelector('form.setup-card').requestSubmit(); true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'Working.'`))) await fail('the personalisation did not start');
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'The module is yours.'`, 30000))) await fail('the personalisation did not finish');
if (!(await evaluate(`document.querySelectorAll('.words span').length === 24`))) await fail('the 24 words are not shown');
if (!(await evaluate(`document.querySelector('button.go')?.disabled`))) await fail('continuing is not gated on the proof');
// the ids come from the configuration, read once the drives are formatted (409 while they are)
if (!(await evaluate(`document.body.textContent.includes('0123a1b2c3d4e5f601')`))) await fail('the serial number (genuine_id) is not on the summary');
await shot('smoke-personalise-done.png');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Download the PDF').click(); true`);
if (!(await waitFor(`!document.querySelector('button.go')?.disabled`))) await fail('the download did not release the gate');
await evaluate(`document.querySelector('button.go').click(); true`);
if (!(await waitFor(`!!document.querySelector('#password')`, 15000))) await fail('the sign-in did not come back after personalising');
await evaluate(`location.hash = '#/'; document.querySelector('#remember').checked = true; document.querySelector('#password').value = 'orbit walnut lantern meadow'; document.querySelector('form').requestSubmit(); true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'The module is sealed and reachable.'`))) await fail('the new password does not open the module');
// the owner is in the configuration, read when Settings shows (DEV-535: not at sign-in)
await evaluate(`location.hash = '#/settings'; true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent.startsWith('Ann')`))) await fail('the owner is not the one who personalised it');
await evaluate(`location.hash = '#/'; true`);

// 12. software: what runs and what is newer, then the firmware installed — the
//     module reboots, the page waits for it and comes back on the new version
await evaluate(`location.hash = '#/software'; true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'A new firmware and a new Manager are ready to install.'`))) await fail('the software page did not render');
if (!(await evaluate(`document.body.textContent.includes('Encedo nGINE FW v1.3.0') && document.body.textContent.includes('Bootloader')`))) await fail('the versions are not shown');
if (!(await evaluate(`document.querySelector('#firmware-update')?.textContent === 'Firmware update available'`))) await fail('the masthead does not say a firmware is offered');
await shot('smoke-software.png');
// from 1.3 to 1.4 or later (the mock offers 2.5.0): the notes first, the button waits for the tick
if (!(await evaluate(`document.body.textContent.includes('Before you install 1.4') && [...document.querySelectorAll('button')].find(b => b.textContent === 'Install the firmware').disabled`))) await fail('the notes on firmware 1.4 do not hold the install');
await evaluate(`[...document.querySelectorAll('.warn-box input[type=checkbox]')][0].click(); true`);
if (!(await waitFor(`![...document.querySelectorAll('button')].find(b => b.textContent === 'Install the firmware').disabled`))) await fail('the tick does not free the install');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Install the firmware').click(); true`);
if (!(await waitFor(`[...document.querySelectorAll('.card-head .v')].some(v => /uploading|verifying|installing|rebooting/.test(v.textContent))`))) await fail('the update did not start');
if (!(await waitFor(`document.body.textContent.includes('Verify')`))) await fail('the steps are not listed');
await shot('smoke-software-update.png');
if (!(await waitFor(`!!document.querySelector('#password')`, 30000))) await fail('the module did not come back to the sign-in after the firmware install');
if (!(await waitFor(`document.body.textContent.includes('v2.5.0+mock')`))) await fail('the sign-in does not show the new firmware');
await evaluate(`location.hash = '#/'; document.querySelector('#remember').checked = true; document.querySelector('#password').value = 'orbit walnut lantern meadow'; document.querySelector('form').requestSubmit(); true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'The module is sealed and reachable.'`))) await fail('could not sign in after the update');
if (await evaluate(`document.body.textContent.includes('· update available')`)) await fail('the overview still offers the firmware that is installed');

// 13. the Manager from its release site (DEV-534): offered in the masthead,
//     installed, the page reloads - and then knows the module already has it
await evaluate(`location.hash = '#/software'; true`);
if (!(await waitFor(`document.querySelector('#manager-update')?.textContent === 'Manager update available'`))) await fail('the masthead does not offer the Manager');
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Install the Manager').click(); true`);
if (!(await waitFor(`document.body.textContent.includes('This page reloads in a moment')`, 15000))) await fail('the Manager was not installed');
await shot('smoke-software-manager.png');
if (!(await waitFor(`!!document.querySelector('#password')`, 15000))) await fail('the page did not reload after the Manager install');
await evaluate(`location.hash = '#/'; document.querySelector('#remember').checked = true; document.querySelector('#password').value = 'orbit walnut lantern meadow'; document.querySelector('form').requestSubmit(); true`);
if (!(await waitFor(`document.querySelector('h1')?.textContent === 'The module is sealed and reachable.'`))) await fail('could not sign in after the Manager install');
if (!(await waitFor(`document.querySelector('#manager-update')?.textContent === 'New Manager installed: reload this page'`))) await fail('the page does not see that the module serves the new Manager');

const bad = logs.filter((l) => /EXCEPTION|error/i.test(l));
if (bad.length) { console.log('console:', bad.join('\n')); await fail('page logged errors'); }
console.log('OK: sign-in, overview, drive, keychain (paging/sorting/search/detail/share QR/import/create/edit/delete), operation log (index/verify/entries/check all), paired phones (list/pair via QR/test push/unpair/do it anyway on a broker 4xx), hardware (CC mode/software and attestation folded, CIDs, attested/health check/tokens/reboot guard), settings (folded sections saved one by one: owner/options with DNS/web server/locked policy and self-tests/name, policy, self-tests and drives at the foot, to read/wipe guard/password change under the floor), every screen on a phone (fits 390 px, open section in view, rows as cards), sign-out, the 24 words typed against the list (four letters, paste, checksum), phone sign-in with per-scope requests (the password instead of the phone, the phones on the password, the session over to the password), wipe and personalise from the box, software (versions/firmware install/reboot/Manager from the release site)');
await cleanup();
