// Past Leaderboards: every finished day keeps its winners however many entries
// there are, 14 days at a time; and entries with damaged fields (they are written
// by players' own browsers) can't break or fake either leaderboard page.
const { newPage, run, assertEqual } = require('./helpers/harness');

const TODAY = '2026-12-29', NOW = new Date(TODAY + 'T12:00:00-05:00'), LAUNCH = '2026-07-27';
const TIERS = ['easy', 'medium', 'hard'];
const DAYS = []; for(let t = Date.parse(TODAY) - 864e5; t >= Date.parse(LAUNCH); t -= 864e5) DAYS.push(new Date(t).toISOString().slice(0, 10));
const entry = (uid, date, tier, f = {}) => [`leaderboardEntries/${uid}_${date}_${tier}`, { date, tier, displayName: uid, timeMs: 60000, hintsUsed: 0, visible: true, uid, isGuest: false, createdAt: 1, ...f }];

// Every day, perTier players per puzzle, with many equal times and some hidden.
function big(perTier, days = DAYS){
  let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  return Object.fromEntries(days.flatMap(date => TIERS.flatMap(tier => Array.from({ length: perTier }, (_, i) => entry('p' + String(rnd(99999)).padStart(5, '0') + i, date, tier, { timeMs: 20000 + 1000 * rnd(6), visible: rnd(7) > 0 })))));
}
// The right answer, worked out separately: fastest three, equal times by entry id.
const winners = (docs, date) => TIERS.map(tier => Object.entries(docs).filter(([, d]) => d.date === date && d.tier === tier && d.visible)
  .sort(([a, x], [b, y]) => x.timeMs - y.timeMs || (a < b ? -1 : 1)).slice(0, 3).map(([, d]) => d.displayName)).filter(t => t.length);

async function open(browser, base, docs, { url = '/past-leaderboards.html', now = NOW, mobile = false, fake = {} } = {}){
  const { ctx, page } = await newPage(browser, { fake: { user: null, docs, ...fake }, mobile, now });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + url); await settled(page);
  return { ctx, page, errors };
}
const settled = page => page.waitForFunction(() => !document.querySelector('#show-older-btn:disabled') && !/^\s*Loading/.test((document.querySelector('#past-leaderboards-list, #leaderboard-content') || {}).innerText), null, { timeout: 15000 });
const older = async page => { await page.click('#show-older-btn'); await settled(page); };
const board = page => page.$$eval('.day-card', cs => cs.map(c => [c.id.replace('day-', ''), [...c.querySelectorAll('.tier-row')].map(t => [...t.querySelectorAll('.score-name')].map(e => e.textContent))]));
const rows = page => page.$$eval('.score-row', rs => rs.map(r => [...r.children].map(c => c.textContent.trim())));

