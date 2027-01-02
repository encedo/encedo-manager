# Manager 2.0 — where it stands

Last updated 2027-01-02, branch `main` at 2.1.2 (the last release is 2.1.2: launch.html mends the module's HTTPS - a new my.ence.do certificate out of the box, the check-in's newcrt on a personalised module - in the Manager's look). What the Manager built on hem-sdk-js has,
what Manager v1 had that it does not, and the order the rest is planned in.
The SDK mapping behind it is in [SDK-MAPPING.md](SDK-MAPPING.md); how to run
and test it is in the [README](../README.md).

## Built and tested

Every screen the menu names. 75 session and QR tests and a browser smoke run
against the mock; the phone paths were tried on a real PPA with the
Authenticator v2 app, which is how the missing `exp` on a phone request came to
light. A release signed by the CI was installed on a PPA (2026-11-18: its `uis`
is the SHA-256 of its manifest), and a reboot on a PPA is what found the stale
token and the missing clock (2026-11-25). A firmware update and a
personalisation from the box have not been tried on hardware yet.

| Screen | What it does |
| --- | --- |
| Sign-in | Password; the phone whenever the backend answers, first when a phone is paired; the 24 words as an alternative; air-gapped notice. DEV-535: a sign-in is the token alone (the configuration is read when Settings shows, the phones when the Phones page does); calls name no scope, the SDK picks the token and asks through the session; the status every 15 s, the check-in every 5 minutes; a reboot is told by the module's spk in the SDK, which asks for the password again. A module just started has no clock and refuses a token: the check-in is made before one (2.0.3). Nothing repaints under an open password question (2.0.4) |
| Overview | Module, firmware and update flag, backend, drives, paired phones, uptime, "needs you" |
| Secure drive | Unlock read-only or read-write, lock |
| Keychain | Sorted, searched, paged; a key opens under its own row: public half, description as bytes, rename, delete, share code with QR or by e-mail; create, import, read a pasted share code. What a key may do is always shown and can be changed only where the type leaves a choice: a NIST curve signs, agrees or both, Ed25519 signs or both; every other type shows its one use, greyed out (2.0.5). Firmware 1.4 (owner, 2026-12-25): a new key's Protection - signing only with the approval of chosen paired phones (offered for a key that just signs; one phone needs a tick, the list never changes), the days it may be used (`nbf` / `exp`), a description nobody can change (`DESCR_RO`, always on with approval); label and description half as wide again in the form; a key's state in the list (disabled, expired, from / until, phone approval) and its grid; Disable / Enable; a fixed description is not editable; 255 bytes of description |
| Paired phones | Read out of the keychain and checked against the broker (a phone in one place only is shown as such); pairing by QR drawn here, or, on the phone the Manager runs on, Open in Authenticator (`encedo-auth://pair?qr=<base64url of the QR text>`) and Copy link (Paste code in the app); unpairing takes both halves — a 4xx from the broker asks "Do it anyway?" and, on yes, the key goes regardless. Firmware 1.4: "x of 8 phones", how many keys a phone approves, the unpair asks again when a key would be left with no phone to approve it (it never signs again), and the pair card stops at eight (DEV-560) |
| Operation log | File index; the logger key checked against a nonce of ours the module signs; every line's signature (format v2) checked in the browser; entries read into words; the file still being written shown as such |
| Hardware | Version, temperature and `cc_mode` (a number, as reported) in the grid; "Software and attestation", folded: the release CIDs (`fwc`, `blc`), signing keys and signatures, the Manager's manifest hash, and the attestation - level 1 (the token, in the browser), level 1 ext (the device certificate to the Encedo Root CA), level 2 (attest.encedo.com, by choice), the token and certificate to download (2026-12-05); the module's self-test, the cached tokens (and "forget them"), a reboot that asks twice |
| Settings | One card in the layout of the personalisation (2.0.6): folded sections with a summary, each saved on its own and sending only what changed. Owner; password with the eye, meter and floor, the current one required (DEV-519), the derivation cost shown but not yet choosable (ctx, later); options with DNS on the USB network (PPA) and the web origins as chips; web server (HSTS, DoS guard 0..4 s); a wipe behind a typed WIPE; a PPA's wipe carries the broker's freshest my.ence.do certificate in the same request (`tls` next to `wipeout`, DEV-556: firmware 1.4 stores it before it wipes, 1.3 ignores it; refused, the wipe is asked again without it; air-gapped, on an EPA or a playground module it is a plain wipe), and so does the wipe after a failed personalisation; a PPA reached by another name under ence.do (dev.ence.do, its own) is followed to my.ence.do after the wipe, the name it comes back as (owner, 2026-12-23; an EPA drops out until it is pinned to its technical name again, on purpose). At the foot, to read only, what was set at personalisation (owner, 2026-12-05): name and certificate, key policy and self-tests (`cc_mode` from the status) as locked switches, drives (PPA). The 24 words are a way to sign in ('Lost password?'), not a section here; signed in with them, the password section opens without asking for the current one. A repaint (the status every 15 s) keeps a shown password shown, the caret in an e-mail field and an origin typed but not added |
| Personalisation | A module out of the box (`inited` in its status) goes through v1's steps: owner, password, name (free, or its own confirmed by e-mail; one the backend keeps back, such as `go`, is refused in the form: 409 from the check), drive layout, trust; 24 words made in the browser as the master key; init, format, certificate; a Proof of Personalisation PDF written in JS. A failure past the init wipes the module back to the box at once, and the screen says why it failed, in plain words for a refusal from the backend (what the backend said folded under Details for Encedo support); Start again then shows the form, after the module is back (owner, 2026-12-20). The Settings step is in two parts: Change later (options, USB network, web origins) and Permanent (key policy, self-tests, drives). Air-gapped it keeps my.ence.do. A HEM Playground module (firmware version ending in `-sim`) keeps the playground's name, certificate and network: no name under ence.do, no drives, no reboot (also in Settings); its menu has no Software and the overview no firmware offer. Firmware 1.4: the Permanent part also has Firmware updates (allowed, not through USB mode, never - `usbmode_disabled` / `fw_upgrade_disabled`, DEV-557) and, for a name of the owner's own, the TLS key curve (P-256 / P-384, `csr_key`, DEV-547). The device policy (raw ECDH, public keys in search / list) and the self-tests (`cc_mode`, default all on = CC mode) are chosen here, once, and shown in Settings; DNS on the USB network (`dnsd`, PPA) is chosen here and changed in Settings. Bridge mode (`allow_bridge`, owner 2026-12-19): only a PPA with a name of its owner's own under ence.do on firmware 1.4.0 or later (DEV-544; an older one ignores the flag), off by default, changed in Settings like the other options (shown there when the firmware reports the flag and the broker's list is known); the module also answers at `<prefix>.go.ence.do`. The firmware keeps the flag, puts both names in its CSR and lets the second name through CORS; the Manager only passes the flag on. A page goes to the module's own https name whenever the status names it (`hostname`), over http and https alike; which names are its own is the firmware's to say, and it leaves `hostname` out for the bridge name |
| Phone sessions | Any operation without a cached token asks the phone, one request at a time, behind a modal naming the operation, with cancel |
| Password sessions | The sign-in form offers "remember the password for this session", ticked when the page is opened and unticked again after a sign-out. Ticked, the key derived from it is kept and nothing asks again. Unticked, every scope is a question naming the operation, with the same offer inside it. Tokens are cached either way, so no scope is asked about twice |
| Software | What the module runs and what is newer; firmware from the backend installed as v1 did it (download, upload with progress, the module's own check polled, install); a firmware file from anywhere for the air-gapped case, also before personalisation; firmware reboots the module and the page waits for it. The Manager (DEV-534) comes from its release site on GitHub Pages, offered in the masthead and here only by the Manager a PPA serves itself (not a page hosted elsewhere, not a playground module, not an EPA); the tar is checked against latest.json (size, SHA-256) and the pinned publisher key before it goes to the module, and the page reloads. The backend's newuis is shown as a second opinion, never installed. Firmware 1.4 (DEV-530): the install has a step more, Encedo approves the install (the module's challenge to the broker, its answer to the module within 60 s); a refusal is said in plain words. From 1.3 to 1.4 the notes come first (no way back, the USB driver on Windows, approvals from then on) and the button waits for the tick |

Things v1 did not have: log verification in the browser, the keychain/broker
cross-check for phones, per-scope tokens shown and forgettable, the self-test,
a password change without the password leaving the browser.

## Not there yet, against v1

1. **Bootloader update.** v1 had a page for it ("update your bootloader
   first") but no code behind it and no check-in flag; the Software page shows
   the bootloader version and nothing more until the firmware and the backend
   say how a bootloader is updated.
2. **Renaming a paired phone** (`device_edit`). A phone is a key, so this is a
   rename in the phone's row. Small, and possible now: firmware with DEV-519
   keeps a description that is not sent, and the SDK's `renameKey` sends it
   only when it changed.
3. **EPA.** Required, not optional (owner, 2026-09-13). `state.model` already
   tells one from a PPA and the personalisation skips the drive layout and the
   format wait for it. What is left is the rest of the differences, and they
   are in the naming: an EPA has no USB network, so it registers its name by
   `cname` rather than `ip` — v1 sent `{ genuine: 'EPA:GenuineToken', csr,
   cname }` and hem-api-tester test_2 branches the same way — and the prefix is
   a choice the owner has to make, with the e-mail confirmation, rather than
   one of the broker's free names. `broker.domainRegister()` takes no `cname`
   yet: that is an SDK change first.
4. **Trusted Apps** — a marketing page (owner, 2026-09-13): a list of links to
   the Encedo applications at a frozen version, Onchato and Meet among them.
   Not a launcher and nothing the module answers for; copy and links decide it.
5. **Auxiliary pages** (`about`, `problems_with_login`, `notifications`,
   `favourites`, `qrcode`, `search`). Placeholder text in v1. Only `about` and
   sign-in help are worth carrying, once there is copy for them.
6. **Dark mode by the hour.** An open v1 decision; the colour tokens are there,
   so it is mostly CSS.

## Decided along the way

- Provisioning is done in production and sets up the secure element
  independently of the firmware; it is not part of the Manager.
- The Proof of Personalisation is a PDF written by `app/pdf.js`, no jsPDF.
- A paired phone's keychain entry reads `RVhUQUlE` + pid as base64; the pid is
  base64 itself, not ASCII after `EXTAID`.
- **The drive layout is chosen at personalisation** (owner, 2026-09-13).
  Changing the geometry or the cipher formats both drives. Settings shows it,
  with the name, certificate and key policy, at the foot to read only: they are
  set once (owner, 2026-12-05).
- Breaking SDK changes are allowed when every affected consumer is fixed in
  the same sitting, and written into `sdk/MIGRATION.md`; the SDK is one line
  on `main` in `encedo/hem-sdk-js`, shared with the other projects that use it.
- Manager 1.3 is archived on the `v1` branch and taken out of `main`; the
  Manager sits at the root of the repository, and `dist/` is built for the
  module rather than committed.

## Next: the polish plan (agreed 2026-11-30)

Every screen is built; what is left is making it work well. The plan was
agreed with the owner on 2026-11-30, in this order. Testing on a live module
moves to the HEM Playground, and the hem-playground session takes it over.

### A. Version and release site

- **The version is `2.0.6-<hash>`**, the short hash of the commit built. The
  number is no longer counted up for each release; the hash tells two apart.
  `app/version.js` keeps `2.0.6` and the build adds the hash (it cannot be
  written into the commit it names). A dirty tree builds as `-dirty`, and
  `npm run pack` refuses it.
- The tag is the same `2.0.6-<hash>`; `pack.mjs latest` checks that it names
  the version and the commit built.
- **"Newer" is not a semver comparison.** Semver ranks `2.0.6-abc` below
  `2.0.6` and compares hashes as text. A release is offered when its `uis`
  differs from the installed one and it was `published` later.
- **The release site is trimmed:** the release marked Latest and the five
  before it. The site is rebuilt from the releases on every run, so this is a
  rule in `pack.mjs site`; older releases stay on GitHub, to be deleted by hand.
- The first release on this scheme replaces 2.0.5. It is tried on the
  Playground before the Playground's `manager/` is moved to it.

### B. Tests on the HEM Playground (the hem-playground session)

- The owner makes test modules: one personalised, with keys, and one left in
  its box. Their passwords live in the environment, never in a repository.
- A headless Chromium run against
  `?hem=https://<prefix>.playground.ence.do`: sign in with the password,
  every screen, the keychain (create, import, then derive and trying a key),
  the log verified, the drive, a password change and back, a wipe, the
  Playground personalisation and a sign-in again. The wipe is the Manager's
  own, so the run needs no admin panel.
- The phone next: `ExtAuth_Simulator.php` from hem-api-tester as the phone,
  through the real api.encedo.com; whether it can take a pairing QR's text is
  to be found out.
- Run by hand, with screenshots; the mock smoke stays the check in CI.
- What the Playground cannot show: USB, the drive, a firmware install, TLS.
  A short checklist covers those on a PPA, by hand.

### C. The flows (the main work, alongside the rest)

- **Sign-in and the phone first.** The check-in and `hasExtAuth` run one after
  the other after the probe, so the phone button arrives late and the form
  jumps. They start together and at once; the button's place is kept, saying
  the backend is being asked; the last answer for this module is remembered as
  a hint, so the button is there from the start.
- Then every screen, on the mock and on the Playground: screenshots, times,
  what jumps or waits. A list, the owner's own points added, an order agreed.

### D. Keychain

- **Derive**, beside Create and Import: over ECDH with a peer (an imported key,
  or a public key pasted) or from an HMAC parent.
- **Try a key**, under its row; the operation follows the type:

| Type | Operation | Shows |
| --- | --- | --- |
| ED25519, ED448, ML-DSA, NIST (ExDSA) | Sign text or hex; check a pasted signature | The signature; valid or not |
| CURVE25519, CURVE448, NIST (ECDH) | Agree with a pasted public key or another key in the module (`ecdhHkdf`; the raw secret only under the raw ECDH policy) | The derived secret |
| ML-KEM | Encapsulate to the key, then decapsulate | That the two secrets match |
| AES | Encrypt and decrypt text | The ciphertext; the text back unchanged |
| SHA2, SHA3 (HMAC) | HMAC of a message and its check; `kdf` (HKDF or SP 800-108) | The result in hex |

  Each operation asks for its scope as any other does, by password or phone.
  Results stay in the page and are written nowhere. On a PPA and a Playground
  module alike.
- Not in the Manager: HPKE and X-Wing, which are cryptography for
  applications.

### E. One-time passwords, a section of its own

A menu entry beside the Keychain: a SHA1 seed made in the module, its current
code (`otp`) and a code checked (`otpVerify`). Open: how a seed is shared. The
module imports no secrets, so the likely way is a seed derived over ECDH with
the Authenticator's key, the phone showing the codes and the module checking
them. The owner to confirm.

### F. Hardware

- **An originality test**, on demand: `getAttestation` with a nonce of ours,
  then `attest.validate` and `verifyDevice`. Offered under the same condition as
  updates: a Manager served by a PPA, with the internet answering. This
  reverses the decision of 2026-11-25 that the Manager calls no attest. Green
  for a genuine PPA (issued by the Custody CA), rust with the reason otherwise.
  To check first: that attest.encedo.com answers a page on the module's origin
  (CORS).
- **Key storage reclaim:** the dry-run report (`defragCheck`), then the
  reclaim at the next boot (`defragStart`), asked twice as Reboot is. A 409
  shows the unreadable records.
- **No shutdown.** If it ever comes, it goes beside Reboot.

### G. Firmware over USB (Web Serial)

Hardware, as a service step: `rebootToUsbMode`, then the person picks the COM
port (Web Serial: Chrome and Edge only), the page sends the Intel HEX, waits
for the boot and reads the status and the version. The HEX from a file (air
gapped) or downloaded. It may also be the way a bootloader is updated.
**Waiting on the protocol:** hem-api-tester's T-7.1 sends the HEX with a
terminal on Windows, but its Linux tool `blbx` holds `bootloader_send_hex` and
a `MAINPOWERBACK` string, which suggests a handshake. Its source or a
description is needed. Neither the Playground nor the smoke can run it: by
hand on a PPA.

Provisioning and bootstrap stay with the production automation.

### After the plan

EPA, which starts with `cname` in the SDK; renaming a phone; Trusted Apps and
the auxiliary pages, which wait on copy.

### To do: a module without TLS (diagnostic screen)

Noted 2026-11-25, not designed yet. Today a module that answers over plain http
only gives a bare error, or the "Service mode · plain http" band with
`?service=1` (DEV-532).

- **The signal.** `GET /api/system/status` carries `https` only on a plain-http
  connection: `true` when the module's HTTPS server runs, `false` when it does
  not (no TLS key or certificate yet, or it failed to start) - firmware API
  reference, `/api/system/status`. No token needed.
- **What the screen should do.** On `https: false`, before any sign-in: say that
  the module has no working TLS and why that matters (a password sent over
  http can be read on the way), and show the way out - a service visit with
  `?service=1` to repair it (a name under ence.do and its certificate, Settings),
  then back over https. On `https: true` over http: point to the https address
  instead.
- **Decided already.** No "https page + http module" hint in general (owner,
  2026-11-24: the playground is all https; on a PPA either works).
- **Open.** Which repair steps the Manager can run itself in service mode
  (domain registration, certificate) and which need the backend; the wording
  (design/STYLE.md); a smoke step with the mock answering `https: false`.

