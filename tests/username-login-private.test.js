// Username login with playerRecovery private (firestore.rules as in this repo): it
// must not need that record, before or after an email is confirmed. Fake Firebase
// only; the same journeys run against the Firebase emulator before a release.
const { newPage, run, assertEqual } = require('./helpers/harness');
const PW = 'made-up-pass-1', NEW = 'made-up-pass-2', EMAIL = 'new.player@example.com', SYN = 'pat@players.letterladder.io', PAGES = ['index', 'game'];
const F = { index: ['#auth-username', '#auth-password', '#auth-submit', '#auth-error', '#auth-email'], game: ['#acct-username-field', '#acct-password-field', '#acct-submit-btn', '#acct-form-error', '#acct-email-field'] };
const crypto_mod = () => import('data:text/javascript;base64,' + require('fs').readFileSync(require('path').join(__dirname, '..', 'email-crypto.js')).toString('base64'));
const cfg = page => page.evaluate(() => JSON.parse(sessionStorage.getItem('__fake_fb')));
const change = (page, fn, arg) => page.evaluate(([src, a]) => { const c = JSON.parse(sessionStorage.getItem('__fake_fb')); (0, eval)('(' + src + ')')(c, a); sessionStorage.setItem('__fake_fb', JSON.stringify(c)); localStorage.removeItem('letterladder:accountUsername'); }, [fn.toString(), arg]);
async function start(browser, fake){ return newPage(browser, { fake: { user: null, accounts: [], docs: {}, recoveryPrivate: true, ...fake } }); }
async function form(page, base, pg, link, name, pw, email){
  await page.goto(`${base}/${pg}.html`); await page.waitForSelector('#account-icon-btn'); if(pg === 'game') await page.waitForFunction(() => window.LetterLadderAuth && accountScopeReady === true, null, { timeout: 15000 });
  const [u, p, b, e, em] = F[pg]; await page.click('#account-icon-btn'); await page.click(`.account-dropdown a:has-text("${link}")`); await page.fill(u, name); await page.fill(p, pw); if(email) await page.fill(em, email); await page.click(b);
  await page.waitForFunction(e => localStorage.getItem('letterladder:accountUsername') || (document.querySelector(e) || {}).textContent, e, { timeout: 15000 });
  const error = await page.evaluate(e => (document.querySelector(e) || {}).textContent || '', e).catch(e => { if(/navigation/.test(e.message)) return ''; throw e; }); // reloading: signed in
  await page.waitForTimeout(1300);
  return { name: await page.evaluate(() => localStorage.getItem('letterladder:accountUsername')), error, c: await cfg(page) };
}
const logOut = page => change(page, c => { c.user = null; });
const confirm = (page, to) => change(page, (c, to) => { c.accounts.find(a => a.uid !== 'other').email = to; c.user = null; }, to); // the link is clicked; Firebase signs the player out
async function profile(page, base, { email, current, next }){
  await page.goto(base + '/profile.html'); await page.waitForSelector('#update-account-btn'); assertEqual(await page.isVisible('#current-password-field'), false, 'not asked for until needed'); if(next) await page.fill('#new-password-field', next); if(email) await page.fill('#recovery-email-field', email);
  const asks = await page.isVisible('#current-password-field'); if(current) await page.fill('#current-password-field', current); await page.click('#update-account-btn'); await page.waitForFunction(() => document.getElementById('pw-message').textContent, null, { timeout: 9000 }); return [asks, await page.textContent('#pw-message')];
}
const PAT = f => ({ username: 'Pat', usernameLower: 'pat', createdAt: 1, leaderboardVisible: true, ...f });
const signedIn = email => ({ uid: 'pat', email, isAnonymous: false });

