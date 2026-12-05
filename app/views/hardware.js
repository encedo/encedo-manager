// The hardware page: the attestation, the health check, the tokens, the reboot.

import { describeError, toPem } from '../session.js';

export function createHardwareView({ session, paint, probeAgain }) {
  const view = {
    open: {},                 // which folds are open, across repaints
    remote: true,             // the attestation is also checked at the attestation service
    busy: null,
    confirmReboot: false,
    error: null,
    notice: null,

    async attest() {
      Object.assign(view, { busy: 'attest', error: null, notice: null });
      paint();
      try {
        await session.attest({ remote: view.remote });
      } catch (e) {
        view.error = describeError(e);
      }
      view.busy = null;
      paint();
    },

    /** What the attestation brought back, as a file. */
    download(kind) {
      const a = session.state.attestation;
      if (!a) return;
      const host = session.state.config?.hostname ?? 'module';
      const [text, name, type] = kind === 'jwt'
        ? [a.jwt, `${host}-attestation.jwt`, 'application/jwt']
        : [toPem(a.crt, 'CERTIFICATE'), `${host}-device.crt`, 'application/x-pem-file'];
      const url = URL.createObjectURL(new Blob([text], { type }));
      const link = document.createElement('a');
      Object.assign(link, { href: url, download: name });
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },

    async runSelftest() {
      Object.assign(view, { busy: 'selftest', error: null, notice: null });
      paint();
      try {
        const result = await session.selftest();
        view.notice = Number(result.fls_state ?? 0) === 0 && Number(result.se_state ?? 0) === 0
          ? 'The module tested itself and found nothing wrong.'
          : 'The module reported a problem. The counters below say which test.';
      } catch (e) {
        view.error = describeError(e);
      }
      view.busy = null;
      paint();
    },

    askReboot() { view.confirmReboot = true; paint(); },
    cancelReboot() { view.confirmReboot = false; paint(); },

    async reboot() {
      Object.assign(view, { busy: 'reboot', error: null, notice: null });
      paint();
      try {
        await session.reboot();
        view.notice = 'The module is rebooting. This page waits for it to answer again.';
        probeAgain();
      } catch (e) {
        view.error = describeError(e);
      }
      Object.assign(view, { busy: null, confirmReboot: false });
      paint();
    },

    forgetTokens() {
      session.forgetTokens();
      view.notice = 'Forgotten. The next operation asks you again.';
      paint();
    },

    reset() {
      Object.assign(view, { open: {}, remote: true, busy: null, confirmReboot: false, error: null, notice: null });
    },
  };
  return view;
}
