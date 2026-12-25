// Firmware and Manager updates: from the backend, or from a file.

import { describeError } from '../session.js';

export function createSoftwareView({ session, paint, probeAgain }) {
  const view = {
    busy: null,
    error: null,
    notice: null,
    file: null,               // a File picked for a manual update
    fileKind: 'firmware',     // what it is: firmware | manager
    ctl: null,                // AbortController of the update in flight
    describe: describeError,

    /** Which step failed, for the step list: the one the update was on. */
    failedAt(update, order) {
      const at = order.indexOf(update.failedStep ?? '');
      return at >= 0 ? at : order.length;
    },

    async checkIn() {
      Object.assign(view, { busy: 'checkin', error: null, notice: null });
      paint();
      const [health] = await Promise.all([session.checkIn(), session.checkRelease({ force: true })]);   // DEV-534: the release site too
      view.notice = health ? 'Checked in.' : null;
      view.error = health ? null : 'The Encedo backend did not answer.';
      view.busy = null;
      paint();
    },

    /** Firmware by the version the check-in named; the Manager by its latest.json (DEV-534). */
    install(kind, what) { return kind === 'manager' ? view.run(kind, { release: what }) : view.run(kind, { version: what }); },
    reload() { location.reload(); },

    fileSha: null,            // its SHA-256 in hex, said under the button
    ack14: false,             // the notes on firmware 1.4 were read: the install button waits for it

    acknowledge14(on) { view.ack14 = Boolean(on); paint(); },

    async pickFile(file, kind = 'firmware') {
      Object.assign(view, { file, fileSha: null, fileKind: kind === 'manager' ? 'manager' : 'firmware', error: null, notice: null });
      paint();
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
      if (view.file !== file) return;   // dropped or replaced meanwhile
      view.fileSha = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
      paint();
    },
    dropFile() { Object.assign(view, { file: null, fileSha: null }); paint(); },
    async installFile() {
      const file = view.file;
      if (!file) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const kind = view.fileKind;
      Object.assign(view, { file: null, fileSha: null, fileKind: 'firmware' });
      return view.run(kind, { bytes });
    },

    async run(kind, { version = null, release = null, bytes = null }) {
      const ctl = new AbortController();
      Object.assign(view, { ctl, error: null, notice: null });
      paint();
      try {
        if (kind === 'firmware') {
          await session.updateFirmware({ version, bytes, signal: ctl.signal });
          view.ctl = null;
          await probeAgain();                 // the module reboots; this page waits for it
          if (session.state.update?.step === 'done') session.clearUpdate();
        } else {
          await session.updateManager({ release, bytes, signal: ctl.signal });
          setTimeout(() => location.reload(), 2500);
        }
      } catch (e) {
        if (session.state.update) session.state.update.failedStep = failedStepOf(session.state.update);
        if (e?.code === 'aborted') { session.clearUpdate(); view.notice = 'Cancelled. Nothing was installed.'; }
      }
      view.ctl = null;
      paint();
    },
    cancel() { view.ctl?.abort(); },
    dismiss() { session.clearUpdate(); paint(); },

    reset() {
      view.ctl?.abort();
      Object.assign(view, { busy: null, error: null, notice: null, file: null, fileKind: 'firmware', ctl: null });
    },
  };

  /** The step an update was on when it failed: the last one it reached. */
  function failedStepOf(update) {
    if (update.result) return 'install';
    if (update.loaded && update.loaded >= update.total && update.total) return 'verify';
    if (update.size) return 'upload';
    return update.source === 'file' ? 'upload' : 'download';
  }
  return view;
}
