// Past Leaderboards headings open that exact day and difficulty in the game's
// Past Puzzles mode. A replay must leave today's game, past results, stats,
// streaks and the leaderboards alone.
const { newPage, run, assertEqual } = require('./helpers/harness');
const fs = require('fs'), path = require('path'), vm = require('vm');

const data = {};
for(const f of ['puzzles', 'hints']) vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'data', `${f}.js`), 'utf8') + (f === 'puzzles' ? ';this.P = PUZZLE_SCHEDULE;' : ';this.H = HINTS_SCHEDULE;'), data);

const TODAY = '2026-12-29';                 // Easy HE -> her -> hers -> SHREW
const NOW = new Date(TODAY + 'T12:00:00-05:00');
const TIERS = ['easy', 'medium', 'hard'];
// Every past day, so any wrong date or difficulty would show up.
const DATES = Object.keys(data.P).filter(d => d < TODAY);
const USER = { uid: 'pat', email: 'pat@players.letterladder.io', isAnonymous: false };
const board = dates => Object.fromEntries(dates.flatMap(date => TIERS.flatMap(tier => [1, 2, 3].map(n =>
  [`leaderboardEntries/x${n}_${date}_${tier}`, { date, tier, displayName: `player${n}`, timeMs: 30000 * n, hintsUsed: n % 2, visible: true, uid: `x${n}`, isGuest: false, createdAt: 1 }]))));

const ready = async page => {
  await page.waitForFunction(() => typeof accountScopeReady !== 'undefined' && accountScopeReady && typeof WORD_SET !== 'undefined', null, { timeout: 20000 });
  await page.waitForTimeout(300);
};
const headings = page => page.waitForSelector('.tier-play', { timeout: 10000 });
async function start(browser, { signedIn = false, dates = DATES.slice(-12), mobile = false, now = NOW, localStorage = {}, docs = {} } = {}){
  return newPage(browser, { mobile, now, localStorage: { ...(signedIn ? { 'letterladder:accountUsername': 'Pat' } : {}), ...localStorage },
    fake: { user: signedIn ? USER : null, docs: { ...board(dates), ...(signedIn ? { 'players/pat': { username: 'Pat', usernameLower: 'pat', createdAt: 1, authEmail: USER.email } } : {}), ...docs } } });
}
async function guess(page, word, tier){
  await page.evaluate(([L, t]) => { if(t && t !== activeTier) switchToTier(t); activeLength = L; render(true); }, [word.length, tier]);
  await page.waitForTimeout(150);
  await page.click(`#rung-input-${word.length}`);
  await page.keyboard.type(word, { delay: 20 });
  await page.waitForTimeout(650);
}
const sel = (date, tier) => `.tier-play[href*="archive=${date}&tier=${tier}&"]`;
const openReplay = async (page, date, tier) => { await page.click(sel(date, tier)); await page.waitForURL(/game\.html/); await ready(page); };
const shown = page => page.evaluate(() => { const a = [...document.querySelectorAll('#panel .rung.anchor')].map(e => e.textContent); return [dateKey, isArchiveMode, activeTier, document.querySelector('.tab.active').dataset.tier, a.at(-1), a[0]]; });
const expected = (date, tier) => [date, true, tier, tier, data.P[date][tier].start, data.P[date][tier].final];
const docs = page => page.evaluate(() => JSON.parse(sessionStorage.getItem('__fake_fb')).docs);
// Everything saved on the device, except what belongs to the replayed day.
const saved = (page, except) => page.evaluate(d => Object.fromEntries(Object.keys(localStorage).filter(k => !k.includes(d)).sort().map(k =>
  [k, k.endsWith(':stats') ? JSON.stringify(['easy', 'medium', 'hard', 'total'].map(t => Object.entries(JSON.parse(localStorage[k])[t]).sort())) : localStorage[k]])), except);

