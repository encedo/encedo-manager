// Paired phones: pairing one by QR code, and unpairing one.

import { describeError } from '../session.js';

export function createPhonesView({ session, paint, keychain }) {
  let ticking = null;
  const view = {
    pairing: null,            // { qrText, payload, deadline, cancel, code, decide } while a QR is up
    confirmUnpair: null,      // pid the unpair button is waiting on
    tests: {},                // pid -> { busy } | { code, at } | { error } from the Test button
    busy: null,
    error: null,
    notice: null,
    get loadError() { return keychain.error; },     // the phones come out of the keychain

    async pair() {
      const ctl = new AbortController();
      const timeout = 60_000;
      Object.assign(view, {
        pairing: { qrText: null, payload: null, deadline: Date.now() + timeout, code: null, decide: null,
          cancel: () => { view.pairing?.decide?.(false); ctl.abort(); } },
        busy: 'pair', error: null, notice: null, confirmUnpair: null,
      });
      paint();
      try {
        await session.pairPhone({
          signal: ctl.signal,
          pollTimeout: timeout,
          onQrCode: (qrText, payload) => {
            if (!view.pairing) return;
            Object.assign(view.pairing, { qrText, payload });
            paint();
          },
          // the phone answered: the person compares its code with this one before the module is told
          onReply: (code) => new Promise((resolve) => {
            if (!view.pairing) return resolve(false);
            Object.assign(view.pairing, { code, decide: resolve });
            paint();
          }),
        });
        view.notice = 'Paired. The phone is a key in the keychain now, and sign-in offers it first.';
      } catch (e) {
        if (e?.code !== 'aborted') view.error = describeError(e);
      }
      Object.assign(view, { pairing: null, busy: null });
      paint();
    },
    cancelPair() { view.pairing?.cancel(); },
    codeMatches(yes) { const d = view.pairing?.decide; if (!d) return; view.pairing.decide = null; paint(); d(yes); },

    askUnpair(pid) { Object.assign(view, { confirmUnpair: pid, error: null, notice: null }); paint(); },
    cancelUnpair() { view.confirmUnpair = null; paint(); },

    /** Eight digits pushed to one phone; the result stays under its row. */
    async test(pid) {
      view.tests[pid] = { busy: true };
      paint();
      try { view.tests[pid] = await session.testPhone(pid); } catch (e) { view.tests[pid] = { error: e?.code?.startsWith('test_') ? e.message : describeError(e) }; }
      paint();
    },
    closeTest(pid) { delete view.tests[pid]; paint(); },

    anyway: null,             // { phone, error } while the person is asked whether to go on without the broker

    async unpair(phone, { skipBroker = false } = {}) {
      Object.assign(view, { busy: 'unpair', error: null, notice: null, anyway: null });
      paint();
      try {
        const done = await session.unpairPhone(phone, { skipBroker });
        view.notice = done.key && done.broker ? `${phone.label || 'The phone'} is unpaired: its key is gone and the broker no longer routes to it.`
          : done.key ? `${phone.label || 'The phone'} can no longer answer: its key is gone. The broker ${skipBroker ? 'was not asked again' : 'still lists it until the backend is reachable'}.`
          : `The broker no longer routes to ${phone.label || 'that phone'}.`;
        view.confirmUnpair = null;
      } catch (e) {
        // The broker said no with a 4xx: ask, and on yes do the rest as if it had not.
        if (e?.code === 'broker_refused') view.anyway = { phone, error: describeError(e) };
        else view.error = describeError(e);
      }
      view.busy = null;
      paint();
    },
    unpairAnyway() { const { phone } = view.anyway; view.anyway = null; return view.unpair(phone, { skipBroker: true }); },
    keepAfterAll() { Object.assign(view, { anyway: null, error: view.anyway?.error ?? null }); paint(); },

    /** The seconds left on a pairing tick down on screen only while one is up. */
    watch(on) {
      if (on && !ticking) ticking = setInterval(paint, 1000);
      else if (!on && ticking) { clearInterval(ticking); ticking = null; }
    },

    /** The broker's list of phones is read when this page shows, not at sign-in (DEV-535). */
    ensure() {
      if (session.state.phones || !session.state.online || view.loading || view.error) return;
      view.loading = true;      // not busy: pairing stays possible meanwhile
      queueMicrotask(() => session.refreshPhones()
        .catch((e) => { view.error = describeError(e); })
        .finally(() => { view.loading = false; paint(); }));
    },

    reset() {
      view.pairing?.cancel();
      Object.assign(view, { pairing: null, confirmUnpair: null, anyway: null, busy: null, loading: false, error: null, notice: null, tests: {} });
    },
  };
  return view;
}
