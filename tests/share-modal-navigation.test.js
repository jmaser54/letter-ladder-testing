// The share modal opens by itself only over the puzzle it belongs to: leaving
// that puzzle before it opens cancels it for good. "Share results" still opens
// it by hand. Uses the 2026-10-30 puzzles, solved for real in the game page.
const { newPage, run, assertEqual } = require('./helpers/harness');
const DAY = '2026-10-30';
const WORDS = {
  easy: { 3: 'tan', 4: 'neat' },
  medium: { 4: 'lean', 5: 'glean', 6: 'angles', 7: 'tangles' },
  hard: { 3: 'ran', 4: 'rang', 5: 'grain', 6: 'rating', 7: 'prating', 8: 'pirating' },
};
async function open(browser, base, { tier = 'easy', timer = 'untimed', solved = [], device = false } = {}){
  const ls = { 'letterladder:timerChoice': timer, 'letterladder:timerChoiceMade': '1', 'letterladder:lastViewedDateKey': DAY, 'letterladder:activeTier': tier, 'letterladder:howToPlaySeen': '1' };
  if(!device) ls['letterladder:keyboardEnabled'] = 'true';
  for(const t of solved){ ls[`letterladder:guest:${DAY}:${t}`] = JSON.stringify(WORDS[t]); for(const f of ['solvedCounted', 'playedCounted', 'startedCounted']) ls[`letterladder:guest:${DAY}:${t}:${f}`] = '1'; }
  const { ctx, page } = await newPage(browser, { fake: { user: null }, localStorage: ls, mobile: device, now: new Date(DAY + 'T12:00:05-04:00') });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '/game.html');
  await page.waitForFunction(() => typeof accountScopeReady !== 'undefined' && accountScopeReady === true); await page.waitForTimeout(300);
  await page.evaluate(() => { window.__modals = []; window.__banners = 0;
    new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => {
      if(n.className === 'sm-scrim') window.__modals.push(n.querySelector('.sm-pill').textContent + ' over ' + activeTier);
      if(n.className === 'summit-banner') window.__banners++; }))).observe(document.body, { childList: true }); });
  return { ctx, page, errors };
}
// Solves the puzzle on screen and returns as soon as it is complete.
async function solve(page, tier){
  while(!(await page.evaluate(t => isTierComplete(t), tier))){
    const len = await page.evaluate(() => activeLength), word = WORDS[tier][len];
    if(await page.$eval(`#rung-input-${len}`, e => !e.readOnly)){ await page.click(`#rung-input-${len}`); await page.keyboard.type(word, { delay: 10 }); }
    else for(const ch of word){ await page.tap(`.bank-tile[data-letter="${ch}"]:not(.used)`); await page.waitForTimeout(50); }
    await page.waitForFunction(l => activeLength !== l, len, { timeout: 3000 });
  }
}
const modals = page => page.evaluate(() => window.__modals);
const press = (page, device, sel) => device ? page.tap(sel) : page.click(sel);
const LONG = 6500; // well past confetti (4.9s) and the modal delay

