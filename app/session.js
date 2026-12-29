// The Manager's view of one module, with no DOM in it: pages render from
// `session.state` and re-render on the 'change' event; Node tests drive it
// against a mock. Every network call goes through hem-sdk-js.

import { HEM, Attest, HemError, verifyLog, verifyLoggerKey, generateMnemonic, validateMnemonic, BIP39_WORDS, jwtParse } from '../sdk/hem-sdk.browser.js';

export { BIP39_WORDS, validateMnemonic };   // the sign-in with the 24 words suggests and checks them
import { isLoopback, DEFAULT_ATTEST } from './config.js';
import { RELEASES, UI_PUBLISHERS, fetchLatest, checkBundle, managerOffer } from './release.js';
import { VERSION } from './version.js';

/**
 * The sign-in proves the password or the phone and asks for no more than the
 * key list (owner, 2026-12-14): the overview needs no token, the keychain opens
 * on this one, and the settings, read seldom, ask for system:config when opened.
 */
export const SIGNIN_SCOPE = 'keymgmt:list';
/**
 * The 24 words are the rescue for a forgotten password, so their token is the one
 * that sets a new password; the module gives a master token no keymgmt:list anyway.
 */
export const MASTER_SCOPE = 'system:config';
export const SIGNIN_EXP = 3600;
/**
 * The token the module wants from the user and from nobody else: its settings
 * (POST /api/system/config, role U or M) and its phones (auth/ext/init, validate,
 * mac: role U). A token the phone approved names the app, not U, and is refused
 * with 403 - a phone does not manage phones. Signed in with the phone, these ask
 * for the password; the phone never holds this pair of scopes, so the cache cannot
 * hand its token out for them.
 */
export const USER_SCOPE = ['system:config', 'auth:ext:pair'];

export class Session extends EventTarget {
  #phoneRequest = null;      // the phone request in flight, so two never overlap
  #authRequest = null;       // the password question in flight, likewise
  #fwoffer = null;           // a test aid (?fwoffer=): the check-in is made to offer this firmware, see #offer
  #masterToken = null;       // the token the 24 words made: the cache may hand out a password one for the same scope
  #releases;                 // DEV-534: where the Manager's own releases are, and how to read them

  constructor({ hem, broker, service = false, servedByModule = false, releases = RELEASES, attest = DEFAULT_ATTEST, fwoffer = null }, { HEMClass = HEM, fetchImpl = (...a) => globalThis.fetch(...a), publishers = UI_PUBLISHERS } = {}) {
    super();
    this.urls = { hem, broker, attest };
    this.#fwoffer = fwoffer;
    this.#releases = { url: releases, servedByModule, fetchImpl, publishers };
    // DEV-532: the SDK does no sign-in (password, 24 words) and no personalisation over
    // plain http unless told to. The Manager tells it to only for a service visit
    // (?service=1, e.g. repairing the module's TLS) or a mock on this machine, and
    // then says so on every screen. To do: a diagnostic screen when the module
    // answers over http only (status.https false), instead of a bare error.
    const plainHttp = /^http:\/\//i.test(hem) && (service === true || isLoopback(hem));
    // DEV-535: a call without a token gets one from the SDK - cached, the remembered
    // password, or this session's token(scope): the password or the phone, asked here.
    this.hem = new HEMClass(hem, { broker, allowPlainHttpLogin: plainHttp, authorize: (scope) => this.token(scope) });
    this.state = {
      plainHttp,               // DEV-532: a sign-in may go over plain http (service mode): every screen says so
      phase: 'probing',        // probing | reachable | unpersonalised | signed-in
      model: null,             // 'ppa' | 'epa', read off the version once the module answers
      playground: false,       // a virtual module of the HEM Playground (see isPlayground)
      attempts: 0,
      rebootingSince: null,    // when an installed firmware or a wipe sent the module away
      rebootWhy: null,         // 'firmware' | 'wipe': what the splash says it is restarting for
      lastError: null,         // HemError from the last failed probe or action
      version: null,           // getVersion()
      status: null,            // getStatus()
      health: null,            // hemCheckin() answer, when the broker answered
      online: null,            // true: broker reachable; false: air-gapped; null: not tried
      paired: null,            // true when at least one phone is paired; null when unknown
      pairedCount: null,       // how many, when the module's keychain said (an anonymous search)
      mode: null,              // 'password' | 'phone' once signed in
      config: null,            // getConfig() once signed in
      phones: null,            // listExtAuth() once signed in and online
      keys: null,              // the keychain, once a page has asked for it
      logs: null,              // { ids, key, signed } once the log page has asked
      selftest: null,          // the last health check this session ran
      attestation: null,       // the last attestation this session ran: see attest()
      master: false,           // the settings were unlocked with the 24 words
      remember: false,         // the password is kept for this session, so only the first scope asks
      asking: null,            // { kind, scope, ... } while the person is being asked to authorise something
      setup: null,             // personalisation in progress: { step, status, fields, result, error }
      checkedInAt: null,       // when the broker last answered the check-in
      update: null,            // a software update in flight: { kind, source, version, step, loaded, total, size, result, error }
      release: null,           // DEV-534: { latest, error, checkedAt } once the Manager's release site was asked
    };
  }

