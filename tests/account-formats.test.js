// Every account record format can log in, on both pages, through the real login
// form, and signing in never changes a readable address. Testing and Live share the account
// records: when signing in replaced a readable authEmail with authEmailEnc, the
// player was locked out of the site that couldn't read it. The login is the one
// reviewed for Live (3310735). Made-up accounts and the in-browser fake Firebase only.
const fs = require('fs'), path = require('path');
const { newPage, run, assertEqual } = require('./helpers/harness');
const PW = 'made-up-pass-1', REAL = 'pat.example@example.com', PAGES = ['index', 'game'];
const FORM = { index: ['#auth-username', '#auth-password', '#auth-submit', '#auth-error'], game: ['#acct-username-field', '#acct-password-field', '#acct-submit-btn', '#acct-form-error'] };
const crypto_ = import('data:text/javascript;base64,' + fs.readFileSync(path.join(__dirname, '..', 'email-crypto.js')).toString('base64'));
const enc = async (email = REAL, pw = PW, uid = 'pat') => (await crypto_).encryptEmail(email, pw, uid);
const record = (fields, name = 'Pat') => ({ username: name, usernameLower: name.toLowerCase(), createdAt: 1788844940627, leaderboardVisible: true, ...fields });
const acct = (email = REAL, uid = 'pat', password = PW) => ({ uid, email, password });

