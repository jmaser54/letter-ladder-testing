// A registered player stays themselves from login to leaderboard, and when Firebase
// ends their session (it does when an email is confirmed or a password is reset)
// they are asked to log in, never quietly turned into a guest. Fake Firebase only.
const { newPage, run, assertEqual } = require('./helpers/harness');
const PW = 'made-up-pass-1', PAGES = ['index', 'game'], SYN = 'pat@players.letterladder.io';
const F = { index: ['#auth-username', '#auth-password', '#auth-submit', '#auth-cancel'], game: ['#acct-username-field', '#acct-password-field', '#acct-submit-btn', '#acct-cancel-btn'] };
const fake = user => ({ user, accounts: [{ uid: 'pat', email: SYN, password: PW }], docs: { 'players/pat': { username: 'Pat', usernameLower: 'pat', createdAt: 1, authEmail: SYN } } });
const ME = { uid: 'pat', email: SYN, isAnonymous: false };
const open = async (page, base, pg) => { await page.goto(`${base}/${pg}.html`); await settle(page, pg); };
const settle = async (page, pg) => { await page.waitForSelector('#account-icon-btn'); if(pg === 'game') await page.waitForFunction(() => window.LetterLadderAuth && accountScopeReady === true, null, { timeout: 15000 }); await page.waitForTimeout(400); };
const who = page => page.evaluate(() => [(JSON.parse(sessionStorage.getItem('__fake_fb')).user || {}).uid || null, localStorage.getItem('letterladder:accountUsername'), typeof accountScope === 'undefined' ? null : accountScope]);
const endSession = page => page.evaluate(() => { const c = JSON.parse(sessionStorage.getItem('__fake_fb')); c.user = null; sessionStorage.setItem('__fake_fb', JSON.stringify(c)); });
async function solve(page){
  for(let i = 0; i < 9 && !(await page.evaluate(() => isTierComplete('easy'))); i++){
    const [len, word] = await page.evaluate(() => [activeLength, HINTS_SCHEDULE[dateKey].easy.solution.find(w => w.length === activeLength)]);
    await page.click('#rung-input-' + len); await page.keyboard.type(word, { delay: 20 }); await page.waitForTimeout(400);
  }
  await page.waitForTimeout(1200);
}
const filed = page => page.evaluate(() => Object.entries(JSON.parse(sessionStorage.getItem('__fake_fb')).docs).filter(([k]) => /^(scores|leaderboardEntries)\//.test(k)).map(([k, v]) => [k.split('/')[0], v.uid, v.displayName, v.isGuest]).sort());
const MINE = [['leaderboardEntries', 'pat', 'Pat', false], ['scores', 'pat', 'Pat', false]];

module.exports = run('Staying signed in, and sessions Firebase ends', [
  ['refresh, Play, refresh and solve: same account ID, name and scope, and the result is theirs', async ({ browser, base }) => {
    const { ctx, page } = await newPage(browser, { fake: fake(ME), localStorage: { 'letterladder:accountUsername': 'Pat' } });
    await open(page, base, 'index'); await page.reload(); await settle(page, 'index'); assertEqual(await who(page), ['pat', 'Pat', null], 'home');
    await page.click('#play-btn-initial'); await page.waitForURL(/game\.html/); await settle(page, 'game'); assertEqual(await who(page), ['pat', 'Pat', 'Pat'], 'game');
    await page.reload(); await settle(page, 'game'); await solve(page); assertEqual([await who(page), await filed(page), await page.$(F.game[0])], [['pat', 'Pat', 'Pat'], MINE, null], 'after solving'); await ctx.close();
  }],
  ['session ended: login form opens with the name filled in; logging in keeps progress and timer, and the result is theirs', async ({ browser, base }) => {
    for(const pg of PAGES){
      const { ctx, page } = await newPage(browser, { fake: fake(ME), localStorage: { 'letterladder:accountUsername': 'Pat', 'letterladder:guest:LEFTOVER': '1' } });
      await open(page, base, 'game'); const first = await page.evaluate(() => [activeLength, HINTS_SCHEDULE[dateKey].easy.solution.find(w => w.length === activeLength)]); await page.click('#rung-input-' + first[0]); await page.keyboard.type(first[1], { delay: 20 }); await page.waitForTimeout(2500);
      const progress = () => page.evaluate(() => [Object.entries(getTodaysProgressSnapshot()).filter(([k]) => /guess/i.test(k)).map(x => x[1]).join(), getCurrentElapsedMs('easy')]), before = await progress();
      await endSession(page); await open(page, base, pg); assertEqual([await page.inputValue(F[pg][0]), (await who(page))[1]], ['Pat', null], pg + ' asked to log in');
      await page.fill(F[pg][1], PW); await page.click(F[pg][2]); await page.waitForFunction(() => localStorage.getItem('letterladder:accountUsername')); await page.waitForTimeout(1300);
      if(pg === 'index'){ await page.click('#play-btn-initial'); await page.waitForURL(/game\.html/); } await settle(page, 'game');
      const after = await progress(); assertEqual([after[0], after[1] >= before[1]], [before[0], true], `${pg} progress kept (timer ${before[1]} -> ${after[1]})`);
      await solve(page); assertEqual([await who(page), await filed(page)], [['pat', 'Pat', 'Pat'], MINE], pg + ' result'); await ctx.close();
    }
  }],
  ['login form cancelled: openly a guest, nothing filed under the account, and not asked again', async ({ browser, base }) => {
    const { ctx, page } = await newPage(browser, { fake: fake(null), localStorage: { 'letterladder:accountUsername': 'Pat' } });
    await open(page, base, 'game'); await page.click(F.game[3]); await solve(page); const all = await filed(page); assertEqual([all.length > 0, all.every(x => x[2] === 'Guest' && x[1] !== 'pat')], [true, true], JSON.stringify(all));
    await page.reload(); await settle(page, 'game'); assertEqual(await page.$(F.game[0]), null, 'asked once'); await ctx.close();
  }],
  ['choosing Log out, and plain guests: no login form', async ({ browser, base }) => {
    for(const pg of PAGES){
      const a = await newPage(browser, { fake: fake(ME), localStorage: { 'letterladder:accountUsername': 'Pat' } }); await open(a.page, base, pg); await a.page.click('#account-icon-btn'); await a.page.click('.account-dropdown :text("Log out")'); await a.page.waitForTimeout(1500); assertEqual([await a.page.$('.confirm-overlay'), (await who(a.page))[1]], [null, null], pg + ' log out'); await a.ctx.close();
      const g = await newPage(browser, { fake: fake(null) }); await open(g.page, base, pg); assertEqual(await g.page.$('.confirm-overlay'), null, pg + ' guest'); await g.ctx.close();
    }
  }],
  ['new account whose email is confirmed before playing: earlier guest result still moves to the account', async ({ browser, base }) => {
    const { ctx, page } = await newPage(browser, { fake: { user: null, accounts: [], docs: {} } }); await open(page, base, 'game'); await solve(page); await open(page, base, 'index');
    await page.click('#account-icon-btn'); await page.click('.account-dropdown a:has-text("Create account")'); await page.fill('#auth-username', 'Newbie'); await page.fill('#auth-password', PW); await page.click('#auth-submit'); await page.waitForFunction(() => localStorage.getItem('letterladder:accountUsername')); await page.waitForTimeout(500); const [uid] = await who(page);
    await endSession(page); await page.reload(); await settle(page, 'index'); await page.fill('#auth-password', PW); await page.click('#auth-submit'); await page.waitForFunction(() => localStorage.getItem('letterladder:accountUsername')); await page.waitForTimeout(800); await page.click('#play-btn-initial'); await page.waitForURL(/game\.html/); await settle(page, 'game'); await page.waitForTimeout(1200);
    assertEqual((await filed(page)).some(x => x[0] === 'leaderboardEntries' && x[1] === uid && x[2] === 'Newbie' && !x[3]), true, JSON.stringify(await filed(page))); await ctx.close();
  }],
]).then(failed => process.exit(failed ? 1 : 0));
