// The old site-to-site progress import (?migrate=...) is gone, and nothing this
// browser or the account's cloud copy holds can become page markup. Values an
// earlier link may have left behind are shown as plain text or ignored, while
// real saved progress keeps working. The payloads only create a marked element.
const { newPage, run, assertEqual } = require('./helpers/harness');
const fs = require('fs'), path = require('path'), vm = require('vm');

const ROOT = path.join(__dirname, '..');
const DAY = '2026-12-21', NOW = new Date(DAY + 'T12:00:00-05:00');
const sched = {}; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'data', 'puzzles.js'), 'utf8') + ';this.S=PUZZLE_SCHEDULE;', sched);
const EASY = sched.S[DAY].easy, L = EASY.start.length + 1;
const MARK = '<img data-planted>', QUOTED = '" data-planted x="';
const BASE = { 'letterladder:howToPlaySeen': '1', 'letterladder:timerChoice': 'timed', 'letterladder:timerChoiceMade': '1', 'letterladder:lastViewedDateKey': DAY };
const guest = (name, tier = 'easy') => `letterladder:guest:${DAY}:${tier}${name}`;
const PAT = { uid: 'pat', email: 'pat@players.letterladder.io', isAnonymous: false };
const patDoc = username => ({ 'players/pat': { username, usernameLower: username.toLowerCase(), createdAt: 1, authEmail: PAT.email } });

async function open(browser, url, { ls = {}, fake = {}, mobile = false, seen = false } = {}){
  const { ctx, page } = await newPage(browser, { fake: { user: null, ...fake }, localStorage: { ...BASE, ...ls }, mobile, now: NOW });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  if(/game\.html/.test(url)) await page.waitForFunction(() => typeof accountScopeReady !== 'undefined' && accountScopeReady === true && document.querySelector('#panel .rung.anchor'), null, { timeout: 15000 });
  await page.waitForTimeout(500);
  return { ctx, page, errors };
}
const planted = page => page.evaluate(() => document.querySelectorAll('[data-planted]').length);
const clean = async (page, errors, label) => assertEqual([await planted(page), errors], [0, []], `${label}: planted elements, page errors`);

