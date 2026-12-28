// Every account record format can log in, on both pages, through the real
// login form - and signing in never changes a record. Testing and Live share
// the account records: when signing in replaced a readable authEmail with
// authEmailEnc, the player was locked out of the site that couldn't read it.
// Made-up accounts and the in-browser fake Firebase only.
const fs = require('fs'), path = require('path');
const { newPage, run, assertEqual } = require('./helpers/harness');
const PW = 'made-up-pass-1', REAL = 'pat.example@example.com', PAGES = ['index', 'game'];
const FORM = { index: ['#auth-username', '#auth-password', '#auth-submit', '#auth-error'], game: ['#acct-username-field', '#acct-password-field', '#acct-submit-btn', '#acct-form-error'] };
const crypto_ = import('data:text/javascript;base64,' + fs.readFileSync(path.join(__dirname, '..', 'email-crypto.js')).toString('base64'));
const enc = async (email = REAL, pw = PW, uid = 'pat') => (await crypto_).encryptEmail(email, pw, uid);
const record = (fields, name = 'Pat') => ({ username: name, usernameLower: name.toLowerCase(), createdAt: 1788844940627, leaderboardVisible: true, ...fields });
const acct = (email = REAL, uid = 'pat', password = PW) => ({ uid, email, password });

async function open(browser, base, pg, { accounts, docs = {}, user = null, name }){
  const { ctx, page } = await newPage(browser, { fake: { user, accounts, docs }, localStorage: name ? { 'letterladder:accountUsername': name } : {} });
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
async function attempt(browser, base, { accounts, docs, user = 'Pat', pw = PW }, expected){
  for(const pg of PAGES){
    const { ctx, page } = await open(browser, base, pg, { accounts, docs });
    const r = await login(page, pg, user, pw);
    assertEqual([r.uid, r.name], expected.uid ? [expected.uid, expected.name || 'Pat'] : [null, null], `${pg}: who is signed in (error "${r.error}")`);
    if(expected.error) assertEqual(expected.error.test(r.error), true, `${pg}: message "${r.error}"`);
    assertEqual([r.players, r.accounts, r.writes], [docs, accounts, []], `${pg}: records and accounts untouched`);
    await ctx.close();
  }
}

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
  ['real email but no sign-in field stored: refused with a way in, and typing the email works', async ({ browser, base }) => {
    const s = { accounts: [acct()], docs: { 'players/pat': record({}) } };
    await attempt(browser, base, s, { error: /log in with your email address/ }); await attempt(browser, base, { ...s, user: REAL }, { uid: 'pat' });
  }],
  ['malformed or unknown encrypted data: refused clearly, never treated as an address, and no address is made up', async ({ browser, base }) => {
    const good = await enc();
    // A decoy account sits on each address the site could make up from the username.
    const accounts = [acct(), acct('pat@players.letterladder.io', 'decoy1'), acct('pat@letterladder.user', 'decoy2')];
    for(const bad of [{ ...good, v: 2 }, { ...good, ct: undefined }, REAL, 'garbage', { ...good, iter: 1e12 }, { ...good, ct: '%%%' }, { ...good, ct: good.ct.slice(4) }])
      await attempt(browser, base, { accounts, docs: { 'players/pat': JSON.parse(JSON.stringify(record({ authEmailEnc: bad }))) } }, { error: /log in with your email address/ });
  }],
  ['unrecognized authEmail values: refused clearly, no address is made up', async ({ browser, base }) => {
    const accounts = [acct(), acct('pat@players.letterladder.io', 'decoy1'), acct('pat@letterladder.user', 'decoy2')];
    for(const bad of ['not-an-address', 42, { v: 1 }]) await attempt(browser, base, { accounts, docs: { 'players/pat': record({ authEmail: bad }) } }, { error: /couldn't read this account/ });
  }],
  ['encrypted copy lifted from another account is refused', async ({ browser, base }) => attempt(browser, base, { accounts: [acct(), acct('other@example.com', 'other')], docs: { 'players/pat': record({ authEmailEnc: await enc('other@example.com', PW, 'other') }) } }, { error: /incorrect/i })],
  ['record pointing at someone else\'s address: signed out again, not linked to the wrong player', ({ browser, base }) => attempt(browser, base, { accounts: [acct(), acct('other@example.com', 'other')], docs: { 'players/pat': record({ authEmail: 'other@example.com' }), 'players/other': record({ authEmail: 'other@example.com' }, 'Other') } }, { error: /couldn't match that username/ })],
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
]).then(failed => process.exit(failed ? 1 : 0));
