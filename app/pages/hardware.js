// Hardware: what the module says about itself, what it runs and who vouches for
// it, and how it answers its own tests.

import { h, pageHead, statusGrid, copyControl, colgroup } from '../ui.js';
import { formatUptime, formatDate, scopeTitle } from '../session.js';
import { fold } from './parts.js';

// What the module runs, by part: the release CID, the key that signed it, the signature.
const SOFTWARE = [
  ['Firmware', [['fwc', 'Release CID', 'not a release build'], ['fwk', 'Signing key'], ['fws', 'Signature']]],
  ['Bootloader', [['blc', 'Release CID', 'not a release build'], ['blk', 'Signing key'], ['bls', 'Signature']]],
  // SHA-256 of the installed Manager's manifest: its version, not a signature (docs/PACKAGING.md)
  ['Manager', [['uis', 'Manifest hash']]],
];

/** The self-test's counters, in the order a person would read them. */
const HEALTH = [
  ['se_state', 'Self-test'],
  ['fls_state', 'Fail state'],
  ['selftest_ts', 'This test ran'],
  ['last_selftest_ts', 'The one before it'],
  ['last_fls_state', 'Fail state then'],
  ['kat_busy', 'Known-answer test'],
  ['last_kat_ts', 'Last known-answer test'],
  ['last_entropytest_ts', 'Last entropy test'],
];

