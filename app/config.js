// Where the module and the broker are.
//
// Served from the module itself, the Manager talks to its own origin. Served
// from anywhere else (a dev server, a laptop), it talks to https://my.ence.do,
// the name every PPA answers to on its USB network, unless told otherwise:
//   ?hem=https://192.168.7.1          the module
//   ?broker=http://localhost:8080/mockbroker   the broker (dev only)
// A value given once is remembered in this browser; ?hem= (empty) forgets it.
//   ?service=1   sign-in (password, 24 words) and personalisation over plain http
//                (DEV-532): a service mode for repairing a module's TLS, never
//                remembered - every visit that wants it asks for it again.
//   ?releases=http://localhost:8080/mockpages   where the Manager's own releases are
//                (DEV-534): honoured for a module on this machine (the mock) only,
//                never remembered.
//   ?attest=http://localhost:8080/mockattest   the attestation service, likewise for the mock only
//   ?fwoffer=same   a test aid: the check-in offers the firmware the module runs (or ?fwoffer=<fws>
//                a given one), to try the offer and the install; never remembered

import { RELEASES } from './release.js';

export const DEFAULT_HEM = 'https://my.ence.do';
export const DEFAULT_BROKER = 'https://api.encedo.com';
export const DEFAULT_ATTEST = 'https://attest.encedo.com';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0']);

export function resolveConfig(loc = globalThis.location, storage = safeStorage()) {
  const params = new URLSearchParams(loc?.search ?? '');
  const pick = (key, fallback) => {
    if (params.has(key)) {
      const v = params.get(key).trim();
      if (v) { storage.set(key, v); return v; }
      storage.remove(key);
      return fallback();
    }
    return storage.get(key) ?? fallback();
  };
  const hem = pick('hem', () => servedFromDevice(loc) ? loc.origin : DEFAULT_HEM);
  const broker = pick('broker', () => DEFAULT_BROKER);
  const service = params.get('service') === '1';   // DEV-532: not remembered
  const url = hem.replace(/\/+$/, '');
  // DEV-534: the module this page talks to is the one that served it - the
  // only place a Manager update is offered. A page hosted elsewhere
  // (manager.playground.ence.do, a laptop) talks to a module it did not come from.
  const servedByModule = sameOrigin(url, loc);
  const releases = (isLoopback(url) && params.get('releases')?.trim()) || RELEASES;
  const attest = (isLoopback(url) && params.get('attest')?.trim()) || DEFAULT_ATTEST;
  const fwoffer = params.get('fwoffer')?.trim() || null;   // not remembered
  const where = LOCAL_HOSTS.has(loc?.hostname) ? 'dev server' : servedByModule ? 'served by the module' : 'hosted';
  return {
    hem: url, broker: broker.replace(/\/+$/, ''), servedFromDevice: servedFromDevice(loc), service,
    servedByModule, releases: releases.replace(/\/+$/, ''), attest: attest.replace(/\/+$/, ''), fwoffer, where,
  };
}

/**
 * Where a page the module served under another name belongs (owner, 2026-12-15). The firmware
 * puts `hostname` in its status only when the request's Host header does not start with the
 * name it is configured with: a module personalised as chris.ence.do and opened as
 * http://my.ence.do, or by its address, says so - and its https name is the one with the
 * certificate. Null for a page hosted elsewhere or on this machine, a module out of the box,
 * the service mode (plain http on purpose, DEV-532), a module whose HTTPS server is not
 * running (`https: false`), anything that is not a plain host name, and a page already at
 * https://<that name> (so a firmware that names itself cannot make the page reload for ever).
 * Over http and https alike (owner, 2026-12-19): which names are the module's own is the
 * firmware's to say - it leaves `hostname` out for the bridge name, chris.go.ence.do.
 */
export function ownNameUrl(config, status, loc = globalThis.location) {
  if (!config?.servedFromDevice || !config.servedByModule || config.service || !status || !loc) return null;
  if ('inited' in status || status.https === false) return null;
  const name = typeof status.hostname === 'string' ? status.hostname.trim().toLowerCase().replace(/\.$/, '') : '';
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name)) return null;
  if (loc.protocol === 'https:' && String(loc.hostname ?? '').toLowerCase() === name) return null;
  return `https://${name}${loc.pathname || '/'}${loc.hash ?? ''}`;
}

/**
 * Where the page goes after a wipe (owner, 2026-12-23). A wiped PPA answers as my.ence.do again,
 * with the certificate for that name, so a page that reached it by another name under ence.do
 * (dev.ence.do, chris.ence.do) would wait on that name for ever. Null for an EPA (it drops out
 * until it is pinned to its technical name again, on purpose), a playground module (it keeps its
 * name), a module reached by its address or already as my.ence.do, and the service mode.
 */
export function wipedHomeUrl(config, { model, playground } = {}, loc = globalThis.location) {
  if (!config || config.service || model !== 'ppa' || playground) return null;
  let host;
  try { host = new URL(config.hem).hostname.toLowerCase(); } catch { return null; }
  if (host === new URL(DEFAULT_HEM).hostname || !host.endsWith('.ence.do')) return null;
  return config.servedByModule ? `${DEFAULT_HEM}/` : `${loc?.pathname || '/'}?hem=${DEFAULT_HEM}`;
}

function sameOrigin(url, loc) {
  try { return Boolean(loc?.origin) && new URL(url).origin === loc.origin; } catch { return false; }
}

/** A module URL on this machine: a mock or a dev server, where plain http is the only way. */
export function isLoopback(url) {
  try { return LOCAL_HOSTS.has(new URL(url).hostname); } catch { return false; }
}

export function servedFromDevice(loc = globalThis.location) {
  if (!loc || !/^https?:$/.test(loc.protocol)) return false;
  return !LOCAL_HOSTS.has(loc.hostname);
}

function safeStorage() {
  const ls = (() => { try { return globalThis.localStorage; } catch { return null; } })();
  const key = (k) => `manager.${k}`;
  return {
    get: (k) => { try { return ls?.getItem(key(k)) ?? null; } catch { return null; } },
    set: (k, v) => { try { ls?.setItem(key(k), v); } catch { /* private mode */ } },
    remove: (k) => { try { ls?.removeItem(key(k)); } catch { /* private mode */ } },
  };
}
