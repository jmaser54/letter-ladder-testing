// Sign-up with an email (home page and game page): the account is made under the
// username-only address, the email is only pending until Firebase confirms it, and
// the player is told what happened. Fake Firebase only: this proves what the site
// asks for, not that an email arrives.
const { newPage, run, assertEqual } = require('./helpers/harness');
const PW = 'made-up-pass-1', PAGES = ['index', 'game'], EMAIL = 'New.Player@Example.com';
const FORM = { index: ['#auth-username', '#auth-password', '#auth-email', '#auth-submit', '#auth-error'], game: ['#acct-username-field', '#acct-password-field', '#acct-email-field', '#acct-submit-btn', '#acct-form-error'] };
const SYN = { index: 'newone@letterladder.user', game: 'newone@players.letterladder.io' };
const SENT = 'Account created! Check your inbox or spam folder for a confirmation link.';
const FAILED = 'Account created, but we couldn’t send the confirmation email. You can add your email from Profile.';

async function signUp(browser, base, pg, { email = '', username = 'NewOne', fake = {}, mobile = false } = {}){
  const { ctx, page } = await newPage(browser, { mobile, fake: { user: null, accounts: [], docs: {}, ...fake } });
  await page.goto(`${base}/${pg}.html`); await page.waitForSelector('#account-icon-btn');
  if(pg === 'game') await page.waitForFunction(() => window.LetterLadderAuth && accountScopeReady === true, null, { timeout: 15000 });
  const [u, p, e, b, err] = FORM[pg];
  await page.click('#account-icon-btn'); await page.$eval('.account-dropdown a:nth-of-type(3)', a => a.click());
  await page.fill(u, username); await page.fill(p, PW); if(email) await page.fill(e, email); await page.click(b);
  await page.waitForFunction(x => localStorage.getItem('letterladder:accountUsername') || (document.querySelector(x) || {}).textContent, err, { timeout: 15000 });
  await page.waitForTimeout(1500); // the game page reloads after a sign-up
  const s = await page.evaluate(x => { const c = JSON.parse(sessionStorage.getItem('__fake_fb')); return { error: (document.querySelector(x) || {}).textContent || '', uid: (c.user || {}).uid || null, name: localStorage.getItem('letterladder:accountUsername'), accounts: c.accounts || [], docs: c.docs || {},
    asked: JSON.parse(sessionStorage.getItem('__fake_verifies') || '[]'), notice: (document.getElementById('signup-notice') || {}).textContent || null }; }, err);
  return { ctx, page, s };
}
const recovery = s => s.docs['playerRecovery/' + s.uid];