export function renderHardware(session, view) {
  const { state } = session;
  const version = state.version ?? {};
  const status = state.status ?? {};
  const failing = Number(status.fls_state ?? 0) !== 0;
  // A real module answers /status without a hostname; that lives in the config.
  const hostname = state.config?.hostname || status.hostname || session.urls.hem.replace(/^https?:\/\//, '');

  return [
    pageHead('Hardware', failing ? 'The module is in a fail state.' : 'The module reports nothing wrong.',
      'What the module says about itself: what it is, what signed the software it runs, and how it answers when asked to test itself.'),
    view.error ? h('p.error', { role: 'alert' }, view.error) : null,
    view.notice ? h('p.notice', { role: 'status' }, view.notice) : null,
    moduleCard(version, status, failing, hostname),
    softwareCard(session, view, version),
    healthCard(session, view),
    tokensCard(session, view),
    rebootCard(view),
  ];
}

function moduleCard(version, status, failing, hostname) {
  const clock = status.ts ? String(status.ts).replace('T', ' ').replace('Z', '') : status.time ? formatDate(status.time) : null;
  return h('div.card', {},
    statusGrid([
      ['Model', version.hwv ?? '—'],
      ['Firmware', version.fwv ?? '—'],
      ['Bootloader', version.blv ?? '—'],
      // Only some firmware reports a configuration name; an empty box saying
      // nothing is worse than one row fewer.
      ...(version.conf ? [['Configuration', version.conf]] : []),
      ['Hostname', hostname],
      ['Uptime', formatUptime(status.uptime) ?? '—'],
      ['Clock', clock ?? '—'],
      ['Temperature', status.temp === undefined ? '—' : `${status.temp} °C`],
      ['Fail state', failing ? `reported: ${status.fls_state}` : 'clear', failing ? 'risk' : ''],
      // the self-tests switched off at personalisation, as the module reports them: 0 is CC mode
      ['CC mode', h('span.mono', {}, status.cc_mode === undefined ? '—' : String(status.cc_mode))],
    ]));
}

/** What the module runs and the keys that signed it, and the module's statement about itself. Folded. */
function softwareCard(session, view, version) {
  const a = session.state.attestation;
  const short = (v) => String(v ?? '—').replace(/^Encedo (nGINE FW|Secure Bootloader) /, '');
  const verdict = !a ? 'not attested yet'
    : !a.local.ok ? 'the attestation did not check out'
    : a.remote?.status === 'valid' || a.remote?.status === 'valid_unverified' ? 'attested, confirmed by Encedo'
    : 'attested in this browser';
  const sum = h('span.sum', {}, `FW ${short(version.fwv)} · BL ${short(version.blv)} · ${verdict}`);
  const rows = SOFTWARE.map(([part, fields]) => [
    h('div.sw-grp', {}, part),
    fields.map(([key, label, missing]) => {
      const v = version[key];
      return [
        h('div.sw-k', {}, label, h('small', {}, key)),
        h(v ? 'div.sw-v' : 'div.sw-v.muted', {}, v ?? missing ?? '—'),
        h('div.sw-c', {}, v ? copyControl(v) : null)];
    })]);
  return h('div.card', {}, h('div.card-body', {}, fold(view.open, 'software', 'Software and attestation', null, sum, [
    h('p.soft', { style: 'font-size: 14px;' }, 'What the module runs, by release, and the keys that signed it. The CID names the published release: anyone can fetch that release and compare it. The attestation is the module’s signed statement about itself, checked in this browser and, if you choose, by Encedo.'),
    h('div.sw-table', {}, rows),
    attestation(session, view)])));
}

function attestation(session, view) {
  const a = session.state.attestation;
  const busy = view.busy === 'attest';
  const svc = new URL(session.urls.attest).host;
  const choice = (value, title, say) => h('label.choice-row', {},
    h('input', { type: 'radio', name: 'att-level', checked: view.remote === value || null, onchange: () => { view.remote = value; } }),
    h('span', {}, h('b', {}, title), h('small', {}, say)));
  return h('div.att', {},
    h('h2', {}, 'Attestation'),
    h('p.soft', { style: 'font-size: 14px;' }, `The module signs a statement about itself with its device key, which never leaves it. The Manager checks the signature and the device certificate here; ${svc} can also confirm that Encedo issued this device and has not revoked it.`),
    h('div.att-levels', { role: 'radiogroup', 'aria-label': 'How far to check' },
      choice(false, 'In this browser', `The signature and the device certificate against the Encedo Root CA. Only the CA certificates are fetched from ${svc}.`),
      choice(true, `In this browser and at ${svc}`, 'Adds Encedo’s registry of issued devices and its revocation list. The statement and the device certificate are sent there; nothing else is.')),
    h('div.row', {}, h('button.button', { type: 'button', disabled: view.busy ? true : null, onclick: () => view.attest() },
      busy ? 'Attesting…' : a ? 'Attest again' : 'Attest the module')),
    a ? attestResult(session, view, a, svc) : null);
}

const DEVICE_REASON = {
  no_certificate: 'The module returned no device certificate.',
  key: 'The certificate is not for the key that signed the statement.',
  issuer: 'The certificate does not chain to an Encedo CA.',
  signature: 'A signature in the certificate chain does not check out.',
  not_device: 'The certificate is from Encedo, but not from a CA that issues devices.',
  root: 'The chain ends at a root other than the Encedo Root CA.',
  certificate: 'The certificate cannot be read.',
};

function attestResult(session, view, a, svc) {
  const at = new Date(a.at).toTimeString().slice(0, 8);
  const line = (mark, title, say, level) => h('div', {}, h(`span.${mark}`, {}, mark === 'ok' ? '✓' : mark === 'no' ? '✗' : '–'),
    h('div', {}, h('b', {}, title), h('p', {}, say)), h('span.lv', {}, level));
  const l = a.local;
  const local = l.ok
    ? line('ok', 'Signed by the module’s device key', `ES256, fresh nonce, issued ${at}${l.expired ? ', since expired' : ''}. Key ID ${l.skid}.`, 'level 1')
    : line('no', 'The statement does not check out', `Failed: ${l.failed.join(', ')}.`, 'level 1');
  const d = a.device;
  const device = d.ok
    ? line('ok', 'Device certificate issued by Encedo', d.chain.join(' → '), 'level 1 ext')
    : d.reason === 'unreachable'
      ? line('skip', 'Device certificate not checked', `The CA certificates could not be fetched from ${svc}.`, 'level 1 ext')
      : line(d.reason === 'no_certificate' ? 'skip' : 'no', 'Device certificate not confirmed', DEVICE_REASON[d.reason] ?? d.reason, 'level 1 ext');
  const r = a.remote;
  const remote = !r
    ? line('skip', `Not checked at ${svc}`, 'You chose to check in this browser only.', 'level 2')
    : r.status === 'unreachable'
      ? line('skip', `Not checked at ${svc}`, `${svc} cannot be reached.`, 'level 2')
      : r.status === 'valid'
        ? line('ok', 'Known to Encedo, not revoked', `${svc}, ${at}.`, 'level 2')
        : r.status === 'valid_unverified'
          ? line('ok', 'Known to Encedo', `${svc}, ${at}: the statement is valid; the device was checked against the registry, not a certificate.`, 'level 2')
          : line('no', `Refused by ${svc}`, `The answer was “${r.status}”.`, 'level 2');
  return h('div.stack-s', {},
    h('div.checks', {}, local, device, remote),
    h('div.row', {},
      h('button.button.small.plain', { type: 'button', onclick: () => view.download('jwt') }, 'Download the statement (JWT)'),
      a.crt ? h('button.button.small.plain', { type: 'button', onclick: () => view.download('crt') }, 'Download the device certificate') : null));
}

function healthCard(session, view) {
  const result = session.state.selftest;
  const busy = view.busy === 'selftest';
  return h('div.card', {},
    h('div.card-head', {}, h('span', {}, 'Health check'), h('span.v', {}, result ? 'run in this session' : 'not run yet')),
    h('div.card-body', {},
      h('p.soft', {}, 'Runs the module’s self-test on demand: a statistical test of the hardware random number generator and a known-answer test of each cryptographic algorithm. The module does not accept other requests while the test runs, which takes a few seconds. Each counter in the result is zero when no fault was found; any other value indicates a fault.'),
      h('div.row', {},
        h('button.button', { type: 'button', disabled: busy || null, onclick: () => view.runSelftest() }, busy ? 'Testing…' : 'Run the health check'))),
    result ? kvTable('Self-test', 'Result', healthRows(result)) : null,
    result?.repo_stats ? repoTable(result.repo_stats) : null);
}

/** A two-column table under a card body: what, its value, and the field the module named it by. */
function kvTable(what, value, rows, note = null) {
  return h('div', { style: 'border-top: 1px solid var(--rule);' },
    h('div.table-wrap', {}, h('table.kv', {}, colgroup(['40%', '32%', '28%']),
      h('thead', {}, h('tr', {}, h('th', {}, what), h('th', {}, value), h('th', {}, 'Field'))),
      h('tbody', {}, rows.map(([label, v, tone, key]) => h('tr', {},
        h('td', {}, label),
        h(tone ? `td.${tone}` : 'td', {}, v),
        h('td.mono.muted', {}, key ?? '')))))),
    note ? h('p.status-note', {}, note) : null);
}

/** What the key repository looks like inside, as the self-test found it. */
function repoTable(stats) {
  const bad = Number(stats.invalid ?? 0) !== 0;
  return kvTable('Key repository', 'Count', [
    ['Keys held', String(stats.total ?? '—'), '', 'total'],
    ['Slots deleted', String(stats.deleted ?? '—'), '', 'deleted'],
    ['Invalid', String(stats.invalid ?? '—'), bad ? 'risk' : '', 'invalid'],
    ['Fragmented', String(stats.fragmented ?? '—'), '', 'fragmented'],
    ['Free slots', String(stats.freeslots ?? '—'), '', 'freeslots'],
  ], 'Counted by the module itself. Deleted and fragmented slots are space once used by keys and are reused as keys are added and removed. The invalid count must stay at zero.');
}

function healthRows(result) {
  const named = HEALTH.filter(([key]) => key in result);
  const rest = Object.keys(result)
    .filter((key) => !HEALTH.some(([k]) => k === key) && typeof result[key] !== 'object')
    .map((key) => [key, key]);
  return [...named, ...rest].map(([key, label]) => [label, healthValue(key, result[key]), healthTone(key, result[key]), key]);
}

function healthValue(key, value) {
  if (key === 'kat_busy') return value ? 'running now' : 'done';
  if (key.endsWith('_ts')) return Number(value) > 0 ? new Date(Number(value) * 1000).toISOString().slice(0, 19).replace('T', ' ') : 'never';
  return Number(value) === 0 ? 'nothing wrong' : `reported ${value}`;
}

function healthTone(key, value) {
  if (key === 'kat_busy' || key.endsWith('_ts')) return '';
  return Number(value) === 0 ? '' : 'risk';
}

function tokensCard(session, view) {
  const tokens = session.tokens();
  const now = Math.floor(Date.now() / 1000);
  return h('div.card', {},
    h('div.card-head', {}, h('span', {}, 'Cached tokens in this session'), h('span.v', {}, `${tokens.length} token${tokens.length === 1 ? '' : 's'}`)),
    tokens.length
      ? h('div.table-wrap', {}, h('table.kv', {}, colgroup(['40%', '32%', '28%']),
          h('thead', {}, h('tr', {}, ['Operation', 'Scope', 'Valid for'].map((c) => h('th', {}, c)))),
          h('tbody', {}, tokens.map((t) => h('tr', {},
            h('td', {}, [t.scope].flat().map(scopeTitle).join(' + ')),
            h('td.mono', {}, [t.scope].flat().join(' ')),
            h('td', {}, t.exp - now > 0 ? `${Math.max(1, Math.round((t.exp - now) / 60))} min` : 'expired'))))))
      : h('div.card-body', {}, h('p.soft', {}, 'None. The next thing you ask for will need your password, or your phone.')),
    h('div.card-body', { style: 'border-top: 1px solid var(--rule);' },
      h('p.soft', {}, 'Each token authorises one kind of operation without a new password prompt until it expires. They are held in this browser tab only. Forgetting them is safe: the next operation asks for the password again.'),
      h('div.row', {}, h('button.button.small.plain', { type: 'button', disabled: !tokens.length || null, onclick: () => view.forgetTokens() }, 'Forget them'))));
}

function rebootCard(view) {
  const asked = view.confirmReboot;
  const busy = view.busy === 'reboot';
  return h('div.card', {},
    h('div.card-head', {}, h('span', {}, 'Reboot'), h('span.v', {}, 'the module, not this page')),
    h('div.card-body', {},
      h('p.soft', {}, 'Restarts the module. Both drives are locked, every token cached in this session is invalidated and the operation log continues in a new file. The module is unavailable for about 30 seconds; this page waits and reconnects when it is back. After the restart the clock is unset until the next check-in.'),
      asked
        ? h('div.row', {},
            h('button.button.exposed', { type: 'button', disabled: busy || null, onclick: () => view.reboot() }, busy ? 'Rebooting…' : 'Reboot the module'),
            h('button.button.plain', { type: 'button', onclick: () => view.cancelReboot() }, 'Leave it running'))
        : h('div.row', {}, h('button.button.exposed', { type: 'button', onclick: () => view.askReboot() }, 'Reboot the module'))));
}