module.exports = run('Replaying from Past Leaderboards', [
  ['every past heading links to its own date and difficulty; nothing else is a link', async ({ browser, base }) => {
    const { ctx, page } = await start(browser, { dates: DATES });
    await page.goto(base + '/past-leaderboards.html'); await headings(page);
    while(await page.isVisible('#show-older-btn')){ await page.click('#show-older-btn'); await page.waitForSelector('#show-older-btn:not([disabled])', { state: 'attached' }); }
    const links = await page.$$eval('.tier-play', as => as.map(a => [a.closest('.day-card').id.slice(4), a.getAttribute('href'), a.textContent.replace(/\s+/g, ' ').trim()]));
    assertEqual(links.length, DATES.length * 3, 'every past heading checked');
    const bad = links.filter(([date, href, text]) => {
      const tier = text.split(' ')[0].toLowerCase(), p = data.P[date][tier];
      return href !== `game.html?archive=${date}&tier=${tier}&from=leaderboard` || text.toLowerCase() !== `${tier} (${p.start} → ${p.final})`;
    });
    assertEqual(bad, [], 'wrong links');
    assertEqual(await page.$$eval('.score-row a, .score-row [role=button], .day-date a, a .score-row', e => e.length), 0, 'names, ranks, times and hints stay plain');
    assertEqual(await page.getAttribute(sel('2026-12-21', 'easy'), 'aria-label'), 'Easy (we → tweed), play this puzzle from Monday, December 21', 'accessible name');
    await ctx.close();
  }],
  ['Easy, Medium and Hard on several days open that puzzle, ready to play', async ({ browser, base }) => {
    // Two pairs share the same words on different days.
    const twins = {}; for(const d of DATES) for(const t of TIERS) (twins[`${t} ${data.P[d][t].start} ${data.P[d][t].final}`] ||= []).push([d, t]);
    const cases = [...['2026-12-28', '2026-11-09', '2026-07-27'].flatMap(d => TIERS.map(t => [d, t])), ...Object.values(twins).filter(x => x.length > 1).flat()];
    const { ctx, page } = await start(browser, { dates: [...new Set(cases.map(c => c[0]))] });
    for(const [d, t] of cases){
      await page.goto(base + '/past-leaderboards.html#day-' + d); await headings(page);
      await openReplay(page, d, t);
      assertEqual(await shown(page), expected(d, t), `${d} ${t}`);
      assertEqual(await page.evaluate(() => document.activeElement.id.startsWith('rung-input-') && !document.querySelector('.howto-overlay,.confirm-overlay')), true, `${d} ${t}: cursor in a rung, nothing in the way`);
    }
    await ctx.close();
  }],
  ...[false, true].map(signedIn => [`${signedIn ? 'signed in' : 'guest'}: completing a replay leaves today, stats, streak and the leaderboards untouched`, async ({ browser, base }) => {
    const { ctx, page } = await start(browser, { signedIn });
    await page.goto(base + '/game.html'); await ready(page);
    await guess(page, 'her'); await guess(page, 'hers');        // Easy finished
    await guess(page, 'flaw', 'medium'); await page.waitForTimeout(2300);   // Medium half done, on screen
    await page.goto(base + '/past-leaderboards.html'); await headings(page);
    const before = [await saved(page, '2026-12-21'), await docs(page)];
    assertEqual(Object.keys(before[1]).filter(k => k.includes(TODAY) && k.startsWith('leaderboardEntries/')).length, 1, "today's own result is on the board");
    await openReplay(page, '2026-12-21', 'easy');
    assertEqual(await page.$eval('#timer-widget', e => e.innerHTML), '', 'no timer');
    await guess(page, 'ewe'); await guess(page, 'weed');
    assertEqual(await page.evaluate(() => isTierComplete('easy')), true, 'replay completes');
    await guess(page, 'glib', 'medium');                         // and part of another tier
    await page.waitForTimeout(2500);                             // past any delayed sync
    await page.goto(base + '/past-leaderboards.html'); await headings(page);
    const after = [await saved(page, '2026-12-21'), await docs(page)];
    assertEqual(after[0], before[0], 'saved data outside the replayed day');
    const strip = d => Object.fromEntries(Object.entries(d).filter(([k]) => !k.startsWith('playerStats/')));
    assertEqual(strip(after[1]), strip(before[1]), 'scores, leaderboards and cloud progress');
    if(signedIn){ const s = d => TIERS.concat('total').map(t => Object.entries(d['playerStats/pat'][t]).sort()); assertEqual(s(after[1]), s(before[1]), 'cloud stats and streaks'); }
    await page.goto(base + '/game.html'); await ready(page);     // no detour, same tab
    assertEqual(await page.evaluate(() => [location.pathname, dateKey, activeTier, loadGuesses('easy'), isTierComplete('easy'), loadGuesses('medium')]),
      ['/game.html', TODAY, 'medium', { 3: 'her', 4: 'hers' }, true, { 4: 'flaw' }], "today's game");
    await ctx.close();
  }]),
  ['a day already solved keeps its time, result and stats when replayed', async ({ browser, base }) => {
    const k = s => `letterladder:Pat:2026-12-21:easy${s}`;
    const record = { [k(':solvedCounted')]: '1', [k(':playedCounted')]: '1', [k(':timerElapsedMs')]: '41000', [k(':hintsAtSolve')]: '0' };
    const mine = { 'leaderboardEntries/pat_2026-12-21_easy': { date: '2026-12-21', tier: 'easy', displayName: 'Pat', timeMs: 20000, hintsUsed: 0, visible: true, uid: 'pat', isGuest: false, createdAt: 1 },
      'scores/pat_2026-12-21_easy': { date: '2026-12-21', tier: 'easy', timeMs: 20000 }, 'dailyProgress/pat_2026-12-21': { snapshot: { [k('')]: '{"3":"ewe","4":"weed"}' }, lastModifiedAt: 5 } };
    const { ctx, page } = await start(browser, { signedIn: true, docs: mine, localStorage: { ...record, [k('')]: '{"3":"ewe","4":"weed"}' } });
    await page.goto(base + '/past-leaderboards.html'); await headings(page);
    await openReplay(page, '2026-12-21', 'easy');
    assertEqual(await page.evaluate(() => [loadGuesses('easy'), isTierComplete('easy')]), [{ 3: 'ewe', 4: 'weed' }, true], 'opens as Past Puzzles does: solved');
    await page.evaluate(() => { clearGuesses('easy'); activeLength = null; render(); });
    await guess(page, 'ewe'); await guess(page, 'weed'); await page.waitForTimeout(2300);
    assertEqual(await page.evaluate(ks => Object.fromEntries(ks.map(x => [x, localStorage.getItem(x)])), Object.keys(record)), record, 'recorded time and result');
    const d = await docs(page);
    assertEqual(Object.fromEntries(Object.keys(mine).map(x => [x, d[x]])), mine, 'leaderboard entry, score and cloud progress');
    await ctx.close();
  }],
  ['guests can sign in during a replay, as everywhere else; only a replay has the return link', async ({ browser, base }) => {
    const { ctx, page } = await start(browser);
    const menu = async () => { await page.click('#account-icon-btn'); return page.$$eval('.account-dropdown a', as => as.filter(a => a.offsetParent).map(a => a.textContent)); };
    await page.goto(base + '/past-leaderboards.html'); await headings(page);
    await openReplay(page, '2026-12-21', 'easy');
    assertEqual([await menu(), await page.$$eval('.replay-back', e => e.length)], [['Past puzzles', 'Leaderboard', 'Create account', 'Log in'], 1], 'replay menu');
    for(const url of ['/game.html?archive=2026-12-21', '/game.html?archive=2026-12-21&tier=hard', '/game.html?play=today']){
      await page.goto(base + url); await ready(page);
      assertEqual([await menu(), await page.$$eval('.replay-back', e => e.length)], [['Past puzzles', 'Leaderboard', 'Create account', 'Log in'], 0], url);
    }
    await ctx.close();
  }],
  ['refresh, tabs, View solution, Back and the return link', async ({ browser, base }) => {
    const { ctx, page } = await start(browser);
    await page.goto(base + '/past-leaderboards.html'); await headings(page);
    await page.locator(sel('2026-12-21', 'medium')).scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollBy(0, 37));
    const y = await page.evaluate(() => scrollY);
    assertEqual(y > 300, true, 'scrolled down');
    await openReplay(page, '2026-12-21', 'medium');
    await page.reload(); await ready(page);
    assertEqual(await shown(page), expected('2026-12-21', 'medium'), 'after refresh');
    await page.click('.tab[data-tier="hard"]'); await page.reload(); await ready(page);
    assertEqual(await shown(page), expected('2026-12-21', 'hard'), 'other tab after refresh');
    await page.click('.replay-back'); await page.waitForURL(/past-leaderboards/); await headings(page); await page.waitForTimeout(300);
    assertEqual(Math.abs(await page.evaluate(() => scrollY) - y) <= 2, true, 'return link restores the scroll position');
    await page.goForward(); await ready(page);
    assertEqual(await shown(page), expected('2026-12-21', 'hard'), 'Forward');
    await page.goBack(); await headings(page); await page.waitForTimeout(300);
    assertEqual(Math.abs(await page.evaluate(() => scrollY) - y) <= 2, true, 'Back restores the scroll position');
    await openReplay(page, '2026-12-21', 'hard');
    await page.click('#solution-link'); await page.waitForURL(/solutions\.html/);
    assertEqual(await page.$$eval('.chain-word', e => e.map(x => x.textContent)), [...data.H['2026-12-21'].hard.solution], 'its solution');
    await page.click('.back'); await ready(page);
    assertEqual(await shown(page), expected('2026-12-21', 'hard'), 'back from the solution');
    await page.click('.replay-back'); await page.waitForURL(/past-leaderboards\.html#day-2026-12-21$/); await headings(page); await page.waitForTimeout(300);
    assertEqual(await page.$eval('#day-2026-12-21', e => Math.abs(e.getBoundingClientRect().top) < innerHeight / 2), true, 'return link lands on that day');
    await ctx.close();
  }],
  ["today's puzzle is never a replay link, even where the date is already tomorrow", async ({ browser, base }) => {
    const { ctx, page } = await start(browser, { dates: ['2026-12-28', TODAY], now: new Date('2026-12-30T03:00:00Z') });   // 10pm Eastern on the 29th; the test browser's clock is UTC
    await page.goto(base + '/past-leaderboards.html'); await headings(page);
    assertEqual(await page.$$eval('.tier-play', as => [...new Set(as.map(a => a.closest('.day-card').id))]), ['day-2026-12-28'], 'days with links');
    await ctx.close();
  }],
  ['damaged addresses fall back to normal behaviour', async ({ browser, base }) => {
    for(const [q, want] of [['?archive=2026-12-21&tier=silly&from=leaderboard', ['2026-12-21', true, false]], [`?archive=${TODAY}&tier=hard&from=leaderboard`, [TODAY, false, false]], ['?archive=2027-01-05&tier=hard&from=leaderboard', [TODAY, false, false]], ['?tier=hard&from=leaderboard', [TODAY, false, false]]]){
      const { ctx, page } = await start(browser);
      await page.goto(base + '/game.html' + q); await ready(page);
      assertEqual(await page.evaluate(() => [dateKey, isArchiveMode, isLeaderboardReplay]), want, q);
      await ctx.close();
    }
  }],
  ['keyboard and touch: comfortable target, visible focus, Enter opens it', async ({ browser, base }) => {
    const { ctx, page } = await start(browser, { mobile: 'iPhone 13' });
    await page.goto(base + '/past-leaderboards.html'); await headings(page);
    // What a finger actually hits, from the heading's top to bottom and at both ends.
    const hit = await page.$$eval('.tier-play', as => as.slice(0, 9).map(a => {
      a.scrollIntoView({ block: 'center' });
      const r = a.getBoundingClientRect(), row = a.closest('.tier-row').querySelector('.score-row').getBoundingClientRect(), on = (x, y) => document.elementFromPoint(x, y) === a;
      let h = 0; for(let y = r.top - 30; y < r.bottom + 30; y++) if(on(r.left + r.width / 2, y)) h++;
      return [h >= 32, on(r.left + 1, r.top + 5), on(r.right - 1, r.top + 5), on(row.left + 60, row.top + 2)];
    }));
    assertEqual([...new Set(hit.map(String))], ['true,true,true,false'], 'target at least 32px tall, full width, not over the players');
    await page.tap(sel('2026-12-28', 'hard')); await page.waitForURL(/game\.html/); await ready(page);
    assertEqual(await shown(page), expected('2026-12-28', 'hard'), 'tap');
    await page.goto(base + '/past-leaderboards.html'); await headings(page);
    await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
    assertEqual(await page.evaluate(() => [document.activeElement.className, getComputedStyle(document.activeElement, '::after').outlineStyle]), ['tier-play', 'solid'], 'focus ring');
    await page.keyboard.press('Enter'); await page.waitForURL(/game\.html/); await ready(page);
    assertEqual(await shown(page), expected('2026-12-28', 'easy'), 'Enter');
    await ctx.close();
  }],
]).then(failed => process.exit(failed ? 1 : 0));
