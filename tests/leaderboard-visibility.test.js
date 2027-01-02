// Leaderboard visibility regression tests (the Sep 12 "default hidden" bug).
// A signed-in player's times are public unless they turned the profile
// toggle off; guests are public; timer-off solves never submit. The profile
// toggle must always show what the next solve will be filed as.
const { newPage, run, assertEqual } = require('./helpers/harness');

const DAY = '2026-10-30';
const NOW = new Date(DAY + 'T12:00:05-04:00');
const UID = 'acct1', NAME = 'Jeff_Test';
const ENTRY = `leaderboardEntries/${UID}_${DAY}_easy`;

function lsFor({ account = true, timer = 'timed' } = {}){
  const ls = { 'letterladder:timerChoice': timer, 'letterladder:timerChoiceMade': '1', 'letterladder:lastViewedDateKey': DAY, 'letterladder:activeTier': 'easy', 'letterladder:keyboardEnabled': 'true', 'letterladder:howToPlaySeen': '1' };
  if(account) ls['letterladder:accountUsername'] = NAME;
  return ls;
}
const realUser = { uid: UID, isAnonymous: false, email: 'jeff_test@players.letterladder.io' };
const playersDoc = extra => ({ [`players/${UID}`]: { username: NAME, usernameLower: 'jeff_test', createdAt: 1788844940627, authEmail: 'jeff_test@players.letterladder.io', ...extra } });

async function open(browser, base, { docs = {}, user = realUser, ls = lsFor(), failReadPaths, readDelayMs, accounts, device = false } = {}){
  const { ctx, page } = await newPage(browser, { fake: { user, docs, failReadPaths, readDelayMs, accounts }, localStorage: ls, mobile: device, now: NOW });
  const logs = []; page.on('console', m => { if(/\[leaderboard\]/.test(m.text())) logs.push(`${m.type()}: ${m.text()}`); });
  return { ctx, page, logs };
}
async function gameReady(page, base){
  await page.goto(base + '/game.html');
  await page.waitForFunction(() => typeof accountScopeReady !== 'undefined' && accountScopeReady === true, null, { timeout: 15000 });
  await page.waitForTimeout(400);
}
async function solveEasy(page){
  for(const w of ['neat', 'tan']){
    const len = await page.evaluate(() => activeLength);
    await page.click(`#rung-input-${len}`); await page.keyboard.type(w, { delay: 20 }); await page.waitForTimeout(400);
  }
  await page.waitForTimeout(1200);
}
const db = page => page.evaluate(() => window.__FAKE_FB.docs || {});
// Names shown on leaderboard.html for Easy.
async function boardEasy(page, base){
  await page.goto(base + '/leaderboard.html'); await page.waitForTimeout(1200);
  return page.$$eval('.tier-row', tiers => { const t = tiers.find(x => /Easy/.test(x.querySelector('.tier-label').textContent)); return t ? [...t.querySelectorAll('.score-row')].map(r => r.children[1].textContent.trim()) : []; });
}
async function profileToggle(page, base){
  await page.goto(base + '/profile.html');
  await page.waitForFunction(() => { const t = document.getElementById('leaderboard-vis-toggle'); return t && (t.hasAttribute('aria-pressed') || document.getElementById('leaderboard-vis-error')); }, null, { timeout: 10000 });
  return page.$eval('#leaderboard-vis-toggle', t => ({ pressed: t.getAttribute('aria-pressed'), disabled: t.disabled, error: (document.getElementById('leaderboard-vis-error') || {}).textContent || null }));
}

const SEEN = `letterladder:leaderboardVisible:${UID}`, CHECKED = `letterladder:leaderboardRepairChecked:${UID}`;
const seenLs = seen => ({ ...lsFor(), ...(seen === null ? {} : { [SEEN]: seen }) });
// An earlier result, hidden.
const OLD_ID = `leaderboardEntries/${UID}_2026-10-28_easy`;
const OLD = { [OLD_ID]: { date: '2026-10-28', tier: 'easy', timeMs: 30000, hintsUsed: 0, uid: UID, displayName: NAME, isGuest: false, visible: false, createdAt: 1 } };

