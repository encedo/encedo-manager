// Overview: what the module is, how it is doing, what needs a decision.

import { h, pageHead, statusGrid } from '../ui.js';
import { formatBytes, formatUptime } from '../session.js';
import { href, ROUTES } from '../router.js';

export function renderOverview(session) {
  const { state } = session;
  const v = state.version ?? {}, s = state.status ?? {}, health = state.health ?? {};
  const disks = session.disks();
  const exposed = disks.filter((d) => d.state !== 'locked');
  const hostname = state.config?.hostname || s.hostname || session.urls.hem.replace(/^https?:\/\//, '');

  const driveText = disks.length
    ? disks.map((d) => `disk${d.index} ${d.state === 'locked' ? 'locked' : d.state === 'rw' ? 'unlocked, read-write' : 'unlocked, read-only'}`).join(' · ')
    : 'no drive reported';
  // The list is read when the Phones page opens (DEV-535); before that the module said at sign-in whether one is paired.
  const phones = state.phones ? String(state.phones.length)
    : state.paired === true ? 'paired' : state.paired === false ? 'none' : state.online ? '—' : 'unknown while offline';
  const newfws = state.playground ? null : health.newfws;   // a playground module takes no firmware
  const firmware = newfws ? [`${v.fwv}`, h('span.muted', {}, ` · ${newfws} available`)] : v.fwv ?? '?';

  const title = exposed.length
    ? (exposed.length === 1 ? 'One drive is on the host.' : 'Both drives are on the host.')
    : 'The module is sealed and reachable.';
  const ledeParts = [];
  if (newfws) ledeParts.push(`Firmware ${newfws} is available.`);
  if (state.online === false) ledeParts.push('The Encedo backend is unreachable; the module works on its own.');

  const needs = [];
  if (newfws) needs.push(['Firmware ' + newfws + ' is available', 'Installing reboots the module and locks both drives.', 'Software', href(ROUTES.find((r) => r.id === 'software')), '']);
  for (const d of exposed) needs.push([`disk${d.index} is unlocked ${d.state === 'rw' ? 'read-write' : 'read-only'}`, 'Lock it when the host is done with it.', 'Secure drive', href(ROUTES.find((r) => r.id === 'drive')), 'exposed']);

  return [
    pageHead('Overview', title, ledeParts.join(' ') || null),
    h('div.card', {},
      statusGrid([
        // an EPA's hwv ends in @<MCU id>: the Hardware page has it, here it is only noise
        ['Module', `${v.conf ?? String(v.hwv ?? 'HEM').replace(/\s*@\S+$/, '')} · ${hostname}`],
        ['Firmware', firmware],
        ['Backend', state.online ? 'reachable · clock in sync' : state.online === false ? 'unreachable · working offline' : 'not checked', state.online ? '' : 'pending'],
        ['Secure drive', driveText, exposed.length ? 'risk' : ''],
        ['Paired phones', phones, state.phones || state.paired != null ? '' : 'pending'],
        ['Uptime', formatUptime(s.uptime) ?? '—'],
      ])),
    needs.length ? h('div.card', {},
      h('div.card-head', {}, h('span', {}, 'Needs you'), h('span.v', {}, String(needs.length))),
      h('div', {}, needs.map(([t, d, action, link, kind], i) =>
        h('div.between', { style: `padding: 18px 20px; ${i < needs.length - 1 ? 'border-bottom: 1px solid var(--rule);' : ''}` },
          h('div.stack-s', { style: 'gap: 4px;' }, h('b', { style: 'font-weight: 600;' }, t), h('span.soft', { style: 'font-size: 14px;' }, d)),
          h(`a.button.small${kind ? '.' + kind : ''}`, { href: link }, action))))) : null,
    disks.length ? h('dl', { style: 'display: flex; flex-direction: column; max-width: 860px;' },
      disks.map((d) => h('div.item', {}, h('dt', {}, `disk${d.index}`), h('dd', {}, `${formatBytes(d.bytes)} · ${d.state === 'locked' ? 'sealed' : 'on the host'}`)))) : null,
  ];
}
