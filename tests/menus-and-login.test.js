// Layering (menus over page content, dialogs over menus), the account menu's
// username line, and the login button: one press, one request, visible feedback.
const { newPage, run, assertEqual } = require('./helpers/harness');
const SCREENS = [['portrait', 402, 714, true], ['small portrait', 360, 640, true], ['landscape', 874, 330, true], ['small landscape', 667, 280, true], ['desktop', 1200, 900, false]];
const account = name => ({ fake: { user: { uid: 'u1', isAnonymous: false, email: 'a@letterladder.user' }, docs: { 'players/u1': { username: name, usernameLower: name.toLowerCase() } } }, localStorage: { 'letterladder:accountUsername': name } });
const FORM = { index: ['#auth-username', '#auth-password', '#auth-submit', '#auth-error'], game: ['#acct-username-field', '#acct-password-field', '#acct-submit-btn', '#acct-form-error'] };
const LOGIN = () => ({ user: null, readDelayMs: 600, accounts: [{ uid: 'u9', email: 'tester@letterladder.user', password: 'secret123' }], docs: { 'players/u9': { username: 'Tester', usernameLower: 'tester', authEmail: 'tester@letterladder.user' } } });

async function open(browser, base, pg, [, width, height, touch], opts = {}){
  const { ctx, page } = await newPage(browser, { fake: { user: null }, ...opts, mobile: touch ? 'iPhone 13' : false });
  await page.setViewportSize({ width, height }); await page.goto(`${base}/${pg}.html`);
  await page.waitForSelector('#account-icon-btn'); await page.waitForTimeout(600);
  return { ctx, page, press: s => touch ? page.tap(s) : page.click(s) };
}
// Every point of `sel` (scrolled to if needed) must show the menu or form it
// is part of (rounded corners show its own background), never the page.
const coveredBy = (page, sel) => page.evaluate(sel => { const out = new Set();
  for(const el of document.querySelectorAll(sel)){ el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect();
    if(r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) out.add('off screen: ' + el.textContent.trim());
    for(let x = r.left + 2; x < r.right - 1; x += 5) for(let y = r.top + 2; y < r.bottom - 1; y += 5){ const hit = document.elementFromPoint(x, y); if(!hit || !hit.closest('.account-dropdown, .leaderboard-prompt-card')) out.add(`${el.textContent.trim()} under ${hit && (hit.className || hit.tagName)}`); } }
  return [...out]; }, sel);
const openLogin = async (page, press, pg) => { await press('#account-icon-btn'); await press('.account-dropdown a:has-text("Log in")'); await page.waitForSelector(FORM[pg][2]); };
const lookups = page => page.evaluate(() => (window.__FAKE_FB_READS || []).filter(r => r === 'query:players').length);