  #set(patch) {
    Object.assign(this.state, patch);
    this.dispatchEvent(new Event('change'));
  }

  // -- reaching the module -----------------------------------------------------

  /** One version probe with a cancellable timeout. Resolves true when the module answered. */
  async probe({ timeoutMs = 2000, signal = null } = {}) {
    try {
      const version = await this.hem.getVersion({ timeoutMs, signal });
      const model = /EPA/i.test(String(version?.hwv ?? '')) ? 'epa' : 'ppa';
      this.#set({ version, model, playground: isPlayground(version), phase: this.state.phase === 'probing' ? 'reachable' : this.state.phase, lastError: null });
      return true;
    } catch (e) {
      if (e instanceof HemError && e.code === 'aborted' && signal?.aborted) throw e;
      this.#set({ attempts: this.state.attempts + 1, lastError: e });
      return false;
    }
  }

  /** Probe until the module answers or `signal` cancels. */
  async waitForDevice({ intervalMs = 2000, timeoutMs = 2000, signal = null } = {}) {
    while (!(await this.probe({ timeoutMs, signal }))) {
      await sleep(intervalMs, signal);
    }
  }

  /**
   * A test aid (?fwoffer=same, or a firmware's fws): the check-in answer is made to
   * offer that firmware, so the offer and the install can be tried with the firmware
   * the module already runs. Only what the page shows changes: the module's own
   * check-in, and the download from the backend, are the real ones.
   */
  #offer(health) {
    if (!this.#fwoffer || !health) return health;
    const fws = this.#fwoffer === 'same' ? this.state.version?.fws : this.#fwoffer;
    return fws ? { ...health, newfws: fws } : health;
  }

  /**
   * After the module answered: read its status, try the check-in, and ask the
   * broker whether a phone is paired. A broker that does not answer leaves the
   * session usable — password sign-in and everything on the module still work.
   */
  async prepare() {
    const status = await this.hem.getStatus({ timeoutMs: 5000 });
    let health = null, online = false, paired = null, checkedInAt = null;
    try {
      health = this.#offer(await this.hem.hemCheckin());
      online = true;
      checkedInAt = Date.now();
    } catch (e) {
      if (!(e instanceof HemError)) throw e;
    }
    // A module out of the box says so with `inited` in its status — the one
    // field a personalised module never sends. Nothing opens it until then.
    const phase = isUnpersonalised(status) ? 'unpersonalised'
      : this.state.phase === 'unpersonalised' ? 'reachable' : this.state.phase;
    this.#set({ status, health, online, paired, phase, checkedInAt, lastError: null, rebootingSince: null });
    if (online && phase !== 'unpersonalised') await this.checkPaired();
  }

  /**
   * Check in again: the backend says what software is newer than what the
   * module runs, and sets its clock. A broker that does not answer leaves the
   * last answer in place and says so through `online`.
   */
  async checkIn() {
    try {
      const health = this.#offer(await this.hem.hemCheckin());
      this.#set({ health, online: true, checkedInAt: Date.now(), lastError: null });
      return health;
    } catch (e) {
      if (!(e instanceof HemError)) throw e;
      // 409: the module is busy (formatting its drives, installing software) and answers only
      // status and version. That says nothing about the backend: the last answer stands.
      if (e.status === 409) return null;
      this.#set({ online: false, lastError: e });
      return null;
    }
  }

  /**
   * Ask the broker whether a phone is paired with this module — no token
   * needed, so the sign-in form can offer the phone. Asked again every time
   * the form is about to show, not once at start: a phone paired or unpaired
   * in the meantime changes the answer. Null when the broker could not say.
   */
  async checkPaired() {
    // The module itself first: a paired phone is a key whose description starts
    // with EXTAID, and an anonymous search finds it when allow_keysearch is on.
    // The broker may remember a pairing from before a reset; the module does not.
    let paired = null, pairedCount = null;
    try { pairedCount = (await this.hem.searchKeys(null, 'EXTAID')).list.length; paired = pairedCount > 0; }
    catch (e) { if (!(e instanceof HemError)) throw e; }
    if (paired === null && this.state.online) {
      try { paired = await this.hem.hasExtAuth(); } catch (e) { if (!(e instanceof HemError)) throw e; }
    }
    this.#set({ paired, pairedCount });
    return paired;
  }

  // -- signing in --------------------------------------------------------------

  /**
   * Sign in with the password. `remember` decides where the key derived from it
   * lives: kept for this session, so every operation that follows is authorised
   * without asking, or used for this one sign-in and let go, so each scope asks
   * again — as v1 did, with its tick unticked. Either way the tokens the module
   * issues are cached, so no scope is asked about twice.
   */
  async signIn(password, { remember = false } = {}) {
    // DEV-535: a sign-in starts from nothing: a token of the module's previous
    // boot (a reboot, a power cycle this page did not see) would be refused.
    this.hem.clearKeys();
    await this.#ensureClock();   // a module just started has no clock: the check-in sets it
    await this.hem.authorizePassword(password, SIGNIN_SCOPE, { expSeconds: SIGNIN_EXP, remember });
    this.#set({ remember });
    this.#afterSignIn('password');
  }

  async signInWithPhone({ signal = null, onPending = null, pollTimeout = 180_000 } = {}) {
    this.hem.clearKeys();   // DEV-535
    await this.#ensureClock();
    try {
      await this.hem.authorizeRemote(SIGNIN_SCOPE, { pollInterval: 2000, pollTimeout, onPending, signal });
    } catch (e) {
      // the broker said a phone is paired, then has none to ask: a pairing it remembers from before a reset
      if (e instanceof HemError && /^http_4/.test(e.code ?? '') && /\/notify\//.test(e.message)) {
        this.#set({ paired: false, pairedCount: 0 });
        throw new HemError('No phone to ask', { code: 'no_phone' });
      }
      throw e;
    }
    this.#afterSignIn('phone');
  }

  /**
   * Sign in with the 24 words, when the password is lost. What follows is
   * authorised by the master secret, so Settings can set a new password without
   * the old one.
   */
  async signInWithMaster(mnemonic) {
    this.hem.clearKeys();   // DEV-535
    await this.#ensureClock();
    await this.authorizeMaster(String(mnemonic ?? '').trim().toLowerCase().split(/\s+/).join(' '));
    this.#afterSignIn('master');
  }

  /**
   * Signed in: the token is the proof, the module accepted the password or the
   * phone. Nothing else is read here (owner, 2026-11-25): the configuration
   * when Settings shows it, the phones when the Phones page does.
   */
  #afterSignIn(mode) {
    this.#set({ phase: 'signed-in', mode, config: null, phones: null, lastError: null });
  }

  signOut() {
    this.hem.clearKeys();      // derived keys and every cached token, master included
    this.#set({ phase: 'reachable', mode: null, config: null, phones: null, keys: null, logs: null, master: false, remember: false, asking: null, lastError: null });
    if (this.state.online) this.checkPaired().catch(() => {});
  }

  /**
   * A token for `scope`. With a password session the cached derived key signs
   * a fresh request; with a phone session the phone is asked again.
   */
  async token(scope, opts = {}) {
    if (this.state.phase !== 'signed-in') throw new HemError('Not signed in', { code: 'not_signed_in' });
    await this.#ensureClock();
    // a password the person told this session to keep answers for the phone too
    if (this.state.mode === 'password' || this.state.remember) return this.askPassword(scope);
    return this.askPhone(scope, opts);
  }

  /**
   * A token the module takes from the user only (see USER_SCOPE). With the
   * password it is the SDK's usual pick; with the phone the password is asked
   * for, saying why. `master`: the 24 words' token will do as well (the settings,
   * not the phones), when the settings were unlocked with them.
   */
  async #userToken({ master = false } = {}) {
    if (this.state.mode !== 'phone') return undefined;
    if (master && this.state.master && this.#masterToken && (jwtParse(this.#masterToken)?.exp ?? 0) > Date.now() / 1000 + 10) return this.#masterToken;
    return this.askPassword(USER_SCOPE, { why: 'user' });
  }

  /**
   * Signed in with the phone, carry on with the password (owner, 2026-12-10): the
   * phone's tokens are dropped, since the cache would hand them out before a
   * password one, and from here on the session is a password session.
   */
  async switchToPassword() {
    if (this.state.phase !== 'signed-in' || this.state.mode !== 'phone') return;
    this.hem.clearCache();
    this.#masterToken = null;
    this.#set({ master: false });
    await this.askPassword(SIGNIN_SCOPE, { why: 'switch' });
    this.#set({ mode: 'password' });
  }

  /**
   * A module that has not been told the time since it started refuses a token
   * (403 - seen on a PPA after a reboot, 2026-11-25). /api/system/status says
   * so: no `time` until the clock is set, and the check-in sets it. Asked
   * before every new token (owner, 2026-11-25); a module that does not answer
   * the status is left to the token request to say so.
   */
  async #ensureClock() {
    let status;
    try { status = await this.hem.getStatus({ timeoutMs: 5000 }); } catch (e) { if (!(e instanceof HemError)) throw e; return; }
    this.#set({ status });
    if (status?.time !== undefined) return;
    if (!(await this.checkIn())) {
      throw new HemError('The module clock is not set and the Encedo backend is unreachable', { code: 'clock_unset' });
    }
  }

  /**
   * A token for `scope` with the password. A token already held costs nothing,
   * and so does a password this session was told to remember. Otherwise the
   * person is asked for it, for this operation, with what it is for spelled
   * out — `state.asking` carries the question and the page draws it.
   */
  async askPassword(scope, { why = null } = {}) {
    try {
      return await this.hem.authorizePassword(null, scope);       // cached token, or a remembered key
    } catch (e) {
      if (!(e instanceof HemError) || e.code !== 'auth_password_required') throw e;
    }
    await this.#oneQuestion();
    const run = this.#askPasswordOnce(scope, why);
    this.#authRequest = run;
    try {
      return await run;
    } finally {
      if (this.#authRequest === run) this.#authRequest = null;
    }
  }

  /**
   * One question on screen at a time, the password's or the phone's: both are
   * drawn from `state.asking`, so a second one would cover the first and leave
   * it unanswerable (signed in with the phone, a page can need both at once).
   */
  async #oneQuestion() {
    for (let busy; (busy = this.#authRequest ?? this.#phoneRequest);) await busy.catch(() => {});
  }

  #askPasswordOnce(scope, why = null) {
    return new Promise((resolve, reject) => {
      const asking = {
        kind: 'password',
        scope,
        why,                    // 'user': the module takes only the password for it; 'switch': the phone is put aside
        since: Date.now(),
        // Answering it: the password, and whether to stop being asked.
        submit: (password, remember = false) => {
          this.#set({ asking: null });
          this.hem.authorizePassword(password, scope, { expSeconds: SIGNIN_EXP, remember })
            .then((token) => { if (remember) this.#set({ remember: true }); resolve(token); })
            .catch(reject);
        },
        cancel: () => {
          this.#set({ asking: null });
          reject(new HemError('Cancelled', { code: 'aborted' }));
        },
      };
      this.#set({ asking });
    });
  }

  /**
   * A token for `scope` from the phone. The SDK answers from its cache when it
   * can; otherwise the phone gets a request, and while it is being waited for
   * `state.asking` says which scope, until when, and how to give up — so the
   * page can tell the person to pick the phone up. One request at a time: a
   * second scope waits for the first to finish rather than sending two pushes.
   */
  async askPhone(scope, opts = {}) {
    // One at a time: a second scope waits rather than putting a second request
    // on a phone that is already showing one.
    await this.#oneQuestion();
    const run = this.#askPhoneOnce(scope, opts);
    this.#phoneRequest = run;
    try {
      return await run;
    } finally {
      if (this.#phoneRequest === run) this.#phoneRequest = null;
    }
  }

  async #askPhoneOnce(scope, { pollTimeout = 180_000, signal = null, ...opts }) {
    const ctl = new AbortController();
    signal?.addEventListener('abort', () => ctl.abort(), { once: true });
    let done, toPassword = false;
    // `onEvent` fires when the SDK has actually put a request on the broker —
    // that is the moment a phone starts ringing, and the only moment worth
    // covering the page for. A token the SDK still holds never gets that far,
    // so nothing flashes on screen for it. Whether a token is still good is
    // the SDK's own question: asking it here as well, against this browser's
    // clock rather than the module's, is how a module whose clock is behind
    // ends up asking the phone for something it had already been given.
    const asking = {
      kind: 'phone',          // main.js ticks the seconds down for this kind only
      scope, since: Date.now(), until: Date.now() + pollTimeout,
      cancel: () => ctl.abort(),
      // the password for this one instead (owner, 2026-12-10): the request on the phone is withdrawn
      usePassword: () => { toPassword = true; ctl.abort(); },
      get done() { return done; },
    };
    done = this.hem.authorizeRemote(scope, {
      pollInterval: 2000, pollTimeout, ...opts, signal: ctl.signal,
      onEvent: () => this.#set({ asking }),
    });
    try {
      return await done;
    } catch (e) {
      if (!toPassword || !(e instanceof HemError) || e.code !== 'aborted') throw e;
      this.#set({ asking: null });
      return this.#askPasswordOnce(scope);   // straight away: this request still holds the queue
    } finally {
      if (this.state.asking === asking) this.#set({ asking: null });
    }
  }

  // -- the module --------------------------------------------------------------

  async refreshStatus() {
    const status = await this.hem.getStatus({ timeoutMs: 5000 });
    this.#set({ status, lastError: null });
    return status;
  }

  /**
   * The status, asked every few seconds while signed in (owner, 2026-11-25):
   * what the pages show - drives, temperature, failure state. A reboot is not
   * judged from it: the SDK tells one by the module's spk (DEV-535) and asks
   * for the password again at the next operation. A module that does not
   * answer leaves things as they are.
   */
  async pollStatus() {
    let status;
    try { status = await this.hem.getStatus({ timeoutMs: 5000 }); } catch (e) { if (!(e instanceof HemError)) throw e; return null; }
    this.#set({ status });
    return status;
  }

  /** Disks from getStatus(): [{ index, bytes, state }] with state locked | ro | rw. */
  disks() { return parseStorage(this.state.status); }

  async unlockDisk(index, mode = 'ro') {
    const scope = mode === 'rw' ? `storage:disk${index}:rw` : `storage:disk${index}`;
    await this.hem.unlockStorage(await this.token(scope));
    await this.refreshStatus();
  }

  async lockDisk(index) {
    await this.hem.lockStorage(await this.token(`storage:disk${index}:rw`));
    await this.refreshStatus();
  }

  // -- the keychain ------------------------------------------------------------

  /**
   * Every key in the repository. The device answers 15 slots a page and says
   * how many records it holds, so this asks again from `offset + listed` until
   * it has them all; a PPA keychain is small enough that the page can then
   * search it without asking. A record that fails its check takes a slot and
   * is not listed.
   *
   * The list asks for the public keys too: a module personalised with the
   * `pubkey_in_list` policy gives them on the `keymgmt:list` token, so opening a
   * key needs no second token; one without the policy ignores the request.
   */
  async loadKeys() {
    let page = await this.hem.listKeys(undefined, { returnPubkey: true });
    const list = [...page.list];
    let next = page.offset + page.listed;
    while (next < page.total && page.listed) {
      page = await this.hem.listKeys(undefined, { offset: next, returnPubkey: true });
      list.push(...page.list);
      next = page.offset + page.listed;
    }
    const keys = list.map(describeKey);
    this.#set({ keys, lastError: null });
    return keys;
  }

  /**
   * Keys whose description starts with `pattern`, matched by the device rather
   * than here — this is how a paired phone's keychain entry is found ('EXTAID'
   * + pid). A device with nothing to show answers 404, which is emptiness, not
   * a failure.
   */
  async findKeys(pattern) {
    try {
      return (await this.hem.searchKeys(undefined, pattern)).list.map(describeKey);
    } catch (e) {
      if (e instanceof HemError && e.code === 'http_404') return [];
      throw e;
    }
  }

  /**
   * Type and public key of one entry. The list has it when the module's policy
   * lets the list carry public keys; otherwise (or for a TLS / attestation DER
   * record, which the list never carries) the module is asked for this key
   * alone, on a `keymgmt:get` token.
   */
  async keyPublic(kid) {
    const listed = this.state.keys?.find((k) => k.kid === kid);
    if (listed?.pubkey) return { kid, type: listed.type, pubkey: listed.pubkey, updated: listed.updated };
    const key = await this.hem.getKeyPublicInfo(undefined, kid);
    const pub = key.pubkey ?? key.der;
    return { kid, type: [...key.flags, key.type].join(','), pubkey: pub ? bytesToB64(pub) : '', updated: key.updated };
  }

  /**
   * Generate a key pair inside the module; the private half never comes out.
   * `descr` is the description field as base64 — it is bytes on the device, and
   * a caller that has text to put there encodes it with toB64Text() first.
   */
  async createKey({ label, type, mode = null, descr = '', nbf = null, exp = null, approvers = null, descrLocked = false }) {
    // Firmware 1.4: a key with approvers gets DESCR_RO from the module itself; asked for, it is a name of the mode.
    const policy = approvers?.length ? { approvers } : null;
    const fullMode = [mode, descrLocked && !policy ? 'DESCR_RO' : null].filter(Boolean).join(',') || null;
    const { kid } = await this.hem.createKeyPair(undefined, asLabel(label), type, { descr: descrBytes(descr), mode: fullMode, nbf, exp, policy });
    await this.loadKeys();
    return kid;
  }

  /** Firmware 1.4: disable a key (it stays, nothing can use it) or enable it again. */
  async setKeyEnabled(kid, enabled) {
    await this.hem.updateKey(undefined, kid, { enabled: Boolean(enabled) });
    await this.loadKeys();
  }

  /** Whether the module runs firmware 1.4 or later: key limits, phone approval, an install approved by Encedo. */
  get fw14() { return firmwareAtLeast(this.state.version?.fwv, FW14); }

  /** The keys whose signatures this phone (its key's kid) approves (firmware 1.4). */
  approvedBy(phoneKid) {
    return phoneKid ? (this.state.keys ?? []).filter((k) => k.approvers?.includes(phoneKid)) : [];
  }

  /**
   * What unpairing a phone does to the keys it approves: for each, the other
   * phones on its list that are still paired. None left: the key never signs
   * again - its list cannot be changed (DEV-489).
   */
  unpairEffect(phoneKid) {
    const paired = new Map(this.pairedPhones().filter((p) => p.kid).map((p) => [p.kid, p.label || 'a phone']));
    return this.approvedBy(phoneKid).map((key) => ({
      key,
      others: key.approvers.filter((kid) => kid !== phoneKid && paired.has(kid)).map((kid) => paired.get(kid)),
    }));
  }

  /** Import someone else's public key, pasted as base64 or hex. */
  async importKey({ label, type, mode = null, pubkey, descr = '' }) {
    const bytes = parseKeyBytes(pubkey);
    const { kid } = await this.hem.importPublicKey(undefined, asLabel(label), type, bytes, { descr: descrBytes(descr), mode });
    await this.loadKeys();
    return kid;
  }

  /**
   * Label and description are the only parts of a key that can change. The
   * description goes to the module only when it changed: firmware with DEV-519
   * keeps what is not sent, and refuses any description for a paired phone's
   * entry (409) - its label can still change.
   */
  async renameKey(kid, label, descr) {
    const bytes = descrBytes(descr);
    const before = this.state.keys?.find((k) => k.kid === kid)?.descrB64 ?? null;
    const now = bytes?.length ? bytesToB64(bytes) : '';
    const locked = this.state.keys?.find((k) => k.kid === kid)?.descrLocked;   // DESCR_RO: a new description is 409
    const changed = !locked && (before === null || now !== (before ?? ''));
    await this.hem.updateKey(undefined, kid, asLabel(label), changed ? bytes : undefined);
    await this.loadKeys();
  }

  async removeKey(kid) {
    await this.hem.deleteKey(undefined, kid);
    await this.loadKeys();
  }

  /**
   * E-mail a share code to someone. This is the one keychain action that needs
   * the backend; air-gapped, the code is copied out of the page by hand.
   */
  async shareKeyByEmail(email, code) {
    if (!this.state.online) throw new HemError('The Encedo backend is unreachable', { code: 'broker_error' });
    return this.hem.broker.shareEmailPubkey(email, code);
  }

  // -- paired phones -----------------------------------------------------------

  /**
   * Every phone this module knows, from both places a pairing lives: the
   * keychain, where the phone's key sits with 'EXTAID' + pid for a description,
   * and the broker, which routes requests to it. The two agree when nothing
   * went wrong; a phone in one place only is shown as such, not hidden.
   * `atBroker` is null while the broker has not been asked (offline).
   */
  pairedPhones() {
    if (!this.state.keys) return [];                    // not until the keychain is read
    const keys = this.state.keys.filter((k) => k.phone);
    const listed = this.state.phones;                   // null: not asked
    const byPid = new Map(listed?.map((p) => [String(p.pid), p]) ?? []);
    const phones = keys.map((k) => ({
      kid: k.kid,
      pid: k.phone,
      label: k.label || byPid.get(k.phone)?.label || '',
      created: k.created,
      updated: k.updated,
      inKeychain: true,
      atBroker: listed ? byPid.has(k.phone) : null,
    }));
    const known = new Set(keys.map((k) => k.phone));
    for (const p of listed ?? []) {
      if (known.has(String(p.pid))) continue;
      phones.push({ kid: null, pid: String(p.pid), label: p.label || '', created: null, updated: null, inKeychain: false, atBroker: true });
    }
    return phones;
  }

  /** Ask the broker again which phones it routes to. Needs the backend. */
  async refreshPhones() {
    if (!this.state.online) return this.state.phones;
    let phones;
    // The broker answers 404 for a module that has never had a phone (a fresh one, 2026-12-06): no list is none.
    try { phones = await this.hem.listExtAuth(await this.#userToken()); } catch (e) { if (e instanceof HemError && e.code === 'http_404') phones = []; else throw e; }
    this.#set({ phones, paired: phones.length > 0, pairedCount: phones.length, lastError: null });
    return phones;
  }

  /**
   * Pair a phone. The module makes a challenge, the broker turns it into a
   * one-time link, and `onQrCode` gets the exact JSON the Encedo Mobile
   * Authenticator scans: that link, a hash of the challenge, and who the
   * module belongs to. Then this waits for the phone; `signal` gives up.
   * When the phone answers, `onReply(code)` gets the six digits it shows
   * (pairingCode of its reply) and resolves true when the person says they
   * match; false stops the pairing before the module learns the phone's key.
   * Once the module has checked the phone's reply, the phone is a key in the
   * keychain and a subscriber at the broker, and both lists are read again.
   */
  async pairPhone({ onQrCode = null, onReply = null, onPending = null, signal = null, pollInterval = 2000, pollTimeout = 60_000 } = {}) {
    if (!this.state.online) throw new HemError('The Encedo backend is unreachable', { code: 'broker_error' });
    const result = await this.hem.registerExtAuth(await this.#userToken(), { onQrCode, onReply, onPending, signal, pollInterval, pollTimeout });
    await this.loadKeys();
    await this.refreshPhones().catch((e) => { if (!(e instanceof HemError)) throw e; });
    return result;
  }

  /**
   * Unpair a phone: gone from the broker, so nothing is routed to it, and gone
   * from the keychain, so the module would not believe it anyway. Offline, the
   * key still goes — that is the half that revokes — and the broker is told
   * when it next answers; the return value says which halves were done.
   */
  async unpairPhone({ pid, kid }, { skipBroker = false } = {}) {
    const done = { broker: false, key: false };
    if (pid && this.state.online && !skipBroker) {
      try {
        await this.hem.deleteExtAuth(await this.#userToken(), pid);
        done.broker = true;
      } catch (e) {
        // The broker refusing (4xx: unknown pid, a subscription already gone)
        // is not a reason to keep the key. The caller asks the person and, on
        // yes, comes back with skipBroker — as if the refusal had not happened.
        if (e instanceof HemError && e.status >= 400 && e.status < 500) {
          throw new HemError(`The Encedo backend refused to unpair it (HTTP ${e.status})`, { code: 'broker_refused', status: e.status, data: e.data });
        }
        throw e;
      }
    }
    if (kid) {
      await this.hem.deleteKey(undefined, kid);
      done.key = true;
    }
    if (this.state.keys) await this.loadKeys();
    await this.refreshPhones().catch((e) => { if (!(e instanceof HemError)) throw e; });
    return done;
  }

  /**
   * A connection test (owner, 2026-12-07): the broker pushes eight digits to one
   * phone and the Authenticator shows them. Resolves { code, at } once FCM took
   * it; what went wrong comes back as a HemError with a sentence a person can act on.
   */
  async testPhone(pid) {
    if (!this.state.online) throw new HemError('The Encedo backend is unreachable', { code: 'broker_error' });
    try {
      const { code } = await this.hem.testExtAuth(await this.#userToken(), pid);
      return { code, at: Date.now() };
    } catch (e) {
      const say = (m, code) => new HemError(m, { code, status: e.status });
      if (e?.code === 'http_409') throw say('Not sent. The push service no longer knows this phone: the app was removed or reinstalled. Unpair it and pair it again.', 'test_token');
      if (e?.code === 'http_429') throw say('Not sent: one test a minute per phone. Try again shortly.', 'test_wait');
      if (e?.code === 'http_404' || e?.code === 'http_406') throw say('Not sent. The broker does not route to this phone.', 'test_unknown');
      if (e?.code === 'http_502') throw say('Not sent. The push service did not take it; try again in a minute.', 'test_fcm');
      throw e;
    }
  }

  // -- software --------------------------------------------------------------------

  /**
   * Update the firmware, from the backend (`version` as the check-in named it)
   * or from a file (`bytes`). The steps are the ones v1 took: download, upload
   * with progress, the module's own check of the signature (polled, it runs in
   * the background), install. Installing reboots the module: drives lock,
   * tokens die, and this browser starts over from the probe. `state.update`
   * follows every step so the page can draw it.
   */
  updateFirmware({ version = null, bytes = null, signal = null, pollInterval = 4000 } = {}) {
    return this.#runUpdate('firmware', { version, bytes, signal, pollInterval });
  }

  /**
   * Update the Manager the module serves, with `release` (latest.json as
   * managerOffer() gives it) from the release site - DEV-534: no longer from
   * the backend - or with `bytes`. Same steps; afterwards the page reloads itself.
   */
  updateManager({ release = null, bytes = null, signal = null, pollInterval = 4000 } = {}) {
    return this.#runUpdate('manager', { release, bytes, signal, pollInterval });
  }

  async #runUpdate(kind, { version = null, release = null, bytes, signal, pollInterval }) {
    if (this.state.update && !['done', 'failed'].includes(this.state.update.step)) {
      throw new HemError('Another update is in progress', { code: 'update_busy' });
    }
    const source = bytes ? 'file' : kind === 'manager' ? 'pages' : 'backend';
    if (source === 'backend' && !this.state.online) throw new HemError('The Encedo backend is unreachable', { code: 'broker_error' });
    if (source === 'backend' && !version) throw new HemError('Nothing newer to install', { code: 'nothing_newer' });
    if (source === 'pages' && !this.offersManagerUpdate) throw new HemError('Only the Manager a PPA serves itself is updated here', { code: 'not_served_by_module' });
    if (source === 'pages' && !release) throw new HemError('Nothing newer to install', { code: 'nothing_newer' });
    if (release) version = release.version;
    // `since` is when the current step began: the page counts the seconds of the long ones
    const step = (patch) => this.#set({ update: { ...this.state.update, ...patch, ...(patch.step && patch.step !== this.state.update?.step ? { since: Date.now() } : {}) } });
    // `approve`: the step of Encedo's approval is shown - a module on firmware 1.4 (DEV-530)
    this.#set({ update: { kind, source, version, step: source === 'file' ? 'upload' : 'download', since: Date.now(), loaded: 0, total: bytes?.length ?? 0, size: bytes?.length ?? 0, result: null, error: null, approve: kind === 'firmware' && this.fw14 } });
    try {
      // An unpersonalised module takes an upgrade without a token — that is how
      // a module that shipped with old firmware gets current before its first use.
      const token = this.state.phase === 'signed-in' ? undefined : null;   // DEV-535: undefined = the SDK picks it
      let image = bytes;
      if (source !== 'file') {
        image = source === 'pages'
          ? await this.#downloadRelease(release, signal)
          : await this.hem.broker.download('firmware', version, { signal });
        step({ step: 'upload', size: image.length, total: image.length });
      }
      const onProgress = (loaded, total) => step({ loaded, total });
      if (kind === 'firmware') await this.hem.uploadFirmware(token, image, { onProgress, signal });
      else await this.hem.uploadUi(token, image, { onProgress, signal });
      step({ step: 'verify', loaded: image.length });
      const result = kind === 'firmware'
        ? await this.hem.waitFirmwareCheck(token, { pollInterval, signal })
        : await this.hem.waitUiCheck(token, { pollInterval, signal });
      // Firmware 1.4 (DEV-530): the check hands over a challenge, which Encedo approves for this
      // module and this release; the answer goes to the module within 60 s, and only once.
      let approval = null;
      if (kind === 'firmware' && result && typeof result === 'object') {
        step({ step: 'approve', approve: true });
        approval = await this.hem.broker.firmwareValidate(result);
      }
      step({ step: 'install', result: result === true ? true : null });
      if (kind === 'firmware') {
        await this.hem.installFirmware(token, approval ? { approval } : {});
        // The module reboots into the new firmware. Everything unlocked locks and every token dies with it.
        this.hem.clearKeys();
        step({ step: 'done' });
        // It answers for a moment longer on the old firmware: a probe now would find it
        // up and nothing would look again (2026-12-04, PPA). Wait until it is gone.
        // Installing takes a dozen seconds or so before the module drops away (2026-12-04, PPA).
        await this.#waitGone({ signal, maxMs: 60_000 });
        // Then it is away for up to 45 s: the page says it is restarting, not that it does not answer.
        this.#set({ phase: 'probing', attempts: 0, rebootingSince: Date.now(), rebootWhy: 'firmware', status: null, keys: null, logs: null, selftest: null, attestation: null, mode: null, config: null, master: false });
      } else {
        await this.hem.installUi(token);
        step({ step: 'done' });
      }
      return this.state.update;
    } catch (e) {
      step({ step: 'failed', error: updateError(e, kind, this.state.update?.step) });
      throw this.state.update.error;
    }
  }

  /**
   * Ask until the module stops answering (true), or `maxMs` passes (false). With
   * `wiped`, the status is asked instead, and a module already back out of the box
   * (`inited` in its status) counts as done too (false: it was never seen gone).
   */
  async #waitGone({ signal = null, maxMs = 60_000, intervalMs = 1500, wiped = false } = {}) {
    const until = Date.now() + maxMs;
    let misses = 0;
    while (Date.now() < until) {
      try {
        if (wiped) { if ('inited' in (await this.hem.getStatus({ timeoutMs: 2000, signal }) ?? {})) return false; }
        else await this.hem.getVersion({ timeoutMs: 2000, signal });
        misses = 0;
      } catch (e) {
        if (e instanceof HemError && e.code === 'aborted' && signal?.aborted) throw e;
        if (++misses >= 2) return true;   // one lost answer is not a reboot; two in a row are
      }
      await sleep(intervalMs, signal);
    }
    return false;
  }

  /** Forget a finished or failed update, so the page shows the buttons again. */
  clearUpdate() { this.#set({ update: null }); }

  // -- the Manager's own releases (DEV-534) ------------------------------------------

  /**
   * A Manager update is offered only by the Manager a PPA serves itself: not
   * by a page hosted elsewhere (manager.playground.ence.do is updated by its
   * admin), not to a playground module, not on an EPA, which keeps no Manager.
   */
  get offersManagerUpdate() {
    const { version, playground, model } = this.state;
    return this.#releases.servedByModule && Boolean(version) && !playground && model === 'ppa';
  }

  /**
   * Ask the release site what the latest Manager is - once a page load, or
   * again when `force`d. Never throws: a site that does not answer is a state
   * the page shows, as the backend's is.
   */
  async checkRelease({ force = false, timeoutMs = 5000 } = {}) {
    if (!this.offersManagerUpdate) return null;
    if (this.state.release && !force) return this.state.release;
    let release;
    try {
      const latest = await fetchLatest(this.#releases.url, { fetchImpl: this.#releases.fetchImpl, timeoutMs });
      release = { latest, error: null, checkedAt: Date.now() };
    } catch (e) {
      release = { latest: null, error: e?.message ?? String(e), checkedAt: Date.now() };
    }
    this.#set({ release });
    return release;
  }

  /** What to say about the Manager: see managerOffer() in release.js. */
  managerOffer() {
    return managerOffer({
      eligible: this.offersManagerUpdate,
      release: this.state.release,
      newuis: this.state.health?.newuis || null,
      installedUis: this.state.version?.uis || null,
      version: VERSION,
    });
  }

  /** The tar latest.json names, from the release site, checked before it goes anywhere. */
  async #downloadRelease(latest, signal) {
    let bytes;
    try {
      const res = await this.#releases.fetchImpl(latest.tar.url, { credentials: 'omit', signal });
      if (!res.ok) throw new Error(`the release site answered ${res.status}`);
      bytes = new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      if (signal?.aborted) throw new HemError('Cancelled', { code: 'aborted' });
      throw new HemError(e?.message ?? String(e), { code: 'release_site' });
    }
    const wrong = await checkBundle(bytes, latest, this.#releases.publishers);
    if (wrong) throw new HemError(wrong, { code: 'bundle_refused' });
    return bytes;
  }

  // -- personalisation -----------------------------------------------------------

  /**
   * The names the broker hands out for free, and the address they all point at
   * in the ence.do DNS: { names: ['my', 'dev', ...], ip: '192.168.7.1' }. A
   * module under one of them keeps that address. Offline: no names, the address
   * my.ence.do has.
   */
  async domainPredefs() {
    const none = { names: [], ip: DEFAULT_IP };
    if (!this.state.online) return none;
    try {
      const answer = await this.hem.broker.domainPredefs();
      const ip = typeof answer?.ip === 'string' && answer.ip ? answer.ip.replace(/\/\d+$/, '') : DEFAULT_IP;
      return { names: Array.isArray(answer?.prefix) ? answer.prefix : [], ip };
    } catch (e) {
      if (!(e instanceof HemError)) throw e;
      return none;
    }
  }

  /**
   * How the module gets its name:
   *   fixed  - a playground module keeps the playground's;
   *   keep   - air-gapped, it keeps the one it has (my.ence.do, an EPA its technical name);
   *   list   - one of the broker's names, at the address they all point at;
   *   ence   - a name of the owner's own under ence.do: registered with a CSR; a name that
   *            is taken is confirmed by a link to the e-mail it is registered with;
   *   domain - a domain outside ence.do: the module makes a key and a CSR, the owner has it
   *            signed and imports the certificate (importCertificate). No broker.
   */
  nameMode(fields, { online = this.state.online === true } = {}) {
    if (this.state.playground) return 'fixed';
    const mode = fields.nameMode ?? (fields.custom ? 'ence' : 'list');
    if (mode === 'domain') return 'domain';
    if (!online) return 'keep';
    if (mode === 'list' && this.state.model === 'epa') return 'ence';   // an EPA has no list to pick from
    return mode === 'ence' ? 'ence' : 'list';
  }

  /**
   * The name the module answers at now: an EPA's technical name (<id>.cloud.ence.do),
   * read off the address this Manager reaches it at, as Manager v1 did; a PPA out of
   * the box is my.ence.do.
   */
  /**
   * The name the module answers to, as a password manager files its password: the
   * account next to the site (owner, 2026-12-29). Every module would otherwise be "user".
   */
  moduleName() {
    const name = this.state.config?.hostname || this.state.status?.hostname || new URL(this.urls.hem).hostname;
    return String(name).trim().toLowerCase().replace(/\.$/, '');
  }

  currentName() {
    if (this.state.playground || this.state.model === 'epa') return new URL(this.urls.hem).hostname;
    return 'my.ence.do';
  }

  /**
   * Import the certificate for a domain of the owner's own: PEM, base64 DER or bytes.
   * The module checks it against the key gen_csr made for its hostname. During the
   * personalisation the init's token carries it; afterwards the SDK picks one.
   */
  async importCertificate(input) {
    const crt = certificateDer(input);
    const token = this.state.setup?.result?.token;
    await this.hem.setConfig(token ?? await this.#userToken({ master: true }), { tls: { crt } });
    if (token) this.#set({ setup: { ...this.state.setup, result: { ...this.state.setup.result, tls: { crt } } } });
    else await this.refreshConfig().catch(() => {});
  }

  /**
   * Personalise a module out of the box, the way Manager v1 did it:
   *   1. 24 words are made here; they ARE the master key, and the password
   *      derives the everyday key. Neither leaves the browser.
   *   2. POST /api/auth/init with the configuration, signed by the master key.
   *      The module answers with a token for what follows, and an instance id.
   *   3. A PPA formats its drive; this waits until `format` says done.
   *   4. With the backend reachable, the name under ence.do (never for a
   *      playground module, which keeps the playground's name): a free one is
   *      registered at once; one of the owner's own is confirmed by e-mail
   *      first. The tls block goes to the module. Offline, the module keeps
   *      my.ence.do and the certificate can be fetched later from Settings.
   * `state.setup` follows every step, so the page can say where it is. The
   * words stay in it until finishPersonalisation() or rollbackPersonalisation().
   */
  async personalise(fields, { signal = null, pollInterval = 4000 } = {}) {
    // A playground module has its name and certificate from the playground: it keeps
    // both, and nothing is registered with the Encedo backend for it.
    const playground = this.state.playground;
    const epa = this.state.model === 'epa';
    const online = this.state.online === true && !playground;
    const mode = this.nameMode(fields, { online });
    const prefix = String(fields.prefix || 'my').trim();
    const hostname = mode === 'fixed' || mode === 'keep' ? this.currentName()
      : mode === 'domain' ? String(fields.domain).trim().toLowerCase()
        : `${prefix}.ence.do`;
    const register = mode === 'list' || mode === 'ence';
    const custom = mode === 'ence' || mode === 'domain';   // the module makes a key and a CSR for the name
    // a name or domain of the owner's own is registered to its owner's e-mail
    if (custom && !isEmail(fields.email)) throw new HemError('A name or domain of your own needs an e-mail', { code: 'email_required' });
    // `since`: when the running step began; `took`: the seconds each finished step took (the page shows both)
    const progress = (step, status = null) => {
      const prev = this.state.setup ?? {};
      if (step === prev.step) { this.#set({ setup: { ...prev, status } }); return; }
      const took = prev.step && prev.since ? { ...prev.took, [prev.step]: Math.round((Date.now() - prev.since) / 1000) } : prev.took;
      this.#set({ setup: { ...prev, step, status, since: Date.now(), took } });
    };
    // `online` is fixed here: the steps the page lists are the ones this run takes, whatever a
    // check-in says in the meantime
    this.#set({ setup: { step: 'words', status: null, fields: { ...fields, hostname }, online, early: online && register, result: null, error: null } });   // `early` settled once the init answers

    try {
      const words = await generateMnemonic(256);
      progress('init');
      const cfg = {
        user: String(fields.user ?? '').trim(),
        email: String(fields.email ?? '').trim(),
        hostname,
        trusted_ts: Boolean(fields.trusted_ts),
        trusted_backend: Boolean(fields.trusted_backend),
        allow_keysearch: Boolean(fields.allow_keysearch),
        origin: String(fields.origin ?? '*').trim() || '*',
        ctx: 0,
        cc_mode: Number(fields.cc_mode ?? 0) & 15,   // a bit set turns that runtime self-test off; 0 is CC mode
      };
      if (!epa) {          // an EPA has no USB network and no drive to lay out
        cfg.ip = fields.ip || DEFAULT_IP;
        cfg.dnsd = Boolean(fields.dnsd);
        cfg.storage_mode = fields.storage_mode ?? 0x51;
        cfg.storage_disk0size = fields.storage_disk0size ?? 8388608;
      }
      if (custom) cfg.gen_csr = true;
      const policy = (fields.policy ?? []).filter((p) => POLICIES.some(([name]) => name === p));
      // Firmware 1.4 (DEV-557): the upgrade paths closed until a wipe - never by default
      if (this.fw14 && UPGRADE_POLICIES[fields.upgrade]) policy.push(UPGRADE_POLICIES[fields.upgrade]);
      if (policy.length) cfg.policy = policy;
      if (custom && this.fw14 && fields.csr_key === 'p-384') cfg.csr_key = 'p-384';   // DEV-547: the TLS key of gen_csr
      // only offered for a name of the owner's own on a PPA, and only from firmware 1.4 (DEV-574); otherwise the init is as it was
      if (this.fw14 && mode === 'ence' && !epa && typeof fields.allow_bridge === 'boolean') cfg.allow_bridge = fields.allow_bridge;
      const init = await this.hem.initialize({ mnemonic: words }, fields.password, cfg);
      if (!init?.token) throw new HemError('The module accepted nothing', { code: 'init_failed' });
      const result = { words, token: init.token, instanceid: init.instanceid ?? null, hostname, genuine: init.genuine ?? null, csr: init.csr ?? null, tls: null, rebootRequired: !playground && hostname !== this.currentName(), ownDomain: mode === 'domain', config: null };
      // The name is asked for before the format (owner, 2026-12-15): the broker needs only what
      // the init answered, its attestation and, for a name of the owner's own, the CSR. The
      // e-mail then goes out at once and can be opened while the drives format; after the format
      // only the click is waited for. Without an attestation from the init the SDK asks the
      // module for one, and the module refuses everything while it formats: that name is asked
      // for after the format, as before.
      const where = epa ? { cname: this.currentName() } : { ip: cfg.ip };
      const early = online && register && Boolean(result.genuine) && (!custom || Boolean(result.csr));
      this.#set({ setup: { ...this.state.setup, result, early } });
      let asked = null;
      if (early) {
        progress('domain');
        // A refusal is kept until the format is done: the module cannot be wiped back while it formats.
        asked = await this.hem.broker.domainRegister(prefix, { genuine: result.genuine, csr: custom ? result.csr : null, ...where })
          .then((answer) => ({ answer }), (error) => ({ error }));
      }

      progress('format');
      await this.#waitFormatted(signal);
      // The ids the proof names (eid, eid_sign, genuine_id) live in the config. Read after the
      // format: while the drives are formatted every call but status and version is 409.
      try { result.config = await this.hem.getConfig(init.token); } catch (e) { if (!(e instanceof HemError)) throw e; }

      if (online && register) {
        const onPending = (status) => progress('email', status);
        let tls;
        if (early) {
          if (asked.error) throw asked.error;
          tls = asked.answer;
          if (!tls?.crt && tls?.id) {
            onPending('pending');        // the e-mail went before the format: say so at once, not after the first poll
            tls = await this.hem.broker.waitDomain(tls.id, { pollInterval, pollTimeout: 600_000, onPending, signal });
          }
        } else {
          progress('domain');
          tls = await this.hem.registerDomain(result.token, prefix, { ...where, newCertificate: custom, pollInterval, pollTimeout: 600_000, onPending, signal });
        }
        progress('tls');
        const answer = await this.hem.setConfig(result.token, { tls });
        result.tls = tls;
        if (answer?.reboot_required) result.rebootRequired = true;
      }
      progress('done');
      return result;
    } catch (failure) {
      const e = nameRefusal(failure);
      // Past the init the module thinks it is personalised, with no certificate for its new name:
      // it is wiped back at once (owner, 2026-12-20), not when the owner gets round to it - a page
      // closed or reloaded on this screen would lose the token and leave it half done.
      const token = this.state.setup?.result?.token;
      this.#set({ setup: { ...this.state.setup, step: 'failed', error: e, wiping: Boolean(token) } });
      if (token) {
        let back = null;
        try { back = await this.#wipeBack(token); } catch { /* left as it was: Start again tries once more */ }
        this.#set({ setup: { ...this.state.setup, wiping: false, wiped: Boolean(back), ...(back ? { result: null } : {}) } });
      }
      throw e;
    }
  }

  /**
   * Wipe a module the init has just set up, with the token the init gave, and wait until it is
   * gone or back out of the box: a probe at once finds the old one still up and shows the
   * sign-in form. Null when the module refused (it answered, as with a 409 while it formats);
   * an answer lost on the way may still be a wipe, so that one is waited for.
   */
  async #wipeBack(token) {
    try { await this.#sendWipe(token); }
    catch (e) { if (!(e instanceof HemError)) throw e; if (e.status) return null; }
    this.hem.clearKeys();
    return { gone: await this.#waitGone({ maxMs: 90_000, wiped: true }) };
  }

  /**
   * The wipe request, with the my.ence.do certificate the module starts its HTTPS from
   * afterwards (DEV-556). The broker hands over its freshest one; firmware 1.4 checks and
   * stores it before it wipes, so a PPA that went by a name of its own does not come back
   * with the one it left the factory with, expired by now. Firmware 1.3, an EPA and a
   * playground module ignore it. Without one - air-gapped, the broker not answering - it is
   * a plain wipe, as before, and launch.html mends HTTPS. A module that refuses the
   * certificate (400, or 500 from its storage) has wiped nothing: asked again without it.
   */
  async #sendWipe(token) {
    const tls = await this.#wipeCertificate(token);
    if (tls) {
      try { return await this.hem.setConfig(token, { wipeout: true, tls }); }
      catch (e) { if (!(e instanceof HemError) || (e.status !== 400 && e.status !== 500)) throw e; }
    }
    return this.hem.setConfig(token, { wipeout: true });
  }

  /** The broker's answer for my.ence.do, unchanged; null where there is none to send. */
  async #wipeCertificate(token) {
    const { model, playground, online } = this.state;
    if (model !== 'ppa' || playground || online === false) return null;
    try {
      // any valid token will do; signed in with the password the wipe's own is left to the SDK
      const { genuine } = await this.hem.getAttestation(token ?? await this.token(this.state.master ? MASTER_SCOPE : SIGNIN_SCOPE));
      if (!genuine) return null;
      const tls = await this.hem.broker.domainRegister('my', { genuine });
      return tls?.emp && tls.key && tls.crt ? tls : null;
    } catch (e) { if (e instanceof HemError) return null; throw e; }
  }

  /** A PPA formats its drive after the init; `format` in the status says how far it is. */
  async #waitFormatted(signal, { intervalMs = 1000, timeoutMs = 180_000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      let status;
      try { status = await this.hem.getStatus({ timeoutMs: 5000 }); } catch (e) { if (!(e instanceof HemError)) throw e; }
      if (status) {
        this.#set({ status });
        if (status.format === undefined || status.format === 'done') return status;
      }
      await sleep(intervalMs, signal);
    }
    throw new HemError('The module did not finish formatting in time', { code: 'timeout' });
  }

  /**
   * Start again after a personalisation that did not get to the end. The module is wiped
   * back already as a rule (personalise does it the moment it fails); the token is still
   * here only when the module refused then, and the wipe is tried once more. Nothing is
   * kept here either — the words go with it.
   */
  async rollbackPersonalisation() {
    const token = this.state.setup?.result?.token;
    const back = token ? await this.#wipeBack(token) : null;
    this.hem.clearKeys();
    this.#set({ setup: null, phase: 'probing', attempts: 0, rebootingSince: back?.gone ? Date.now() : null, rebootWhy: back?.gone ? 'wipe' : null, status: null, config: null, keys: null, lastError: null });
  }

  /**
   * Done with the words on paper: forget them here. A module that got a name
   * of its own reboots to answer to it; one that kept my.ence.do just goes to
   * the sign-in. Either way this browser starts over from the probe.
   */
  async finishPersonalisation() {
    const result = this.state.setup?.result;
    if (!result) throw new HemError('Nothing to finish', { code: 'not_personalising' });
    const reboot = Boolean(result.rebootRequired);
    let gone = false;
    if (reboot) {
      try { await this.hem.reboot(result.token); } catch (e) { if (!(e instanceof HemError)) throw e; }
      // It answers for a moment longer before it restarts: wait until it is gone, or the
      // sign-in form shows and then the module drops away under it (as with a wipe).
      gone = await this.#waitGone({ maxMs: 60_000 });
    }
    this.hem.clearKeys();
    this.#set({ setup: null, phase: 'probing', attempts: 0, rebootingSince: gone ? Date.now() : null, rebootWhy: 'setup', status: null, paired: null, pairedCount: null, lastError: null });
    return { reboot, hostname: result.hostname };
  }

  // -- the settings ------------------------------------------------------------

  /** Read the configuration again — after saving, or after unlocking it. */
  async refreshConfig() {
    const config = await this.hem.getConfig();
    this.#set({ config, lastError: null });
    return config;
  }

  /** Write only what changed, and read back what the module made of it. */
  async saveConfig(patch) {
    await this.hem.setConfig(await this.#userToken({ master: true }), patch);
    return this.refreshConfig();
  }

  /**
   * Change the everyday password. The module then answers to a key this browser
   * no longer holds, so the session ends here: the next sign-in uses the new one.
   * The 24 words are untouched.
   *
   * Signed in with the password, the module wants the current one as well, so a
   * session left open cannot have its password changed. With the 24 words it does
   * not - that is how a forgotten password is replaced.
   */
  async changePassword(newPassword, currentPassword = null) {
    const master = this.state.master ? this.#masterToken : null;
    const exp = master ? (jwtParse(master)?.exp ?? 0) : 0;
    const token = master && exp > Date.now() / 1000 + 10 ? master : undefined;   // the 24 words' token, or the SDK's pick
    await this.hem.setUserPassword(token, newPassword, token === master ? {} : { currentPassword });
    this.#masterToken = null;
    this.hem.clearKeys();
    this.#set({ phase: 'reachable', mode: null, config: null, keys: null, logs: null, selftest: null, attestation: null, master: false });
  }

  /**
   * Take a token with the 24 words instead of the password. The SDK caches it by
   * scope, so what follows is authorised by the master secret without asking again.
   */
  async authorizeMaster(mnemonic) {
    this.#masterToken = await this.hem.authorizeMaster(mnemonic, MASTER_SCOPE, { expSeconds: SIGNIN_EXP });
    this.#set({ master: true, lastError: null });
  }

  /** Register a name for this module under ence.do. Needs the backend. */
  async registerDomain(prefix) {
    if (!this.state.online) throw new HemError('The Encedo backend is unreachable', { code: 'broker_error' });
    const tls = await this.hem.registerDomain(await this.#userToken({ master: true }), prefix, { pollInterval: 1000 });
    await this.refreshConfig().catch(() => {});
    return tls;
  }

  /** Is this name free? The broker answers 200 for taken, 404 for free. */
  async domainTaken(prefix) { return this.hem.broker.domainTaken(prefix); }

  /** What the broker says of a name under ence.do: 'free' (404), 'taken' (200) or 'reserved' (409: a name nobody may have, such as go). */
  async nameState(prefix) {
    try { return (await this.hem.broker.domainTaken(prefix)) ? 'taken' : 'free'; }
    catch (e) { if (e instanceof HemError && e.status === 409) return 'reserved'; throw e; }
  }

  /**
   * Wipe the module: keys, drives, configuration, the lot. It comes back as it
   * left the factory, so this session is over the moment the module accepts it.
   */
  async wipeout({ signal = null } = {}) {
    await this.#sendWipe(await this.#userToken({ master: true }));
    this.hem.clearKeys();
    // The module answers the request, then wipes and restarts. A probe at once finds
    // the old one still up and shows the sign-in form; wait until it is gone, or
    // (a module that restarts too quickly to miss, as on the playground) back out of the box.
    const gone = await this.#waitGone({ signal, maxMs: 90_000, wiped: true });
    this.#set({ phase: 'probing', attempts: 0, rebootingSince: gone ? Date.now() : null, rebootWhy: 'wipe', mode: null, config: null, status: null, keys: null, logs: null, selftest: null, attestation: null, master: false });
  }

  // -- the hardware ------------------------------------------------------------

  /**
   * Run the module's own health check. It exercises the entropy source and the
   * known-answer tests, so it takes a moment and the module is busy while it
   * runs; the answer is a set of counters, 0 meaning nothing wrong.
   */
  async selftest() {
    const result = await this.hem.selftest();
    await this.refreshStatus().catch(() => {});      // fls_state may have moved
    this.#set({ selftest: result });
    return result;
  }

  /**
   * Ask the module to attest itself and check what it says. Level 1: the token
   * is signed by the device key and answers this challenge (in the browser).
   * Level 1 ext: the device certificate carries that key and chains to the
   * Encedo Root CA (the CA certificates come from the attestation service).
   * Level 2, when `remote`: the attestation service knows the device and has
   * not revoked it - the token and the certificate are sent there.
   * A level that could not be checked says why instead of failing the rest.
   */
  async attest({ remote = true } = {}) {
    const token = await this.token(this.state.master ? MASTER_SCOPE : SIGNIN_SCOPE);   // any valid token will do: the sign-in's
    const { request, state } = await Attest.prepare({ aud: 'encedo-manager' });
    const jwt = await this.hem.attest(token, request);
    const local = await Attest.verify(jwt, state);
    const crt = (await this.hem.getAttestation(token).catch(() => null))?.crt ?? null;
    const service = new Attest(this.urls.attest);
    let device;
    if (!crt) device = { ok: false, reason: 'no_certificate', chain: [] };
    else if (!local.point) device = { ok: false, reason: 'key', chain: [] };
    else device = await service.verifyDevice(local.point, crt).catch((e) => ({ ok: false, reason: 'unreachable', chain: [], error: e }));
    let checked = null;
    if (remote) checked = await service.validate(jwt, crt ? { crt } : {}).catch((e) => ({ status: 'unreachable', error: e }));
    const result = { at: Date.now(), jwt, crt, local, device, remote: checked, service: this.urls.attest };
    this.#set({ attestation: result });
    return result;
  }

  /** Reboot the module. Everything unlocked locks, and this browser loses it. */
  async reboot() {
    const answer = await this.hem.reboot();
    this.hem.clearKeys();   // DEV-535: every token and the remembered password die with this boot
    // It answers a moment longer; a probe now would find it up, and the module drops away under the sign-in.
    const gone = await this.#waitGone({ maxMs: 60_000 });
    this.#set({ phase: 'probing', attempts: 0, rebootingSince: gone ? Date.now() : null, rebootWhy: 'reboot', status: null, keys: null, logs: null });
    return answer;
  }

  /** Scopes this browser can still use without asking the person again. */
  tokens() { return this.hem.tokens; }
  forgetTokens() { this.hem.clearCache(); this.#set({}); }

  // -- the operation log -------------------------------------------------------

  /**
   * The log files the module still holds, and the key it seals them with. The
   * key comes with a signature over a nonce of ours, made on the spot: without
   * that, a key is only a number, and verifying files against it would prove
   * nothing. The device does not list the file of the running session - it is
   * still being written - but names it `current`; it goes last in `ids`.
   */
  async loadLogs() {
    const nonce = crypto.getRandomValues(new Uint8Array(32));
    const loggerKey = await this.hem.getLoggerKey(undefined, { nonce });
    const signed = await verifyLoggerKey(loggerKey, nonce);
    // An EPA stores no log: each line goes to the MQTT broker as it is written, and
    // logger/list is 404 there. The key, which the broker's copy is checked against, it has.
    if (this.state.model === 'epa') {
      const logs = { ids: [], current: null, key: loggerKey.key ?? '', signed, total: 0, epa: true };
      this.#set({ logs, lastError: null });
      return logs;
    }

    let page = await this.hem.listLogFiles();
    const ids = [...(page.id ?? [])];
    const total = Number(page.total ?? ids.length);
    let guard = 0;
    while (ids.length < total && page.id?.length && guard++ < 100) {
      page = await this.hem.listLogFiles(undefined, { offset: ids.length });
      if (!page.id?.length) break;
      ids.push(...page.id);
    }
    // The open file is shown too, as the one that cannot be read yet.
    const current = page.current ?? null;
    if (current && !ids.includes(current)) ids.push(current);
    const logs = { ids, current, key: loggerKey.key ?? '', signed, total: ids.length };
    this.#set({ logs, lastError: null });
    return logs;
  }

  /**
   * One log file, verified here rather than taken on trust. The device is asked
   * for the file only; the key is the one loadLogs() already checked, so reading
   * ten files costs ten requests and not twenty.
   */
  async readLog(id) {
    let answer;
    try {
      answer = await this.hem.getLogFile(undefined, id);
    } catch (e) {
      // The module refuses the file it is writing into right now: 409 since
      // firmware 1.3 (406 before). It is not listed any more, but its id is
      // `current`, and it reads fine once that session has ended.
      if (e instanceof HemError && (e.code === 'http_409' || e.code === 'http_406')) {
        throw new HemError('The module is still writing this file', { code: 'log_in_progress' });
      }
      throw e;
    }
    const text = typeof answer === 'string' ? answer : JSON.stringify(answer);
    const key = this.state.logs?.key || (await this.hem.getLoggerKey(token)).key;
    const result = await verifyLog(key, text);
    return { id, text, ...result };
  }
}

// -- helpers ---------------------------------------------------------------------

/** A module out of the box carries `inited` in its status; a personalised one never does. */
export const isUnpersonalised = (status) => status != null && typeof status === 'object' && 'inited' in status;

/**
 * The storage mode byte, as Manager v1 composed it from three answers: is the
 * regular disk shown when the module is plugged in, read-only or writable when
 * it is, and CTR or XTS for the secure drive's cipher.
 *   0x50 CTR, hidden · 0x51 CTR, shown read-only · 0x53 CTR, shown writable
 *   0xA0 XTS, hidden · 0xA1 XTS, shown read-only · 0xA3 XTS, shown writable
 */
export function storageMode({ show = true, rw = false, xts = false } = {}) {
  return (xts ? 0xa0 : 0x50) | (show ? (rw ? 0x03 : 0x01) : 0x00);
}
export function parseStorageMode(mode) {
  const m = Number(mode);
  return { xts: (m & 0xf0) === 0xa0, show: (m & 0x03) !== 0, rw: (m & 0x03) === 0x03 };
}

/** Sectors of 512 bytes to whole gigabytes (GiB) and back — what the init takes and the person reads. */
export const SECTORS_PER_GB = 2097152;
export const sectorsToGb = (sectors) => Math.floor(Number(sectors || 0) / SECTORS_PER_GB);
export const gbToSectors = (gb) => Math.max(0, Math.round(Number(gb || 0))) * SECTORS_PER_GB;

/** What a prefix under ence.do may look like: lower-case letters, digits, dashes inside. */
/**
 * The pairing data as a link the Authenticator app opens on the phone the
 * Manager runs on, where there is nothing to scan the QR code with:
 * encedo-auth://pair?qr=<base64url of the exact QR text>. The app reads the
 * same JSON it would have scanned. Nothing in it is secret.
 */
export const AUTHENTICATOR_PAIR = 'encedo-auth://pair';
export function pairLink(qrText) {
  const bytes = new TextEncoder().encode(qrText);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `${AUTHENTICATOR_PAIR}?qr=${btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

/**
 * The device policy (firmware 1.3, DEV-447): set once in the personalisation,
 * read back in the config, never changed afterwards. Absent means off.
 */
/** Firmware 1.4 (DEV-557): how firmware updates may come, set once; 'allowed' sends nothing. */
export const UPGRADE_POLICIES = { allowed: null, no_usb: 'usbmode_disabled', never: 'fw_upgrade_disabled' };

export const POLICIES = [
  ['raw_ecdh_enabled', 'Allow raw ECDH', 'ECDH may hand back the raw shared secret, not only a key derived from it inside the module. Some protocols need it; the secret then leaves the module.'],
  ['pubkey_in_search', 'Public keys in a key search', 'A key search may return the public half of each key it finds.'],
  ['pubkey_in_list', 'Public keys in the key list', 'The key list may carry the public half of every key.'],
];

/**
 * A virtual module of the HEM Playground (playground.ence.do): its firmware
 * version ends in `-sim`. Its name, certificate and network are the
 * playground's, so personalisation leaves them as they are.
 */
/** The first firmware that keeps the bridge-mode flag (DEV-544). */
export const BRIDGE_FIRMWARE = '1.4.0';
/** Firmware 1.4: key limits, phone approval, at most 8 phones, an install approved by Encedo. */
export const FW14 = '1.4.0';
/** The most phones firmware 1.4 pairs (DEV-560). */
export const MAX_PHONES = 8;

/**
 * Whether the firmware the module runs is `min` or later. fwv is the module's own text
 * ('Encedo nGINE FW v1.4.0'); a suffix (-sim, a development build) does not count against it.
 * False when there is no version in it.
 */
export function firmwareAtLeast(fwv, min) {
  const m = /(?:^|[^\d.])(\d+)\.(\d+)\.(\d+)/.exec(String(fwv ?? ''));
  if (!m) return false;
  const have = m.slice(1).map(Number), want = String(min).split('.').map(Number);
  for (let i = 0; i < 3; i++) if (have[i] !== want[i]) return have[i] > want[i];
  return true;
}

export const isPlayground = (version) => /-sim$/i.test(String(version?.fwv ?? '').trim());

/** The address every name under ence.do the broker hands out points at, and the one a module comes with. */
export const DEFAULT_IP = '192.168.7.1';

/**
 * CORS, as the firmware reads `origin` (api.c cors_check_origin): a list
 * separated by spaces, at most 127 characters; `*` is anyone, `*.domain` is
 * exactly one more label in front of domain (no port), anything else is an
 * exact host[:port], compared without the scheme and ignoring case. A page
 * whose origin is not on it gets 412 for every request.
 */
export const ORIGIN_MAX = 127;
export const DEFAULT_ORIGINS = ['*.ence.do', '*.encedo.com', '*.onchato.com', 'encedo.github.io'];
/** A playground module also lets in the playground's own pages: `*.ence.do` is one label, so it does not cover manager.playground.ence.do. */
export const PLAYGROUND_ORIGINS = ['*.playground.ence.do', ...DEFAULT_ORIGINS];

const HOST_LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const ORIGIN_ENTRY = new RegExp(`^(?:\\*|\\*\\.${HOST_LABEL}(?:\\.${HOST_LABEL})+|${HOST_LABEL}(?:\\.${HOST_LABEL})*(?::\\d{1,5})?)$`);

export const originEntries = (text) => String(text ?? '').trim().split(/\s+/).filter(Boolean);

/** Does the list let a page at `host` (host[:port], as location.host gives it) in? */
export function originAllows(text, host) {
  const h = String(host ?? '').toLowerCase();
  return originEntries(text).some((raw) => {
    const e = raw.toLowerCase();
    if (e === '*') return true;
    if (e.startsWith('*.')) {
      if (h.includes(':')) return false;
      const rest = h.slice(h.indexOf('.') + 1);
      return h.indexOf('.') > 0 && rest === e.slice(2);
    }
    return e === h;
  });
}

/**
 * What is wrong with an origin list, for the field to say while it is typed:
 * { length, over, bad: [entries that are not host[:port], *.domain or *], missing: [hosts it shuts out] }.
 * `mustAllow` are the hosts that have to stay in: the page this Manager runs on and the module itself.
 */
export function checkOrigin(text, { mustAllow = [] } = {}) {
  const value = String(text ?? '').trim();
  const bad = originEntries(value).filter((e) => !ORIGIN_ENTRY.test(e.toLowerCase()));
  const missing = value ? mustAllow.filter((h) => h && !originAllows(value, h)) : [];
  return { length: value.length, over: value.length > ORIGIN_MAX, bad, missing, empty: !value, ok: Boolean(value) && value.length <= ORIGIN_MAX && !bad.length && !missing.length };
}

/** The list a new module starts with: the defaults, then whatever of `mustAllow` they do not already let in. */
export function defaultOrigin(mustAllow = []) {
  const extra = [];
  for (const h of mustAllow) if (h && !originAllows([...extra, ...DEFAULT_ORIGINS].join(' '), h)) extra.push(h.toLowerCase());
  return [...extra, ...DEFAULT_ORIGINS].join(' ');
}

/**
 * What is wrong with the module's own address on the USB network, or '' when nothing:
 * a private IPv4, optionally with a prefix length (/24 when none), not the network or
 * broadcast address of its subnet.
 */
export function ipProblem(value) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/.exec(String(value ?? '').trim());
  if (!m) return 'Four numbers with dots, as 192.168.8.1; a prefix may follow, as /24.';
  const parts = m.slice(1, 5), o = parts.map(Number), len = m[5] == null ? 24 : Number(m[5]);
  if (o.some((x) => x > 255) || parts.some((x) => x.length > 1 && x[0] === '0')) return 'Each number is 0 to 255.';
  if (len < 8 || len > 30) return 'The prefix is /8 to /30.';
  const priv = o[0] === 10 || (o[0] === 172 && o[1] >= 16 && o[1] <= 31) || (o[0] === 192 && o[1] === 168);
  if (!priv) return 'A private address: 10.x.x.x, 172.16-31.x.x or 192.168.x.x.';
  const n = ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0, size = 2 ** (32 - len), host = n % size;
  if (host === 0) return 'That is the network address itself; end it in .1, for example.';
  if (host === size - 1) return 'That is the broadcast address; end it in .1, for example.';
  return '';
}

/** A domain of the owner's own, outside ence.do. */
/** Good enough for a form: one @, something on each side, a dot in the domain, no spaces. */
export const isEmail = (value) => /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(String(value ?? '').trim());

export const isOwnDomain = (value) => {
  const v = String(value ?? '').trim().toLowerCase();
  return v.length <= 55 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(v) && !/(^|\.)ence\.do$/.test(v);
};

/** A certificate as the module takes it (system/config tls.crt): base64 DER. From PEM (the first block), base64 DER, or bytes. */
export function certificateDer(input) {
  let b64;
  if (input instanceof Uint8Array) {
    let text = '';
    for (const b of input) text += String.fromCharCode(b);   // byte for byte: TextDecoder's latin1 is windows-1252
    if (text.includes('-----BEGIN')) return certificateDer(text);
    b64 = btoa(text);
  } else {
    const text = String(input ?? '');
    const pem = /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/.exec(text);
    if (text.includes('-----BEGIN') && !pem) throw new HemError('That is not a certificate (BEGIN CERTIFICATE)', { code: 'bad_certificate' });
    b64 = (pem ? pem[1] : text).replace(/\s+/g, '');
  }
  let first;
  try { first = atob(b64).charCodeAt(0); } catch { first = -1; }
  if (!b64 || first !== 0x30) throw new HemError('That is not a certificate: PEM or DER expected', { code: 'bad_certificate' });
  return b64;
}

/** Base64 DER (or PEM already) as PEM, 64 characters a line. */
export function toPem(b64, label = 'CERTIFICATE REQUEST') {
  const text = String(b64 ?? '').trim();
  if (text.startsWith('-----BEGIN')) return text.endsWith('\n') ? text : `${text}\n`;
  const body = text.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') ?? '';
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
}

export const isPrefix = (value) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(String(value ?? ''));

/**
 * Bridge mode (owner, 2026-12-19): a PPA with a name of its owner's own under
 * ence.do also answers at the same prefix under go.ence.do, through Encedo's
 * bridge. The firmware keeps the flag (cfg.allow_bridge, changeable like
 * trusted_ts), puts both names in its CSR and refuses a request to the second
 * name while the flag is off; the Manager only passes the flag on. A name off
 * the broker's list is shared by every module, so it has no bridge name; nor has
 * one when the list is not known (`predefs` empty).
 */
export const BRIDGE_ZONE = 'go.ence.do';
export function bridgeName(hostname, predefs) {
  const m = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.ence\.do$/.exec(String(hostname ?? '').trim().toLowerCase());
  if (!m || !Array.isArray(predefs) || !predefs.length || predefs.includes(m[1])) return null;
  return `${m[1]}.${BRIDGE_ZONE}`;
}

/** status.storage is ["<512-byte sectors>:<state>", ...]; state is '-', 'ro' ('r') or 'rw'. */
export function parseStorage(status) {
  if (!status?.storage) return [];
  return status.storage.map((entry, index) => {
    const [sectors, st] = String(entry).split(':');
    const state = st === 'rw' ? 'rw' : (st === 'ro' || st === 'r') ? 'ro' : 'locked';
    return { index, bytes: Number(sectors) * 512, state };
  });
}

export function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const v = n / 1024 ** i;
  const rounded = Math.round(v * 10) / 10;
  return `${v >= 100 || i === 0 || Number.isInteger(rounded) ? Math.round(v) : rounded.toFixed(1)} ${units[i]}`;
}

/** Base64 of a string's UTF-8 bytes, and back. */
export const toB64Text = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s ?? '')));
export const fromB64Text = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
export const bytesToB64 = (bytes) => btoa(String.fromCharCode(...bytes));

export const bytesToHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/** The description is a fixed 128-byte field; only what precedes the padding counts. */
export function trimField(bytes) {
  if (!bytes?.length) return new Uint8Array(0);
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return bytes.subarray(0, end);
}

/**
 * The bytes as text, but only if every one of them is printable ASCII. The
 * description field holds bytes, and running a decoder over bytes that are not
 * text produces replacement characters that look like data and are not — so
 * this answers null rather than guess, and the UI shows base64 instead.
 */
export function asciiText(bytes) {
  const field = trimField(bytes);
  if (!field.length) return null;
  for (const byte of field) if (byte < 0x20 || byte > 0x7e) return null;
  return String.fromCharCode(...field);
}

/** Does the field begin with these ASCII characters? A byte test, not a decode. */
export function startsWithAscii(bytes, text) {
  if (!bytes || bytes.length < text.length) return false;
  return [...text].every((c, i) => bytes[i] === c.charCodeAt(0));
}

/**
 * A paired phone's keychain entry. Manager v1 matched it as the description's
 * base64 being 'RVhUQUlE' + pid — base64('EXTAID') with the broker's pid, which
 * is itself base64, written straight after it. So the pid is the tail of the
 * field's base64, not the tail of its bytes: read the bytes as text and the
 * pid comes out as nonsense that matches nothing the broker says.
 */
export const PHONE_PREFIX = 'EXTAID';
export const PHONE_PREFIX_B64 = 'RVhUQUlE';
export const phonePid = (descrB64) => (descrB64?.startsWith(PHONE_PREFIX_B64) && descrB64.length > PHONE_PREFIX_B64.length ? descrB64.slice(PHONE_PREFIX_B64.length) : null);

/**
 * What a page needs to know about one key. The device's type is a comma list
 * with the algorithm last: 'PKEY' means the private half is in the module,
 * 'ATT' that the module attests to it, 'ECDH' / 'ExDSA' what it may be used
 * for. Everything else is read out of the description.
 */
export function describeKey(k) {
  // The SDK splits the device's 'FLAGS,TYPE'; a raw type string is split here.
  const parts = k.flags ? [...k.flags, k.type ?? ''] : String(k.type ?? '').split(',').filter(Boolean);
  const algorithm = parts.at(-1) ?? '';
  const flags = parts.slice(0, -1);
  const symmetric = /^(AES|SHA)/.test(algorithm);
  const descrB64 = bytesToB64(trimField(k.description));
  return {
    kid: k.kid,
    label: k.label ?? '',
    type: [...flags, algorithm].join(','),
    algorithm,
    flags,
    uses: flags.filter((f) => f === 'ECDH' || f === 'ExDSA'),
    attested: flags.includes('ATT'),
    symmetric,
    sealed: flags.includes('PKEY') || symmetric,   // the module holds secret material
    phone: phonePid(descrB64),               // the broker's pid, or null for a key that is not a phone
    created: k.created ?? null,
    updated: k.updated ?? null,
    // The description is a byte field and stays one: base64 is what the module
    // gave us and what goes back, hex is for reading it. Nothing decodes it.
    description: k.description ?? null,
    descrB64,
    descrHex: bytesToHex(trimField(k.description)),
    pubkey: k.pubkey ? bytesToB64(k.pubkey) : null,   // only from a list on a module with pubkey_in_list
    // Firmware 1.4 (DEV-489 / DEV-548): fixed when the key was made, except `enabled`
    enabled: k.enabled !== false,
    nbf: k.nbf ?? null,
    exp: k.exp ?? null,
    approvers: k.policy?.approvers ?? null,          // kids of the paired apps that approve its signatures
    descrLocked: flags.includes('DESCR_RO'),
    system: algorithm === 'GENERIC_DER' || flags.includes('CERT'),   // TLS key and certificate: cannot be disabled
  };
}

/** Firmware 1.4: what a key's limits mean right now, by this computer's clock (the module goes by its own). */
export function keyState(k, now = Math.floor(Date.now() / 1000)) {
  if (!k.enabled) return 'disabled';
  if (k.nbf !== null && now < k.nbf) return 'not_yet';
  if (k.exp !== null && now >= k.exp) return 'expired';
  return 'in_use';
}

/**
 * The key types a phone's approval can guard: they sign and do nothing else
 * (DEV-489) - SECP* with ExDSA alone, Ed25519 without ECDH, Ed448, ML-DSA.
 */
export function signsOnly(type, mode) {
  const usage = String(mode ?? '').split(',').filter((n) => n && n !== 'DESCR_RO');
  if (/^SECP/.test(type)) return usage.length === 1 && usage[0] === 'ExDSA';
  if (type === 'ED25519') return usage.every((n) => n === 'ExDSA');
  return type === 'ED448' || /^MLDSA/.test(type);
}

/**
 * What the module gives each field: a label in characters, a description in
 * bytes. These are the firmware in preparation, which doubles both — a module
 * on older firmware takes 32 and 64, refuses anything longer, and the page
 * shows what it said. The Manager ships with the firmware, so it counts to the
 * new sizes.
 */
export const LABEL_CHARS = 64;
export const DESCR_BYTES = 128;
/** Firmware 1.4 doubles the description again (DEV-548): 255 bytes. */
export const descrBytesFor = (fwv) => (firmwareAtLeast(fwv, FW14) ? 255 : DESCR_BYTES);

/** The label is ASCII and nothing else: 0x20 to 0x7F, the range the module stores. */
export const isAsciiLabel = (value) => [...String(value ?? '')]
  .every((ch) => { const code = ch.codePointAt(0); return code >= 0x20 && code <= 0x7f; });

export function asLabel(value) {
  const text = String(value ?? '');
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code < 0x20 || code > 0x7f) {
      throw new HemError(`The label takes ASCII only, and “${ch}” is not part of it`, { code: 'bad_label' });
    }
  }
  if (text.length > LABEL_CHARS) {
    throw new HemError(`The label holds ${LABEL_CHARS} characters and that is ${text.length}`, { code: 'label_too_long' });
  }
  return text;
}

/** How many bytes a base64 string stands for, or null when it is not base64. */
export function b64ByteLength(value) {
  const text = String(value ?? '').trim();
  if (!text) return 0;
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
  return (text.length / 4) * 3 - (text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0);
}

/** UTF-8 bytes a string takes up — what the device counts, not what the eye does. */
export const textByteLength = (value) => new TextEncoder().encode(String(value ?? '')).length;

/**
 * The description field goes to the device as base64 and comes back as base64,
 * because it holds bytes and not every key's bytes are text. Anything that is
 * not base64, or too long for the field, is a caller's mistake — and saying so
 * beats writing rubbish into a field that cannot be read back any other way.
 */
export function asB64Field(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const bytes = b64ByteLength(text);
  if (bytes === null) throw new HemError('The description must be base64', { code: 'bad_description' });
  if (bytes > DESCR_BYTES) {
    throw new HemError(`The description field holds ${DESCR_BYTES} bytes and that is ${bytes}`, { code: 'descr_too_long' });
  }
  return text;
}

/** The description field as the SDK takes it: bytes, or null for none. */
export function descrBytes(value) {
  const text = asB64Field(value);
  return text ? Uint8Array.from(atob(text), (c) => c.charCodeAt(0)) : null;
}

/** A public key pasted as base64 or as hex. Hex wins when it could be either. */
export function parseKeyBytes(text) {
  const s = String(text ?? '').replace(/\s+/g, '');
  if (!s) throw new HemError('Paste the public key first', { code: 'bad_key' });
  if (s.length >= 40 && s.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(s)) {
    return Uint8Array.from(s.match(/../g), (b) => parseInt(b, 16));
  }
  try {
    return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  } catch {
    throw new HemError('That is neither base64 nor hex', { code: 'bad_key' });
  }
}

/**
 * The share-code envelope Manager v1 made and Encedo apps read: the public key,
 * its type and description, and a note, all base64 inside base64. It carries
 * nothing secret — only what the other side needs to talk to this key.
 */
export function buildShareCode(key, pubkey, note = '') {
  return {
    key: {
      pubkey,
      type: key.algorithm,
      descr: key.descrB64 ?? '',              // the field as bytes, base64, exactly as it is stored
      label: toB64Text(key.label),
    },
    note: toB64Text(note),
  };
}

export const shareCodeText = (code) => btoa(JSON.stringify(code));

/** The other direction: a pasted share code fills in the import form. */
export function parseShareCode(text) {
  let envelope;
  try {
    envelope = JSON.parse(fromB64Text(String(text ?? '').replace(/\s+/g, '')));
  } catch {
    throw new HemError('That is not a share code', { code: 'bad_share_code' });
  }
  const key = envelope?.key;
  if (!key?.pubkey || !key?.type) throw new HemError('That share code carries no key', { code: 'bad_share_code' });
  const parts = String(key.type).split(',').filter(Boolean);   // v1 wrote 'ECDH,CURVE25519'
  const uses = parts.filter((part) => part === 'ECDH' || part === 'ExDSA');
  return {
    label: key.label ? fromB64Text(key.label) : '',      // a label is text by construction
    type: parts.at(-1),
    mode: uses.join(',') || null,
    pubkey: key.pubkey,
    descrB64: key.descr ?? '',                           // the description is not: it stays base64
    note: envelope.note ? fromB64Text(envelope.note) : '',
  };
}

/**
 * What a scope lets the holder do, in the words the phone shows for it. A scope
 * this list has no words for is shown as it is: the phone still names it.
 */
const SCOPES = [
  [/^system:config$/, 'change the settings'],
  [/^system:upgrade$/, 'update the software'],
  [/^storage:disk(\d+):rw$/, 'unlock disk$1 read-write'],
  [/^storage:disk(\d+)$/, 'unlock disk$1 read-only'],
  [/^logger:get$/, 'read the operation log'],
  [/^logger:del$/, 'delete the operation log'],
  [/^keymgmt:list$/, 'list the keys'],
  [/^keymgmt:search$/, 'search the keys'],
  [/^keymgmt:get$/, 'read a public key'],
  [/^keymgmt:gen$/, 'generate a key'],
  [/^keymgmt:imp$/, 'import a public key'],
  [/^keymgmt:upd$/, 'rename a key'],
  [/^keymgmt:del$/, 'delete a key'],
  [/^keymgmt:use:/, 'use a key'],
  [/^auth:ext:pair$/, 'pair a phone'],
];
/** A scope's title as the Encedo Authenticator shows it (src-tauri/src/scope.rs): "List the keys". */
const SCOPE_TITLES = {
  'system:config': 'Change the configuration', 'system:upgrade': 'Update the software', 'system:shutdown': 'Shut down',
  'storage:disk': 'Lock the drives', 'logger:get': 'Read the log', 'logger:del': 'Delete the log',
  'keymgmt:del': 'Delete a key', 'keymgmt:list': 'List the keys', 'keymgmt:search': 'Search the keys',
  'keymgmt:get': 'Read a public key', 'keymgmt:gen': 'Generate a key', 'keymgmt:upd': 'Update a key',
  'keymgmt:imp': 'Import a public key', 'keymgmt:ecdh': 'Derive a key', 'keymgmt:derive': 'Derive a key', 'auth:ext:pair': 'Pair a phone',
};
export function scopeTitle(scope) {
  if (SCOPE_TITLES[scope]) return SCOPE_TITLES[scope];
  if (scope.startsWith('storage:disk')) return 'Unlock a drive';
  if (scope.startsWith('keymgmt:use:')) return 'Use the key';
  return 'Unknown request';
}

export function describeScope(scope) {
  if (Array.isArray(scope)) return scope.map(describeScope).join(' and ');
  for (const [re, words] of SCOPES) {
    const m = re.exec(scope);
    if (m) return words.replace(/\$(\d)/g, (_, i) => m[Number(i)] ?? '');
  }
  return scope;
}

/**
 * The number out of a version string: the module says 'Encedo nGINE FW v1.2.2',
 * the backend 'v2.5.0+mock'. Two strings that name the same version compare
 * equal here whatever else they carry.
 */
export function versionNumber(text) {
  const m = /v?(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.+-]*)?)/.exec(String(text ?? ''));
  return m ? m[1] : String(text ?? '').trim();
}

/** '2 Feb 2026' — short enough for a table column, unambiguous in every locale. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function formatDate(seconds) {
  const d = new Date(Number(seconds) * 1000);
  if (!seconds || Number.isNaN(d.getTime())) return '—';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatUptime(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s < 0) return null;
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}

/** What to tell a person about a failure. */
/**
 * What a refused update means, in place of the bare HTTP status: the module says
 * only 406 when the check of an uploaded image fails (a bad signature, a wrong
 * format, an image for another model), 400 / 413 when the upload itself is refused.
 */
function updateError(e, kind, step) {
  if (!(e instanceof HemError)) return e;
  const what = kind === 'firmware' ? 'firmware' : 'Manager release';
  const kept = 'Nothing was installed: the module keeps running what it has.';
  const say = (message, code) => new HemError(message, { code, status: e.status });
  if (step === 'verify' && e.code === 'http_406') {
    return say(kind === 'firmware'
      ? `The module refused this file. It is not a ${what} image signed by Encedo for this module (a PPA takes PPA firmware only). ${kept}`
      : `The module refused this file. It is not a ${what} signed by Encedo. ${kept}`, 'update_refused');
  }
  if (step === 'approve') {
    if (e.code === 'fw_device') return say(`Encedo did not recognise this module, so it did not approve the install. ${kept}`, 'update_not_approved');
    if (e.code === 'fw_not_allowed') return say(`Encedo does not allow this firmware on this module. ${kept}`, 'update_not_approved');
    if (e.code === 'fw_unknown') return say(`Encedo does not know this firmware release, so it did not approve the install. ${kept}`, 'update_not_approved');
    if (['broker_error', 'network', 'timeout'].includes(e.code)) return say(`From firmware 1.4 the module installs only what Encedo approves, and api.encedo.com did not answer this browser. ${kept}`, 'update_not_approved');
  }
  if (step === 'install' && kind === 'firmware' && (e.code === 'http_406' || e.code === 'http_409')) {
    return say(`The module did not take Encedo's approval: it came too late or did not match. Install again. ${kept}`, 'update_not_approved');
  }
  if (step === 'upload' && e.code === 'http_413') return say(`The file is too large to be a ${what}. ${kept}`, 'update_refused');
  if (step === 'upload' && e.code === 'http_400') return say(`The module did not take the file as a ${what}. ${kept}`, 'update_refused');
  return e;
}

/**
 * A refusal from the broker while a name is registered, in words for the owner rather than an
 * HTTP status (owner, 2026-12-20). What the broker said goes with it as data.detail, for whoever
 * helps them: the screen keeps it folded away. Anything else is given back as it was.
 */
export function nameRefusal(e) {
  if (!(e instanceof HemError) || !/^http_\d+$/.test(e.code) || !String(e.message).startsWith('Broker ')) return e;
  const d = e.data && typeof e.data === 'object' ? e.data : {};
  const said = String(d.reason || d.e || d.error || (typeof e.data === 'string' ? e.data : '')).trim().slice(0, 400);
  const s = e.status;
  const text = s === 406 && d.status === 'failed' ? 'Encedo could not issue a certificate for this name. Nothing is wrong with the module. Try again later; if it happens again, contact Encedo support.'
    : s === 406 ? 'Encedo did not accept the certificate request the module made for this name.'
    : s === 403 ? 'This name is already registered with another e-mail address, or to another module.'
    : s === 409 ? 'This name cannot be used: it is taken or reserved.'
    : s === 429 ? 'Too many confirmation e-mails have gone to this address in the last hour. Try again later.'
    : s === 401 ? 'Encedo could not confirm that this module is genuine.'
    : s === 501 ? 'Encedo is not registering names of their owners’ choosing just now.'
    : s >= 500 ? 'The Encedo backend is not answering just now. Try again in a few minutes.'
    : 'The Encedo backend refused the name.';
  const detail = [String(e.message).replace(/^Broker /, ''), said].filter(Boolean).join(' · ');
  return new HemError(text, { code: 'name_refused', status: s, data: { detail } });
}

export function describeError(e) {
  if (!(e instanceof HemError)) return e?.message ?? String(e);
  switch (e.code) {
    case 'http_401': return 'The password is not correct.';
    // 403 is a scope or a role the module refuses - with a phone's token, the settings and the phones (USER_SCOPE)
    case 'http_403': return 'The module did not allow this. Signed in with the phone, use the password for it: "Use the password", beside Sign out.';
    case 'denied': return 'The phone declined the request.';
    case 'no_phone': return 'No phone is paired with this module. Sign in with the password; a phone can be paired under Paired phones.';
    case 'timeout': return 'The phone did not answer in time.';
    case 'aborted': return 'Cancelled.';
    case 'network': return 'The module did not answer.';
    case 'broker_error': return 'The Encedo backend did not answer.';
    case 'log_in_progress': return 'The module is still writing this file. It can be read once that session ends.';
    case 'auth_password_required': return 'Sign in with the password first.';
    case 'ext_register_error': return 'The module did not start the pairing.';
    case 'pair_refused': return 'Pairing stopped: the code on the phone was not the one shown here, so the module did not take its key.';
    case 'broker_refused': return e.message;
    case 'init_failed': return 'The module did not accept the personalisation.';
    case 'update_busy': return 'Another update is in progress.';
    case 'update_refused': return e.message;
    case 'nothing_newer': return 'There is nothing newer to install.';
    case 'release_site': return `The Manager's release site did not hand over the release: ${e.message}.`;   // DEV-534
    case 'bundle_refused': return `The release was not sent to the module: ${e.message}.`;
    case 'not_served_by_module': return 'Only the Manager a PPA serves itself is updated from here.';
    case 'domain_failed': return 'The Encedo backend refused the name.';
    case 'name_refused': return e.message;
    case 'mnemonic_invalid': return 'That is not a valid set of 24 words.';
    case 'clock_unset': return 'The module has not been told the time since it started, and the Encedo backend did not answer to set it. Connect it to the internet and try again.';
    case 'plain_http_login': return 'The module is reached over plain http, so the Manager does not sign in there. Open it over https, or add ?service=1 to the address for a service visit.';   // DEV-532
    default: return e.message;
  }
}

export function sleep(ms, signal = null) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new HemError('Cancelled', { code: 'aborted' }));
    if (signal?.aborted) return abort();
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); abort(); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