module.exports = run('Share modal and moving between puzzles', [
  ...['untimed', 'timed'].flatMap(timer => [['easy', 'medium', [], false], ['medium', 'hard', ['easy'], 'iPhone 13']].map(([from, to, solved, device]) =>
    [`${from} → Next puzzle → ${to} (${timer}, ${device || 'desktop'}): never opens over ${to} or on returning; "Share results" still shows ${from}`, async ({ browser, base }) => {
      const { ctx, page, errors } = await open(browser, base, { tier: from, timer, solved, device });
      await solve(page, from); await press(page, device, '#next-puzzle-btn');
      assertEqual(await page.evaluate(() => activeTier), to, 'moved on');
      await page.waitForTimeout(LONG);
      assertEqual(await modals(page), [], `nothing opened while playing ${to}`);
      await press(page, device, `.tab[data-tier="${from}"]`); await page.waitForTimeout(2000);
      assertEqual(await modals(page), [], 'nothing opened after returning');
      await press(page, device, '#share-results-link'); await page.waitForSelector('.sm-scrim', { timeout: 1000 });
      const m = await page.evaluate(() => [document.querySelector('.sm-pill').textContent.toLowerCase(), document.querySelector('.sm-big-time').textContent === 'Solved', document.querySelectorAll('.sm-rung')[0].textContent.length]);
      assertEqual(m, [from, timer === 'untimed', { easy: 5, medium: 8 }[from]], 'the puzzle chosen');
      assertEqual(errors, [], 'no page errors'); await ctx.close();
    }])),
  ['staying on the finished puzzle: the modal still opens by itself, once', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base);
    await solve(page, 'easy'); await page.waitForTimeout(3000);
    assertEqual(await modals(page), ['Easy over easy'], 'opened once'); await ctx.close();
  }],
  ['leaving and coming straight back within the delay: still cancelled', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base);
    await solve(page, 'easy'); await page.click('.tab[data-tier="hard"]'); await page.click('.tab[data-tier="easy"]'); await page.waitForTimeout(3000);
    assertEqual(await modals(page), [], 'not opened'); await ctx.close();
  }],
  ['tapping the tab of the puzzle already on screen is not leaving: modal opens', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base);
    await solve(page, 'easy'); await page.click('.tab[data-tier="easy"]'); await page.waitForTimeout(2500);
    assertEqual(await modals(page), ['Easy over easy'], 'opened'); await ctx.close();
  }],
  ['a cancelled Easy does not disturb Medium\'s own modal', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base);
    await solve(page, 'easy'); await page.click('#next-puzzle-btn'); await solve(page, 'medium');
    const wonAt = Date.now(); await page.waitForSelector('.sm-scrim', { timeout: 4000 }); const ms = Date.now() - wonAt;
    assertEqual([await modals(page), ms >= 950 && ms <= 1700], [['Medium over medium'], true], `Medium's modal, ${ms}ms after its win`); await ctx.close();
  }],
  ['Clear puzzle before the modal: it does not open over the replay', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base);
    await solve(page, 'easy'); await page.click('#clear-btn'); await page.click('.confirm-ok'); await page.waitForTimeout(3000);
    assertEqual([await page.evaluate(() => isTierComplete('easy')), await modals(page)], [false, []], 'cleared, not interrupted'); await ctx.close();
  }],
  ['going to another page and Back: does not open', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base);
    await solve(page, 'easy');
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))); // page kept alive by the browser
    await page.waitForTimeout(2500); assertEqual(await modals(page), [], 'restored page');
    await page.goto(base + '/leaderboard.html'); await page.waitForTimeout(400); await page.goBack(); await page.waitForTimeout(2500);
    assertEqual(await page.$('.sm-scrim').then(Boolean), false, 'after Back'); await ctx.close();
  }],
  ['all three done, leaving during the climb: climb finishes, no modal, banner still shows once', async ({ browser, base }) => {
    const { ctx, page, errors } = await open(browser, base, { tier: 'easy', solved: ['medium', 'hard'] });
    await solve(page, 'easy'); await page.waitForSelector('.ladder-climb-overlay'); await page.waitForTimeout(800);
    await page.click('.tab[data-tier="medium"]'); await page.waitForTimeout(8000);
    assertEqual([await modals(page), await page.evaluate(() => window.__banners), await page.$('.ladder-climb-overlay').then(Boolean), errors], [[], 1, false, []], 'after the climb'); await ctx.close();
  }],
  ['all three done, leaving in the 1.2s after the climb: no modal, banner still shows once', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, { tier: 'easy', solved: ['medium', 'hard'] });
    await solve(page, 'easy'); await page.waitForSelector('.ladder-climb-overlay'); await page.waitForSelector('.ladder-climb-overlay', { state: 'detached', timeout: 9000 });
    await page.click('.tab[data-tier="hard"]'); await page.waitForTimeout(3000);
    assertEqual([await modals(page), await page.evaluate(() => window.__banners)], [[], 1], 'after leaving'); await ctx.close();
  }],
]).then(failed => process.exit(failed ? 1 : 0));