module.exports = run('Leaderboard visibility', [
  ['(a) real account with a MISSING players doc: solve is visible on the board, doc recreated', async ({ browser, base }) => {
    const { ctx, page, logs } = await open(browser, base, { docs: {} });
    await gameReady(page, base); await solveEasy(page);
    const d = await db(page);
    assertEqual(d[ENTRY] && d[ENTRY].visible, true, 'entry visible');
    assertEqual(d[`players/${UID}`] && [d[`players/${UID}`].username, d[`players/${UID}`].usernameLower, d[`players/${UID}`].authEmail, d[`players/${UID}`].leaderboardVisible], [NAME, 'jeff_test', 'jeff_test@players.letterladder.io', true], 'players doc recreated');
    assertEqual(logs.some(l => /entry written for "Jeff_Test".*visible=true/.test(l)), true, `outcome logged: ${JSON.stringify(logs)}`);
    assertEqual(await boardEasy(page, base), [NAME], 'on the leaderboard page under the username');
    await ctx.close();
  }],
  ['(a) real account, players doc without a setting (most accounts): visible', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, { docs: playersDoc() });
    await gameReady(page, base); await solveEasy(page);
    assertEqual((await db(page))[ENTRY].visible, true, 'entry visible');
    assertEqual(await boardEasy(page, base), [NAME], 'on the board');
    await ctx.close();
  }],
  ['(a) opted out (toggle off): filed hidden and not on the board', async ({ browser, base }) => {
    const { ctx, page, logs } = await open(browser, base, { docs: playersDoc({ leaderboardVisible: false }) });
    await gameReady(page, base); await solveEasy(page);
    assertEqual((await db(page))[ENTRY].visible, false, 'entry hidden');
    assertEqual(logs.some(l => /visible=false \(players doc read - player turned the leaderboard toggle off\)/.test(l)), true, 'reason logged');
    assertEqual(await boardEasy(page, base), [], 'not on the board');
    await ctx.close();
  }],
  ['(a) players-doc read fails once: one retry, filed as the setting says', async ({ browser, base }) => {
    // fails once → retry succeeds
    let r = await open(browser, base, { docs: playersDoc(), failReadPaths: { [`players/${UID}`]: 2 } }); // 1 for startup, 1 for the first submit try
    await gameReady(r.page, base); await solveEasy(r.page);
    assertEqual((await db(r.page))[ENTRY].visible, true, 'retry succeeded → visible');
    await r.ctx.close();
  }],
  ['setting can\'t be read: new result and older hidden ones stay hidden, whatever this device saw last; next visit follows the real setting', async ({ browser, base }) => {
    for(const seen of ['true', 'false', null]) for(const stored of [{ leaderboardVisible: false }, {}, { leaderboardVisible: true }]){
      const what = `last seen here ${seen}, stored ${JSON.stringify(stored)}`;
      let r = await open(browser, base, { docs: { ...playersDoc(stored), ...OLD }, failReadPaths: { [`players/${UID}`]: 99 }, ls: seenLs(seen) });
      await gameReady(r.page, base); await solveEasy(r.page);
      let d = await db(r.page);
      assertEqual([d[ENTRY].visible, d[OLD_ID].visible, d[`players/${UID}`].leaderboardVisible], [false, false, stored.leaderboardVisible], `${what}: new, older, setting`);
      assertEqual([await r.page.evaluate(k => localStorage.getItem(k), CHECKED), r.logs.some(l => /^error: .*read FAILED after retry - hidden/.test(l))], [null, true], `${what}: checked again next time, loudly logged`);
      assertEqual(await boardEasy(r.page, base), [], `${what}: not on the board`);
      const left = await r.page.evaluate(() => ({ ...localStorage })); d = await db(r.page); await r.ctx.close();
      r = await open(browser, base, { docs: d, ls: left });
      await gameReady(r.page, base); await r.page.waitForTimeout(800); d = await db(r.page);
      const shown = stored.leaderboardVisible !== false;
      assertEqual([d[ENTRY].visible, await boardEasy(r.page, base)], [shown, shown ? [NAME] : []], `${what}: next visit, setting read`);
      await r.ctx.close();
    }
  }],
  ['setting read: it decides, not what this device saw last (off, on, never set)', async ({ browser, base }) => {
    for(const seen of ['true', 'false', null]) for(const [stored, shown] of [[{ leaderboardVisible: false }, false], [{ leaderboardVisible: true }, true], [{}, true]]){
      const r = await open(browser, base, { docs: playersDoc(stored), ls: seenLs(seen) });
      await gameReady(r.page, base); await solveEasy(r.page);
      const what = `last seen here ${seen}, stored ${JSON.stringify(stored)}`;
      assertEqual([(await db(r.page))[ENTRY].visible, await r.page.evaluate(k => localStorage.getItem(k), SEEN)], [shown, String(shown)], what);
      assertEqual(await boardEasy(r.page, base), shown ? [NAME] : [], `${what}: board`);
      await r.ctx.close();
    }
  }],
  ['switched off elsewhere while this page is open, then it can\'t be read: hidden', async ({ browser, base }) => {
    const r = await open(browser, base, { docs: playersDoc({ leaderboardVisible: true }) });
    await gameReady(r.page, base);
    assertEqual(await r.page.evaluate(k => localStorage.getItem(k), SEEN), 'true', 'this device saw "on"');
    await r.page.evaluate(p => { window.__FAKE_FB.docs[p].leaderboardVisible = false; window.__FAKE_FB.failReadPaths = { [p]: 99 }; }, `players/${UID}`);
    await solveEasy(r.page);
    assertEqual((await db(r.page))[ENTRY].visible, false, 'entry'); await r.ctx.close();
  }],
  ['daily check: setting off, last seen on here, and it can\'t be read when the check looks: older hidden results stay hidden, and it looks again next time', async ({ browser, base }) => {
    const r = await open(browser, base, { docs: { ...playersDoc({ leaderboardVisible: false }), ...OLD }, ls: seenLs('true') });
    // The page's own first read works; every later one fails.
    await r.page.addInitScript(p => { let n = 0; window.__FAKE_FB.failReadPaths = { get [p](){ return n++ ? 99 : 0; }, set [p](v){} }; }, `players/${UID}`);
    await gameReady(r.page, base); await r.page.waitForTimeout(800);
    assertEqual(r.logs.some(l => /^error: .*daily check failed/.test(l)), true, `the check ran and gave up: ${JSON.stringify(r.logs)}`);
    assertEqual([(await db(r.page))[OLD_ID].visible, await r.page.evaluate(k => localStorage.getItem(k), CHECKED)], [false, null], 'older result, checked mark'); await r.ctx.close();
  }],
  ['players doc missing, last seen off here: recreated off, by logging in, by the daily check and by the profile; nothing is shown', async ({ browser, base }) => {
    for(const how of ['daily check', 'profile', 'login']){
      const r = await open(browser, base, { user: how === 'login' ? null : realUser, docs: OLD, ls: how === 'login' ? { ...seenLs('false'), 'letterladder:accountUsername': NAME } : seenLs('false'), accounts: [{ uid: UID, email: realUser.email, password: 'made-up-pass-1' }] });
      if(how === 'profile') assertEqual((await profileToggle(r.page, base)).pressed, 'false', 'toggle shows off');
      await gameReady(r.page, base);
      if(how === 'login'){ // the form is open: this device's sign-in had ended
        await r.page.fill('#acct-password-field', 'made-up-pass-1'); await r.page.click('#acct-submit-btn');
        await r.page.waitForFunction(() => localStorage.getItem('letterladder:accountUsername')); await r.page.waitForTimeout(1300); await gameReady(r.page, base);
      }
      await solveEasy(r.page);
      const d = await db(r.page);
      assertEqual([d[`players/${UID}`].username, d[`players/${UID}`].leaderboardVisible, d[ENTRY].visible, d[OLD_ID].visible], [NAME, false, false, false], how);
      await r.ctx.close();
    }
  }],
  ['(b) profile toggle shows exactly what the next solve is filed as (missing doc, no setting, on, off)', async ({ browser, base }) => {
    for(const [label, docs] of [['missing doc', {}], ['no setting', playersDoc()], ['on', playersDoc({ leaderboardVisible: true })], ['off', playersDoc({ leaderboardVisible: false })]]){
      const { ctx, page } = await open(browser, base, { docs });
      const t = await profileToggle(page, base);
      await gameReady(page, base); await solveEasy(page);
      const filed = (await db(page))[ENTRY].visible;
      assertEqual([t.pressed, t.disabled], [String(filed), false], `${label}: toggle shows ${t.pressed}, solve filed visible=${filed}`);
      await ctx.close();
    }
  }],
  ['(b) profile toggle: neutral and disabled until loaded; disabled with a message if the setting cannot be read', async ({ browser, base }) => {
    let r = await open(browser, base, { docs: playersDoc({ leaderboardVisible: false }), readDelayMs: 1500 });
    await r.page.goto(base + '/profile.html'); await r.page.waitForSelector('#leaderboard-vis-toggle'); await r.page.waitForTimeout(200);
    assertEqual(await r.page.$eval('#leaderboard-vis-toggle', t => [t.getAttribute('aria-pressed'), t.disabled]), [null, true], 'while loading: no state shown, not clickable');
    await r.ctx.close();
    r = await open(browser, base, { docs: playersDoc(), failReadPaths: { [`players/${UID}`]: 99 } });
    const t = await profileToggle(r.page, base);
    assertEqual([t.pressed, t.disabled, !!t.error], [null, true, true], 'read failed: disabled, message shown, no guessed state');
    await r.ctx.close();
  }],
  ['(c) toggle off hides the account\'s entries; on re-publishes them; stored state matches the display each time', async ({ browser, base }) => {
    const docs = { ...playersDoc(), [ENTRY]: { date: DAY, tier: 'easy', timeMs: 19924, hintsUsed: 0, displayName: NAME, uid: UID, isGuest: false, visible: true, createdAt: 1 },
      'leaderboardEntries/other': { date: DAY, tier: 'easy', timeMs: 5290, hintsUsed: 0, displayName: 'Guest', uid: 'g1', isGuest: true, visible: true, createdAt: 1 } };
    const { ctx, page } = await open(browser, base, { docs });
    assertEqual((await profileToggle(page, base)).pressed, 'true', 'fresh account shows ON');
    await page.click('#leaderboard-vis-toggle'); await page.waitForTimeout(600);
    let d = await db(page);
    assertEqual([await page.$eval('#leaderboard-vis-toggle', t => t.getAttribute('aria-pressed')), d[`players/${UID}`].leaderboardVisible, d[ENTRY].visible, d['leaderboardEntries/other'].visible], ['false', false, false, true], 'off: display, stored setting, own entry hidden, others untouched');
    assertEqual(await boardEasy(page, base), ['Guest'], 'gone from the board');
    assertEqual((await profileToggle(page, base)).pressed, 'false', 'reload shows OFF');
    await page.click('#leaderboard-vis-toggle'); await page.waitForTimeout(600);
    d = await db(page);
    assertEqual([await page.$eval('#leaderboard-vis-toggle', t => t.getAttribute('aria-pressed')), d[`players/${UID}`].leaderboardVisible, d[ENTRY].visible], ['true', true, true], 'on: display, stored, entry visible again');
    assertEqual(await boardEasy(page, base), ['Guest', NAME], 'back on the board');
    await ctx.close();
  }],
  ['(d) guest solve appears on the board as "Guest"; a timer-off solve submits nothing', async ({ browser, base }) => {
    let r = await open(browser, base, { user: null, ls: lsFor({ account: false }) });
    await gameReady(r.page, base); await solveEasy(r.page);
    const d = await db(r.page); const guestEntry = Object.entries(d).find(([k]) => k.startsWith('leaderboardEntries/'));
    assertEqual(guestEntry && [guestEntry[1].displayName, guestEntry[1].visible, guestEntry[1].isGuest], ['Guest', true, true], 'guest entry');
    assertEqual(await boardEasy(r.page, base), ['Guest'], 'guest on the board');
    await r.ctx.close();
    for(const account of [false, true]){
      r = await open(browser, base, { user: account ? realUser : null, docs: playersDoc(), ls: lsFor({ account, timer: 'untimed' }) });
      await gameReady(r.page, base); await solveEasy(r.page);
      const writes = await r.page.evaluate(() => (window.__FAKE_FB_WRITES || []).filter(w => /^(leaderboardEntries|scores)\//.test(w.path)).length);
      assertEqual(writes, 0, `timer off (${account ? 'account' : 'guest'}): nothing submitted`);
      await r.ctx.close();
    }
  }],
  ['rank line still counts a visible signed-in entry and guests', async ({ browser, base }) => {
    const docs = { ...playersDoc(), 'leaderboardEntries/g': { date: DAY, tier: 'easy', timeMs: 100, visible: true, uid: 'g', isGuest: true, displayName: 'Guest' },
      'leaderboardEntries/s': { date: DAY, tier: 'easy', timeMs: 200, visible: true, uid: 's', isGuest: false, displayName: 'Steve' } };
    const { ctx, page } = await open(browser, base, { docs });
    await gameReady(page, base); await solveEasy(page);
    await page.waitForSelector('.sm-scrim', { timeout: 9000 }); await page.click('.sm-close-x');
    await page.waitForFunction(() => /ranked #3/.test((document.getElementById('leaderboard-rank-text') || {}).textContent || ''), null, { timeout: 5000 });
    assertEqual(await boardEasy(page, base), ['Guest', 'Steve', NAME], 'board order');
    await ctx.close();
  }],
  ['15.1s sequence: an earlier solve today stays on the board (not replaced), and it is logged', async ({ browser, base }) => {
    const docs = { ...playersDoc(), [ENTRY]: { date: DAY, tier: 'easy', timeMs: 19924, hintsUsed: 0, displayName: NAME, uid: UID, isGuest: false, visible: true, createdAt: 1 } };
    const { ctx, page, logs } = await open(browser, base, { docs });
    await gameReady(page, base); await solveEasy(page);   // second solve today, on another device
    assertEqual((await db(page))[ENTRY].timeMs, 19924, 'first solve of the day kept');
    assertEqual(logs.some(l => /entry NOT written - already on the board with 19\.9s/.test(l)), true, `logged: ${JSON.stringify(logs)}`);
    await ctx.close();
  }],
  ['15.1s sequence: device remembers the account but its sign-in ended → asked to log in before playing (logging in: session-ended.test.js)', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, { user: null, docs: playersDoc() });
    await gameReady(page, base);
    // As on the test site at 9:41: this browser still had the username saved, but Firebase had no
    // signed-in user. The solve then reached no leaderboard, without a word to the player.
    await page.waitForSelector('#acct-username-field', { timeout: 5000 });
    assertEqual([await page.inputValue('#acct-username-field'), await page.evaluate(() => localStorage.getItem('letterladder:accountUsername'))], [NAME, null], 'login form open, stale name gone');
    await ctx.close();
  }],
  ['daily check republishes hidden entries of a player who never opted out, never of one who did', async ({ browser, base }) => {
    const hidden = (id, date) => ({ [`leaderboardEntries/${UID}_${date}_easy`]: { date, tier: 'easy', timeMs: 30000, uid: UID, displayName: NAME, isGuest: false, visible: false, createdAt: 1 } });
    for(const [label, pdoc, expectVisible] of [['missing doc', {}, true], ['never opted out', playersDoc(), true], ['opted out', playersDoc({ leaderboardVisible: false }), false]]){
      const { ctx, page } = await open(browser, base, { docs: { ...pdoc, ...hidden(1, '2026-10-28'), ...hidden(2, '2026-10-29') } });
      await gameReady(page, base); await page.waitForTimeout(800);
      const d = await db(page);
      assertEqual([d[`leaderboardEntries/${UID}_2026-10-28_easy`].visible, d[`leaderboardEntries/${UID}_2026-10-29_easy`].visible], [expectVisible, expectVisible], label);
      await ctx.close();
    }
  }],
]).then(failed => process.exit(failed ? 1 : 0));