async function open(browser, base, pg, { accounts, docs = {}, user = null, name, fake = {} }){
  const { ctx, page } = await newPage(browser, { fake: { user, accounts, docs, ...fake }, localStorage: name ? { 'letterladder:accountUsername': name } : {} });
  await page.addInitScript(() => { // remember writes across page loads
    const log = w => sessionStorage.setItem('t_writes', JSON.stringify([...JSON.parse(sessionStorage.getItem('t_writes') || '[]'), w.path]));
    const list = window.__FAKE_FB_WRITES = []; list.push = w => { log(w); return Array.prototype.push.call(list, w); };
  });
  await page.goto(`${base}/${pg}.html`); await page.waitForSelector('#account-icon-btn');
  if(pg === 'game') await page.waitForFunction(() => window.LetterLadderAuth && accountScopeReady === true, null, { timeout: 15000 });
  await page.evaluate(() => sessionStorage.removeItem('t_writes'));
  return { ctx, page };
}
const state = page => page.evaluate(() => { const c = JSON.parse(sessionStorage.getItem('__fake_fb')); return { players: Object.fromEntries(Object.entries(c.docs || {}).filter(([k]) => k.startsWith('players/') || k.startsWith('playerRecovery/'))), accounts: c.accounts, uid: (c.user || {}).uid || null, name: localStorage.getItem('letterladder:accountUsername'), writes: JSON.parse(sessionStorage.getItem('t_writes') || '[]').filter(p => /^player(s|Recovery)\//.test(p)) }; });
async function login(page, pg, user, pw){
  const [u, p, b, e] = FORM[pg];
  await page.click('#account-icon-btn'); await page.click('.account-dropdown a:has-text("Log in")');
  await page.fill(u, user); await page.fill(p, pw); await page.click(b);
  await page.waitForFunction(e => localStorage.getItem('letterladder:accountUsername') || (document.querySelector(e) || {}).textContent, e, { timeout: 15000 });
  await page.waitForTimeout(700); // game page reloads after a login
  return { ...(await state(page)), error: await page.evaluate(e => (document.querySelector(e) || {}).textContent || '', e) };
}
// One attempt on each page; nothing about the records or accounts may change.
// (promotes: the game page then moves a confirmed pendingEmail to recoveryEmail in
// the player's own playerRecovery record, as it always has.)
async function attempt(browser, base, { accounts, docs, user = 'Pat', pw = PW, fake = {} }, expected){
  for(const pg of PAGES){
    const { ctx, page } = await open(browser, base, pg, { accounts, docs, fake });
    const r = await login(page, pg, user, pw);
    assertEqual([r.uid, r.name], expected.uid ? [expected.uid, expected.name || 'Pat'] : [null, null], `${pg}: who is signed in (error "${r.error}")`);
    if(expected.error) assertEqual(expected.error.test(r.error), true, `${pg}: message "${r.error}"`);
    if(expected.uid){
      // Signing in may only add or renew the encrypted copies; the rest of the record,
      // readable sign-in address included, and every account stay as they were.
      const me = 'players/' + r.uid, waiting = 'playerRecovery/' + r.uid;
      const rest = o => Object.fromEntries(Object.entries(o).filter(([k]) => k.startsWith('players/')).map(([k, { authEmailEnc, pendingEmailEnc, ...v }]) => [k, v]));
      assertEqual([rest(r.players), r.accounts, r.writes.filter(w => ![me, 'playerRecovery/' + r.uid].includes(w))], [rest(docs), accounts, []], `${pg}: records and accounts untouched`);
      const mine = r.players[me], email = accounts.find(a => a.uid === r.uid).email, { decryptEmail } = await crypto_;
      if(mine.authEmail !== email && !email.includes('letterladder')) assertEqual(await decryptEmail(mine.authEmailEnc, pw, r.uid), email, `${pg}: private copy of the sign-in address`);
      else assertEqual([mine, r.writes.filter(w => w !== waiting && !docs[waiting])], [(docs[waiting] || {}).pendingEmail ? mine : docs[me], []], `${pg}: nothing to add`);
    }
    else assertEqual([r.players, r.accounts, r.writes], [docs, accounts, []], `${pg}: records and accounts untouched`);
    assertEqual(/email address/i.test(r.error), false, `${pg}: never told to use an email instead: "${r.error}"`);
    await ctx.close();
  }
}

// SHARD=1/4 runs a quarter of the cases, so four can run side by side.
const [part, parts] = (process.env.SHARD || '1/1').split('/').map(Number);
module.exports = run('Account record formats', [
  ['readable real email (older record): logs in, record untouched', ({ browser, base }) => attempt(browser, base, { accounts: [acct()], docs: { 'players/pat': record({ authEmail: REAL }) } }, { uid: 'pat' })],
  ['encrypted email (newer record): logs in, record untouched', async ({ browser, base }) => attempt(browser, base, { accounts: [acct()], docs: { 'players/pat': record({ authEmailEnc: await enc() }) } }, { uid: 'pat' })],
  ['username-only accounts made on either page: log in from both pages', async ({ browser, base }) => {
    for(const email of ['pat@players.letterladder.io', 'pat@letterladder.user']) await attempt(browser, base, { accounts: [acct(email)], docs: { 'players/pat': record({ authEmail: email }) } }, { uid: 'pat' });
  }],
  ['records with no sign-in field: username-only accounts under either address log in from both pages', async ({ browser, base }) => {
    for(const email of ['pat@players.letterladder.io', 'pat@letterladder.user']) await attempt(browser, base, { accounts: [acct(email)], docs: { 'players/pat': record({}) } }, { uid: 'pat' });
  }],
  ['both fields present: works, and still works by the readable one if the encrypted copy is out of date', async ({ browser, base }) => {
    for(const pw of [PW, 'older-password']) await attempt(browser, base, { accounts: [acct()], docs: { 'players/pat': record({ authEmail: REAL, authEmailEnc: await enc(REAL, pw) }) } }, { uid: 'pat' });
  }],
  ['wrong password: refused for every format', async ({ browser, base }) => {
    for(const [email, f] of [[REAL, { authEmail: REAL }], [REAL, { authEmailEnc: await enc() }], ['pat@players.letterladder.io', {}]])
      await attempt(browser, base, { accounts: [acct(email)], docs: { 'players/pat': record(f) }, pw: 'wrong' }, { error: /incorrect/i });
  }],
  ['after a password reset: username + new password logs in, the old password does not', async ({ browser, base }) => {
    const s = { accounts: [acct(REAL, 'pat', 'after-reset-9')], docs: { 'players/pat': record({ authEmailEnc: await enc() }), 'playerRecovery/pat': { recoveryEmail: 'Pat.Example@Example.com' } } };
    await attempt(browser, base, { ...s, pw: 'after-reset-9' }, { uid: 'pat' }); await attempt(browser, base, s, { error: /incorrect/i });
  }],
  ['after an email change (link clicked): username + password logs in, for every format, and after a reset too', async ({ browser, base }) => {
    const MOVED = 'pat.moved@example.com', recovery = { 'playerRecovery/pat': { recoveryEmail: REAL, pendingEmail: MOVED } };
    for(const f of [{ authEmail: REAL }, { authEmailEnc: await enc() }, { authEmail: 'pat@players.letterladder.io' }]) for(const pw of [PW, 'after-reset-9']){
      const s = { accounts: [acct(MOVED, 'pat', pw)], docs: { 'players/pat': record(f), ...recovery } };
      await attempt(browser, base, { ...s, pw }, { uid: 'pat', promotes: true }); await attempt(browser, base, { ...s, pw: 'wrong' }, { error: /incorrect/i });
    }
  }],
  ['email change not confirmed yet: still logs in with the old address on file', ({ browser, base }) => attempt(browser, base, { accounts: [acct()], docs: { 'players/pat': record({ authEmail: REAL }), 'playerRecovery/pat': { recoveryEmail: REAL, pendingEmail: 'pat.moved@example.com' } } }, { uid: 'pat' })],
  ['records from before 30 Aug 2026 with the email under its old name, and rebuilt records without one: log in', async ({ browser, base }) => {
    await attempt(browser, base, { accounts: [acct()], docs: { 'players/pat': record({ recoveryEmail: REAL }) } }, { uid: 'pat' });
    await attempt(browser, base, { accounts: [acct()], docs: { 'players/pat': record({}), 'playerRecovery/pat': { recoveryEmail: REAL } } }, { uid: 'pat' });
  }],
  ['recovery record naming someone else\'s address: never signs in as them', async ({ browser, base }) => attempt(browser, base, { accounts: [acct(REAL, 'pat', 'other-pass'), acct('other@example.com', 'other')], docs: { 'players/pat': record({ authEmail: REAL }), 'players/other': record({ authEmail: 'other@example.com' }, 'Other'), 'playerRecovery/pat': { recoveryEmail: 'other@example.com' } } }, { error: /couldn't match that username/ })],
  ['recovery record can\'t be read (connection fault): an error, not "wrong password"', async ({ browser, base }) => attempt(browser, base, { accounts: [acct(REAL, 'pat', 'after-reset-9')], docs: { 'players/pat': record({ authEmailEnc: await enc() }), 'playerRecovery/pat': { recoveryEmail: REAL } }, pw: 'after-reset-9', fake: { failReadPaths: { 'playerRecovery/pat': 1 } } }, { error: /^(?!.*incorrect)/i })],
  ['malformed or unknown encrypted data: refused clearly, never treated as an address, and no address is made up', async ({ browser, base }) => {
    const good = await enc();
    // A decoy account sits on each address the site could make up from the username.
    const accounts = [acct(), acct('pat@players.letterladder.io', 'decoy1'), acct('pat@letterladder.user', 'decoy2')];
    for(const bad of [{ ...good, v: 2 }, { ...good, ct: undefined }, REAL, 'garbage', { ...good, iter: 1e12 }])
      await attempt(browser, base, { accounts, docs: { 'players/pat': JSON.parse(JSON.stringify(record({ authEmailEnc: bad }))) } }, { error: /couldn't load this account/ });
    for(const bad of [{ ...good, ct: '%%%' }, { ...good, ct: good.ct.slice(4) }]) await attempt(browser, base, { accounts, docs: { 'players/pat': record({ authEmailEnc: bad }) } }, { error: /incorrect/i });
    // Damaged data doesn't lock the player out when their recovery record is fine.
    await attempt(browser, base, { accounts, docs: { 'players/pat': record({ authEmailEnc: 'garbage' }), 'playerRecovery/pat': { recoveryEmail: REAL } } }, { uid: 'pat' });
  }],
  ['unrecognized authEmail values: refused clearly, no address is made up', async ({ browser, base }) => {
    const accounts = [acct(), acct('pat@players.letterladder.io', 'decoy1'), acct('pat@letterladder.user', 'decoy2')];
    for(const bad of ['not-an-address', 42, { v: 1 }]) await attempt(browser, base, { accounts, docs: { 'players/pat': record({ authEmail: bad }) } }, { error: /couldn't load this account/ });
  }],
  ['encrypted copy lifted from another account is refused', async ({ browser, base }) => attempt(browser, base, { accounts: [acct(), acct('other@example.com', 'other')], docs: { 'players/pat': record({ authEmailEnc: await enc('other@example.com', PW, 'other') }) } }, { error: /incorrect/i })],
  ['record pointing at someone else\'s address: signed out again, not linked to the wrong player', ({ browser, base }) => attempt(browser, base, { accounts: [acct(), acct('other@example.com', 'other')], docs: { 'players/pat': record({ authEmail: 'other@example.com' }), 'players/other': record({ authEmail: 'other@example.com' }, 'Other') } }, { error: /couldn't match that username/ })],
  ['email login: any format, any capitals; wrong password and unknown addresses refused', async ({ browser, base }) => {
    for(const f of [{ authEmail: REAL }, { authEmailEnc: await enc() }, {}]){
      const s = { accounts: [acct()], docs: { 'players/pat': record(f) }, user: ' Pat.Example@Example.com ' };
      await attempt(browser, base, s, { uid: 'pat' }); await attempt(browser, base, { ...s, pw: 'wrong' }, { error: /incorrect/i });
    }
    await attempt(browser, base, { accounts: [acct()], docs: { 'players/pat': record({ authEmail: REAL }) }, user: 'nobody@example.com' }, { error: /incorrect/i });
  }],
  ['strict match: a username record leading to a different account is refused, even if that account has the same username', ({ browser, base }) => attempt(browser, base, {
    accounts: [acct('b@example.com', 'b2')], docs: { 'players/a1': record({ authEmail: 'b@example.com' }), 'players/b2': record({ authEmail: 'b@example.com' }) } }, { error: /couldn't match that username/ })],
  ['the account ID is always the record\'s document ID, never a uid field stored inside it', async ({ browser, base }) => {
    for(const f of [{ authEmail: REAL }, { authEmailEnc: await enc() }, {}]) // {}: found through playerRecovery/<document ID>
      await attempt(browser, base, { accounts: [acct()], docs: { 'players/pat': record({ ...f, uid: 'someone' }), 'playerRecovery/pat': { recoveryEmail: REAL } } }, { uid: 'pat' });
    await attempt(browser, base, { accounts: [acct('other@example.com', 'other')], docs: { 'players/pat': record({ authEmail: 'other@example.com', uid: 'other' }), 'players/other': record({ authEmail: 'other@example.com' }, 'Other') } }, { error: /couldn't match that username/ });
  }],
  ['game page loads nothing for an account until the login has confirmed whose it is', async ({ browser, base }) => {
    // Email login to an account with no player record: it is refused, and the page must not have started on it meanwhile.
    const { ctx, page } = await open(browser, base, 'game', { accounts: [acct('ghost@example.com', 'ghost')], docs: {}, fake: { readDelayMs: 150 } });
    await page.evaluate(() => { window.__FAKE_FB_READS = []; });
    const r = await login(page, 'game', 'ghost@example.com', PW), reads = await page.evaluate(() => (window.__FAKE_FB_READS || []).filter(x => /ghost/.test(x)));
    assertEqual([r.uid, r.name, r.players, r.writes, /No Letter Ladder account/.test(r.error), reads], [null, null, {}, [], true, ['players/ghost']], 'refused; only the check itself read anything'); await ctx.close();
  }],
  ['every Firebase refusal reads as a wrong password, whichever address was tried last', async () => {
    const { signInPlayer } = await crypto_;
    for(const code of ['auth/user-not-found', 'auth/invalid-email', 'auth/wrong-password']) for(const typed of ['Pat', REAL]){
      let got; try{ await signInPlayer({ typed, password: PW, findPlayerByUsername: async () => ({ uid: 'pat', ...record({ authEmail: REAL }) }), usernameToSyntheticEmail: x => x, readPlayer: async () => null, readRecovery: async () => null, signIn: async () => { throw Object.assign(new Error(code), { code }); }, signOut: async () => {} }); }catch(e){ got = e.code; }
      assertEqual(got, 'auth/invalid-credential', code + ' ' + typed);
    }
    let n = 0, got; try{ await signInPlayer({ typed: 'Pat', password: PW, findPlayerByUsername: async () => ({ uid: 'pat', ...record({ authEmail: REAL }) }), usernameToSyntheticEmail: x => x, readPlayer: async () => null, readRecovery: async () => ({ recoveryEmail: 'z@example.com' }), signIn: async () => { n++; throw Object.assign(new Error('x'), { code: 'auth/too-many-requests' }); }, signOut: async () => {} }); }catch(e){ got = e.code; }
    assertEqual([got, n], ['auth/too-many-requests', 1], 'rate limit stops at once');
  }],
  ['label: "Username or email" to log in, "Username" to create an account', async ({ browser, base }) => {
    for(const pg of PAGES) for(const [link, want] of [['Log in', 'Username or email'], ['Create account', 'Username']]){
      const { ctx, page } = await open(browser, base, pg, { accounts: [] });
      await page.click('#account-icon-btn'); await page.click(`.account-dropdown a:has-text("${link}")`);
      assertEqual(await page.getAttribute(FORM[pg][0], 'placeholder'), want, pg + ' ' + link); await ctx.close();
    }
  }],
  ['a new email becomes the recovery address only once Firebase signs the player in under it, on both pages, capitals or not', async ({ browser, base }) => {
    const typed = 'Pat.Moved@Example.com', moved = typed.toLowerCase(), own = 'pat@players.letterladder.io', before = { recoveryEmail: REAL, pendingEmail: typed };
    for(const pg of PAGES) for(const [email, want] of [[moved, { recoveryEmail: typed, pendingEmail: null }], [REAL, before], [own, before]]){
      const { ctx, page } = await open(browser, base, pg, { accounts: [acct(email)], docs: { 'players/pat': record({ authEmail: email === moved ? REAL : email }), 'playerRecovery/pat': before } });
      const [u, p, b] = FORM[pg]; await page.click('#account-icon-btn'); await page.click('.account-dropdown a:has-text("Log in")'); await page.fill(u, 'Pat'); await page.fill(p, PW); await page.click(b);
      await page.waitForFunction(() => localStorage.getItem('letterladder:accountUsername')); await page.waitForTimeout(1500);
      assertEqual((await state(page)).players['playerRecovery/pat'], want, `${pg} signed in as ${email}`); await ctx.close();
    }
  }],
  ['player already signed in (either format): game and profile open as before, nothing about the account is written', async ({ browser, base }) => {
    for(const f of [{ authEmail: REAL }, { authEmailEnc: await enc() }]){
      const docs = { 'players/pat': record(f), 'playerRecovery/pat': { recoveryEmail: REAL } };
      const { ctx, page } = await open(browser, base, 'game', { accounts: [acct()], docs, user: { uid: 'pat', email: REAL, isAnonymous: false }, name: 'Pat' });
      const errors = []; page.on('pageerror', e => errors.push(e.message)); await page.waitForSelector('#account-icon-btn.has-account');
      assertEqual(await page.evaluate(() => accountScope), 'Pat', 'game scope');
      await page.goto(base + '/profile.html'); await page.waitForSelector('#leaderboard-vis-toggle[aria-pressed="true"]');
      assertEqual([await page.inputValue('#recovery-email-field'), await page.evaluate(() => document.querySelector('.profile-value').textContent)], [REAL, 'Pat'], 'profile');
      assertEqual([(await state(page)).players, errors], [docs, []], 'records'); await ctx.close();
    }
  }],
  ['two records with one username: only ever the account whose password was typed; the other can use their email', async ({ browser, base }) => {
    const s = { accounts: [acct('a@example.com', 'a1', 'pass-of-a'), acct('b@example.com', 'b2', 'pass-of-b')], docs: { 'players/a1': record({ authEmail: 'a@example.com' }), 'players/b2': record({ authEmailEnc: await enc('b@example.com', 'pass-of-b', 'b2') }) } };
    await attempt(browser, base, { ...s, pw: 'pass-of-a' }, { uid: 'a1' });
    await attempt(browser, base, { ...s, pw: 'pass-of-b' }, { error: /incorrect/i });
    await attempt(browser, base, { ...s, user: 'b@example.com', pw: 'pass-of-b' }, { uid: 'b2' });
  }],
  ['unknown username: refused, and no account or record is created', ({ browser, base }) => attempt(browser, base, { accounts: [acct()], docs: { 'players/pat': record({ authEmail: REAL }) }, user: 'Nobody' }, { error: /incorrect/i })],
  ['session survives a reload and moving between pages; log out and log in again works; record never changes', async ({ browser, base }) => {
    for(const f of [{ authEmail: REAL }, { authEmailEnc: await enc() }]){
      const docs = { 'players/pat': record(f) }; const { ctx, page } = await open(browser, base, 'index', { accounts: [acct()], docs });
      for(let round = 0; round < 2; round++){
        assertEqual((await login(page, 'index', 'Pat', PW)).uid, 'pat', 'login ' + round);
        await page.reload(); await page.waitForSelector('#account-icon-btn.has-account'); await page.goto(base + '/game.html'); await page.waitForSelector('#account-icon-btn.has-account'); await page.waitForTimeout(500);
        assertEqual((await state(page)).players, docs, 'record on the game page'); await page.goto(base + '/index.html'); await page.waitForSelector('#account-icon-btn.has-account');
        await page.click('#account-icon-btn'); await Promise.all([page.waitForEvent('load'), page.click('#logout-btn')]); await page.waitForSelector('#account-icon-btn');
        const s = await state(page); assertEqual([s.uid, s.name, s.players, s.accounts, s.writes], [null, null, docs, [acct()], []], 'after log out ' + round);
      }
      await ctx.close();
    }
  }],
  ['password change on the profile page: a readable record stays readable, an encrypted one opens with the new password', async ({ browser, base }) => {
    for(const f of [{ authEmail: REAL }, { authEmailEnc: await enc() }]){
      const docs = { 'players/pat': record(f) }; const { ctx, page } = await open(browser, base, 'index', { accounts: [acct()], docs, user: { uid: 'pat', email: REAL, isAnonymous: false }, name: 'Pat' });
      await page.goto(base + '/profile.html'); await page.waitForSelector('#update-account-btn'); await page.fill('#new-password-field', 'new-pass-22'); await page.click('#update-account-btn');
      await page.waitForFunction(() => /Updated/.test(document.getElementById('pw-message').textContent)); await page.waitForTimeout(600);
      const p = (await state(page)).players['players/pat'];
      if(f.authEmail) assertEqual(p, docs['players/pat'], 'readable record');
      else assertEqual([p.authEmail, await (await crypto_).decryptEmail(p.authEmailEnc, 'new-pass-22', 'pat')], [undefined, REAL], 'encrypted record');
      await ctx.close();
    }
  }],
  ['missing record rebuilt at login on the game page keeps username login working, without a readable email', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, 'game', { accounts: [acct('pat@players.letterladder.io')], docs: {} });
    const r = await login(page, 'game', 'Pat', PW); assertEqual([r.uid, r.players['players/pat'].authEmail, r.players['players/pat'].authEmailEnc], ['pat', 'pat@players.letterladder.io', undefined], 'rebuilt'); await ctx.close();
  }],
].filter((c, i) => i % parts === part - 1)).then(failed => process.exit(failed ? 1 : 0));
