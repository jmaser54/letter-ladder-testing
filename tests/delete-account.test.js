// Deleting an account (delete-account.html): the password is checked by Firebase
// before anything is touched; private data, the sign-in and this device's copies
// all go; and wherever it stops, the player can log in as before or finish it.
const { newPage, run, assertEqual } = require('./helpers/harness');

const DAY = '2026-12-21', NOW = new Date(DAY + 'T12:00:00-05:00'), PW = 'made-up-pass-1';
const PAT = { uid: 'pat', email: 'pat@players.letterladder.io', isAnonymous: false };
const ROB = { 'players/rob': { username: 'Rob', usernameLower: 'rob', createdAt: 1 }, 'playerStats/rob': { a: 1 }, 'playerRecovery/rob': { recoveryEmail: 'rob@example.com' }, 'dailyProgress/rob_2026-12-21': { a: 1 },
  'leaderboardEntries/rob_2026-12-21_easy': { uid: 'rob', date: DAY, tier: 'easy', timeMs: 5000, displayName: 'Rob', visible: true, hintsUsed: 0 } };
const entry = (d, visible = true) => ({ uid: 'pat', date: d, tier: 'easy', timeMs: 4000, displayName: 'Pat', visible, hintsUsed: 0, createdAt: 1 });
const PRIVATE = { 'players/pat': { username: 'Pat', usernameLower: 'pat', createdAt: 1, authEmail: PAT.email, leaderboardVisible: true }, 'playerRecovery/pat': { recoveryEmail: 'pat@example.com' }, 'playerStats/pat': { easy: { played: 9 } },
  'dailyProgress/pat_2026-07-27': { snapshot: {} }, 'dailyProgress/pat_2026-10-03': { snapshot: {} }, ['dailyProgress/pat_' + DAY]: { snapshot: {} } };
const KEPT = { 'scores/pat_2026-12-20_easy': { uid: 'pat', date: '2026-12-20', tier: 'easy', timeMs: 4000 } };
const BOARD = { 'leaderboardEntries/pat_2026-12-20_easy': entry('2026-12-20'), 'leaderboardEntries/pat_2026-12-21_easy': entry(DAY) };
const DEVICE = { 'letterladder:accountUsername': 'Pat', 'letterladder:Pat:stats': '{}', [`letterladder:Pat:${DAY}:easy`]: '{"3":"her"}', 'letterladder:Pat:ownerUid': 'pat', 'letterladder:leaderboardVisible:pat': 'true', 'letterladder:leaderboardRepairChecked:pat': DAY, 'letterladder:activeTier': 'hard' };
const OTHERS = { 'letterladder:guest:stats': '{"easy":{}}', 'letterladder:Patricia:stats': '{}', 'letterladder:timerChoice': 'timed', 'letterladder:timerChoiceMade': '1', 'letterladder:howToPlaySeen': '1', 'letterladder:lastViewedDateKey': DAY };

