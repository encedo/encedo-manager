// An ESTIMATE of how a chosen password stands against an offline guesser.
// Pure and local: the password is read, judged and forgotten here.
//
// Why rate it at all. The password derives the X25519 key the module trusts
// (PBKDF2-SHA256, 600 000 rounds, salt = the EncedoID). Anyone who captured one
// sign-in request can grind it offline at full speed, with no module to slow
// them down; the moment the password is chosen is the only moment anyone can
// say it is weak.
//
// Where it comes from. Onchato's lib/passmeter.ts: entropy from length and
// character classes, cut down for repeats, sequences, keyboard walks, a
// trailing year and a top-list password in l33t. That model rates
// "example passphrase" at over 100 bits, because it counts letters. Guessers
// count words. So this one adds a word model and takes the lower of the two:
//   - a run of letters that reads like language is a word from a vocabulary of
//     about 2^15 (WORD_BITS), however long it is; a long run is several words
//     (one per WORD_LEN letters), since "examplepassphrase" is two;
//   - a run that does not read like language (few vowels, six consonants in a row)
//     is random letters and keeps its per-letter value;
//   - the first separator is a small choice, the same one again is free;
//   - digits are digits, a year is a year.
// Three uncommon words, or twelve characters of all four kinds, are a good password;
// four words or more are strong.
//
// The floor ("good") follows CERT Polska, NIST SP 800-63B rev. 4 and the BSI, for a
// password an ordinary person can live with: at least 12 characters, nothing off a
// breach list, not mostly a run or a repeat, and EITHER about 45 bits (three
// uncommon words: decades for one GPU against 600 000 PBKDF2 rounds) OR all four
// kinds of character, upper and lower case, a digit and a symbol, with more to it
// than one word and a year.
//
// Enforced where a password is CHOSEN (personalisation, Settings), never at
// sign-in: refusing to open a module would lock its owner out.

/** 0 too weak | 1 weak | 2 good | 3 strong — 2 and 3 are accepted. */
export const ENFORCE_MIN = 2;

export const MIN_LENGTH = 12;
const WEAK_BITS = 28;      // below this, hours on one GPU
const GOOD_BITS = 45;      // three uncommon words
const MIXED_BITS = 32;     // four kinds of character, and more than one word and a year
const STRONG_BITS = 60;    // four words and more

const WORD_BITS = 15;      // a word out of ~32 000 (Polish and English, inflected forms)
const SHORT_WORD_BITS = 10; // a word of up to three letters: kot, dom, sun
const WORD_LEN = 7;        // letters per word in a run with no separators
const SEP_BITS = 2;        // the first separator: space, dash, dot, underscore…
const SYMBOL_BITS = 5;     // any other symbol

/** Top of every breach corpus, the Polish staples and a few famous phrases; lowercase, separators removed. */
const COMMON = new Set([
  '123456', '123456789', '12345678', '12345', '1234567', '1234567890', '1234', '111111', '123123', '000000',
  '654321', '666666', '121212', '112233', '789456', '159753', '123321', '007007',
  'password', 'password1', 'password123', 'haslo', 'haslo123', 'hasło', 'passphrase', 'mypassword', 'mojehaslo',
  'qwerty', 'qwerty123', 'qwertyuiop', 'asdfgh', 'asdfghjkl', 'zxcvbn', 'zxcvbnm', 'asdf1234', 'qazwsx',
  'zaq12wsx', '1qaz2wsx', '1q2w3e4r', '1q2w3e', 'q1w2e3r4', 'abc123', 'abcd1234', 'a1b2c3',
  'admin', 'root', 'login', 'welcome', 'letmein', 'secret', 'test', 'guest', 'master', 'shadow', 'dragon',
  'monkey', 'killer', 'hunter', 'trustno1', 'freedom', 'whatever', 'sunshine', 'princess', 'iloveyou',
  'hello', 'football', 'baseball', 'summer', 'winter', 'computer', 'internet', 'google', 'system',
  'polska', 'misiek', 'kasia', 'kochanie', 'slonce', 'komputer', 'encedo', 'onchato',
  'correcthorsebatterystaple', 'thequickbrownfoxjumpsoverthelazydog', 'alamakota', 'kochamcie', 'zaq1@wsx',
]);

const LEET = { '@': 'a', '4': 'a', '3': 'e', '1': 'l', '!': 'i', '0': 'o', '$': 's', '5': 's', '7': 't', '8': 'b' };
const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890'];
const VOWELS = /[aeiouyąęó]/;
const SEPARATORS = ' -_.,+/:;';

const rowNeighbours = (a, b) => ROWS.some((r) => { const i = r.indexOf(a); return i >= 0 && r.includes(b) && Math.abs(r.indexOf(b) - i) === 1; });

