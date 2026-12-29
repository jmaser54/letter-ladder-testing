// The accepted-word dictionary (data/words.js), and what it means for every
// scheduled puzzle and hint. Needs no page except the last case.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { newPage, run, assertEqual } = require('./helpers/harness');

const raw = f => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const data = vm.createContext({});
for(const f of ['words', 'puzzles', 'hints']) vm.runInContext(raw(`data/${f}.js`).replace(/^const (\w+)/mg, 'var $1'), data);
const WORDS = data.WORD_SET;
const PUZZLES = Object.entries(data.HINTS_SCHEDULE).flatMap(([date, tiers]) =>
  Object.entries(tiers).map(([tier, h]) => ({ id: `${date} ${tier}`, sched: data.PUZZLE_SCHEDULE[date][tier], solution: h.solution })));

// Fingerprint of the approved word list (sorted, one word per line). Every
// word accepted before the Wordnik change is in it. Update both values only
// for a deliberate, reviewed change to the list.
const APPROVED = { count: 197845, sha: '7d895e3c0de097b088cb4201a82dbeed8758d9a6e49cf7503d70285a93d2c25a' };
// Excluded and held-back words, as shortened SHA-256 hashes so offensive
// words aren't spelled out here.
const REJECTED = new Set(require('./helpers/rejected-words.json'));

const letters = w => { const v = new Array(26).fill(0); for(const c of w) v[c.charCodeAt(0) - 97]++; return v; };
const within = (a, b) => a.every((n, i) => n <= b[i]);
// Whether some arrangement of the word's letters isn't itself a word.
function hasSafeArrangement(word){
  const sorted = [...word].sort();
  const search = (made, left) => {
    if(!left.length) return !WORDS.has(made);
    return left.some((c, i) => c !== left[i - 1] && search(made + c, [...left.slice(0, i), ...left.slice(i + 1)]));
  };
  return search('', sorted);
}

module.exports = run('Dictionary', [
  ['the list is exactly the approved one, a-z only', async () => {
    const all = [...WORDS];
    assertEqual(all.length, APPROVED.count, 'word count');
    assertEqual(all.filter(w => !/^[a-z]{2,28}$/.test(w)), [], 'malformed entries');
    assertEqual(sha(all.sort().join('\n')), APPROVED.sha, 'fingerprint');
  }],
  ['excluded and held-back words are not accepted', async () => {
    assertEqual(REJECTED.size, 661, 'recorded words');
    assertEqual([...WORDS].filter(w => REJECTED.has(sha(w).slice(0, 12))).length, 0, 'recorded words accepted');
    assertEqual(WORDS.has('eew'), false, '"eew" (every arrangement of "ewe" would be a word)');
  }],
  ['the MIT licence ships with the list; page versions and credit match', async () => {
    const lic = raw('data/WORDNIK-LICENSE.txt');
    for(const t of ['Copyright (c) 2020 Wordnik', 'Permission is hereby granted', 'WITHOUT WARRANTY OF ANY KIND', 'BE LIABLE FOR ANY CLAIM'])
      assertEqual(lic.includes(t), true, `licence contains "${t}"`);
    const version = f => raw(f).match(/data\/words\.js\?v=(\d+)/)[1];
    assertEqual(version('game.html'), version('index.html'), 'same dictionary version on both pages');
    const about = raw('about.html').replace(/<[^>]+>/g, '');
    assertEqual(about.includes('Dictionary adapted from Wordnik.'), true, 'About credit');
    assertEqual(/scrabble/i.test(about + raw('data/words.js').slice(0, 400)), false, 'no Scrabble claim');
  }],
  ['every scheduled puzzle: intended solution matches, is accepted and climbs correctly', async () => {
    assertEqual(PUZZLES.length >= 492, true, 'puzzles checked');
    const bad = PUZZLES.filter(({ sched, solution: s }) => s[0] !== sched.start || s.at(-1) !== sched.final
      || s.slice(1, -1).some(w => !WORDS.has(w))
      || s.some((w, i) => i && (w.length !== s[i - 1].length + 1 || !within(letters(s[i - 1]), letters(w)))));
    assertEqual(bad.map(p => p.id), [], 'broken puzzles');
  }],
  ['every hint has a letter order that is not a word', async () => {
    const bad = PUZZLES.flatMap(p => p.solution.slice(1, -1).filter(w => !hasSafeArrangement(w)).map(w => `${p.id} ${w}`));
    assertEqual(bad, [], 'hints that could only show a word');
  }],
  ['game page: loads the list and accepts and rejects the right guesses', async ({ browser, base }) => {
    const { ctx, page } = await newPage(browser, { fake: { user: null } });
    await page.goto(`${base}/game.html`);
    await page.waitForFunction(() => typeof WORD_SET !== 'undefined', null, { timeout: 20000 });
    const has = await page.evaluate(() => ['ramen', 'begrave', 'udon', 'email', 'podcast', 'eew', 'pepsi', 'judg'].map(w => WORD_SET.has(w)));
    assertEqual(has, [true, true, true, true, true, false, false, false], 'ramen begrave udon email podcast / eew pepsi judg');
    await ctx.close();
  }],
]);
