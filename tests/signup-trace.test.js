// TEMPORARY - goes when signup-trace.js goes. The trace is off unless asked for,
// records each registration step in order on both pages, and holds nothing private.
const { newPage, run, assertEqual } = require('./helpers/harness');
const PW = 'made-up-pass-1', EMAIL = 'New.Player@Example.com';
const FORM = { index: ['#auth-username', '#auth-password', '#auth-email', '#auth-submit', '#auth-error'], game: ['#acct-username-field', '#acct-password-field', '#acct-email-field', '#acct-submit-btn', '#acct-form-error'] };
async function signUp(browser, base, pg, { email = '', username = 'NewOne', fake = {}, mobile = false, trace = true } = {}){
  const { ctx, page } = await newPage(browser, { mobile, fake: { user: null, accounts: [], docs: {}, ...fake } });
  await page.goto(`${base}/${pg}.html${trace ? '?trace=1' : ''}`); await page.waitForSelector('#account-icon-btn');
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
const lines = async page => { await page.click('#signup-trace button'); return (await page.inputValue('#signup-trace textarea')).split('\n').slice(3).map(l => l.replace(/^\+[\d.]+s  /, '')); };
const HEAD = p => [`${p}  registration started (email field filled in: yes)`, ...['account creation', 'player record', 'pending email save'].flatMap(x => [`${p}  ${x}: started`, `${p}  ${x}: SUCCEEDED`]), `${p}  confirmation request to Firebase: started`];
module.exports = run('Sign-up trace (temporary)', [
  ['every step is recorded in order, accepted and refused, through the game page reload', async ({ browser, base }) => {
    for(const [pg, p] of [['index', 'home page'], ['game', 'game page']]) for(const err of [null, 'auth/too-many-requests']){
      const { ctx, page } = await signUp(browser, base, pg, { email: EMAIL, fake: { verifyError: err } }), got = await lines(page), d = err ? 'could not send' : 'success';
      const want = [...HEAD(p), `${p}  confirmation request to Firebase: ${err ? 'FAILED ' + err : 'SUCCEEDED'}`, ...(err ? [`${p}  pending email clear: started`, `${p}  pending email clear: SUCCEEDED`] : []),
        ...(pg === 'game' ? [`${p}  reloading the page (dialog due after reload)`, `${p}  page left or reloaded`, `${p}  page loaded`] : []), `${p}  dialog shown: ${d}`];
      assertEqual(got, want, pg + ' ' + err);
      const all = await page.evaluate(() => sessionStorage.getItem('letterladder:trace')); assertEqual(/newone|example|made-up|@/i.test(all), false, 'nothing private'); await ctx.close();
    }
  }],
  ['off unless asked for', async ({ browser, base }) => {
    for(const pg of ['index', 'game']){ const { ctx, page, s } = await signUp(browser, base, pg, { email: EMAIL, trace: false }); assertEqual([s.name, await page.$('#signup-trace'), await page.evaluate(() => sessionStorage.getItem('letterladder:trace'))], ['NewOne', null, null], pg); await ctx.close(); }
  }],
  ['no email typed: the trace says so, and that no dialog was due', async ({ browser, base }) => {
    for(const pg of ['index', 'game']){ const { ctx, page } = await signUp(browser, base, pg), got = (await lines(page)).join('\n'); assertEqual([/filled in: NO/.test(got), /no email was given/.test(got), /confirmation request/.test(got)], [true, true, false], pg); await ctx.close(); }
  }],
]).then(failed => process.exit(failed ? 1 : 0));