async function open(browser, base, fake = {}, { mobile = false, user = PAT, docs = {} } = {}){
  const { ctx, page } = await newPage(browser, { mobile, now: NOW, localStorage: { ...OTHERS, ...DEVICE },
    fake: { user, accounts: [{ uid: 'pat', email: PAT.email, password: PW }, { uid: 'rob', email: 'rob@example.com', password: PW }], docs: { ...ROB, ...PRIVATE, ...KEPT, ...BOARD, ...docs }, ...fake } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '/delete-account.html'); await page.waitForSelector('.delete-card, .empty-state:not(:has-text("Loading"))');
  return { ctx, page, errors };
}
const state = page => page.evaluate(() => { const c = JSON.parse(sessionStorage.getItem('__fake_fb')); return { docs: c.docs, accounts: c.accounts.map(a => a.uid), user: c.user && c.user.uid, local: { ...localStorage }, steps: JSON.parse(sessionStorage.getItem('__fake_steps') || '[]') }; });
async function submit(page, password = PW){
  if(await page.$('#delete-account-btn')) await page.click('#delete-account-btn');
  await page.fill('#delete-password', password); await page.click('#confirm-yes-btn');
  for(let i = 0; i < 80; i++){ await page.clock.runFor(500); if(/game\.html/.test(page.url()) || await page.evaluate(() => { const m = document.getElementById('delete-message'); return !!(m && m.textContent); }).catch(() => false)) break; }
  return /game\.html/.test(page.url()) ? 'done' : page.innerText('#delete-message');
}
const pick = (docs, who) => Object.fromEntries(Object.entries(docs).filter(([k]) => k.split('/')[1].startsWith(who)));
const hidden = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { ...v, visible: false }]));
const sorted = o => Object.entries(o).sort(([a], [b]) => a < b ? -1 : 1);
async function assertGone(page, label){
  const s = await state(page);
  assertEqual(sorted(pick(s.docs, 'pat')), sorted({ ...KEPT, ...hidden(BOARD) }), `${label}: only the private record of results is left`);
  assertEqual([s.accounts, s.user && s.user !== 'anon1' ? s.user : null], [['rob'], null], `${label}: sign-in gone`);
  assertEqual(sorted(pick(s.docs, 'rob')), sorted(ROB), `${label}: another player untouched`);
  assertEqual(Object.keys(s.local).filter(k => /:Pat:|:pat$|accountUsername|deletionPending/.test(k)), [], `${label}: nothing of the account left on the device`);
  assertEqual(['letterladder:Patricia:stats', 'letterladder:timerChoice', 'letterladder:howToPlaySeen'].every(k => k in s.local), true, `${label}: other things on the device kept`);
}
const everything = { ...PRIVATE, ...KEPT, ...BOARD };
// Logging in on another device: its own storage, the same accounts and records.
async function freshLogin(browser, base, from, name = 'Pat'){
  const c = await from.evaluate(() => JSON.parse(sessionStorage.getItem('__fake_fb')));
  const { ctx, page } = await newPage(browser, { fake: { user: null, accounts: c.accounts, docs: c.docs, recoveryPrivate: true }, now: NOW });
  await page.goto(base + '/index.html'); await page.waitForSelector('#account-icon-btn'); await page.click('#account-icon-btn'); await page.click('#dd-login');
  await page.fill('#auth-username', name); await page.fill('#auth-password', PW); await page.click('#auth-submit');
  await page.waitForFunction(() => localStorage.getItem('letterladder:accountUsername') || (document.getElementById('auth-error') || {}).textContent, null, { timeout: 15000 });
  const r = await page.evaluate(() => localStorage.getItem('letterladder:accountUsername') || document.getElementById('auth-error').textContent); await ctx.close(); return r;
}