module.exports = run('Stored data safety', [
  ['an old progress link changes nothing, on any page and on the real address', async ({ browser, base }) => {
    const payload = { [guest(':hintInfo:' + L)]: JSON.stringify({ count: 1, letters: MARK }), [guest('')]: JSON.stringify({ [L]: MARK }), 'letterladder:accountUsername': MARK, 'letterladder:guest:stats': JSON.stringify({ easy: { played: MARK } }) };
    const q = '?migrate=' + encodeURIComponent(JSON.stringify(payload));
    for(const host of [base, 'https://letterladder.io', 'https://jmaser54.github.io']) for(const pg of ['/index.html', '/game.html', '/stats.html']){
      const { ctx, page } = await newPage(browser, { fake: { user: null }, localStorage: BASE, now: NOW });
      if(host !== base) await ctx.route(host + '/**', async r => { // serve this code at that address
        const res = await fetch(base + new URL(r.request().url()).pathname); r.fulfill({ status: res.status, contentType: res.headers.get('content-type') || undefined, body: Buffer.from(await res.arrayBuffer()) }); });
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.goto(host + pg + q); await page.waitForTimeout(900);
      await clean(page, errors, host + pg);
      assertEqual(await page.evaluate(() => [JSON.stringify(Object.entries(localStorage)).includes('data-planted'), document.body.innerText.includes('We\'ve moved') || document.body.innerText.includes('carried over')]), [false, false], `${host}${pg}: nothing saved, no message`);
      await ctx.close();
    }
  }],
  ['the import code, its page and its messages are gone', async () => {
    assertEqual(fs.existsSync(path.join(ROOT, 'migrate.html')), false, 'migrate.html');
    for(const f of fs.readdirSync(ROOT).filter(f => /\.(html|js|txt)$/.test(f))) assertEqual(/\bmigrat(e=|ion-banner|eParam)|importMigration|collectMigratable/i.test(fs.readFileSync(path.join(ROOT, f), 'utf8')), false, f);
  }],
  ['planted guesses and hints already in this browser are ignored, on desktop and phone', async ({ browser, base }) => {
    for(const mobile of [false, 'iPhone 13']) for(const bad of [MARK, QUOTED, 'ab<', 7, null, { a: 1 }, ['x']]) {
      const ls = { [guest('')]: JSON.stringify({ [L]: bad, [L + 1]: bad, '<b>': 'x' }), [guest(':hintInfo:' + L)]: JSON.stringify({ count: 1, letters: bad, firstLetter: bad }), [guest(':hintInfo:' + (L + 1))]: JSON.stringify({ count: 2, letters: bad, firstLetter: bad }) };
      const { ctx, page, errors } = await open(browser, base + '/game.html', { ls, mobile });
      await clean(page, errors, `load ${JSON.stringify(bad)}`);
      for(const r of await page.$$eval('.rung[data-length]', e => e.map(x => x.dataset.length))){ await page.evaluate(n => { activeLength = Number(n); render(true); }, r); await clean(page, errors, `rung ${r}`); }
      assertEqual(await page.evaluate(() => loadGuesses('easy')), {}, 'no guesses');
      await ctx.close();
    }
    for(const whole of ['null', '7', '"x"', '[]', '{bad']){
      const { ctx, page, errors } = await open(browser, base + '/game.html', { ls: { [guest('')]: whole, [guest(':hintInfo:' + L)]: whole, 'letterladder:guest:stats': whole } });
      await clean(page, errors, `unreadable ${whole}`); await ctx.close();
    }
  }],
  ['planted progress in the account\'s cloud copy is ignored too', async ({ browser, base }) => {
    const k = n => `letterladder:Pat:${DAY}:easy${n}`;
    const snapshot = { [k('')]: JSON.stringify({ [L]: MARK }), [k(':hintInfo:' + L)]: JSON.stringify({ count: 2, letters: MARK, firstLetter: MARK }) };
    const bad = { played: MARK, solved: MARK, currentStreak: MARK, maxStreak: MARK, lastSolvedDate: DAY };
    const fake = { user: PAT, docs: { ...patDoc('Pat'), 'dailyProgress/pat_2026-12-21': { snapshot, lastModifiedAt: 9e12 }, 'playerStats/pat': { easy: { ...bad, played: 3 }, medium: bad, hard: bad, total: bad } } };
    const { ctx, page, errors } = await open(browser, base + '/game.html', { fake, ls: { 'letterladder:accountUsername': 'Pat' } });
    assertEqual(await page.evaluate(k => (localStorage.getItem(k) || '').includes('data-planted'), k('')), true, 'the copy did arrive');
    await clean(page, errors, 'game');
    await page.goto(base + '/stats.html'); await page.waitForSelector('.stat-card'); await clean(page, errors, 'stats');
    await page.goto(base + '/index.html'); await page.waitForTimeout(500); await clean(page, errors, 'home');
    await ctx.close();
  }],
  ['a username is always text: home, game and profile', async ({ browser, base }) => {
    for(const name of ['<img data-planted>', '<b data-planted>', '&lt;Pat&gt;', '"Pat\'s']){
      const { ctx, page, errors } = await open(browser, base + '/index.html', { fake: { user: PAT, docs: patDoc(name) }, ls: { 'letterladder:accountUsername': name } });
      for(const pg of ['index', 'game']){
        if(pg === 'game'){ await page.goto(base + '/game.html'); await page.waitForFunction(() => accountScopeReady === true); await page.waitForTimeout(300); }
        await page.click('#account-icon-btn');
        assertEqual(await page.$eval('.account-dropdown-username', e => e.textContent), name, `${pg} menu`); await clean(page, errors, pg);
      }
      await page.goto(base + '/profile.html'); await page.waitForSelector('.profile-value');
      assertEqual(await page.$eval('.profile-value', e => e.textContent), name, 'profile'); await clean(page, errors, 'profile');
      await ctx.close();
    }
  }],
  ['a recovery email with quotes stays inside its box', async ({ browser, base }) => {
    const odd = '"data-planted"@example.com';
    const { ctx, page, errors } = await open(browser, base + '/profile.html', { fake: { user: PAT, docs: { ...patDoc('Pat'), 'playerRecovery/pat': { recoveryEmail: odd } } }, ls: { 'letterladder:accountUsername': 'Pat' } });
    await page.waitForSelector('#recovery-email-field');
    assertEqual(await page.inputValue('#recovery-email-field'), odd, 'field'); await clean(page, errors, 'profile'); await ctx.close();
  }],
  ['real saved guesses, hints and stats still show exactly as saved', async ({ browser, base }) => {
    const words = {}; let w = EASY.start; for(let n = L; n < EASY.final.length; n++) words[n] = 'abcdefgh'.slice(0, n);
    const stats = { easy: { played: 9, solved: 8, currentStreak: 2, maxStreak: 5, lastSolvedDate: '2026-12-20' } };
    const first = L, second = L + 1 < EASY.final.length ? L + 1 : null; if(second) delete words[first];
    const { ctx, page, errors } = await open(browser, base + '/game.html', { ls: { [guest('')]: JSON.stringify(words), [guest(':hintInfo:' + first)]: JSON.stringify({ count: 2, letters: 'A, B, and C', firstLetter: 'A' }), [guest(':hintsUsed')]: '2', 'letterladder:guest:stats': JSON.stringify(stats) } });
    assertEqual(await page.evaluate(() => loadGuesses('easy')), words, 'guesses');
    assertEqual(await page.evaluate(n => { activeLength = n; render(true); return document.getElementById('hint-display').innerText; }, first), `${first}-letter word uses: A, B, and C\nFirst letter: A`, 'hint');
    assertEqual(await page.evaluate(() => [getHintsUsed('easy'), loadStats().easy, loadStats().hard.played]), [2, stats.easy, 0], 'hint count and stats');
    for(const [letters, ok] of [['A', 1], ['A and B', 1], ['A, B, and C', 1], ['A, B, C', 1], ['A<', 0], ['', 0]]) assertEqual(await page.evaluate(([n, l]) => { saveHintInfo('easy', n, { count: 1, letters: l }); return getHintInfo('easy', n).letters; }, [first, letters]), ok ? letters : null, `letters "${letters}"`);
    await clean(page, errors, 'game'); await ctx.close();
  }],
  ['a damaged hint count or time never reaches the leaderboard', async ({ browser, base }) => {
    for(const [saved, want] of [['2', 2], ['-5', 0], ['99999999', 0], ['x', 0], ['', 0]]){
      const { ctx, page } = await open(browser, base + '/game.html', { ls: { [guest(':hintsUsed')]: saved, [guest(':hintsUsed', 'hard')]: saved } });
      assertEqual(await page.evaluate(() => [getHintsUsed('easy'), hintsForShare('easy')]), [want, want], `"${saved}"`);
      const r = await page.evaluate(async t => { await LetterLadderAuth.signInAsGuest?.(); localStorage.setItem(timerElapsedKey('easy'), '41000'); await submitCurrentScore('easy', 'Guest', true); for(const bad of ['-1', 'Infinity', 'x']){ localStorage.setItem(timerElapsedKey('hard'), bad); await submitCurrentScore('hard', 'Guest', true); }
        return __FAKE_FB_WRITES.filter(w => /leaderboardEntries|scores/.test(w.path)).map(w => [w.path.split('/')[0], w.data.tier, w.data.hintsUsed, w.data.timeMs]); });
      assertEqual([r.every(x => x[1] === 'easy' && x[2] === want && x[3] === 41000), r.length > 0], [true, true], `filed: ${JSON.stringify(r)}`);
      await ctx.close();
    }
  }],
]).then(failed => process.exit(failed ? 1 : 0));
