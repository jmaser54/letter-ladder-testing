// The How to Play modal: its content, and the gate that shows it to every
// logged-out visitor before the landing page or a puzzle can be used.
// Most tests use the real clock on purpose: Playwright's fake clock also fakes
// performance entries, which the gate reads to tell a reload from a link.
const { newPage, run, assertEqual } = require('./helpers/harness');
const DAY = '2026-10-30';
const NOW = () => new Date(DAY + 'T12:00:05-04:00');
const ACCOUNT = { user: { uid: 'u1', isAnonymous: false, email: 'jefftest@letterladder.user' }, docs: { 'players/u1': { username: 'JeffTest', usernameLower: 'jefftest' } } };
const SIGNED_IN_LS = { 'letterladder:accountUsername': 'JeffTest' };
const IPHONE = 'iPhone 13';

async function visit(browser, base, path = '/index.html', opts = {}){
  const { ctx, page } = await newPage(browser, { fake: opts.fake || { user: null }, localStorage: opts.localStorage || {}, mobile: opts.mobile || false, now: opts.now, keepHowTo: true });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + path);
  return { ctx, page, errors };
}
const gated = page => page.$('[data-howto-gate]').then(Boolean);
const ready = page => page.waitForFunction(() => typeof accountScopeReady === 'undefined' || accountScopeReady === true).then(() => page.waitForTimeout(300));
// What is under a given point: anything but the modal means the page is exposed.
const exposed = page => page.evaluate(() => [[innerWidth / 2, 20], [30, 30], [innerWidth / 2, innerHeight - 30]]
  .some(([x, y]) => !document.elementFromPoint(x, y)?.closest('.howto-overlay')));
const dismiss = async (page, how) => how === 'outside' ? page.mouse.click(5, 5) : page.click('.howto-close');

// Records, from the first frame, whether the page was ever usable before the
// sign-in state arrived (no cover, or content not switched off).
const WATCH = () => {
  window.__openEarly = 0;
  (function frame(){
    const wrap = document.querySelector('.wrap'), cover = document.querySelector('[data-howto-gate]');
    if(wrap && !window.__FAKE_FB_AUTH_FIRED && (!cover || !wrap.inert)) window.__openEarly++;
    requestAnimationFrame(frame);
  })();
};
const SLOW = 2500;
async function slowVisit(browser, base, path, { fake = { user: null }, localStorage = {}, delay = SLOW } = {}){
  const { ctx, page } = await newPage(browser, { fake: { ...fake, authDelayMs: delay }, localStorage, keepHowTo: true });
  await page.addInitScript(WATCH);
  await page.goto(base + path, { waitUntil: 'domcontentloaded' });
  return { ctx, page };
}
const state = page => page.evaluate(() => ({ cover: !!document.querySelector('[data-howto-gate]'), modal: !!document.querySelector('[data-howto-gate] .howto-card'),
  off: !!document.querySelector('.wrap').inert, answered: !!window.__FAKE_FB_AUTH_FIRED }));
const answered = page => page.waitForFunction(() => window.__FAKE_FB_AUTH_FIRED > 0, null, { timeout: 15000 }).then(() => page.waitForTimeout(150));
const poke = async page => { await page.mouse.click(600, 450); await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await page.keyboard.type('tan'); };
const PENDING_CASES = [
  // name, options, modal shown while waiting, modal after the answer
  ['logged out', {}, true, true],
  ['expired remembered sign-in', { localStorage: SIGNED_IN_LS }, false, true],
  ['signed in', { fake: ACCOUNT, localStorage: SIGNED_IN_LS }, false, false],
  ['signed in, saved name missing', { fake: ACCOUNT }, true, false],
];

