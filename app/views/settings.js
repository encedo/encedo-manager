// Settings: what each section has typed, and what its button does. A section
// sends only its own fields; what the module made of them is read back.

import { describeError, isEmail, checkOrigin, originAllows, sectorsToGb, parseStorage, parseStorageMode, bridgeName } from '../session.js';
import { assessPassword, ENFORCE_MIN } from '../passmeter.js';
import { wipedHomeUrl } from '../config.js';

export function createSettingsView({ session, paint, probeAgain, config }) {
  const view = {
    busy: null,            // the section whose button is working
    error: null,           // the configuration could not be read
    msg: null,             // { sec, kind: 'error' | 'notice', text }: under that section's buttons
    open: {},              // which sections are open, across repaints
    drafts: {},            // what each section has typed, until it is saved
    confirmWipe: false,

    hasDrives() { return session.state.model !== 'epa' && !session.state.playground; },

    predefs: null,         // the broker's names, asked once the backend answers
    /**
     * The second name bridge mode gives, or null when the switch is not shown: a firmware
     * that keeps the flag reports allow_bridge; only a PPA with a name of the owner's own
     * under ence.do has one, and that needs the broker's list (not known, not shown).
     */
    bridgeName() {
      const c = session.state.config;
      if (!view.hasDrives() || typeof c?.allow_bridge !== 'boolean') return null;
      if (view.predefs === null && session.state.online === true) {
        view.predefs = [];
        session.domainPredefs().then(({ names }) => { view.predefs = names; if (names.length) paint(); }, () => {});
      }
      return bridgeName(c.hostname, view.predefs);
    },

    /** A section's fields, as typed so far, or as the module has them. */
    draft(sec) {
      if (view.drafts[sec]) return view.drafts[sec];
      const c = session.state.config ?? {};
      const fresh = {
        owner: () => ({ user: c.user ?? '', email: c.email ?? '' }),
        password: () => ({ current: '', next: '', again: '' }),
        options: () => ({
          trusted_ts: Boolean(c.trusted_ts), trusted_backend: Boolean(c.trusted_backend), allow_keysearch: Boolean(c.allow_keysearch), dnsd: Boolean(c.dnsd), allow_bridge: Boolean(c.allow_bridge),
          origins: String(c.origin ?? '').split(/\s+/).filter(Boolean),
          hsts: c.http_option_hsts !== false, dos: Number(c.http_option_dosprot_mode ?? 0),   // the web server (owner, 2026-12-06: under Options)
        }),
      }[sec];
      view.drafts[sec] = fresh();
      return view.drafts[sec];
    },

    say(sec, kind, text) { view.msg = { sec, kind, text }; paint(); },

    async run(sec, fn, notice) {
      Object.assign(view, { busy: sec, msg: null });
      paint();
      try {
        await fn();
        delete view.drafts[sec];
        view.msg = notice ? { sec, kind: 'notice', text: notice } : null;
      } catch (e) {
        view.msg = { sec, kind: 'error', text: describeError(e) };
      }
      view.busy = null;
      paint();
    },

    /** Only the fields that differ from what the module has; nothing to send is said, not sent. */
    send(sec, patch) {
      const c = session.state.config ?? {};
      const changed = Object.fromEntries(Object.entries(patch).filter(([k, v]) => c[k] !== v));
      if (!Object.keys(changed).length) { view.say(sec, 'notice', 'Nothing changed.'); return Promise.resolve(); }
      return view.run(sec, () => session.saveConfig(changed), 'Saved.');
    },

    saveOwner() {
      const d = view.draft('owner');
      const user = d.user.trim(), email = d.email.trim();
      if (!user) return view.say('owner', 'error', 'Say what the module should call you.');
      if (email && !isEmail(email)) return view.say('owner', 'error', 'The e-mail is not an e-mail address.');
      return view.send('owner', email ? { user, email } : { user });
    },

    // -- web origins: this page and the module's own name stay on the list --------------
    mustAllow() {
      const here = typeof location !== 'undefined' && /^https?:$/.test(location.protocol) ? location.host : null;
      return [here, session.state.config?.hostname].filter(Boolean).map((x) => x.toLowerCase());
    },
    fixedOrigins() {
      const list = view.draft('options').origins.join(' ');
      return [...new Set(view.mustAllow())].filter((x) => !originAllows(list, x));
    },
    originText() { return [...view.fixedOrigins(), ...view.draft('options').origins].join(' '); },
    addOrigin(raw) {
      const v = String(raw ?? '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '');
      if (!v) return null;
      if (!checkOrigin(v).ok) return 'A host name, host:port or *.domain.';
      const list = view.draft('options').origins;
      if (!list.includes(v)) list.push(v);
      return null;
    },
    removeOrigin(i) { view.draft('options').origins.splice(i, 1); },

    saveOptions() {
      const d = view.draft('options');
      // an origin typed but not added yet is what was meant to be saved
      if (String(d.adding ?? '').trim()) {
        const problem = view.addOrigin(d.adding);
        if (problem) return view.say('options', 'error', `${d.adding.trim()}: ${problem}`);
        d.adding = '';
      }
      const origin = view.originText();
      const c = checkOrigin(origin, { mustAllow: view.mustAllow() });
      if (c.over) return view.say('options', 'error', 'The list of web origins is longer than the 127 characters the module keeps.');
      if (!c.ok) return view.say('options', 'error', 'The list of web origins needs a look.');
      const patch = { trusted_ts: d.trusted_ts, trusted_backend: d.trusted_backend, allow_keysearch: d.allow_keysearch, origin,
        http_option_hsts: d.hsts, http_option_dosprot_mode: d.dos };
      if (view.hasDrives()) patch.dnsd = d.dnsd;
      if (view.bridgeName()) patch.allow_bridge = d.allow_bridge;
      return view.send('options', patch);
    },

    // -- password ------------------------------------------------------------------------
    changePassword() {
      const d = view.draft('password');
      const master = session.state.master;
      if (!master && !d.current) return view.say('password', 'error', 'Type the current password first.');
      if (!d.next) return view.say('password', 'error', 'Type the new password.');
      if (assessPassword(d.next).score < ENFORCE_MIN) return view.say('password', 'error', 'The new password is too easy to guess. Three uncommon words, or 12 characters with capitals, a digit and a symbol.');
      if (d.next !== d.again) return view.say('password', 'error', 'The two new passwords are not the same.');
      return view.run('password', async () => {
        try {
          await session.changePassword(d.next, master ? null : d.current);
        } catch (e) {
          // The module answers a proof that does not check out with a 400 and keeps the password it had.
          if (e?.code === 'http_400') throw new Error('The current password is not right. Nothing was changed.');
          throw e;
        }
      }, null);
    },

    // -- drives (PPA), to read ------------------------------------------------------------
    totalGb() { return Math.max(2, sectorsToGb(parseStorage(session.state.status).reduce((sum, d) => sum + d.bytes / 512, 0))); },
    drivesNow() {
      const c = session.state.config ?? {};
      const m = parseStorageMode(c.storage_mode ?? 0x51);
      return { disk0Gb: Math.max(1, sectorsToGb(c.storage_disk0size)), show: m.show, rw: m.rw, xts: m.xts };
    },

    // -- the wipe ----------------------------------------------------------------------
    askWipe() { Object.assign(view, { confirmWipe: true, msg: null }); paint(); },
    cancelWipe() { Object.assign(view, { confirmWipe: false, msg: null }); paint(); },
    wipe(typed) {
      if (typed.trim().toUpperCase() !== 'WIPE') return view.say('wipe', 'error', 'Type WIPE to confirm, or keep everything.');
      return view.run('wipe', async () => {
        const home = wipedHomeUrl(config, session.state);   // before the wipe: it clears what says where the module is
        await session.wipeout();
        view.confirmWipe = false;
        if (home) { location.href = home; return; }          // it comes back as my.ence.do; the page there waits for it
        probeAgain();
      }, 'The module is wiped. It comes back waiting to be personalised.');
    },

    /** The configuration is read when this page shows, not at sign-in (DEV-535). */
    ensure() {
      if (session.state.config || view.busy || view.error) return;
      view.busy = 'load';
      queueMicrotask(() => session.refreshConfig()
        .catch((e) => { view.error = describeError(e); })
        .finally(() => { view.busy = null; paint(); }));
    },

    reset() {
      Object.assign(view, { busy: null, error: null, msg: null, open: {}, drafts: {}, confirmWipe: false });
    },
  };
  return view;
}
