// Existing behaviour around archive play that other features must not change:
// Past Puzzles opens and plays an old day without touching today's game, and
// the daily game saves, restores, times, scores and counts as usual.
const { newPage, run, assertEqual } = require('./helpers/harness');

const TODAY = '2026-12-29';                 // Easy HE -> her -> hers -> SHREW
const NOW = new Date(TODAY + 'T12:00:00-05:00');
const USER = { uid: 'pat', email: 'pat@players.letterladder.io', isAnonymous: false };
const PLAYER = { 'players/pat': { username: 'Pat', usernameLower: 'pat', createdAt: 1, authEmail: USER.email } };

const ready = async page => {
  await page.waitForFunction(() => typeof accountScopeReady !== 'undefined' && accountScopeReady && typeof WORD_SET !== 'undefined', null, { timeout: 20000 });
  await page.waitForTimeout(300);
};
async function open(browser, base, signedIn, url){
  const { ctx, page } = await newPage(browser, { now: NOW, fake: { user: signedIn ? USER : null, docs: signedIn ? { ...PLAYER } : {} },
    localStorage: signedIn ? { 'letterladder:accountUsername': 'Pat' } : {} });
  await page.goto(base + url); await ready(page);
  return { ctx, page };
}
async function guess(page, word){
  await page.evaluate(L => { activeLength = L; render(true); }, word.length);
  await page.waitForTimeout(150);
  await page.click(`#rung-input-${word.length}`);
  await page.keyboard.type(word, { delay: 20 });
  await page.waitForTimeout(700);
}
const docsOf = (page, prefix) => page.evaluate(p => Object.entries(JSON.parse(sessionStorage.getItem('__fake_fb')).docs || {}).filter(([k]) => k.startsWith(p)).map(([k, v]) => [k, v]), prefix);

module.exports = run('Archive and daily baseline', [
  ...[false, true].map(signedIn => [`${signedIn ? 'signed in' : 'guest'}: daily game restores, completes, is timed and submitted once`, async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, signedIn, '/game.html');
    await guess(page, 'her');
    await page.reload(); await ready(page);
    assertEqual(await page.evaluate(() => loadGuesses('easy')), { 3: 'her' }, 'unfinished game after refresh');
    const ran = await page.evaluate(() => getCurrentElapsedMs('easy'));
    await page.waitForTimeout(1200);
    assertEqual(await page.evaluate(() => getCurrentElapsedMs('easy')) > ran, true, 'timer keeps running');
    await guess(page, 'hers'); await page.waitForTimeout(800);
    assertEqual(await page.evaluate(() => [isTierComplete('easy'), localStorage.getItem(timerElapsedKey('easy')) !== null]), [true, true], 'complete, time recorded');
    const board = await docsOf(page, 'leaderboardEntries/');
    assertEqual(board.map(([, v]) => [v.date, v.tier]), [[TODAY, 'easy']], 'one leaderboard entry');
    const s = await page.evaluate(() => { const x = loadStats().easy; return [x.played, x.solved, x.currentStreak]; });
    assertEqual(s, signedIn ? [1, 1, 1] : [0, 0, 0], 'stats and streak');
    await ctx.close();
  }]),
  ['Past Puzzles: lists past days, plays one untimed, submits nothing, Back returns', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, true, '/game.html');
    await guess(page, 'her');
    const before = await page.evaluate(() => [loadGuesses('easy'), loadStats()]);
    await page.goto(base + '/past-puzzles.html');
    assertEqual(await page.$$eval('.play-btn', b => b.slice(0, 2).map(x => x.getAttribute('href'))), ['game.html?archive=2026-12-28', 'game.html?archive=2026-12-27'], 'newest first, today left out');
    await page.click('.play-btn[href$="2026-12-21"]'); await ready(page);
    assertEqual(await page.evaluate(() => [dateKey, isArchiveMode, activeTier, document.getElementById('timer-widget').innerHTML]), ['2026-12-21', true, 'easy', ''], 'archived day, no timer');
    await guess(page, 'ewe'); await guess(page, 'weed');
    assertEqual(await page.evaluate(() => isTierComplete('easy')), true, 'archived puzzle completes');
    assertEqual([await docsOf(page, 'leaderboardEntries/'), await docsOf(page, 'scores/')], [[], []], 'nothing submitted');
    await page.reload(); await ready(page);
    assertEqual(await page.evaluate(() => [dateKey, loadGuesses('easy')]), ['2026-12-21', { 3: 'ewe', 4: 'weed' }], 'refresh keeps the archived game');
    await page.goBack(); await page.waitForSelector('.play-btn');
    assertEqual(page.url().endsWith('/past-puzzles.html'), true, 'Back returns to Past Puzzles');
    // The first visit to today's game after archive play goes via the landing page.
    await page.goto(base + '/game.html'); await page.waitForURL(/index\.html/);
    await page.goto(base + '/game.html'); await ready(page);
    assertEqual(await page.evaluate(() => [loadGuesses('easy'), loadStats()]), before, "today's game and stats");
    await ctx.close();
  }],
  ['Past Puzzles: switching tabs is remembered, View solution leads back to the day', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, false, '/game.html?archive=2026-12-21');
    await page.click('.tab[data-tier="hard"]'); await page.waitForTimeout(300);
    assertEqual(await page.evaluate(() => [activeTier, localStorage.getItem('letterladder:activeTier'), location.search]), ['hard', 'hard', '?archive=2026-12-21'], 'tab');
    await page.click('#solution-link'); await page.waitForURL(/solutions\.html/);
    assertEqual(new URL(page.url()).search, '?date=2026-12-21&tier=hard', 'solution address');
    assertEqual(await page.$eval('.back', a => a.getAttribute('href')), 'game.html?archive=2026-12-21', 'its Back link');
    await ctx.close();
  }],
  ['archive addresses never open today or a future day', async ({ browser, base }) => {
    for(const d of [TODAY, '2027-01-05']){
      const { ctx, page } = await open(browser, base, false, `/game.html?archive=${d}`);
      assertEqual(await page.evaluate(() => [dateKey, isArchiveMode]), [TODAY, false], d);
      await ctx.close();
    }
  }],
]).then(failed => process.exit(failed ? 1 : 0));
