// The sign-in form: the password, the phone, and the address of the module.

import { describeError } from '../session.js';
import { newWords } from '../pages/words.js';

/** `local` is what the form itself remembers; the page reads it straight off. */
export function createSignInView({ session, paint }) {
  // Ticked when the page is opened: signing in and then being asked again for
  // every operation is not what somebody sitting down at their own module
  // wants. Signing out unticks it — that is the moment the module might be
  // handed on, and the next person should say for themselves.
  const local = { busy: false, error: null, phone: null, remember: true, lost: null };   // lost: { busy, error } while the 24 words are asked for
  const view = {
      local,
    async signIn(password, remember = false) {
      local.busy = true; local.error = null; local.remember = remember; paint();
      try { await session.signIn(password, { remember }); }
      catch (e) { local.error = describeError(e); }
      local.busy = false; paint();
    },
    async signInWithPhone() {
      const ctl = new AbortController();
      local.phone = { cancel: () => ctl.abort() }; local.error = null; paint();
      try { await session.signInWithPhone({ signal: ctl.signal }); }
      catch (e) { if (e?.code !== 'aborted') local.error = describeError(e); }
      local.phone = null; paint();
    },
    cancelPhone() { local.phone?.cancel(); },
    dismissError() { local.error = null; paint(); },

    /** Lost the password: the 24 words sign in, and Settings opens on the new password. */
    lostPassword() { local.lost = { busy: false, error: null, words: newWords() }; local.error = null; paint(); },
    closeLost() { local.lost = null; paint(); },
    async signInWithMaster(words) {
      local.lost = { ...local.lost, busy: true, error: null }; paint();
      try {
        await session.signInWithMaster(words);
        local.lost = null;
        location.hash = '#/settings';
        setTimeout(() => document.getElementById('s-pw-new')?.focus(), 100);
      } catch (e) { local.lost = { ...local.lost, busy: false, error: describeError(e) }; }
      paint();
    },

    /**
     * The form starts over when a session ends, and the tick comes back
     * unticked rather than as it was: signing out is where a module changes
     * hands, and the next person says for themselves.
     */
    reset() { Object.assign(local, { busy: false, error: null, phone: null, remember: false, lost: null }); },
    changeAddress() {
      const next = window.prompt('Address of the module', session.urls.hem);
      if (next === null) return;
      const u = new URL(location.href);
      u.searchParams.set('hem', next.trim());
      location.href = u.toString();
    },
  };
  return view;
}
