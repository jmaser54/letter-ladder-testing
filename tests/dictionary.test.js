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

// Fingerprint of the original list (sorted, one word per line), taken from
// data/words.js at commit ae69eaa. The list must be exactly those words plus
// ADDED. Change these only for a deliberate change to the list.
const ORIGINAL = { count: 172823, fiveLetter: 8636, sha: 'b0386368273e0b10a3bbf6678fccc0516662b3eb619d3426617a9de4b2cf023c' };
const ADDED = ['udon'];
// The six slurs left out on purpose, as shortened SHA-256 hashes so they
// aren't spelled out here.
const EXCLUDED = new Set(['120f6e5b4ea3', '268651b3ece9', '517ae3f73216', '566f532d486c', '5b3ae48be122', 'c3de533e9b7f']);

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
  ['the list is exactly the original words plus "udon", with no duplicates', async () => {
    const listed = raw('data/words.js').match(/new Set\("([\s\S]*?)"\.split\("/)[1].split('\\n');
    assertEqual(listed.length, ORIGINAL.count + ADDED.length, 'entries in the file');
    assertEqual(WORDS.size, listed.length, 'unique words');
    assertEqual(listed.filter(w => !/^[a-z]{2,28}$/.test(w)), [], 'malformed entries');
    assertEqual(ADDED.filter(w => !WORDS.has(w)), [], 'missing additions');
    const rest = listed.filter(w => !ADDED.includes(w));
    assertEqual(rest.filter(w => w.length === 5).length, ORIGINAL.fiveLetter, 'five-letter words');
    assertEqual(sha(rest.sort().join('\n')), ORIGINAL.sha, 'fingerprint of the original words');
  }],
  ['the six intentionally excluded words are not accepted', async () => {
    assertEqual([...WORDS].filter(w => EXCLUDED.has(sha(w).slice(0, 12))).length, 0, 'excluded words accepted');
  }],
  ['both pages load the same dictionary version; the About credit is right', async () => {
    const version = f => Number(raw(f).match(/data\/words\.js\?v=(\d+)/)[1]);
    assertEqual(version('game.html'), version('index.html'), 'same version on both pages');
    // 7 and 8 are in returning players' browser caches with other lists.
    assertEqual(version('game.html') >= 9, true, 'version newer than any list already cached');
    assertEqual(raw('about.html').includes('<p>Dictionary adapted from <a href="https://github.com/zeisler/scrabble" target="_blank" rel="noopener">zeisler/scrabble</a>.</p>'), true, 'About credit');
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
    const accepted = words => page.evaluate(ws => ws.filter(w => WORD_SET.has(w)), words);
    const yes = ['ladder', 'begrave', 'elven', 'ramen', 'udon'];
    assertEqual(await accepted(yes), yes, 'accepted');
    assertEqual(await accepted(['reh', 'eew', 'email', 'whinger', 'zzq']), [], 'not accepted');
    await ctx.close();
  }],
]);