module.exports = run('How to Play modal and logged-out onboarding', [
  ...['/index.html', '/game.html'].flatMap(path => PENDING_CASES.map(([name, opts, before, after]) =>
    [`slow sign-in, ${name}, ${path}: blocked until the answer, also after a mid-wait refresh`, async ({ browser, base }) => {
      const { ctx, page } = await slowVisit(browser, base, path, opts);
      const url = page.url();
      for(const round of ['first load', 'refresh while waiting']){
        if(round !== 'first load') await page.reload({ waitUntil: 'domcontentloaded' });
        assertEqual(await state(page), { cover: true, modal: before, off: true, answered: false }, round);
        assertEqual(await exposed(page), false, round + ': covered');
        if(!before) await poke(page); // nothing to click but the empty cover
        assertEqual([page.url(), await page.evaluate(() => [...document.querySelectorAll('input')].map(i => i.value).join(''))], [url, ''], round + ': inert');
      }
      await answered(page);
      assertEqual(await state(page), { cover: after, modal: after, off: after, answered: true }, 'decision');
      assertEqual(await page.evaluate(() => window.__openEarly), 0, 'no frame was usable before the answer');
      await ctx.close();
    }])),
  ['closing the modal before the answer: it stays until the answer, then goes', async ({ browser, base }) => {
    for(const path of ['/index.html', '/game.html']) for(const how of ['x', 'outside']){
      const { ctx, page } = await slowVisit(browser, base, path);
      await page.waitForTimeout(100); await dismiss(page, how);
      assertEqual(await state(page), { cover: true, modal: true, off: true, answered: false }, path + how + ' still up');
      await answered(page);
      assertEqual(await state(page), { cover: false, modal: false, off: false, answered: true }, path + how + ' gone');
      assertEqual(await page.evaluate(() => window.__openEarly), 0, 'never usable early');
      await ctx.close();
    }
  }],
  ['sign-in never answers: after 10s it is treated as logged out, never opened without the modal', async ({ browser, base }) => {
    for(const localStorage of [{}, SIGNED_IN_LS]){
      const { ctx, page } = await slowVisit(browser, base, '/index.html', { localStorage, delay: 120000 });
      await page.waitForTimeout(8000); assertEqual((await state(page)).off, true, 'still blocked at 8s');
      await page.waitForTimeout(3000); assertEqual((await state(page)).modal, true, 'modal by 11s');
      await dismiss(page, 'x'); assertEqual(await state(page), { cover: false, modal: false, off: false, answered: false }, 'usable');
      await ctx.close();
    }
  }],
  ['github.io "we have moved" banner: the account, "?" and timer buttons stay reachable', async ({ browser, base }) => {
    for(const width of [320, 402, 1200]){
      const { ctx, page } = await newPage(browser, { fake: { user: null }, localStorage: { 'letterladder:stats': '{"played":3}' }, mobile: width < 600 ? IPHONE : false });
      await page.setViewportSize({ width, height: 700 });
      // The banner only shows on the old github.io address: serve the site there.
      await ctx.route('https://jmaser54.github.io/**', async r => { const p = new URL(r.request().url()).pathname.replace('/letter-ladder-testing', '');
        const res = await fetch(base + p); r.fulfill({ status: res.status, contentType: res.headers.get('content-type') || undefined, body: Buffer.from(await res.arrayBuffer()) }); });
      await page.goto('https://jmaser54.github.io/letter-ladder-testing/game.html'); await page.waitForSelector('.migration-banner-persistent'); await ready(page);
      const hit = () => page.evaluate(() => ['#howto-icon-btn', '#account-icon-btn', '#timer-widget button'].map(s => { const b = document.querySelector(s).getBoundingClientRect(); return !!document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2).closest(s); }));
      assertEqual(await hit(), [true, true, true], 'reachable at ' + width);
      await page.click('#howto-icon-btn'); assertEqual(await page.$('.howto-overlay .htp-ladder').then(Boolean), true, '"?" works');
      await page.click('.howto-close'); await page.click('.migration-dismiss'); await page.waitForTimeout(200);
      assertEqual(await page.evaluate(() => document.body.style.paddingTop), '', 'space returned'); await ctx.close();
    }
  }],
  ['content: exact sentence, AT→CAT→CART→CRATE bottom-up, arrows up, schedule and rules link; nothing else', async ({ browser, base }) => {
    const { ctx, page } = await visit(browser, base);
    const c = await page.evaluate(() => {
      const card = document.querySelector('.howto-card'), top = e => e.getBoundingClientRect().top, rungs = [...card.querySelectorAll('.htp-rung')];
      const a = card.querySelector('.htp-rules, .htp-foot a');
      return { text: card.querySelector('.htp-text').textContent, upward: [...rungs].sort((x, y) => top(y) - top(x)).map(r => r.textContent),
        arrows: card.querySelectorAll('.htp-arrow').length, all: card.innerText.replace(/\s+/g, ' ').trim(), link: [a.textContent, a.getAttribute('href')],
        logo: [card.querySelector('.htp-logo').getAttribute('src'), card.querySelector('.htp-logo').naturalWidth] };
    });
    assertEqual(c.text, 'Add exactly one letter to the word below, then rearrange the letters to make a new word.', 'sentence');
    assertEqual([c.upward, c.arrows, c.logo], [['AT', 'CAT', 'CART', 'CRATE'], 3, ['logo-transparent.png', 700]], 'ladder, arrows, logo');
    assertEqual(c.all, '× Letter Ladder How to Play Add exactly one letter to the word below, then rearrange the letters to make a new word. AT CAT CART CRATE New puzzles drop daily at 12am EST. Read the full rules', 'all visible text');
    assertEqual(c.link, ['Read the full rules', 'how-to-play.html'], 'link');
    await page.click('text=Read the full rules'); await page.waitForURL('**/how-to-play.html'); await ctx.close();
  }],
  ...[['desktop', false, [1200, 900]], ['iPhone 17 Pro', IPHONE, [402, 714]], ['360px', IPHONE, [360, 640]], ['320px', IPHONE, [320, 568]]].map(([name, mobile, [width, height]]) =>
    [`layout ${name}: side by side, fits on screen, nothing overflows`, async ({ browser, base }) => {
      for(const path of ['/index.html', '/game.html']){
      const { ctx, page } = await visit(browser, base, path, { mobile });
      await page.setViewportSize({ width, height }); await page.evaluate(w => window.__w = w, width); await page.waitForTimeout(200);
      const r = await page.evaluate(() => { const b = s => document.querySelector(s).getBoundingClientRect(), card = document.querySelector('.howto-card');
        return { side: b('.htp-ladder').left > b('.htp-text').right, fits: b('.howto-card').bottom <= innerHeight && b('.howto-card').top >= 0 && card.scrollHeight <= card.clientHeight,
          wide: card.scrollWidth <= card.clientWidth, onScreen: b('.howto-card').left >= 0 && b('.howto-card').right <= window.__w && innerWidth <= window.__w, close: b('.howto-close').right <= b('.howto-card').right && b('.howto-close').left > b('.htp-wordmark').right }; });
      assertEqual(r, { side: true, fits: true, wide: true, onScreen: true, close: true }, name + path); await ctx.close();
      }
    }]),
  ...['/index.html', '/game.html', '/game.html?play=today', '/game.html?archive=2026-10-28'].flatMap(path => ['x', 'outside'].map(how =>
    [`logged out, ${path}: gated before anything is usable; dismiss (${how}); refresh and revisit gate again`, async ({ browser, base }) => {
      const { ctx, page, errors } = await visit(browser, base, path); await ready(page);
      assertEqual([await gated(page), await exposed(page)], [true, false], 'covered');
      await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.type('tan');
      assertEqual(await page.evaluate(() => [[...document.querySelectorAll('input')].map(i => i.value).join(''), !!document.activeElement.closest('.wrap')]), ['', false], 'keyboard cannot reach the page');
      await dismiss(page, how);
      assertEqual([await gated(page), await page.evaluate(() => document.querySelectorAll('[inert]').length)], [false, 0], 'open for use');
      await page.reload(); await ready(page); assertEqual(await gated(page), true, 'after refresh');
      await dismiss(page, how); await page.goto(base + path); await ready(page); assertEqual(await gated(page), true, 'typed address / revisit');
      assertEqual(errors, [], 'no page errors'); await ctx.close();
    }])),
  ['the gate is already there while the page is still being built (no flash, no sign-in wait)', async ({ browser, base }) => {
    for(const path of ['/index.html', '/game.html']){
      const { ctx, page } = await newPage(browser, { fake: { user: null, authDelayMs: 4000 }, now: NOW(), keepHowTo: true });
      await page.addInitScript(() => { new MutationObserver((m, o) => { const main = document.querySelector('.wrap'); if(!main) return; o.disconnect(); window.__gateFirst = !!document.querySelector('[data-howto-gate]'); }).observe(document, { childList: true, subtree: true }); });
      await page.goto(base + path);
      assertEqual(await page.evaluate(() => [window.__gateFirst, !!window.__FAKE_FB_AUTH_FIRED]), [true, false], path); await ctx.close();
    }
  }],
  ['after dismissal: Play works and the same visit is not asked again, back on the landing page too', async ({ browser, base }) => {
    const { ctx, page } = await visit(browser, base);
    await dismiss(page, 'x'); await page.click('#play-btn-initial'); await page.waitForURL('**/game.html'); await ready(page);
    assertEqual(await gated(page), false, 'game');
    await page.reload(); await ready(page); assertEqual(await gated(page), true, 'refresh after arriving by Play'); await dismiss(page, 'x');
    await page.click('.footer-secondary a[href="about.html"]'); await page.click('.back'); await page.waitForURL('**/game.html'); await ready(page);
    assertEqual(await gated(page), false, 'back to game from About');
    await page.goBack(); await page.waitForTimeout(500); assertEqual(await gated(page), false, 'Back button');
    const stored = await page.evaluate(() => Object.keys(localStorage).filter(k => /howtoplay/i.test(k) && k !== 'letterladder:howToPlaySeen'));
    assertEqual(stored, [], 'nothing permanent stored'); await ctx.close();
  }],
  ['visitors who dismissed it before (old flag), a new tab, the share link and a new day are all gated', async ({ browser, base }) => {
    const { ctx, page } = await visit(browser, base, '/index.html', { localStorage: { 'letterladder:howToPlaySeen': '1' } });
    assertEqual(await gated(page), true, 'old flag ignored'); await dismiss(page, 'x');
    const tab = await ctx.newPage(); await tab.goto(base + '/game.html'); assertEqual(await gated(tab), true, 'new tab');
    await page.evaluate(() => { location.href = 's/index.html'; }); await page.waitForURL('**utm_source=share**'); assertEqual(await gated(page), true, 'share link');
    await dismiss(page, 'x');
    await page.evaluate(() => sessionStorage.setItem('letterladder:howToPlayThisVisit', '2026-10-29'));
    await page.click('#play-btn-initial'); await page.waitForURL('**/game.html'); assertEqual(await gated(page), true, 'dismissal from an earlier day');
    await ctx.close();
  }],
  ['logged out and timed: the clock does not start until the gate is dismissed', async ({ browser, base }) => {
    const { ctx, page } = await visit(browser, base, '/game.html', { now: NOW() }); await ready(page); await page.waitForTimeout(1500);
    const started = () => page.evaluate(() => Object.keys(localStorage).filter(k => /timer(Start|Accumulated)/i.test(k)).length);
    assertEqual(await started(), 0, 'waiting'); await dismiss(page, 'x'); await page.waitForTimeout(200);
    assertEqual(await started() > 0, true, 'running'); await ctx.close();
  }],
  ['the "?" button opens the same modal on both pages; × and outside close it; no inert page', async ({ browser, base }) => {
    for(const [path, button, mobile] of [['/index.html', '#howto-btn', false], ['/index.html', '#howto-btn', IPHONE], ['/game.html', '#howto-icon-btn', false], ['/game.html', '#howto-icon-btn', IPHONE]]){
      const { ctx, page } = await visit(browser, base, path, { mobile }); await ready(page); await dismiss(page, 'x');
      for(const how of ['x', 'outside']){
        mobile ? await page.tap(button) : await page.click(button);
        assertEqual(await page.evaluate(() => [document.querySelectorAll('.howto-overlay .htp-rung').length, document.querySelectorAll('[inert], [data-howto-gate]').length]), [4, 0], path + ' same modal');
        await page.waitForTimeout(50); await dismiss(page, how);
        assertEqual(await page.$('.howto-overlay').then(Boolean), false, how);
      }
      await ctx.close();
    }
  }],
  ...['/index.html', '/game.html'].map(path => [`logged in, ${path}: never interrupted, also on refresh`, async ({ browser, base }) => {
    const { ctx, page } = await newPage(browser, { fake: ACCOUNT, localStorage: SIGNED_IN_LS, now: NOW(), keepHowTo: true });
    await page.addInitScript(() => { new MutationObserver(() => { if(document.querySelector('.howto-card')) sessionStorage.setItem('__sawGate', '1'); }).observe(document, { childList: true, subtree: true }); });
    await page.goto(base + path); await ready(page); await page.reload(); await ready(page);
    assertEqual(await page.evaluate(() => [sessionStorage.getItem('__sawGate'), document.querySelectorAll('[inert]').length]), [null, 0], 'no modal'); await ctx.close();
  }]),
  ['log in (no interruption, then or on refresh), log out (gated again)', async ({ browser, base }) => {
    const fake = { user: null, accounts: [{ uid: 'u1', email: 'jefftest@letterladder.user', password: 'secret123' }], docs: ACCOUNT.docs };
    const { ctx, page } = await visit(browser, base, '/index.html', { fake });
    await dismiss(page, 'x'); await page.click('#account-icon-btn'); await page.click('#dd-login');
    await page.fill('#auth-username', 'JeffTest'); await page.fill('#auth-password', 'secret123'); await page.click('#auth-submit');
    await page.waitForSelector('#account-icon-btn.has-account'); assertEqual(await gated(page), false, 'on login');
    await page.reload(); await page.waitForSelector('#account-icon-btn.has-account'); assertEqual(await gated(page), false, 'refresh while logged in');
    await page.click('#account-icon-btn'); await Promise.all([page.waitForEvent('load'), page.click('#logout-btn')]); await page.waitForTimeout(500);
    assertEqual(await gated(page), true, 'after logout'); await ctx.close();
  }],
]).then(failed => process.exit(failed ? 1 : 0));
