// Personalising a module out of the box: the form, the steps, the proof.

import { h } from '../ui.js';
import { describeError, isPrefix, isOwnDomain, isEmail, ipProblem, toPem, parseStorage, sectorsToGb, gbToSectors, storageMode, parseStorageMode, checkOrigin, originAllows, DEFAULT_ORIGINS, PLAYGROUND_ORIGINS, ORIGIN_MAX, DEFAULT_IP, POLICIES, bridgeName, firmwareAtLeast, BRIDGE_FIRMWARE } from '../session.js';
import { VERSION } from '../version.js';
import { assessPassword, ENFORCE_MIN } from '../passmeter.js';
import { proofOfPersonalisation } from '../pdf.js';

export function createPersonaliseView({ session, paint, probeAgain, config, software }) {
  const view = {
    step: 'welcome',          // welcome | form; the rest follows session.state.setup
    page: 0,                  // which of view.pages() the form is on
    form: null,               // filled in when the form opens, from the module's status
    originHold: {},           // the web origin typed but not added yet, across repaints
    predefs: [],
    predefIp: DEFAULT_IP,     // where every name on the broker's list points in the ence.do DNS
    nameCheck: null,          // the name under ence.do: typing | checking | free | taken | reserved | bad | error | claimed
    nameError: null,
    busy: null,
    error: null,
    printed: false,
    proof: null,              // { url, name } once the PDF is built
    crt: { text: '', done: false, error: null },   // the certificate of a domain of the owner's own
    open: {},                 // which folded sections are open
    repaint: () => paint(),

    async start() {
      const disks = parseStorage(session.state.status);
      const totalGb = sectorsToGb(disks.reduce((sum, d) => sum + d.bytes / 512, 0));
      view.form ??= {
        user: '', email: '', password: '', password2: '',
        nameMode: session.state.model === 'epa' ? 'ence' : 'list', prefix: 'my', own: '', domain: '', ip: DEFAULT_IP,
        disk0Gb: Math.max(1, Math.min(totalGb - 1, Math.round(totalGb / 4) || 1)),
        show: true, rw: true, xts: false,
        trusted_ts: true, trusted_backend: true, allow_keysearch: true, dnsd: false,
        allow_bridge: false,     // bridge mode: off until the owner asks for it (it reaches the module from anywhere)
        cc_mode: 4,              // the temperature test off (owner, 2026-12-06); 0 would be CC mode
        policy: ['pubkey_in_search', 'pubkey_in_list'],
        csr_key: 'p-256',        // firmware 1.4 (DEV-547): the TLS key of a name of the owner's own
        upgrade: 'allowed',      // firmware 1.4 (DEV-557): firmware updates allowed, as every module before
        origins: [...(session.state.playground ? PLAYGROUND_ORIGINS : DEFAULT_ORIGINS)],   // what the owner keeps on the list; this page and the module's name go in front when it does not let them in
      };
      Object.assign(view, { step: 'form', page: 0, error: null });
      paint();
      if (!view.predefs.length) {
        const { names, ip } = await session.domainPredefs();
        Object.assign(view, { predefs: names, predefIp: ip });
        if (!view.predefs.includes(view.form.prefix) && view.predefs.length) view.form.prefix = view.predefs[0];
        paint();
      }
    },

    /** The steps of the form: a playground module has its name from the playground, so it skips that one. */
    pages() { return ['you', session.state.playground ? null : 'name', 'settings', 'check'].filter(Boolean); },
    get current() { return view.pages()[view.page]; },
    get epa() { return session.state.model === 'epa'; },
    get online() { return session.state.online === true; },

    /** fixed | keep | list | ence | domain, as session.nameMode() will read the form. */
    mode() { return session.nameMode({ nameMode: view.form.nameMode }); },
    setMode(mode) {
      view.form.nameMode = mode;
      if (mode === 'ence' && view.form.own) view.typedOwn(view.form.own, { now: true });
      paint();
    },

    /** The name the module will answer to. */
    hostname() {
      const f = view.form, mode = view.mode();
      if (mode === 'fixed' || mode === 'keep') return session.currentName();
      if (mode === 'domain') return f.domain.trim().toLowerCase() || '…';
      return `${(mode === 'list' ? f.prefix : f.own) || '…'}.ence.do`;
    },
    /** A PPA's own address is the owner's to set only with a name of their own; a name off the list points at the list's. */
    ipShown() { return view.hasDrives() && ['ence', 'domain'].includes(view.mode()); },
    ip() { return view.ipShown() ? (view.form.ip.trim() || DEFAULT_IP) : view.predefIp; },
    /** A name or domain of the owner's own needs an e-mail, its owner; a name from the list does not. */
    needsEmail() { const m = view.mode(); return m === 'ence' || m === 'domain'; },
    hasDrives() { return !view.epa && !session.state.playground; },
    /** The second name bridge mode gives: only a PPA with a name of the owner's own under ence.do has one, on a firmware that keeps the flag. */
    bridgeName() { return view.mode() === 'ence' && view.hasDrives() && firmwareAtLeast(session.state.version?.fwv, BRIDGE_FIRMWARE) ? bridgeName(view.hostname(), view.predefs) : null; },
    /** Firmware 1.4: the firmware update policy is offered (a playground module keeps what the playground gives it). */
    fw14Options() { return session.fw14 && !session.state.playground; },
    /** Firmware 1.4: the curve of the TLS key, when the module makes one for a name of the owner's own (DEV-547). */
    tlsKeyChoice() { return view.fw14Options() && !view.epa && ['ence', 'domain'].includes(view.mode()); },
    /** The one record a domain of the owner's own needs in their DNS. */
    dnsRecord() {
      const name = view.form.domain.trim().toLowerCase() || 'hsm.example.com';
      return view.epa ? `${name}  CNAME  ${session.currentName()}` : `${name}  A  ${view.ip().split('/')[0]}`;
    },

    /**
     * The name under ence.do as it is typed: asked of api.encedo.com 3 s after the
     * last key, so the broker sees one request per name, not one per letter.
     */
    typedOwn(value, { now = false } = {}) {
      const f = view.form;
      f.own = value.trim().toLowerCase();
      clearTimeout(view.checkTimer);
      view.nameError = null;
      if (!f.own) view.nameCheck = null;
      else if (!isPrefix(f.own)) view.nameCheck = 'bad';
      else {
        view.nameCheck = 'typing';
        const asked = f.own;
        view.checkTimer = setTimeout(async () => {
          view.nameCheck = 'checking';
          view.onName?.();
          try {
            const state = await session.nameState(asked);
            if (view.form?.own !== asked) return;
            view.nameCheck = state;
          } catch (e) {
            if (view.form?.own !== asked) return;
            Object.assign(view, { nameCheck: 'error', nameError: describeError(e) });
          }
          paint();
        }, now ? 0 : 3000);
      }
      view.onName?.();
    },
    /** A taken name the owner says is theirs: the broker confirms it by a link to the e-mail it is registered with. */
    claim() { view.nameCheck = 'claimed'; paint(); },
    unclaim() { view.form.own = ''; view.nameCheck = null; paint(); },

    /** What the origin list has to let in: this page, and the module under its new name. */
    mustAllow() {
      const here = typeof location !== 'undefined' && /^https?:$/.test(location.protocol) ? location.host : null;
      const name = view.hostname();
      return [here, name === '…' || name.startsWith('….') ? null : name].filter(Boolean);
    },
    /** The hosts the list has to carry in front, because what the owner kept does not let them in. */
    fixedOrigins() { const list = view.form.origins.join(' '); return [...new Set(view.mustAllow().map((x) => x.toLowerCase()))].filter((x) => !originAllows(list, x)); },
    origin() { return [...view.fixedOrigins(), ...view.form.origins].join(' '); },
    addOrigin(raw) {
      const v = String(raw ?? '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '');
      if (!v) return null;
      if (!checkOrigin(v).ok) return 'A host name, host:port or *.domain.';
      if (!view.form.origins.includes(v)) view.form.origins.push(v);
      return null;
    },
    removeOrigin(i) { view.form.origins.splice(i, 1); },

    /** Why the form cannot leave a step yet, or null. */
    problem(page = view.current) {
      const f = view.form;
      if (page === 'you') {
        if (!f.user.trim()) return 'Say what the module should call you.';
        if (f.email.trim() && !isEmail(f.email)) return 'The e-mail is not an e-mail address.';
        if (!f.password) return 'Choose a password.';
        if (assessPassword(f.password).score < ENFORCE_MIN) return 'The password is too easy to guess. Three uncommon words, or 12 characters with capitals, a digit and a symbol.';
        if (f.password !== f.password2) return 'The two passwords are not the same.';
      }
      if (page === 'name') {
        const mode = view.mode();
        if (mode === 'ence') {
          if (!isPrefix(f.own)) return 'Choose a name under ence.do: lower-case letters, digits and dashes.';
          if (view.nameCheck === 'taken') return `${f.own}.ence.do is taken. If it is yours, say so; otherwise choose another.`;
          if (view.nameCheck === 'reserved') return `${f.own}.ence.do is kept back by Encedo. Choose another name.`;
          if (view.nameCheck !== 'free' && view.nameCheck !== 'claimed') return 'Wait for api.encedo.com to say whether the name is free.';
        }
        if (mode === 'domain' && !isOwnDomain(f.domain)) return 'A full domain name outside ence.do, up to 55 characters.';
        if (view.ipShown() && ipProblem(f.ip)) return ipProblem(f.ip);
        if (view.needsEmail() && !isEmail(f.email)) return mode === 'domain' ? 'A domain of your own needs an e-mail: its owner.' : 'A name of your own needs an e-mail: the name is registered to it.';
      }
      if (page === 'settings') {
        const c = checkOrigin(view.origin(), { mustAllow: view.mustAllow() });
        if (c.over) return `The list of allowed web origins is longer than the ${ORIGIN_MAX} characters the module keeps.`;
        if (!c.ok) return 'The list of allowed web origins needs a look.';
      }
      return null;
    },

    next() {
      const problem = view.problem();
      if (problem) { view.error = problem; paint(); return; }
      Object.assign(view, { error: null, page: Math.min(view.page + 1, view.pages().length - 1) });
      paint();
    },
    prev() {
      if (view.page === 0) { view.back(); return; }
      Object.assign(view, { error: null, page: view.page - 1 });
      paint();
    },
    /** Back to an earlier step from the check, or forward only through steps that pass. */
    goto(name) {
      const to = view.pages().indexOf(name);
      if (to < 0) return;
      for (let i = view.page; i < to; i++) {
        const problem = view.problem(view.pages()[i]);
        if (problem) { Object.assign(view, { page: i, error: problem }); paint(); return; }
      }
      Object.assign(view, { page: to, error: null });
      paint();
    },

    back() { Object.assign(view, { step: 'welcome', page: 0, error: null }); paint(); },
    get software() { return software; },   // a module that shipped with old firmware gets current before its first use

    async submit() {
      const f = view.form;
      for (const page of view.pages()) {
        const problem = view.problem(page);
        if (problem) { Object.assign(view, { page: view.pages().indexOf(page), error: problem }); paint(); return; }
      }
      view.error = null;
      const mode = view.mode();
      const fields = {
        user: f.user.trim(), email: f.email.trim(), password: f.password,
        nameMode: mode, prefix: mode === 'list' ? f.prefix : f.own, domain: f.domain.trim().toLowerCase(),
        ip: view.ip(),
        storage_disk0size: gbToSectors(f.disk0Gb),
        storage_mode: storageMode({ show: f.show, rw: f.rw, xts: f.xts }),
        trusted_ts: f.trusted_ts, trusted_backend: f.trusted_backend, allow_keysearch: f.allow_keysearch,
        dnsd: view.hasDrives() && Boolean(f.dnsd), cc_mode: f.cc_mode ?? 0,
        ...(view.bridgeName() ? { allow_bridge: Boolean(f.allow_bridge) } : {}),
        policy: f.policy ?? [],
        ...(view.fw14Options() ? { upgrade: f.upgrade ?? 'allowed', csr_key: view.tlsKeyChoice() ? f.csr_key : 'p-256' } : {}),
        origin: view.origin().trim(),
      };
      Object.assign(view, { printed: false, proof: null, crt: { text: '', done: false, error: null } });
      try { await session.personalise(fields); }
      catch (e) { console.warn('[manager] personalisation failed', e); }   // state.setup says so
      paint();
    },

    /** The request a domain of the owner's own needs signed, as PEM. */
    csrPem() { return toPem(session.state.setup?.result?.csr ?? ''); },
    downloadCsr() {
      const r = session.state.setup.result;
      const url = URL.createObjectURL(new Blob([view.csrPem()], { type: 'application/pkcs10' }));
      const a = h('a', { href: url, download: `${r.hostname}.csr` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
    async importCrt(input) {
      Object.assign(view, { busy: 'crt' });
      view.crt.error = null;
      paint();
      try {
        const value = input instanceof Blob ? new Uint8Array(await input.arrayBuffer()) : input;
        await session.importCertificate(value);
        view.crt = { text: '', done: true, error: null };
      } catch (e) {
        view.crt.error = describeError(e);
      }
      view.busy = null;
      paint();
    },

    async retry() {
      view.busy = 'rollback';
      paint();
      try { await session.rollbackPersonalisation(); }
      catch (e) { view.error = describeError(e); }
      Object.assign(view, { busy: null, step: 'form', page: 0 });
      paint();
      probeAgain();
    },

    /** The proof, built once from what the init answered and what the module reports. */
    proofFile() {
      if (view.proof) return view.proof;
      const { setup, version, model, playground } = session.state;
      const r = setup.result, f = setup.fields, cfg = r.config ?? {};
      const disks = view.hasDrives() ? (() => {
        const total = sectorsToGb(parseStorage(session.state.status).reduce((sum, d) => sum + d.bytes / 512, 0));
        const gb = Math.round((f.storage_disk0size ?? 0) / 2097152);
        const m = parseStorageMode(f.storage_mode);
        return { regular: `${gb} GB, ${m.show ? (m.rw ? 'shown, writable' : 'shown, read-only') : 'hidden'}`, secure: `${Math.max(0, total - gb)} GB, ${m.xts ? 'XTS' : 'CTR'}` };
      })() : null;
      const bytes = proofOfPersonalisation({
        hostname: r.hostname, issued: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), instanceid: r.instanceid,
        serial: cfg.genuine_id, eid: cfg.eid, eid_sign: cfg.eid_sign,
        user: f.user, email: f.email,
        hardware: version?.hwv, firmware: version?.fwv,
        certificate: r.ownDomain ? (r.tls ? 'own, imported' : 'own, to be imported') : playground ? 'the playground’s' : r.tls ? 'issued by Encedo' : 'none yet',
        usb: model === 'epa' || playground ? null : f.ip, technical: model === 'epa' ? session.currentName() : null,
        options: [['Time from Encedo', f.trusted_ts], ['Remote management', f.trusted_backend], ['Key search, no token', f.allow_keysearch], ...(view.hasDrives() ? [['DNS on USB', f.dnsd]] : []), ...(typeof f.allow_bridge === 'boolean' ? [['Bridge mode', f.allow_bridge]] : [])],
        origin: f.origin,
        policy: [...POLICIES.map(([k, label]) => [label, (f.policy ?? []).includes(k)]), ['CC mode, all self-tests', !(f.cc_mode ?? 0)]],
        disks, words: r.words, version: VERSION,
      });
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      view.proof = { url, name: `proof-of-personalisation-${r.hostname}.pdf`, bytes };
      return view.proof;
    },

    download() {
      const { url, name } = view.proofFile();
      const a = h('a', { href: url, download: name });
      document.body.append(a); a.click(); a.remove();
      view.printed = true;
      paint();
    },

    print() {
      const { url } = view.proofFile();
      // The PDF is opened in a frame of its own and told to print, the way v1 did it.
      const frame = h('iframe', { src: url, style: 'position: fixed; width: 0; height: 0; border: 0; opacity: 0;', title: 'Proof of Personalisation' });
      frame.addEventListener('load', () => { try { frame.contentWindow.print(); } catch { window.open(url, '_blank'); } });
      document.body.append(frame);
      view.printed = true;
      paint();
    },

    async finish() {
      view.busy = 'finish';
      paint();
      try {
        const { reboot, hostname } = await session.finishPersonalisation();
        if (view.proof) URL.revokeObjectURL(view.proof.url);
        Object.assign(view, { step: 'welcome', page: 0, form: null, proof: null, printed: false, busy: null, nameCheck: null, crt: { text: '', done: false, error: null } });
        if (reboot && /ence\.do$/.test(new URL(session.urls.hem).hostname)) {
          // The module has gone down (finishPersonalisation waits for it); it comes back
          // under its new name, and this page follows it there and waits on the splash.
          location.href = config.servedFromDevice ? `https://${hostname}/` : `${location.pathname}?hem=https://${hostname}`;
        }
        probeAgain();
      } catch (e) {
        Object.assign(view, { busy: null, error: describeError(e) });
        paint();
      }
    },
  };
  return view;
}