module.exports = run('Delete account', [
  ['right password: everything private goes, on desktop and phone; other players untouched', async ({ browser, base }) => {
    for(const mobile of [false, 'iPhone 13']){
      const { ctx, page, errors } = await open(browser, base, {}, { mobile });
      assertEqual(await submit(page), 'done', 'finished'); await page.waitForTimeout(300); await assertGone(page, String(mobile)); assertEqual(errors, [], 'errors'); await ctx.close();
    }
  }],
  ['wrong, empty or refused password: nothing at all changes', async ({ browser, base }) => {
    for(const [pw, fake, say] of [['nope', {}, 'Incorrect password. Nothing was deleted.'], ['', {}, 'Enter your password.'], [PW, { reauthError: 'auth/too-many-requests' }, 'Too many attempts - please wait a moment and try again.'], [PW, { reauthError: 'auth/network-request-failed' }, 'Something went wrong and your account was not deleted. Please try again.']]){
      const { ctx, page } = await open(browser, base, fake); const before = await state(page);
      assertEqual(await submit(page, pw), say, `"${pw}"`); const after = await state(page);
      assertEqual([sorted(after.docs), after.accounts, after.user, after.steps, await page.evaluate(() => window.__FAKE_FB_WRITES || [])], [sorted(before.docs), before.accounts, 'pat', [], []], `"${pw}": untouched`);
      if(pw === 'nope') assertEqual(await submit(page), 'done', 'then the right one'); await ctx.close();
    }
  }],
  ['No and Back leave everything alone; the password box works with Enter', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base); await page.click('#delete-account-btn'); await page.click('#confirm-no-btn');
    assertEqual([!!(await page.$('#delete-account-btn')), (await state(page)).accounts], [true, ['pat', 'rob']], 'No');
    await page.click('#delete-account-btn'); assertEqual(await page.evaluate(() => document.activeElement.id), 'delete-password', 'focus');
    await page.keyboard.type('nope'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.getElementById('delete-message').textContent);
    assertEqual(await page.innerText('#delete-message'), 'Incorrect password. Nothing was deleted.', 'Enter'); await ctx.close();
  }],
  ['stopped while hiding results: the account is whole, and a retry finishes', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, { failCommits: { 1: 'unavailable' } });
    assertEqual(await submit(page), 'Something went wrong and your account was not deleted. Please try again.', 'message');
    assertEqual(sorted(pick((await state(page)).docs, 'pat')), sorted(everything), 'all there'); assertEqual(await freshLogin(browser, base, page), 'Pat', 'login works');
    assertEqual(await submit(page), 'done', 'retry'); await assertGone(page, 'retry'); await ctx.close();
  }],
  ['stopped at the private data: none of it is removed, the account goes on working here and elsewhere, and a retry finishes', async ({ browser, base }) => {
    for(const how of ['retry', 'carry on', 'cut off']){
      const { ctx, page } = await open(browser, base, { failCommits: { 2: 'unavailable' } });
      assertEqual(await submit(page), 'Something went wrong and your account was not deleted. Please try again.', 'message');
      assertEqual(sorted(pick((await state(page)).docs, 'pat')), sorted({ ...PRIVATE, ...KEPT, ...hidden(BOARD) }), 'only hidden from the board'); assertEqual(await freshLogin(browser, base, page), 'Pat', 'login works');
      if(how === 'cut off') await page.evaluate(() => localStorage.setItem('letterladder:deletionPending', 'pat')); // the tab closed just before the write
      if(how !== 'retry'){
        await page.goto(base + '/game.html'); if(how === 'cut off'){ await page.waitForURL(/delete-account/); await page.waitForSelector('#delete-account-btn'); await page.goto(base + '/game.html'); }
        await page.waitForFunction(() => __FAKE_FB.docs['leaderboardEntries/pat_2026-12-20_easy'].visible === true, null, { timeout: 15000 });
        assertEqual([page.url().includes('game.html'), await page.evaluate(() => accountScope)], [true, 'Pat'], `${how}: plays on, results shown again`);
      } else { assertEqual(await submit(page), 'done', 'retry'); await assertGone(page, 'retry'); }
      await ctx.close();
    }
  }],
  ['Firebase refuses to remove the sign-in: the account is put back and works; a retry finishes', async ({ browser, base }) => {
    for(const code of ['auth/requires-recent-login', 'auth/internal-error', 'auth/too-many-requests']){
      const { ctx, page } = await open(browser, base, { deleteUserErrors: [code] });
      assertEqual(/not deleted|Too many/.test(await submit(page)), true, code);
      const s = await state(page); assertEqual(['players/pat', 'playerRecovery/pat', 'playerStats/pat'].map(k => s.docs[k]), ['players/pat', 'playerRecovery/pat', 'playerStats/pat'].map(k => PRIVATE[k]), `${code}: records back`);
      assertEqual([s.local['letterladder:deletionPending'], s.accounts, await freshLogin(browser, base, page)], [undefined, ['pat', 'rob'], 'Pat'], `${code}: login works elsewhere`);
      // Carrying on instead: the game shows their results again.
      if(code === 'auth/internal-error'){ await page.goto(base + '/game.html'); await page.waitForFunction(() => __FAKE_FB.docs['leaderboardEntries/pat_2026-12-20_easy'].visible === true, null, { timeout: 15000 }); await page.goto(base + '/delete-account.html'); await page.waitForSelector('#delete-account-btn'); }
      assertEqual(await submit(page), 'done', `${code}: retry`); await assertGone(page, code); await ctx.close();
    }
  }],
  ['a short connection drop at the last step is ridden out; a lost answer counts as done', async ({ browser, base }) => {
    for(const errs of [['auth/network-request-failed'], ['auth/network-request-failed', 'auth/network-request-failed'], ['lost'], ['auth/user-token-expired']]){
      const { ctx, page } = await open(browser, base, { deleteUserErrors: errs.slice() }); assertEqual(await submit(page), 'done', errs.join()); 
      if(errs[0] !== 'auth/user-token-expired') await assertGone(page, errs.join());
      assertEqual([(await state(page)).docs['players/pat'], (await state(page)).user === 'pat'], [undefined, false], 'signed out, and nothing built again'); await ctx.close();
    }
  }],
  ['connection lost at the last step, tab closed: home and game bring the player back to finish', async ({ browser, base }) => {
    for(const pg of ['index', 'game']){
      const { ctx, page } = await open(browser, base, { deleteUserErrors: Array(3).fill('auth/network-request-failed') });
      assertEqual(await submit(page), "We couldn't finish deleting your account. Check your connection and try again.", 'message');
      await page.goto(`${base}/${pg}.html`); await page.waitForURL(/delete-account/, { timeout: 15000 }); await page.waitForSelector('#delete-password');
      const s = await state(page); assertEqual([Object.keys(pick(s.docs, 'pat')).sort(), await page.innerText('.warning-text')], [Object.keys({ ...KEPT, ...BOARD }).sort(), 'Your account is only partly deleted. Enter your password to finish.'], `${pg}: not built again`);
      await submit(page, 'nope'); assertEqual((await state(page)).accounts, ['pat', 'rob'], 'wrong password still refused');
      assertEqual(await submit(page), 'done', `${pg}: finished`); await assertGone(page, pg); await ctx.close();
    }
  }],
  ['an unfinished deletion never traps anyone: log out works, and another player can log in', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, { deleteUserErrors: Array(3).fill('auth/network-request-failed') }); await submit(page);
    await page.click('#confirm-no-btn'); await page.waitForURL(/index/); await page.waitForTimeout(400);
    assertEqual([(await state(page)).user, page.url().includes('index')], [null, true], 'logged out');
    await page.goto(base + '/game.html'); await page.waitForFunction(() => accountScopeReady === true); assertEqual(page.url().includes('game'), true, 'guest can play'); await ctx.close();
  }],
  ['years of play: more days and results than one write can hold', async ({ browser, base }) => {
    const many = {}, prog = {}; for(let t = Date.parse('2026-07-27'), i = 0; i < 1200; i++, t += 864e5){ const d = new Date(t).toISOString().slice(0, 10); many[`leaderboardEntries/pat_${d}_easy`] = entry(d); prog[`dailyProgress/pat_${d}`] = { a: 1 }; }
    const { ctx, page } = await newPage(browser, { now: new Date('2029-11-08T12:00:00-05:00'), localStorage: { ...OTHERS, ...DEVICE }, fake: { user: PAT, accounts: [{ uid: 'pat', email: PAT.email, password: PW }], docs: { ...PRIVATE, ...many, ...prog }, failCommits: { 5: 'unavailable' } } });
    await page.goto(base + '/delete-account.html'); await page.waitForSelector('#delete-account-btn');
    assertEqual(/was not deleted/.test(await submit(page)), true, 'stopped half way'); const s = await state(page);
    assertEqual([!!s.docs['players/pat'], !!s.docs['playerStats/pat'], Object.values(pick(s.docs, 'pat')).some(d => d.visible)], [true, true, false], 'username and stats go last');
    assertEqual(await submit(page), 'done', 'retry'); assertEqual(Object.keys((await state(page)).docs).filter(k => !k.startsWith('leaderboardEntries/')), [], 'all gone'); await ctx.close();
  }],
  ['guests and signed-out visitors are told there is no account', async ({ browser, base }) => {
    for(const user of [null, { uid: 'anon1', isAnonymous: true }]){ const { ctx, page } = await open(browser, base, {}, { user }); assertEqual(await page.innerText('#delete-content'), "You're not signed into an account.", 'message'); await ctx.close(); }
  }],
]).then(failed => process.exit(failed ? 1 : 0));