module.exports = run('Sign-up email confirmation', [
  ['with an email: username-only account, email pending only, one link requested, and the player is told', async ({ browser, base }) => {
    for(const pg of PAGES){
      const { ctx, s } = await signUp(browser, base, pg, { email: EMAIL }), rec = s.docs['players/' + s.uid];
      assertEqual([s.name, s.accounts.map(a => a.email), rec.authEmail, rec.authEmailEnc, rec.username, rec.usernameLower], ['NewOne', [SYN[pg]], SYN[pg], undefined, 'NewOne', 'newone'], pg + ' account');
      assertEqual([recovery(s), s.asked, s.notice], [{ pendingEmail: EMAIL }, [[EMAIL, EMAIL]], SENT], pg + ' pending before the link was requested; notice');
      assertEqual(JSON.stringify(rec).toLowerCase().includes('example.com'), false, pg + ' players record shows no email'); await ctx.close();
    }
  }],
  ['without an email: same account as before, nothing requested, no notice', async ({ browser, base }) => {
    for(const pg of PAGES){ const { ctx, s } = await signUp(browser, base, pg);
      assertEqual([s.name, s.accounts[0].email, s.docs['players/' + s.uid].authEmail, recovery(s), s.asked, s.notice], ['NewOne', SYN[pg], SYN[pg], undefined, [], null], pg); await ctx.close(); }
  }],
  ['Firebase refuses or is unreachable: the account still works, and the player is told to use Profile', async ({ browser, base }) => {
    for(const pg of PAGES) for(const [code, pending] of [['auth/too-many-requests', null], ['auth/network-request-failed', EMAIL]]){
      const { ctx, page, s } = await signUp(browser, base, pg, { email: EMAIL, fake: { verifyError: code } });
      assertEqual([s.name, s.accounts.length, recovery(s), s.notice], ['NewOne', 1, { pendingEmail: pending }, FAILED], `${pg} ${code}`);
      // adding it from Profile works
      await page.evaluate(() => { const c = JSON.parse(sessionStorage.getItem('__fake_fb')); delete c.verifyError; sessionStorage.setItem('__fake_fb', JSON.stringify(c)); });
      await page.goto(base + '/profile.html'); await page.waitForSelector('#update-account-btn'); await page.fill('#recovery-email-field', EMAIL); await page.fill('#current-password-field', PW); await page.click('#update-account-btn');
      await page.waitForFunction(() => document.getElementById('pw-message').textContent); assertEqual(/Check .* for a link/.test(await page.textContent('#pw-message')), true, pg + ' profile'); await ctx.close();
    }
  }],
  ['email already on another account: neither account is damaged, and it is not left pending', async ({ browser, base }) => {
    const owner = { uid: 'own', email: 'new.player@example.com', password: 'owner-pass' }, docs = { 'players/own': { username: 'Owner', usernameLower: 'owner', authEmail: owner.email }, 'playerRecovery/own': { recoveryEmail: owner.email } };
    for(const pg of PAGES){ const { ctx, s } = await signUp(browser, base, pg, { email: EMAIL, fake: { accounts: [owner], docs } });
      assertEqual([s.name, s.uid !== 'own', s.accounts.find(a => a.uid === 'own'), s.docs['players/own'], s.docs['playerRecovery/own'], recovery(s), s.notice], ['NewOne', true, owner, docs['players/own'], docs['playerRecovery/own'], { pendingEmail: null }, FAILED], pg); await ctx.close(); }
  }],
  ['mistakes are caught before an account is made: badly typed email, unusable or taken username', async ({ browser, base }) => {
    const taken = { accounts: [{ uid: 'a', email: 'newone@letterladder.user', password: 'x' }, { uid: 'b', email: 'newone@players.letterladder.io', password: 'x' }], docs: {} };
    for(const pg of PAGES){
      const bad = await signUp(browser, base, pg, { email: 'not-an-email' }); assertEqual([bad.s.name, bad.s.accounts.length, /valid email address, or leave it blank/.test(bad.s.error)], [null, 0, true], pg + ' email: ' + bad.s.error); await bad.ctx.close();
      const dup = await signUp(browser, base, pg, { email: EMAIL, fake: taken }); assertEqual([dup.s.name, dup.s.accounts.length, /username is already taken/.test(dup.s.error), dup.s.asked], [null, 2, true, []], pg + ' username: ' + dup.s.error); await dup.ctx.close();
    }
  }],
  ['plays straight away: the notice closes with one tap, shows once, fits a phone, and never costs timer time', async ({ browser, base }) => {
    for(const mobile of [false, true]) for(const pg of PAGES){
      const { ctx, page, s } = await signUp(browser, base, pg, { email: EMAIL, mobile, fake: {} }); assertEqual(s.notice, SENT, pg);
      const box = await page.evaluate(() => { const r = document.querySelector('.confirm-overlay .leaderboard-prompt-card').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; }); assertEqual(box, true, pg + ' fits');
      if(pg === 'game') assertEqual(await page.evaluate(() => localStorage.getItem(timerStartKey(activeTier))), null, 'timer paused while the notice shows');
      await page.click('#signup-notice-ok'); assertEqual(await page.$$eval('.confirm-overlay', x => x.length), 0, pg + ' closed');
      if(pg === 'index') await page.click('#play-btn-initial'); else await page.reload();
      await page.waitForFunction(() => typeof accountScopeReady !== 'undefined' && accountScopeReady === true, null, { timeout: 15000 }); await page.waitForTimeout(600);
      assertEqual([await page.evaluate(() => accountScope), await page.$('#signup-notice'), await page.$$eval('.rung, [id^="rung-input-"]', x => x.length > 0)], ['NewOne', null, true], pg + ' playing'); await ctx.close();
    }
  }],
  ['a notice held back by another dialog appears once that dialog closes, and only once', async ({ browser, base }) => {
    for(const [flag, want] of [['sent', SENT], ['failed', FAILED]]) for(const cls of ['confirm-overlay', 'howto-overlay']){
      const { ctx, page } = await newPage(browser, { fake: { user: { uid: 'u1', email: 'p@players.letterladder.io', isAnonymous: false }, docs: { 'players/u1': { username: 'Pat', usernameLower: 'pat', authEmail: 'p@players.letterladder.io' } } }, localStorage: { 'letterladder:accountUsername': 'Pat' } });
      // The other dialog is there before the page's start-up check, and a second one replaces it.
      await page.addInitScript(([f, c]) => { if(sessionStorage.getItem('t_once')) return; sessionStorage.setItem('t_once', '1'); sessionStorage.setItem('letterladder:signupNotice', f);
        document.addEventListener('DOMContentLoaded', () => { const d = document.createElement('div'); d.className = c; d.id = 'other'; document.body.appendChild(d); }); window.__shown = 0;
        new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if(n.querySelector && n.querySelector('#signup-notice')) window.__shown++; }))).observe(document, { childList: true, subtree: true }); }, [flag, cls]);
      await page.goto(base + '/game.html'); await page.waitForFunction(() => window.LetterLadderAuth && accountScopeReady === true, null, { timeout: 15000 }); await page.waitForTimeout(500);
      assertEqual([await page.$('#signup-notice'), await page.evaluate(() => sessionStorage.getItem('letterladder:signupNotice'))], [null, flag], 'waiting');
      await page.evaluate(() => { const next = document.createElement('div'); next.className = 'confirm-overlay'; next.id = 'next'; document.getElementById('other').remove(); document.body.appendChild(next); }); await page.waitForTimeout(150);
      assertEqual(await page.$('#signup-notice'), null, 'still waiting while another dialog takes over');
      await page.evaluate(() => document.getElementById('next').remove()); await page.waitForSelector('#signup-notice'); assertEqual(await page.textContent('#signup-notice'), want, 'text');
      assertEqual(await page.evaluate(() => localStorage.getItem(timerStartKey(activeTier))), null, 'timer paused behind it');
      await page.click('#signup-notice-ok'); await page.evaluate(() => { const d = document.createElement('div'); d.className = 'confirm-overlay'; document.body.appendChild(d); setTimeout(() => d.remove(), 100); }); await page.waitForTimeout(400);
      assertEqual([await page.evaluate(() => window.__shown), await page.$('#signup-notice'), await page.evaluate(() => localStorage.getItem(timerStartKey(activeTier)) !== null)], [1, null, true], 'once; timer runs again');
      await page.reload(); await page.waitForFunction(() => window.LetterLadderAuth && accountScopeReady === true, null, { timeout: 15000 }); await page.waitForTimeout(300); assertEqual(await page.$('#signup-notice'), null, 'not after a reload'); await ctx.close();
    }
  }],
]).then(failed => process.exit(failed ? 1 : 0));