module.exports = run('Menus, layers and the login button', [
  ...SCREENS.flatMap(screen => ['index', 'game'].map(pg => [`${pg}, ${screen[0]}: menu items and the login form are fully visible and on top`, async ({ browser, base }) => {
    for(const opts of [{}, account('JeffTest')]){
      const { ctx, page, press } = await open(browser, base, pg, screen, opts);
      await press('#account-icon-btn'); assertEqual(await coveredBy(page, '.account-dropdown a, .account-dropdown button'), [], 'menu');
      assertEqual(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways overflow');
      if(!opts.fake){
        for(const [item, id] of [['Log in', FORM[pg][2]], ['Create account', FORM[pg][2]]]){
          if(!(await page.$('.account-dropdown'))) await press('#account-icon-btn');
          await press(`.account-dropdown a:has-text("${item}")`); await page.waitForSelector(id);
          assertEqual(await coveredBy(page, '.confirm-overlay input'), [], item + ' fields'); assertEqual(await coveredBy(page, '.confirm-overlay button'), [], item + ' buttons');
          await press('.confirm-overlay .btn-ghost');
        }
      }
      await ctx.close();
    }
  }])),
  ['dialogs cover the header, its menu button and passing effects on both pages', async ({ browser, base }) => {
    for(const pg of ['index', 'game']){
      const { ctx, page, press } = await open(browser, base, pg, SCREENS[0]);
      const headerHit = () => page.evaluate(() => { const r = document.querySelector('#account-icon-btn').getBoundingClientRect(); return !!document.elementFromPoint(r.x + 16, r.y + 16).closest('.confirm-overlay, .howto-overlay, .sm-scrim'); });
      await press(pg === 'index' ? '#howto-btn' : '#howto-icon-btn'); assertEqual(await headerHit(), true, pg + ' How to Play'); await press('.howto-close');
      await openLogin(page, press, pg); assertEqual(await headerHit(), true, pg + ' login');
      if(pg === 'game'){
        await press('.confirm-overlay .btn-ghost');
        const z = await page.evaluate(() => { const at = c => { const e = document.createElement('div'); e.className = c; document.body.appendChild(e); const v = +getComputedStyle(e).zIndex; e.remove(); return v; };
          return { effects: Math.max(...['confetti-piece', 'ladder-climb-overlay', 'summit-banner', 'migration-banner'].map(at)), menu: at('account-widget'), dialogs: ['confirm-overlay', 'howto-overlay', 'sm-scrim'].map(at), toast: at('sm-toast') }; });
        assertEqual([z.effects < z.menu, z.dialogs.every(d => d > z.menu && d < z.toast)], [true, true], 'effects < menu < dialogs < toast');
      }
      await ctx.close();
    }
  }],
  ...['index', 'game'].map(pg => [`${pg}: usernames stay on one line; a very wide one is shortened; other items unaffected`, async ({ browser, base }) => {
    for(const screen of SCREENS) for(const [name, cut] of [['Al', false], ['abcdefghijklmnopqrst', false], ['WWWWWWWWWWWWWWWWWWWW', true]]){
      const { ctx, page, press } = await open(browser, base, pg, screen, account(name)); await press('#account-icon-btn');
      const r = await page.evaluate(() => { const e = document.querySelector('.account-dropdown-username'), g = document.createRange(), s = getComputedStyle(e), d = document.querySelector('.account-dropdown').getBoundingClientRect(); g.selectNodeContents(e);
        return { lines: new Set([...g.getClientRects()].map(c => Math.round(c.top))).size, cut: e.scrollWidth > e.clientWidth, font: s.fontSize, onScreen: d.left >= 0 && d.right <= innerWidth, items: document.querySelectorAll('.account-dropdown a, .account-dropdown button').length }; });
      assertEqual(r, { lines: 1, cut, font: '15.2px', onScreen: true, items: 5 }, `${screen[0]} ${name}`); await ctx.close();
    }
  }]),
  ...['index', 'game'].flatMap(pg => [SCREENS[0], SCREENS[4]].map(screen => [`${pg}, ${screen[0]}: wrong password shows progress at once, then one error from one press; extra presses send nothing`, async ({ browser, base }) => {
    const { ctx, page, press } = await open(browser, base, pg, screen, { fake: LOGIN() }); const [u, p, b, e] = FORM[pg];
    await openLogin(page, press, pg); await page.fill(u, 'Tester'); await page.fill(p, 'wrong-one'); const before = await lookups(page);
    await press(b);
    assertEqual(await page.$eval(b, x => [x.disabled, x.textContent, x.getAttribute('aria-busy')]), [true, 'Logging in…', 'true'], 'working');
    for(let i = 0; i < 3; i++) await page.evaluate(s => { const x = document.querySelector(s); x.click(); x.dispatchEvent(new Event('touchend', { cancelable: true })); }, b);
    await page.waitForFunction(s => /incorrect/i.test(document.querySelector(s).textContent), e, { timeout: 5000 }); await page.waitForTimeout(900);
    assertEqual([await lookups(page) - before, await page.$eval(b, x => [x.disabled, x.textContent])], [1, [false, 'Log in']], 'one request, ready again');
    await page.fill(p, 'secret123'); await press(b); await page.waitForSelector('#account-icon-btn.has-account', { timeout: 8000 });
    await page.waitForSelector(b, { state: 'detached', timeout: 8000 }); // logged in with one press (the game page reloads)
    await ctx.close();
  }])),
  ...['index', 'game'].map(pg => [`${pg}: after a tapped attempt fails, the first press of Go/Enter works, and repeats send nothing`, async ({ browser, base }) => {
    const { ctx, page, press } = await open(browser, base, pg, SCREENS[0], { fake: LOGIN() }); const [u, p, b, e] = FORM[pg];
    const failed = () => page.waitForFunction(([s, b]) => /incorrect/i.test(document.querySelector(s).textContent) && !document.querySelector(b).disabled, [e, b], { timeout: 5000 });
    await openLogin(page, press, pg); await page.fill(u, 'Tester'); await page.fill(p, 'wrong-one'); await press(b); await failed();
    const before = await lookups(page); await page.press(p, 'Enter');
    assertEqual(await page.$eval(b, x => [x.disabled, x.textContent]), [true, 'Logging in…'], 'Enter submits at once');
    await page.press(p, 'Enter'); await page.press(u, 'Enter'); await failed(); await page.waitForTimeout(700);
    assertEqual(await lookups(page) - before, 1, 'requests');
    await page.fill(p, 'secret123'); await page.press(p, 'Enter'); await page.waitForSelector('#account-icon-btn.has-account', { timeout: 8000 }); await ctx.close();
  }]),
]).then(failed => process.exit(failed ? 1 : 0));
