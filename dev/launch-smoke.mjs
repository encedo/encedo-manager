// launch.html in headless Chromium against the mock, one scenario a module (owner, 2027-01-02):
// what a person who opens start.html from disk 0 goes through. Screenshots go to the out dir.
//
//   node dev/launch-smoke.mjs <out-dir> [chromium]
//
// 1. out of the box, the factory certificate run out, a DIAG build (attestation with csr and key):
//    check-in, a new my.ence.do certificate asked with { genuine } alone, written, restart, HTTPS
// 2. out of the box, HTTPS already good: straight to the Manager
// 3. personalised, the check-in brings a new certificate: unplug and plug in again, then HTTPS
// 4. personalised, expired, nothing from the check-in: stops, the Manager over http offered
// 5. out of the box, expired, Encedo does not answer: stops and says so

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { createServer } from './serve.mjs';

const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const outDir = path.resolve(process.argv[2] ?? '.');
const chromium = process.argv[3] ?? process.env.CHROMIUM ?? '/usr/bin/chromium-browser';
const DEBUG_PORT = await freePort();
setTimeout(() => { console.error('FAIL timed out after 180 s'); process.exit(2); }, 180_000).unref();

const profile = await fs.mkdtemp(path.join(outDir, '.chrome-'));
const chrome = spawn(chromium, ['--headless=new', '--disable-gpu', '--no-sandbox', `--user-data-dir=${profile}`, `--remote-debugging-port=${DEBUG_PORT}`, '--window-size=1100,1150', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
chrome.on('error', () => {});

let server = null, send, logs = [];
async function cleanup() {
  try { await Promise.race([send?.('Browser.close'), new Promise((r) => setTimeout(r, 1500))]); } catch { /* gone */ }
  try { chrome.kill(); } catch { /* snap */ }
  server?.close();
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
}
const fail = async (msg) => {
  console.error('FAIL', msg);
  try { console.error('page:', await evaluate(`JSON.stringify({ state: document.body.dataset.state, title: document.getElementById('title').textContent, steps: [...document.querySelectorAll('#steps li')].map(li => li.className + ' ' + li.textContent) })`)); } catch { /* gone */ }
  if (logs.length) console.error('console:', logs.slice(-10).join('\n'));
  await cleanup(); process.exit(1);
};

let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json(); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
}
if (!targets) await fail('chromium did not open the devtools port');
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0; const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
};
send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value; };
const waitFor = async (expression, ms = 30_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await evaluate(expression)) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); await fs.writeFile(path.join(outDir, name), Buffer.from(r.data, 'base64')); console.log('screenshot', name); };
const step = (name) => `document.querySelector('#steps li[data-step=${name}]')?.className`;
await send('Runtime.enable'); await send('Page.enable');

/** A fresh mock for the scenario, and launch.html opened against it. */
async function open(opts, { broker = null } = {}) {
  server?.close();
  server = await createServer({ approveAfter: 2, ...opts });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = process.env.MANAGER_PATH ?? '/';
  await send('Page.navigate', { url: `${base}${page}launch.html?hem=${base}/mock&broker=${broker ?? `${base}/mockbroker`}&tls=${base}/mocktls&stay#securestorage` });
  return base;
}
const mockState = async (base) => (await fetch(`${base}/mockctl/state`)).json();

// 1. out of the box, expired, DIAG
let base = await open({ personalised: false, tls: 'expired', diag: true });
if (!(await waitFor(`${step('cert')} === 'run' || ${step('restart')} === 'run'`))) await fail('1: no new certificate asked for');
await shot('launch-1-mending.png');
if (!(await waitFor(`document.body.dataset.state === 'done'`, 60_000))) await fail('1: the module was not mended');
let st = await mockState(base);
if (st.tls !== 'ok') await fail('1: the mock does not serve the new certificate');
if (Object.keys(st.lastRegister ?? {}).sort().join() !== 'genuine,prefix') await fail(`1: Encedo was asked with more than the proof: ${JSON.stringify(Object.keys(st.lastRegister ?? {}))}`);
if (await evaluate(`${step('restart')} !== 'ok' || ${step('https')} !== 'bad' || ${step('again')} !== 'ok'`)) await fail('1: restart or HTTPS after it not marked done');
if (!(await evaluate(`document.querySelector('#actions a')?.href.endsWith('/mocktls/#securestorage')`))) await fail('1: the Manager is not opened over https with the page\'s hash');
await shot('launch-1-done.png');

// 2. out of the box, HTTPS good
base = await open({ personalised: false, tls: 'ok' });
if (!(await waitFor(`document.body.dataset.state === 'done'`))) await fail('2: a good module was not handed over');
if (await evaluate(`Boolean(document.querySelector('#steps li[data-step=cert]'))`)) await fail('2: a good certificate was replaced');
if ((await mockState(base)).lastRegister) await fail('2: Encedo was asked for a certificate nobody needed');

// 3. personalised, the check-in renews it: unplug and plug in
base = await open({ personalised: true, tls: 'expired', newcrt: true });
if (!(await waitFor(`${step('restart')} === 'run'`))) await fail('3: not asked to unplug the module');
if (!(await evaluate(`document.getElementById('title').textContent.includes('Unplug')`))) await fail('3: the heading does not say to unplug it');
await shot('launch-3-replug.png');
await new Promise((r) => setTimeout(r, 1500));
if (await evaluate(`document.body.dataset.state`)) await fail('3: it went on before the module was unplugged');
await fetch(`${base}/mockctl/replug`, { method: 'POST' });
if (!(await waitFor(`document.body.dataset.state === 'done'`, 60_000))) await fail('3: not handed over after the module came back');

// 4. personalised, expired, nothing new
base = await open({ personalised: true, tls: 'expired' });
if (!(await waitFor(`document.body.dataset.state === 'failed'`))) await fail('4: did not stop');
if (!(await evaluate(`[...document.querySelectorAll('#actions a')].some(a => a.textContent === 'Open the Manager over http')`))) await fail('4: the Manager over http not offered');
await shot('launch-4-stopped.png');

// 5. out of the box, expired, Encedo away
base = await open({ personalised: false, tls: 'expired' }, { broker: 'http://127.0.0.1:1' });
if (!(await waitFor(`document.body.dataset.state === 'failed'`, 60_000))) await fail('5: did not stop');
if (!(await evaluate(`document.getElementById('lede').textContent.includes('Encedo did not answer')`))) await fail('5: does not say Encedo did not answer');
await shot('launch-5-offline.png');

if (logs.length) await fail('exceptions on the page');
console.log('OK: launch.html - out of the box mended (new certificate asked with the proof alone, written, restart, HTTPS), good HTTPS handed over, personalised renewed by the check-in after unplugging, stopped with the Manager over http, stopped with Encedo away');
await cleanup();
process.exit(0);