/** Length that deserves the name: the third and later characters of a run (repeat, sequence, keyboard walk) count a quarter. */
function effectiveLength(s) {
  let eff = 0, run = 1;
  const low = s.toLowerCase();
  for (let i = 0; i < low.length; i++) {
    if (i > 0) {
      const d = low.charCodeAt(i) - low.charCodeAt(i - 1);
      run = (d === 0 || d === 1 || d === -1 || rowNeighbours(low[i - 1], low[i])) ? run + 1 : 1;
    }
    eff += run > 2 ? 0.25 : 1;
  }
  return eff;
}

/** Onchato's character model: the upper bound. */
function characterBits(pw) {
  let eff = effectiveLength(pw);
  if (/(19|20)\d\d$/.test(pw) && pw.length > 4) eff = Math.max(1, eff - 2);
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/\d/.test(pw)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 33;
  return eff * Math.log2(pool || 1);
}

/** Does a run of letters read like language rather than a random draw? */
function readsLikeWords(low) {
  if (low.length < 4) return true;
  const vowels = [...low].filter((c) => VOWELS.test(c)).length;
  return vowels / low.length >= 0.15 && !/[^aeiouyąęó]{6}/.test(low);
}

const isLetter = (c) => c.toLowerCase() !== c.toUpperCase();

/** Letters (split where lower turns upper: zielonyRower), digits, separators, other symbols. */
function tokens(pw) {
  const out = [];
  for (const c of pw) {
    const kind = isLetter(c) ? 'letters' : /\d/.test(c) ? 'digits' : SEPARATORS.includes(c) ? 'sep' : 'symbol';
    const last = out[out.length - 1];
    const camel = kind === 'letters' && last?.kind === 'letters' && c !== c.toLowerCase() && last.text.slice(-1) === last.text.slice(-1).toLowerCase();
    if (last && last.kind === kind && kind !== 'symbol' && !camel) last.text += c;
    else out.push({ kind, text: c });
  }
  return out;
}

const isCommon = (low) => {
  const unleet = low.replace(/./g, (c) => LEET[c] ?? c);
  const bare = low.replace(/[\d\W_]+$/u, ''), bareUnleet = unleet.replace(/[\d\W_]+$/u, '');
  return COMMON.has(low) || COMMON.has(unleet) || (bare.length > 0 && COMMON.has(bare)) || (bareUnleet.length > 0 && COMMON.has(bareUnleet));
};

/** The word model: what a guesser who knows the language would have to try. */
function wordBits(pw) {
  let bits = 0, words = 0;
  const seps = new Set();
  for (const { kind, text } of tokens(pw)) {
    const low = text.toLowerCase();
    if (kind === 'letters') {
      const caseBits = text === low ? 0 : text === text[0].toUpperCase() + low.slice(1) || text === text.toUpperCase() ? 1 : text.length;
      if (isCommon(low)) { bits += 4 + caseBits; words += 1; continue; }
      if (readsLikeWords(low)) {
        const n = Math.max(1, Math.round(low.length / WORD_LEN));
        words += n;
        bits += Math.min(effectiveLength(low) * Math.log2(26), n * (low.length <= 3 ? SHORT_WORD_BITS : WORD_BITS)) + caseBits;
      } else {
        bits += effectiveLength(low) * Math.log2(26) + caseBits;
      }
    } else if (kind === 'digits') {
      bits += /^(19|20)\d\d$/.test(text) ? 7 : effectiveLength(text) * Math.log2(10);
    } else if (kind === 'sep') {
      if (!seps.has(text)) bits += text.length === 1 ? SEP_BITS : SEP_BITS + text.length;
      seps.add(text);
    } else {
      bits += SYMBOL_BITS;
    }
  }
  return { bits, words };
}

/**
 * assessPassword(pw) -> { bits, score: 0..3, advice }
 * advice: 'common' | 'short' | 'few-words' | 'patterns' | 'one-class' | 'ok' — the page owns the words.
 */
export function assessPassword(pw) {
  if (!pw) return { bits: 0, score: 0, advice: 'short' };
  const low = pw.toLowerCase();
  const joined = [...low].filter((c) => !SEPARATORS.includes(c)).join('');
  if (isCommon(low) || isCommon(joined)) return { bits: 7, score: 0, advice: 'common' };

  const chars = characterBits(pw);
  const { bits: wb, words } = wordBits(pw);
  const bits = Math.round(Math.min(chars, wb));
  const eff = effectiveLength(pw);
  const patterned = eff < [...pw].length * 0.75;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter((r) => r.test(pw)).length;
  const long = [...pw].length >= MIN_LENGTH;
  const accepted = long && !patterned && (bits >= GOOD_BITS || (classes === 4 && bits >= MIXED_BITS));
  const score = accepted ? (bits >= STRONG_BITS ? 3 : 2) : bits < WEAK_BITS ? 0 : 1;
  let advice = 'ok';
  if (!accepted) {
    advice = patterned ? 'patterns'
      : !long ? 'short'
        : words >= 1 && wb <= chars ? 'few-words'
          : classes === 1 ? 'one-class' : 'short';
  }
  return { bits, score, advice };
}
