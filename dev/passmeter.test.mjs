// The password meter (app/passmeter.js): Onchato's character model, capped by
// a word model, with the floor at the full meter.
//
//   node --test dev/passmeter.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessPassword, ENFORCE_MIN } from '../app/passmeter.js';

const score = (pw) => assessPassword(pw).score;

test('empty is the weakest thing there is', () => {
  assert.deepEqual(assessPassword(''), { bits: 0, score: 0, advice: 'short' });
});

test('top-list passwords are weak whatever they wear', () => {
  for (const pw of ['password', 'P@ssw0rd', 'Password1!', 'qwerty', 'zaq12wsx', 'haslo123', 'polska', 'correct horse battery staple']) {
    const s = assessPassword(pw);
    assert.equal(s.score, 0, `${pw} scored ${s.score}`);
    assert.equal(s.advice, 'common', `${pw} advised ${s.advice}`);
  }
});

test('sequences and repeats are a rule, not length', () => {
  for (const pw of ['jklm4567', 'aaaaaaaaaaaa', 'abababababab']) {
    const s = assessPassword(pw);
    assert.equal(s.score, 0, `${pw} scored ${s.score}`);
    assert.equal(s.advice, 'patterns', `${pw} advised ${s.advice}`);
  }
});

test('a trailing year is a calendar, not four characters', () => {
  assert.ok(assessPassword('Krakowiak2024').bits < assessPassword('Krakowiak7391').bits);
});

test('words are counted as words, not letters', () => {
  // The reason the word model exists: by letters these are 60 to 110 bits.
  for (const pw of ['example passphrase', 'examplepassphrase', 'first-light', 'kot pies dom', 'zielonyRower', 'sobota-kawa', 'Zielony-Rower-42', 'Zielona7Kanapa', 'harness-passphrase']) {
    const s = assessPassword(pw);
    assert.ok(s.score < ENFORCE_MIN, `${pw} would have been accepted (${s.bits} bits)`);
  }
  assert.equal(assessPassword('zielonyRower').advice, 'few-words');
});

test('four unrelated words clear the floor', () => {
  for (const pw of ['korek maslo zima traktor', 'silver kettle under morning rain', 'first light over cold harbour', 'firstlightovercoldharbour']) {
    const s = assessPassword(pw);
    assert.equal(s.score, 3, `${pw} scored ${s.score} (${s.bits} bits)`);
    assert.equal(s.advice, 'ok');
  }
});

test('random characters keep their value', () => {
  assert.equal(score('a8F#k2Lp9xQ!mZ'), 3);
  assert.ok(assessPassword('qhxzvbkmtwpr').bits > assessPassword('examplepassphrase').bits, 'no vowels is a draw, not a word');
});

test('the floor refuses what a breach corpus is made of', () => {
  for (const pw of ['lubieplacki', 'M0jPies!', 'onchato2026', 'h4rdP4ss', 'Ka9!zQ', 'Tr0ub4dor&3', 'demo2']) {
    assert.ok(score(pw) < ENFORCE_MIN, `${pw} would have been accepted`);
  }
});

test('adding characters never weakens the estimate', () => {
  let prev = assessPassword('Jesien').bits;
  for (const more of ['Jesien!', 'Jesien!k', 'Jesien!kot', 'Jesien!kotWraca', 'Jesien!kotWraca dom']) {
    const next = assessPassword(more).bits;
    assert.ok(next >= prev, `${more}: ${next} < ${prev}`);
    prev = next;
  }
});

test('never rates higher than the character model alone', () => {
  // 'a' * 4 then a word: the character model is the cap.
  assert.ok(assessPassword('aaaa').bits <= 4 * Math.log2(26));
});

test('deterministic, and the floor is the full meter', () => {
  assert.deepEqual(assessPassword('korek maslo zima traktor'), assessPassword('korek maslo zima traktor'));
  assert.equal(ENFORCE_MIN, 3);
});
