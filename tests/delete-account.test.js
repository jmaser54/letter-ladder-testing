// Deleting an account (delete-account.html): the password is checked by Firebase
// before anything is touched; private data, the sign-in and this device's copies
// all go; and wherever it stops, the player can log in as before or finish it.
const { newPage: plainPage, run, assertEqual } = require('./helpers/harness');
// Deletion is switched off as shipped (the last tests check that); the others turn it on, for the test browser only.
async function newPage(browser, options){
  const r = await plainPage(browser, options);
  await r.ctx.route(/\/delete-account\.html/, async route => {
    const res = await route.fetch(), body = await res.text(), on = body.replace('const DELETION_ON = false;', 'const DELETION_ON = true;');
    if(on === body) throw new Error('the switch is missing');
    await route.fulfill({ response: res, body: on });
  });
  return r;
}

const DAY = '2026-12-21', NOW = new Date(DAY + 'T12:00:00-05:00'), PW = 'made-up-pass-1';
const PAT = { uid: 'pat', email: 'pat@players.letterladder.io', isAnonymous: false };
const ROB = { 'players/rob': { username: 'Rob', usernameLower: 'rob', createdAt: 1 }, 'playerStats/rob': { a: 1 }, 'playerRecovery/rob': { recoveryEmail: 'rob@example.com' }, 'dailyProgress/rob_2026-12-21': { a: 1 },
  'leaderboardEntries/rob_2026-12-21_easy': { uid: 'rob', date: DAY, tier: 'easy', timeMs: 5000, displayName: 'Rob', visible: true, hintsUsed: 0 } };
const entry = (d, visible = true) => ({ uid: 'pat', date: d, tier: 'easy', timeMs: 4000, displayName: 'Pat', visible, hintsUsed: 0, createdAt: 1 });
const PRIVATE = { 'players/pat': { username: 'Pat', usernameLower: 'pat', createdAt: 1, authEmail: PAT.email, leaderboardVisible: true }, 'playerRecovery/pat': { recoveryEmail: 'pat@example.com' }, 'playerStats/pat': { easy: { played: 9 } },
  'dailyProgress/pat_2026-07-27': { snapshot: {} }, 'dailyProgress/pat_2026-10-03': { snapshot: {} }, ['dailyProgress/pat_' + DAY]: { snapshot: {} } };