module.exports = run('Past leaderboards, all days', [
  ['1,001, 1,395 and 4,185 entries: every day\'s winners, in order, no gaps or repeats, to the first day', async ({ browser, base }) => {
    const first = Object.fromEntries([...Object.entries(big(3)).slice(0, 1000), entry('decemberwinner', '2026-12-01', 'hard', { timeMs: 1 })]);
    for(const docs of [first, big(3), big(9)]){
      const { ctx, page, errors } = await open(browser, base, docs);
      const seen = [];
      for(let pageNo = 1; ; pageNo++){
        const now = await board(page), want = DAYS.slice(0, 14 * pageNo).map(d => [d, winners(docs, d)]).filter(([, w]) => w.length);
        assertEqual(now, want, `${Object.keys(docs).length} entries, after ${pageNo} page(s)`); seen.push(now.length);
        if(!(await page.isVisible('#show-older-btn'))) break;
        await older(page);
      }
      assertEqual([(await page.isVisible('#show-older-btn')), new Set((await board(page)).map(d => d[0])).size, errors], [false, DAYS.filter(d => winners(docs, d).length).length, []], 'reached the end, every day once, errors');
      await ctx.close();
    }
  }],
  ['reads stay small: at most three entries for each of the 42 puzzles on a page', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, big(9));
    assertEqual(await page.evaluate(() => __FAKE_FB_READS.filter(r => r === 'query:leaderboardEntries').length), 42, 'queries'); await ctx.close();
  }],
  ['years of days on a slow connection: a link to the first day gets there, a few days at a time, with nothing missing', async ({ browser, base }) => {
    const NOW2 = new Date('2028-07-27T12:00:00-04:00'), all = []; for(let t = Date.parse('2028-07-26'); t >= Date.parse(LAUNCH); t -= 864e5) all.push(new Date(t).toISOString().slice(0, 10));
    const docs = big(2, all), { ctx, page } = await newPage(browser, { fake: { user: null, docs, readDelayMs: 150 }, now: NOW2 });
    await page.addInitScript(() => { window.__most = 0; window.__burst = 0; let last = 0; Object.defineProperty(window, '__FAKE_FB_READS', { configurable: true, set(v){ this.__r = v; v.push = function(x){ // reads asked for within one wait
      const now = performance.now(); if(now - last > 60) window.__burst = 0; last = now; window.__burst++; window.__most = Math.max(window.__most, window.__burst); return Array.prototype.push.call(this, x); }; }, get(){ return this.__r; } }); });
    await page.goto(base + '/past-leaderboards.html#day-' + LAUNCH); await page.waitForFunction(() => document.querySelector('#older-message') && !document.querySelector('#show-older-btn:disabled') && document.querySelector('.day-card'), null, { timeout: 60000 });
    assertEqual((await board(page)), all.map(d => [d, winners(docs, d)]).filter(([, w]) => w.length), 'all ' + all.length + ' days');
    const most = await page.evaluate(() => window.__most); assertEqual(most > 0 && most <= 84, true, `never more than 28 days asked for at once (${most} reads)`);
    await ctx.close();
  }],
  ['equal times: same order here as on that day\'s own Leaderboard page', async ({ browser, base }) => {
    const docs = Object.fromEntries(['zed', 'ann', 'moe', 'bob', 'eve'].map(u => entry(u, '2026-12-28', 'easy', { timeMs: 30000 })));
    const a = await open(browser, base, docs), b = await open(browser, base, docs, { url: '/leaderboard.html', now: new Date('2026-12-28T12:00:00-05:00') });
    assertEqual([(await rows(a.page)).map(r => r[1]), (await rows(b.page)).map(r => r[1])], [['ann', 'bob', 'eve'], ['ann', 'bob', 'eve']], 'order');
    await a.ctx.close(); await b.ctx.close();
  }],
  ['days nobody finished: skipped, and it carries on to the next day that has a winner', async ({ browser, base }) => {
    const docs = Object.fromEntries([entry('early', '2026-08-01', 'medium'), entry('late', '2026-11-20', 'hard')]);
    const { ctx, page } = await open(browser, base, docs);
    assertEqual([await board(page), await page.isVisible('#show-older-btn')], [[['2026-11-20', [['late']]]], true], 'first');
    await older(page);
    assertEqual([await board(page), await page.isVisible('#show-older-btn')], [[['2026-11-20', [['late']]], ['2026-08-01', [['early']]]], true], 'then the next'); await older(page);
    assertEqual([(await board(page)).length, await page.isVisible('#show-older-btn'), await page.innerText('#older-message')], [2, false, "That's every past leaderboard."], 'and says when there is nothing older'); await ctx.close();
    const none = await open(browser, base, {});
    assertEqual([await none.page.innerText('#past-leaderboards-list'), await none.page.isVisible('#show-older-btn')], ["No past leaderboards yet - check back after today's scores come in!", false], 'nothing at all'); await none.ctx.close();
  }],
  ['yesterday is the newest day everywhere, by US Eastern time', async ({ browser, base }) => {
    const docs = Object.fromEntries(['2026-12-29', '2026-12-28', '2026-12-27'].map(d => entry('x', d, 'easy')));
    for(const [now, want] of [['2026-12-30T03:00:00Z', ['2026-12-28', '2026-12-27']], ['2026-12-30T05:00:01Z', ['2026-12-29', '2026-12-28', '2026-12-27']]]) for(const timezoneId of ['Asia/Tokyo', 'Pacific/Honolulu']){
      const { ctx, page } = await newPage(browser, { fake: { user: null, docs }, now: new Date(now) });
      const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setTimezoneOverride', { timezoneId });
      await page.goto(base + '/past-leaderboards.html'); await settled(page);
      assertEqual((await board(page)).map(d => d[0]), want, `${now} in ${timezoneId}`); await ctx.close();
    }
  }],
  ['a link to an old day opens it, with every newer day above; a wrong one is ignored', async ({ browser, base }) => {
    const docs = big(2);
    for(const day of ['2026-12-28', '2026-12-14', '2026-09-03', LAUNCH]){
      const { ctx, page } = await open(browser, base, docs, { url: '/past-leaderboards.html#day-' + day }); await page.waitForTimeout(200);
      const r = await page.evaluate(d => { const e = document.getElementById('day-' + d).getBoundingClientRect(); return e.top < innerHeight && e.bottom > 0; }, day);
      assertEqual([r, (await board(page)).map(d => d[0])], [true, DAYS.slice(0, Math.max(14, DAYS.indexOf(day) + 1))], day); await ctx.close();
    }
    for(const h of ['#day-2025-01-01', '#day-' + TODAY, '#x', '#day-%3Cimg%3E', '#%']){
      const { ctx, page, errors } = await open(browser, base, docs, { url: '/past-leaderboards.html' + h });
      assertEqual([(await board(page)).length, errors], [14, []], h); await ctx.close();
    }
  }],
  ['older days, play one, come Back (or refresh): same days, same place; the return link works too', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, big(2)); await older(page); await older(page);
    const sel = '.tier-play[href*="archive=2026-11-20&tier=medium"]';
    await page.locator(sel).scrollIntoViewIfNeeded(); const y = await page.evaluate(() => scrollY);
    await page.click(sel); await page.waitForURL(/game\.html\?archive=2026-11-20&tier=medium/); await page.goBack(); await settled(page); await page.waitForTimeout(300);
    assertEqual([(await board(page)).length, Math.abs(await page.evaluate(() => scrollY) - y) <= 2], [42, true], 'Back');
    await page.reload(); await settled(page); assertEqual((await board(page)).length, 42, 'refresh');
    await page.goto(base + '/game.html?archive=2026-09-10&tier=hard&from=leaderboard'); await page.waitForSelector('.replay-back');
    await page.evaluate(() => { location.href = document.querySelector('.replay-back').href; }); await page.waitForURL(/#day-2026-09-10$/); await settled(page); await page.waitForTimeout(200);
    assertEqual(await page.$eval('#day-2026-09-10', e => { const b = e.getBoundingClientRect(); return b.top < innerHeight && b.bottom > 0; }), true, 'return link'); await ctx.close();
  }],
  ['days that can\'t be read are never silently left out, and can be tried again', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, big(2)); await page.evaluate(() => { __FAKE_FB.failQueriesFor = '2026-12-10'; });
    await older(page);
    assertEqual([(await board(page)).length, await page.innerText('#older-message'), await page.isEnabled('#show-older-btn')], [14, "Couldn't load older days right now - try again.", true], 'failed');
    await page.evaluate(() => { delete __FAKE_FB.failQueriesFor; }); await older(page);
    assertEqual([(await board(page)).map(d => d[0]), await page.innerText('#older-message')], [DAYS.slice(0, 28), ''], 'tried again'); await ctx.close();
    const bad = await open(browser, base, big(2), { fake: { failQueriesFor: '2026-12-20' } });
    assertEqual([await bad.page.innerText('#past-leaderboards-list'), await bad.page.isVisible('#show-older-btn')], ["Couldn't load past leaderboards right now - try refreshing.", false], 'first page failed'); await bad.ctx.close();
  }],
  ['damaged entries on both pages: nothing breaks, real results keep their place', async ({ browser, base }) => {
    const HINTS = [[-1, ''], [2e9, '💡'.repeat(20)], [Number.MAX_VALUE, '💡'.repeat(20)], ['3', ''], ['x', ''], [null, ''], [undefined, ''], [1.5, ''], [true, ''], [{ a: 1 }, ''], [[3], ''], [3, '💡💡💡']];
    const NAMES = [[null, 'Guest'], [undefined, 'Guest'], ['', 'Guest'], ['  ', 'Guest'], [7, 'Guest'], [{ toString: 1 }, 'Guest'], [['a'], 'Guest'], ['n'.repeat(5000), 'n'.repeat(80)], ['😀'.repeat(100), '😀'.repeat(80)], ['<i>x</i>', '<i>x</i>'], ['constructor', 'constructor']];
    const cases = [...HINTS.map(([h, want]) => [{ hintsUsed: h }, ['1', 'bad', want, '30.0s']]), ...NAMES.map(([n, want]) => [{ displayName: n }, ['1', want, '', '30.0s']])];
    for(const [url, now] of [['/past-leaderboards.html', NOW], ['/leaderboard.html', new Date('2026-12-28T12:00:00-05:00')]]){
      const { ctx, page, errors } = await open(browser, base, {}, { url, now });
      for(const [f, want] of cases){
        const docs = Object.fromEntries([entry('bad', '2026-12-28', 'easy', { timeMs: 30000, ...f }), entry('good', '2026-12-28', 'easy', { timeMs: 31000, hintsUsed: 1 })]);
        await page.evaluate(d => { const c = JSON.parse(sessionStorage.getItem('__fake_fb')); c.docs = d; sessionStorage.setItem('__fake_fb', JSON.stringify(c)); }, docs);
        await page.reload(); await settled(page);
        assertEqual([await rows(page), errors], [[want, ['2', 'good', '💡', '31.0s']], []], `${url} ${JSON.stringify(f).slice(0, 60)}`);
      }
      // Impossible times never take a real player's place.
      const bad = [-5, 0, null, 'fast', true, 1e300, [1]].map((t, i) => entry('bad' + i, '2026-12-28', 'hard', { timeMs: t }));
      const docs = Object.fromEntries([...bad, ...['a', 'b', 'c'].map((u, i) => entry(u, '2026-12-28', 'hard', { timeMs: 40000 + i * 1000 })),
        ...['constructor', '__proto__', 'toString', 'EASY', '', 5, null].map((t, i) => entry('tier' + i, '2026-12-28', 'x' + i, { tier: t })),
        ...['junk', '2026-13-45', '2026-12-28 ', '<b>', 20261228, null, 'constructor', undefined, '9999-12-31'].map((d, i) => entry('date' + i, 'x' + i, 'easy', { date: d }))]);
      await page.evaluate(d => { const c = JSON.parse(sessionStorage.getItem('__fake_fb')); c.docs = d; sessionStorage.setItem('__fake_fb', JSON.stringify(c)); }, docs);
      await page.reload(); await settled(page);
      assertEqual([(await rows(page)).map(r => r[1]), errors], [['a', 'b', 'c'], []], `${url} times, tiers and dates`);
      await ctx.close();
    }
  }],
  ['the button: 44px tall, no sideways scroll on small phones, keyboard moves on to the new days', async ({ browser, base }) => {
    const { ctx, page } = await open(browser, base, big(2), { mobile: 'iPhone SE' });
    assertEqual(await page.evaluate(() => [document.getElementById('show-older-btn').offsetHeight >= 44, document.documentElement.scrollWidth <= innerWidth]), [true, true], 'size'); await ctx.close();
    const d = await open(browser, base, big(2)); await d.page.focus('#show-older-btn'); await d.page.keyboard.press('Enter'); await settled(d.page); await d.page.waitForTimeout(100);
    assertEqual(await d.page.evaluate(() => document.activeElement.id), 'day-' + DAYS[14], 'focus'); await d.ctx.close();
  }],
]).then(failed => process.exit(failed ? 1 : 0));