module.exports = run('Username login with private recovery records', [
  ['sign-up with an email: the username logs in before and after confirming, on both pages; wrong passwords never do', async ({ browser, base }) => {
    for(const pg of PAGES){
      const { ctx, page } = await start(browser); const s = await form(page, base, pg, 'Create account', 'Pat', PW, EMAIL), uid = s.c.user.uid;
      assertEqual(/new\.player/i.test(JSON.stringify(s.c.docs['players/' + uid])), false, 'email not readable in the public record');
      for(const step of ['before', 'after']){ if(step === 'after') await confirm(page, EMAIL); for(const p2 of PAGES){
        await logOut(page); assertEqual((await form(page, base, p2, 'Log in', 'Pat', 'wrong-one')).name, null, `${step} ${p2} wrong password`);
        const r = await form(page, base, p2, 'Log in', 'pat', PW); assertEqual([r.name, r.c.user.uid], ['Pat', uid], `${pg} sign-up, ${step} confirming, ${p2} login: ${r.error}`); } }
      const end = await cfg(page);
      assertEqual([end.docs['playerRecovery/' + uid].recoveryEmail.toLowerCase(), end.docs['playerRecovery/' + uid].pendingEmail, end.docs['players/' + uid].pendingEmailEnc, /new\.player/i.test(JSON.stringify(end.docs['players/' + uid]))], [EMAIL, null, null, false], 'confirmed'); await ctx.close();
    }
  }],
  ['Profile: a new email needs the current password; the username works before and after confirming, for every kind of account', async ({ browser, base }) => {
    const { encryptEmail } = await crypto_mod(); const OLD = 'pat.old@example.com';
    for(const [email, f] of [[SYN, { authEmail: SYN }], [OLD, { authEmail: OLD }], [OLD, { authEmailEnc: await encryptEmail(OLD, PW, 'pat') }]]){
      const { ctx, page } = await start(browser, { user: signedIn(email), accounts: [{ uid: 'pat', email, password: PW }], docs: { 'players/pat': PAT(f), 'playerRecovery/pat': email === SYN ? {} : { recoveryEmail: OLD } } });
      const [asks, m0] = await profile(page, base, { email: EMAIL }); assertEqual([asks, /Enter your current password/.test(m0)], [true, true], 'asked for');
      const [, m1] = await profile(page, base, { email: EMAIL, current: 'wrong-one' }); assertEqual([/current password is incorrect/.test(m1), await page.evaluate(() => sessionStorage.getItem('__fake_verifies'))], [true, null], 'wrong password: nothing requested');
      const [, m2] = await profile(page, base, { email: EMAIL, current: PW }); assertEqual(/Check .* for a link/.test(m2), true, m2);
      await logOut(page); assertEqual((await form(page, base, 'index', 'Log in', 'Pat', PW)).name, 'Pat', 'before'); 
      const c = await cfg(page); if(email !== SYN) assertEqual(c.docs['playerRecovery/pat'].recoveryEmail, OLD, 'old recovery address kept until confirmed');
      await confirm(page, EMAIL); for(const pg of PAGES){ await logOut(page); assertEqual((await form(page, base, pg, 'Log in', 'Pat', PW)).name, 'Pat', 'after ' + pg); } await ctx.close();
    }
  }],
  ['Profile: changing the password while an email is waiting, alone or together, keeps the username working', async ({ browser, base }) => {
    for(const together of [true, false]){
      const { ctx, page } = await start(browser, { user: signedIn(SYN), accounts: [{ uid: 'pat', email: SYN, password: PW }], docs: { 'players/pat': PAT({ authEmail: SYN }) } });
      if(together){ const [asks, m] = await profile(page, base, { email: EMAIL, next: NEW }); assertEqual([asks, /Updated: password.*Check/.test(m)], [false, true], m); }
      else{ await profile(page, base, { email: EMAIL, current: PW }); await profile(page, base, { next: NEW }); }
      await confirm(page, EMAIL); assertEqual([(await form(page, base, 'game', 'Log in', 'Pat', PW)).name, (await form(page, base, 'game', 'Log in', 'Pat', NEW)).name], [null, 'Pat'], 'old and new password'); await ctx.close();
    }
  }],
  ['after a password reset: the username says to use the email once, which makes the username work again', async ({ browser, base }) => {
    const { encryptEmail } = await crypto_mod();
    for(const pg of PAGES){
      const { ctx, page } = await start(browser, { accounts: [{ uid: 'pat', email: EMAIL, password: NEW }], docs: { 'players/pat': PAT({ authEmail: SYN, authEmailEnc: await encryptEmail(EMAIL, PW, 'pat') }), 'playerRecovery/pat': { recoveryEmail: EMAIL } } });
      const r = await form(page, base, pg, 'Log in', 'Pat', NEW); assertEqual([r.name, /log in with your email address/.test(r.error), r.error.includes('@')], [null, true, false], r.error);
      assertEqual([(await form(page, base, pg, 'Log in', EMAIL, NEW)).name, await logOut(page), (await form(page, base, pg, 'Log in', 'Pat', NEW)).name], ['Pat', undefined, 'Pat'], pg); await ctx.close();
    }
  }],
  ['the recovery record is never readable before signing in, and login never leaks or needs it', async ({ browser, base }) => {
    const { ctx, page } = await start(browser, { accounts: [{ uid: 'pat', email: SYN, password: PW }], docs: { 'players/pat': PAT({ authEmail: SYN }), 'playerRecovery/pat': { recoveryEmail: EMAIL } } });
    await page.goto(base + '/game.html'); await page.waitForFunction(() => window.LetterLadderAuth && accountScopeReady === true);
    const denied = await page.evaluate(() => { const L = window.LetterLadderAuth; return L.getDoc(L.doc(L.db, 'playerRecovery', 'pat')).then(() => 'read', e => e.code); }); assertEqual(denied, 'permission-denied', 'outsider');
    const r = await form(page, base, 'game', 'Log in', 'Pat', 'wrong-one'); assertEqual([r.name, r.error.includes('example')], [null, false], 'wrong password'); await ctx.close();
  }],
  ['a username stays taken after its owner confirms an email', async ({ browser, base }) => {
    for(const pg of PAGES){ const accounts = [{ uid: 'pat', email: EMAIL, password: PW }], docs = { 'players/pat': PAT({ authEmail: SYN }) }; const { ctx, page } = await start(browser, { accounts, docs });
      const r = await form(page, base, pg, 'Create account', 'PAT', NEW); assertEqual([r.name, /already taken/.test(r.error), r.c.accounts, r.c.docs], [null, true, accounts, docs], pg); await ctx.close(); }
  }],
]).then(failed => process.exit(failed ? 1 : 0));