const KEPT = { 'scores/pat_2026-12-20_easy': { uid: 'pat', date: '2026-12-20', tier: 'easy', timeMs: 4000 } };
const BOARD = { 'leaderboardEntries/pat_2026-12-20_easy': entry('2026-12-20'), 'leaderboardEntries/pat_2026-12-21_easy': entry(DAY) };
// What takes the username record's place: nothing about the player, and it keeps any device from building the account again.
const MARKER = { 'players/pat': { deleted: true, leaderboardVisible: false } };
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
  assertEqual(sorted(pick(s.docs, 'pat')), sorted({ ...KEPT, ...hidden(BOARD), ...MARKER }), `${label}: only the private record of results is left`);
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
  ['Firebase refuses to remove the sign-in: never called done, nothing private is put back, and a retry finishes', async ({ browser, base }) => {
    for(const code of ['auth/requires-recent-login', 'auth/internal-error', 'auth/too-many-requests']){
      const { ctx, page } = await open(browser, base, { deleteUserErrors: [code] });
      assertEqual(/couldn't finish|Too many/.test(await submit(page)), true, code);
      const s = await state(page); assertEqual([sorted(pick(s.docs, 'pat')), s.accounts, s.local['letterladder:deletionPending']], [sorted({ ...KEPT, ...hidden(BOARD), ...MARKER }), ['pat', 'rob'], 'pat'], `${code}: only the login is left to do`);
      assertEqual(await submit(page), 'done', `${code}: retry`); await assertGone(page, code); await ctx.close();
    }
  }],
  ['private data written from another device during the deletion is found and removed; if it keeps coming, it is not called done', async ({ browser, base }) => {
    const back = { 'playerStats/pat': { easy: { played: 9 } }, 'playerRecovery/pat': { pendingEmail: 'pat2@example.com' }, ['dailyProgress/pat_' + DAY]: { snapshot: {} }, 'leaderboardEntries/pat_2026-12-21_hard': { ...entry(DAY), tier: 'hard' } };
    const a = await open(browser, base, { afterCommit: { 3: back } }); assertEqual(await submit(a.page), 'done', 'finished');
    const s = await state(a.page); assertEqual(Object.entries(pick(s.docs, 'pat')).filter(([k, d]) => /playerStats|playerRecovery|dailyProgress/.test(k) || d.visible), [], 'removed'); await a.ctx.close();
    const every = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [i + 1, { 'playerStats/pat': { a: i } }]));
    const b = await open(browser, base, { afterCommit: every }); assertEqual(await submit(b.page), "We couldn't finish deleting your account. Check your connection and try again.", 'not called done');
    assertEqual([(await state(b.page)).accounts, (await state(b.page)).steps], [['pat', 'rob'], []], 'the login is still there to finish with'); await b.ctx.close();
  }],
  ['a sign-in that has ended: nothing changes, and the player is told to log in again', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, { reloadError: 'auth/user-token-expired' });
    assertEqual(await submit(page), 'Your sign-in here has ended. Please log in again, then come back to this page.', 'message');
    assertEqual([sorted(pick((await state(page)).docs, 'pat')), (await state(page)).accounts], [sorted(everything), ['pat', 'rob']], 'untouched'); await ctx.close();
  }],
  ['a short connection drop at the last step is ridden out; a lost answer counts as done', async ({ browser, base }) => {
    for(const errs of [['auth/network-request-failed'], ['auth/network-request-failed', 'auth/network-request-failed'], ['lost'], ['auth/user-token-expired']]){
      const { ctx, page } = await open(browser, base, { deleteUserErrors: errs.slice() }); assertEqual(await submit(page), 'done', errs.join()); 
      if(errs[0] !== 'auth/user-token-expired') await assertGone(page, errs.join());
      assertEqual([(await state(page)).docs['players/pat'], (await state(page)).user === 'pat'], [MARKER['players/pat'], false], 'signed out, and nothing built again'); await ctx.close();
    }
  }],
  ['connection lost at the last step, tab closed: home and game bring the player back to finish', async ({ browser, base }) => {
    for(const pg of ['index', 'game']){
      const { ctx, page } = await open(browser, base, { deleteUserErrors: [...Array(3).fill('auth/network-request-failed'), 'auth/requires-recent-login'] });
      assertEqual(await submit(page), "We couldn't finish deleting your account. Check your connection and try again.", 'message');
      await page.goto(`${base}/${pg}.html`); await page.waitForURL(/delete-account/, { timeout: 15000 }); await page.waitForSelector('#delete-password');
      const s = await state(page); assertEqual([Object.keys(pick(s.docs, 'pat')).sort(), await page.innerText('.warning-text')], [Object.keys({ ...KEPT, ...BOARD, ...MARKER }).sort(), 'Only your login is left to delete. Enter your password to finish.'], `${pg}: not built again`);
      await submit(page, 'nope'); assertEqual((await state(page)).accounts, ['pat', 'rob'], 'wrong password still refused');
      assertEqual(await submit(page), 'done', `${pg}: finished`); await assertGone(page, pg); await ctx.close();
    }
  }],
  ['an unfinished deletion never traps anyone: log out works, and another player can log in', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, { deleteUserErrors: [...Array(3).fill('auth/network-request-failed'), 'auth/requires-recent-login'] }); await submit(page);
    await page.click('#confirm-no-btn'); await page.waitForURL(/index/); await page.waitForTimeout(400);
    assertEqual([(await state(page)).user, page.url().includes('index')], [null, true], 'logged out');
    await page.goto(base + '/game.html'); await page.waitForFunction(() => accountScopeReady === true); assertEqual(page.url().includes('game'), true, 'guest can play'); await ctx.close();
  }],
  ['years of play: more days and results than one write can hold', async ({ browser, base }) => {
    const many = {}, prog = {}; for(let t = Date.parse('2026-07-27'), i = 0; i < 1200; i++, t += 864e5){ const d = new Date(t).toISOString().slice(0, 10); many[`leaderboardEntries/pat_${d}_easy`] = entry(d); prog[`dailyProgress/pat_${d}`] = { a: 1 }; }
    const { ctx, page } = await newPage(browser, { now: new Date('2029-11-08T12:00:00-05:00'), localStorage: { ...OTHERS, ...DEVICE }, fake: { user: PAT, accounts: [{ uid: 'pat', email: PAT.email, password: PW }], docs: { ...PRIVATE, ...many, ...prog }, failCommits: { 5: 'unavailable' } } });
    await page.goto(base + '/delete-account.html'); await page.waitForSelector('#delete-account-btn');
    assertEqual(/couldn't finish/.test(await submit(page)), true, 'stopped half way'); const s = await state(page);
    assertEqual([s.docs['players/pat'], !!s.docs['playerStats/pat'], Object.values(pick(s.docs, 'pat')).some(d => d.visible)], [MARKER['players/pat'], false, false], 'marked first, so it can only go forward');
    assertEqual(await submit(page), 'done', 'retry'); assertEqual(Object.keys((await state(page)).docs).filter(k => !k.startsWith('leaderboardEntries/')), ['players/pat'], 'all gone'); await ctx.close();
  }],
  ['the game open on another device can\'t bring the account back or put a result on the board', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base); assertEqual(await submit(page), 'done', 'deleted'); const after = (await state(page)).docs; await ctx.close();
    // There, Firebase still accepts the old sign-in for up to an hour.
    const o = await newPage(browser, { now: NOW, localStorage: { ...OTHERS, ...DEVICE }, fake: { user: PAT, docs: { ...ROB, ...PRIVATE, ...KEPT } } });
    await o.page.goto(base + '/game.html'); await o.page.waitForFunction(() => accountScopeReady === true && accountScope === 'Pat');
    const left = await o.page.evaluate(async docs => { __FAKE_FB.docs = docs; localStorage.setItem(timerElapsedKey('medium'), '4200'); await submitCurrentScore('medium', 'Pat', true);
      const u = LetterLadderAuth.getCurrentUser(); await LetterLadderAuth.ensurePlayerDoc(u, 'Pat').catch(() => {}); await LetterLadderAuth.repairHiddenEntries(u, 'Pat').catch(() => {}); return __FAKE_FB.docs; }, after);
    assertEqual([left['players/pat'], Object.entries(left).filter(([k, d]) => k.startsWith('leaderboardEntries/pat') && d.visible).map(([k]) => k)], [MARKER['players/pat'], []], 'no username record, nothing on the board'); await o.ctx.close();
  }],
  ['a result filed from another device during the deletion is hidden too', async ({ browser, base }) => {
    const late = 'leaderboardEntries/pat_2026-12-21_hard'; const { ctx, page } = await open(browser, base, { afterCommit: { 1: { [late]: { ...entry(DAY), tier: 'hard' } } } });
    assertEqual([await submit(page), (await state(page)).docs[late].visible], ['done', false], 'hidden'); await ctx.close();
  }],
  ['stopped anywhere after the marker: never half alive, and a retry finishes', async ({ browser, base }) => {
    const late = { 1: { 'leaderboardEntries/pat_2026-12-21_hard': { ...entry(DAY), tier: 'hard' } } };
    for(const fake of [{ afterCommit: late, failCommits: { 3: 'unavailable' } }, { afterCommit: late, failCommits: { 4: 'unavailable' } }]){
      const { ctx, page } = await open(browser, base, fake);
      assertEqual(await submit(page), "We couldn't finish deleting your account. Check your connection and try again.", 'message'); const s = await state(page);
      assertEqual([s.docs['players/pat'], s.docs['playerStats/pat'], s.docs['playerRecovery/pat'], s.accounts], [MARKER['players/pat'], undefined, undefined, ['pat', 'rob']], 'marked, private data gone');
      assertEqual(await submit(page), 'done', 'retry'); const e = await state(page); assertEqual([e.accounts, Object.entries(e.docs).filter(([k, d]) => k.includes('/pat') && d.visible)], [['rob'], []], 'finished, nothing shown'); await ctx.close();
    }
  }],
  ['tab closed during the last step: nothing of the account is left on the device', async ({ browser, base }) => {
    for(const err of ['lost', 'auth/internal-error']){
      const { ctx, page } = await open(browser, base, { deleteUserErrors: [err] });
      await page.evaluate(() => { const real = sessionStorage.setItem; Storage.prototype.setItem = function(k, v){ if(k === '__fake_steps') real.call(this, '__atLast', JSON.stringify(Object.keys(localStorage).filter(x => /:Pat:|accountUsername/.test(x)))); return real.call(this, k, v); }; });
      await page.route(/game\.html/, r => r.fulfill({ contentType: 'text/html', body: '' }));
      await page.click('#delete-account-btn'); await page.fill('#delete-password', PW); await page.click('#confirm-yes-btn');
      await (await page.waitForFunction(() => sessionStorage.getItem('__atLast'))).jsonValue().then(v => assertEqual(v, '[]', 'already clean as the last step starts'));
      await ctx.close();
    }
  }],
  ['cut short, then logged out: logging in again, here or on another device, finishes it', async ({ browser, base }) => {
    for(const email of ['pat@example.com', PAT.email]) for(const pg of ['index', 'game']){
      const user = { ...PAT, email }; const { ctx, page } = await open(browser, base, { accounts: [{ uid: 'pat', email, password: PW }, { uid: 'rob', email: 'rob@example.com', password: PW }], deleteUserErrors: [...Array(3).fill('auth/network-request-failed'), 'auth/requires-recent-login'] }, { user });
      await submit(page); assertEqual(/log back in with your email address/.test(await page.innerText('.warning-text')), email !== PAT.email, 'told how to come back');
      const c = await state(page); await ctx.close();
      const o = await newPage(browser, { now: NOW, localStorage: OTHERS, fake: { user: null, accounts: [{ uid: 'pat', email, password: PW }], docs: c.docs } }), p = o.page;
      const F = pg === 'index' ? ['#auth-username', '#auth-password', '#auth-submit'] : ['#acct-username-field', '#acct-password-field', '#acct-submit-btn'];
      await p.goto(`${base}/${pg}.html`); await p.waitForSelector('#account-icon-btn'); await p.waitForTimeout(400); await p.click('#account-icon-btn'); await p.click('.account-dropdown a:has-text("Log in")');
      await p.fill(F[0], email === PAT.email ? 'Pat' : email); await p.fill(F[1], PW); await p.click(F[2]); await p.waitForFunction(() => sessionStorage.getItem('__fake_steps'), null, { timeout: 10000 }); await p.waitForURL(/game\.html/);
      assertEqual(['done', (await state(p)).accounts, (await state(p)).docs['players/pat']], ['done', [], MARKER['players/pat']], `${pg} ${email}: finished`); await o.ctx.close();
    }
  }],
  ['cut short: coming back finishes it without the password while Firebase still allows it; later only the login asks for it', async ({ browser, base }) => {
    const half = { ...KEPT, ...hidden(BOARD), ...MARKER, 'playerStats/pat': { a: 1 }, 'playerRecovery/pat': { recoveryEmail: 'pat@example.com' } };
    for(const recent of [true, false]){
      const o = await newPage(browser, { now: NOW, localStorage: { ...OTHERS, ...DEVICE }, fake: { user: PAT, accounts: [{ uid: 'pat', email: PAT.email, password: PW }], docs: half, deleteUserErrors: recent ? [] : ['auth/requires-recent-login'] } });
      if(recent){ await o.page.goto(base + '/game.html'); await o.page.waitForFunction(() => sessionStorage.getItem('__fake_steps'), null, { timeout: 8000 }); await o.page.waitForURL(/game\.html/); }
      else { await o.page.goto(base + '/game.html'); await o.page.waitForURL(/delete-account/, { timeout: 8000 }); await o.page.waitForSelector('#delete-password');
        assertEqual([await o.page.innerText('.warning-text'), await o.page.innerText('#delete-message'), Object.keys((await state(o.page)).docs).filter(k => /Stats|Recovery/.test(k)), (await state(o.page)).accounts], ['Only your login is left to delete. Enter your password to finish.', '', [], ['pat']], 'the private data is gone already');
        assertEqual(await submit(o.page), 'done', 'finished'); }
      assertEqual((await state(o.page)).accounts, [], `login gone (${recent})`); await o.ctx.close();
    }
  }],
  ['without the marker on the server nothing goes on by itself, whatever this device remembers', async ({ browser, base }) => {
    for(const [docs, failReadPaths, want] of [[everything, {}, '#delete-account-btn'], [everything, { 'players/pat': 9 }, '#delete-password'], [{ ...KEPT, ...BOARD }, {}, '#delete-password']]){
      const { ctx, page } = await newPage(browser, { now: NOW, localStorage: { ...DEVICE, 'letterladder:deletionPending': 'pat' }, fake: { user: PAT, accounts: [{ uid: 'pat', email: PAT.email, password: PW }], docs: { ...docs }, failReadPaths } });
      await page.goto(base + '/delete-account.html'); await page.waitForSelector(want, { timeout: 8000 }); await page.waitForTimeout(400); const s = await state(page);
      assertEqual([sorted(s.docs), s.accounts, s.steps], [sorted(docs), ['pat'], []], 'untouched'); await ctx.close();
    }
  }],
  ['resuming with a session that has ended is never taken for finished', async ({ browser, base }) => {
    const { ctx, page } = await newPage(browser, { now: NOW, localStorage: { ...DEVICE, 'letterladder:deletionPending': 'pat' }, fake: { user: PAT, reloadError: 'auth/user-token-expired', accounts: [{ uid: 'pat', email: PAT.email, password: PW }], docs: { ...KEPT, ...MARKER } } });
    await page.goto(base + '/delete-account.html'); await page.waitForSelector('#delete-content a[href="index.html"]'); const s = await state(page);
    assertEqual([/has ended/.test(await page.innerText('#delete-content')), s.accounts, s.user, s.local['letterladder:deletionPending']], [true, ['pat'], null, undefined], 'told to log in, not trapped'); await ctx.close();
  }],
  ['password forgotten half way: a reset email for a real address; a code for the site owner otherwise; neither deletes anything', async ({ browser, base }) => {
    for(const email of ['pat@example.com', PAT.email]){
      const { ctx, page } = await newPage(browser, { now: NOW, localStorage: DEVICE, fake: { user: { ...PAT, email }, accounts: [{ uid: 'pat', email, password: PW }], docs: { ...MARKER }, deleteUserErrors: ['auth/requires-recent-login'] } });
      await page.goto(base + '/delete-account.html'); await page.click('#delete-forgot'); await page.waitForFunction(() => document.getElementById('delete-message').textContent);
      const sent = await page.evaluate(() => JSON.parse(sessionStorage.getItem('__fake_resets') || '[]')), t = await page.innerText('#delete-message');
      assertEqual([sent, email === PAT.email ? /code.*: pat$/.test(t) : /reset link/.test(t), t.includes('@'), (await state(page)).accounts], [email === PAT.email ? [] : [email], true, false, ['pat']], email); await ctx.close();
    }
    const { ctx, page } = await open(browser, base); await page.click('#delete-account-btn'); assertEqual(await page.$('#delete-forgot'), null, 'not offered before the deletion is confirmed'); await ctx.close();
  }],
  ['older results under the name but linked to no account: said before the password, and left alone', async ({ browser, base }) => {
    const loose = { 'leaderboardEntries/x1': { ...entry('2026-09-07'), uid: null, isGuest: true }, 'leaderboardEntries/x2': { ...entry('2026-09-08'), uid: null, isGuest: true }, 'leaderboardEntries/x3': { ...entry('2026-09-08'), uid: null, displayName: 'Rob' } };
    const { ctx, page } = await open(browser, base, {}, { docs: loose }); await page.click('#delete-account-btn'); await page.waitForSelector('#delete-unlinked a');
    assertEqual(/^2 older leaderboard results under this username aren't linked to any account/.test(await page.innerText('#delete-unlinked')), true, 'said'); assertEqual(await submit(page), 'done', 'done');
    assertEqual(Object.entries((await state(page)).docs).filter(([k]) => /\/x\d/.test(k)), Object.entries(loose), 'untouched'); await ctx.close();
    const o = await open(browser, base); await o.page.click('#delete-account-btn'); await o.page.waitForTimeout(300); assertEqual(await o.page.innerText('#delete-unlinked'), '', 'nothing to say otherwise'); await o.ctx.close();
  }],
  ['a device whose clock is wrong still removes every day, and every copy on it', async ({ browser, base }) => {
    const { ctx, page } = await newPage(browser, { now: new Date('2026-08-02T12:00:00-04:00'), localStorage: { ...OTHERS, 'letterladder:Pat:stats': '{}', 'letterladder:Pat:ownerUid': 'pat' },
      fake: { user: { ...PAT, metadata: { lastSignInTime: NOW.toUTCString() } }, accounts: [{ uid: 'pat', email: PAT.email, password: PW }], docs: { ...PRIVATE, 'dailyProgress/pat_2027-01-03': { a: 1 }, 'players/pat': { createdAt: 1 } } } });
    await page.goto(base + '/delete-account.html'); await page.waitForSelector('#delete-account-btn'); assertEqual(await submit(page), 'done', 'done');
    const s = await state(page); assertEqual([Object.keys(s.docs), Object.keys(s.local).filter(k => k.includes(':Pat:'))], [['players/pat'], []], 'nothing left'); await ctx.close();
  }],
  ['the page says, before the password is typed, what is kept', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base); await page.click('#delete-account-btn'); const t = await page.innerText('#delete-content');
    assertEqual([/past results, including your username, is kept/.test(t), await page.getAttribute('#delete-content a', 'href')], [true, 'privacy.html'], 'says so'); await ctx.close();
  }],
  ['as shipped, nothing can be deleted: no button, no password box, and nothing is read, written or removed', async ({ browser, base }) => {
    for(const mobile of [false, 'iPhone 13']) for(const pending of [false, true]){
      const { ctx, page } = await plainPage(browser, { mobile, now: NOW, localStorage: { ...DEVICE, ...(pending ? { 'letterladder:deletionPending': 'pat' } : {}) }, fake: { user: PAT, accounts: [{ uid: 'pat', email: PAT.email, password: PW }], docs: { ...everything } } });
      await page.goto(base + '/delete-account.html'); await page.waitForSelector('.empty-state:not(:has-text("Loading"))'); await page.waitForTimeout(300); const s = await state(page);
      assertEqual([await page.innerText('#delete-content'), await page.$$eval('#delete-content button, #delete-content input, #delete-content form', l => l.length)], ['Account deletion is switched off on this test site. This page can\'t delete anything.', 0], 'says so, nothing to press');
      assertEqual([sorted(s.docs), s.accounts, s.user, s.steps, await page.evaluate(() => [window.__FAKE_FB_WRITES || [], window.__FAKE_FB_READS || []])], [sorted(everything), ['pat'], 'pat', [], [[], []]], 'untouched'); await ctx.close();
    }
  }],
  ['guests and signed-out visitors are told there is no account', async ({ browser, base }) => {
    for(const user of [null, { uid: 'anon1', isAnonymous: true }]){ const { ctx, page } = await open(browser, base, {}, { user }); assertEqual(await page.innerText('#delete-content'), "You're not signed into an account.", 'message'); await ctx.close(); }
  }],
]).then(failed => process.exit(failed ? 1 : 0));
