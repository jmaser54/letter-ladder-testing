// A guest who signs in keeps today's daily game: once, never over anything the
// account already has, and never from a past puzzle. Real pages, fake Firebase.
const { newPage, run, assertEqual } = require('./helpers/harness');
const T = '2026-12-29', OLD = '2026-12-21', NOW = new Date(T + 'T12:00:00-05:00'), PW = 'made-up-pass-1';
const WORDS = { easy: ['her', 'hers'], medium: ['flaw'], old: ['ewe', 'weed'] };
const DONE = '{"3":"her","4":"hers"}';
const st = (n, s, d) => ({ played: n, solved: n, currentStreak: s, maxStreak: 9, lastSolvedDate: d });
const STATS = { easy: st(50, 5, '2026-12-28'), medium: st(40, 4, '2026-12-28'), hard: st(30, 3, '2026-12-28'), total: st(120, 3, '2026-12-28') };
const fake = (docs = {}, extra = {}) => ({ user: null, accounts: [{ uid: 'pat', email: 'pat@players.letterladder.io', password: PW }],
  docs: { 'players/pat': { username: 'Pat', usernameLower: 'pat', createdAt: 1, authEmail: 'pat@players.letterladder.io' }, 'playerStats/pat': STATS, ...docs }, ...extra });
const progress = keys => ({ 'dailyProgress/pat_2026-12-29': { snapshot: Object.fromEntries(Object.entries(keys).map(([k, v]) => [`letterladder:Pat:${T}:${k}`, v])), lastModifiedAt: 5 } });
const entry = (id, uid, ms) => ({ [`leaderboardEntries/${id}`]: { date: T, tier: 'easy', displayName: 'Pat', timeMs: ms, hintsUsed: 0, visible: true, uid, isGuest: false, createdAt: 1 } });

const ready = async p => { await p.waitForFunction(() => typeof accountScopeReady !== 'undefined' && accountScopeReady && typeof WORD_SET !== 'undefined', null, { timeout: 20000 }); await p.waitForTimeout(350); };
const open = async (p, url) => { await p.goto(url); await ready(p); };
async function play(p, words, tier){
  if(tier) await p.evaluate(t => { if(t !== activeTier) switchToTier(t); }, tier);
  for(const w of words){
    await p.evaluate(L => { activeLength = L; render(true); }, w.length); await p.waitForTimeout(120);
    await p.click('#rung-input-' + w.length); await p.keyboard.type(w, { delay: 15 }); await p.waitForTimeout(500);
  }
}
// Signs in through the visible menu of the page on screen.
async function signIn(p, mode = 'login', name = 'Pat', pw = PW){
  const game = /game\.html/.test(p.url()), f = game ? 'acct' : 'auth';
  await p.keyboard.press('Escape'); await p.click('#account-icon-btn');
  await p.click(`.account-dropdown a:has-text("${mode === 'login' ? 'Log in' : 'Create account'}")`);
  await p.fill(game ? '#acct-username-field' : '#auth-username', name); await p.fill(game ? '#acct-password-field' : '#auth-password', pw);
  const submit = game ? '#acct-submit-btn' : '#auth-submit';
  if(!game){ await p.click(submit); await p.waitForFunction(() => localStorage.getItem('letterladder:accountUsername') && !document.querySelector('.confirm-overlay')); await p.waitForTimeout(400); return; }
  await Promise.all([p.waitForNavigation({ timeout: 20000 }), p.click(submit)]); await ready(p); await p.waitForTimeout(900);
}
const state = (p, name = 'Pat', day = T) => p.evaluate(([name, day]) => {
  const docs = JSON.parse(sessionStorage.getItem('__fake_fb')).docs, uid = Object.keys(docs).find(k => k.startsWith('players/') && docs[k].username === name).slice(8);
  const s = docs['playerStats/' + uid] || {}, dp = docs[`dailyProgress/${uid}_${day}`];
  const own = c => Object.keys(docs).filter(k => k.startsWith(`${c}/${uid}_`)).map(k => k.slice(c.length + uid.length + 2)).sort();
  return { words: ['easy', 'medium', 'hard'].map(t => localStorage[`letterladder:${name}:${day}:${t}`] || null),
    cloudWords: dp ? ['easy', 'medium', 'hard'].map(t => dp.snapshot[`letterladder:${name}:${day}:${t}`] || null) : null,
    stats: ['easy', 'medium', 'total'].map(t => s[t] ? [s[t].played, s[t].solved, s[t].currentStreak, s[t].lastSolvedDate].join(' ') : null),
    scores: own('scores'), board: own('leaderboardEntries'), pending: localStorage.getItem('letterladder:pendingGuestBackfill'),
    listed: Object.values(docs).filter(d => d.timeMs && d.visible && d.date === day).map(d => `${d.displayName} ${d.tier}`).sort() };
}, [name, day]);
const KEPT = ['50 50 5 2026-12-28', '40 40 4 2026-12-28', '120 120 3 2026-12-28'];
const WON = ['51 51 6 2026-12-29', '40 40 4 2026-12-28', '121 121 3 2026-12-28'];
const mk = (browser, o = {}) => newPage(browser, { now: NOW, ...o, fake: o.fake || fake() });
const guestTime = p => p.evaluate(T => localStorage[`letterladder:guest:${T}:easy:timerElapsedMs`], T);
const boardTime = (p, id) => p.evaluate(id => JSON.parse(sessionStorage.getItem('__fake_fb')).docs['leaderboardEntries/' + id].timeMs, id);

// Every leaderboard entry in full, and how many this page load has written.
const entries = p => p.evaluate(() => Object.fromEntries(Object.entries((JSON.parse(sessionStorage.getItem('__fake_fb') || '{}')).docs || {}).filter(([k]) => k.startsWith('leaderboardEntries/')).map(([k, v]) => [k.slice(19), v]).sort()));
const boardWrites = p => p.evaluate(() => (window.__FAKE_FB_WRITES || []).filter(w => w.path.startsWith('leaderboardEntries/')).length);
// Guest anon1 has solved Easy in 4 s; the account has its own Easy entry. Around
// them, entries that share the day, puzzle or time but aren't this guest's.
async function conflict(browser, base, docs = {}, extra = {}, ls = {}){
  const e = (id, o) => ({ [`leaderboardEntries/${id}`]: { date: T, tier: 'easy', displayName: 'Guest', timeMs: 4000, hintsUsed: 0, visible: true, uid: 'anon1', isGuest: true, createdAt: 1, ...o } });
  const g = `letterladder:guest:${T}:easy`, clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  const all = { ...e(`anon1_${T}_easy`), ...e('anon1_2026-12-28_easy', { date: '2026-12-28' }), ...e(`anon1_${T}_medium`, { tier: 'medium' }), ...e(`zed_${T}_easy`, { uid: 'zed' }), ...entry(`pat_${T}_easy`, 'pat', 20000), ...docs };
  const r = await mk(browser, { fake: { ...fake(clean(all)), user: { uid: 'anon1', isAnonymous: true }, ...extra }, localStorage: clean({ [g]: DONE, [g + ':solvedCounted']: '1', [g + ':timerElapsedMs']: '4000', ...ls }) });
  await r.page.goto(base + '/how-to-play.html'); return r;
}

const cases = [
  ...['game', 'home'].flatMap(from => ['login', 'create'].map(mode => [`${mode} on the ${from} page: a finished Easy and a started Medium move over, counted once`, async ({ browser, base }) => {
    const { ctx, page: p } = await mk(browser); await open(p, base + '/game.html');
    await play(p, WORDS.easy); await play(p, WORDS.medium, 'medium');
    const ms = await guestTime(p), name = mode === 'login' ? 'Pat' : 'Newbie';
    if(from === 'home'){ await p.goto(base + '/index.html'); await p.waitForTimeout(500); }
    await signIn(p, mode, name);
    if(from === 'home') await open(p, base + '/game.html?play=today');
    await p.waitForTimeout(700); await open(p, base + '/game.html?play=today'); await p.waitForTimeout(2300);  // and again: nothing doubles
    const s = await state(p, name);
    assertEqual([s.words, s.cloudWords], [[DONE, '{"4":"flaw"}', null], [DONE, '{"4":"flaw"}', null]], 'words here and in the cloud');
    assertEqual(s.stats, mode === 'login' ? WON : [`1 1 1 ${T}`, '0 0 0 ', '1 1 0 '], 'stats and streak');
    assertEqual([s.scores, s.board, s.pending], [[`${T}_easy`], [`${T}_easy`], null], 'one result, nothing left pending');
    assertEqual(s.listed, [`${name} easy`], 'listed once on the leaderboard, as the player');
    const uid = await p.evaluate(() => window.LetterLadderAuth.getCurrentUser().uid);
    assertEqual(await boardTime(p, `${uid}_${T}_easy`), Number(ms), 'the time that was played');
    assertEqual(await p.evaluate(() => [isTierComplete('easy'), wasSolvedToday('easy'), !!document.querySelector('.sm-scrim')]), [true, true, false], 'shows as solved, no second celebration');
    await ctx.close();
  }])),
  ['all three finished: the all-puzzles streak moves up once', async ({ browser, base }) => {
    const { ctx, page: p } = await mk(browser); await open(p, base + '/game.html');
    for(const t of ['easy', 'medium', 'hard']) await play(p, await p.evaluate(t => HINTS_SCHEDULE[dateKey][t].solution.slice(1, -1), t), t);
    await p.evaluate(() => document.querySelector('.sm-scrim')?.remove());
    await p.goto(base + '/index.html'); await p.waitForTimeout(400); await signIn(p); await open(p, base + '/game.html?play=today'); await p.waitForTimeout(800);
    const s = await state(p); assertEqual([s.stats[2], s.board.length], [`123 123 4 ${T}`, 3], 'total stats, entries'); assertEqual(s.listed, ['Pat easy', 'Pat hard', 'Pat medium'], 'listed once each'); await ctx.close();
  }],
  ['an account game in progress is kept, on a new device too', async ({ browser, base }) => {
    for(const from of ['game', 'home']){
      const mine = { easy: '{"3":"she"}', 'easy:playedCounted': '1', 'easy:startedCounted': '1', 'easy:timerAccumulatedMs': '60000' };
      const { ctx, page: p } = await mk(browser, { fake: fake(progress(mine), { readDelayMs: 150 }) }); await open(p, base + '/game.html');
      await play(p, WORDS.easy); if(from === 'home'){ await p.goto(base + '/index.html'); await p.waitForTimeout(700); }
      await signIn(p); if(from === 'home') await open(p, base + '/game.html?play=today'); await p.waitForTimeout(2600);
      const s = await state(p);
      assertEqual([s.words[0], s.cloudWords[0], s.stats, s.scores, s.board, s.pending, s.listed], ['{"3":"she"}', '{"3":"she"}', KEPT, [], [], null, ['Guest easy']], from); // not moved: stays the guest's await ctx.close();
    }
  }],
  ['leaving before the account has loaded never uploads a blank game over the saved one', async ({ browser, base }) => {
    const { ctx, page: p } = await mk(browser, { localStorage: { 'letterladder:accountUsername': 'Pat' }, fake: { ...fake(progress({ easy: '{"3":"she"}', 'easy:startedCounted': '1' }), { readDelayMs: 1500 }), user: { uid: 'pat', email: 'pat@players.letterladder.io', isAnonymous: false } } });
    await p.goto(base + '/game.html'); await p.waitForFunction(() => window.LetterLadderAuth && window.LetterLadderAuth.getCurrentUser()); await p.waitForTimeout(300); await p.goto(base + '/how-to-play.html');
    assertEqual((await state(p)).cloudWords[0], '{"3":"she"}', 'cloud copy'); await ctx.close();
  }],
  ['a finished account result is kept: progress, result list or stats each prove it', async ({ browser, base }) => {
    const solved = { easy: '{"3":"she","4":"hers"}', 'easy:solvedCounted': '1', 'easy:playedCounted': '1', 'easy:timerElapsedMs': '20000' };
    const after = { ...STATS, easy: st(51, 6, T), total: st(121, 3, '2026-12-28') };
    for(const [what, docs] of [['progress', { ...progress(solved), ...entry(`pat_${T}_easy`, 'pat', 20000), 'playerStats/pat': after }], ['result list only', entry(`pat_${T}_easy`, 'pat', 20000)], ['stats only', { 'playerStats/pat': after }]]){
      const { ctx, page: p } = await mk(browser, { fake: fake(docs) }); await open(p, base + '/game.html'); await play(p, WORDS.easy);
      await signIn(p); await p.waitForTimeout(500); const s = await state(p);
      assertEqual([s.words[0], s.stats[0], s.scores], [what === 'progress' ? solved.easy : null, docs['playerStats/pat'] ? `51 51 6 ${T}` : KEPT[0], []], what);
      if(what !== 'stats only') assertEqual(await boardTime(p, `pat_${T}_easy`), 20000, what + ': time');
      await ctx.close();
    }
  }],
  ['a tier the account has is kept while another one moves over', async ({ browser, base }) => {
    const { ctx, page: p } = await mk(browser, { fake: fake(progress({ medium: '{"4":"wolf"}', 'medium:startedCounted': '1' })) });
    await open(p, base + '/game.html'); await play(p, WORDS.easy); await play(p, WORDS.medium, 'medium'); await signIn(p); await p.waitForTimeout(2400);
    const s = await state(p); assertEqual([s.words, s.cloudWords, s.stats], [[DONE, '{"4":"wolf"}', null], [DONE, '{"4":"wolf"}', null], WON], 'per puzzle'); await ctx.close();
  }],
  ['account not loaded is never taken for empty: it waits, keeps the guest game, and finishes later', async ({ browser, base }) => {
    const existing = progress({ easy: '{"3":"she"}', 'easy:startedCounted': '1' });
    for(const [path, docs, want] of [['dailyProgress/pat_' + T, existing, '{"3":"she"}'], ['playerStats/pat', {}, DONE], ['dailyProgress/pat_' + T, {}, DONE]]){
      const { ctx, page: p } = await mk(browser, { fake: fake(docs) }); await open(p, base + '/game.html'); await play(p, WORDS.easy);
      await p.goto(base + '/index.html'); await p.waitForTimeout(400); await signIn(p);
      await p.evaluate(path => { const c = JSON.parse(sessionStorage.getItem('__fake_fb')); c.failReadPaths = { [path]: 9 }; sessionStorage.setItem('__fake_fb', JSON.stringify(c)); }, path);
      await open(p, base + '/leaderboard.html').catch(() => {}); await open(p, base + '/game.html?play=today'); await p.waitForTimeout(500);
      const s = await state(p); assertEqual([s.words[0], s.board, s.pending, await p.evaluate(T => localStorage[`letterladder:guest:${T}:easy`], T)], [null, [], T, DONE], `${path} unreadable: nothing moved`);
      assertEqual(s.stats, KEPT, 'stats');
      await p.evaluate(() => { const c = JSON.parse(sessionStorage.getItem('__fake_fb')); delete c.failReadPaths; sessionStorage.setItem('__fake_fb', JSON.stringify(c)); });
      await open(p, base + '/game.html?play=today'); await p.waitForTimeout(700); const s2 = await state(p);
      assertEqual([s2.words[0], s2.stats[0], s2.board.length, s2.pending], want === DONE ? [DONE, WON[0], 1, null] : [want, KEPT[0], 0, null], 'once readable'); await ctx.close();
    }
  }],
  ['past puzzles never move over, however they were opened and wherever the player signs in', async ({ browser, base }) => {
    for(const url of [`/game.html?archive=${OLD}`, `/game.html?archive=${OLD}&tier=easy&from=leaderboard`]) for(const [mode, from] of [['login', 'here'], ['create', 'here'], ['login', 'home']]){
      const { ctx, page: p } = await mk(browser); await open(p, base + url); await play(p, WORDS.old);
      if(from === 'home'){ await p.goto(base + '/index.html'); await p.waitForTimeout(400); }
      const name = mode === 'login' ? 'Pat' : 'Newbie'; await signIn(p, mode, name);
      if(from === 'here') assertEqual(p.url().replace(base, '').replace(/#$/, ''), url, 'still on the past puzzle');
      await open(p, base + url); await p.waitForTimeout(700); await open(p, base + '/game.html?play=today'); await p.waitForTimeout(2300);
      const s = await state(p, name), old = await state(p, name, OLD), what = [url, mode, from].join(' ');
      assertEqual([s.words, old.words, old.cloudWords, s.scores, s.board], [[null, null, null], [null, null, null], null, [], []], what);
      assertEqual(s.stats, mode === 'login' ? KEPT : [null, null, null], what + ': stats'); await ctx.close();
    }
  }],
  ['signing in during a replay moves only the separate daily game, right away', async ({ browser, base }) => {
    for(const url of [`/game.html?archive=${OLD}`, `/game.html?archive=${OLD}&tier=easy&from=leaderboard`]) for(const mode of ['login', 'create']){
      const { ctx, page: p } = await mk(browser); await open(p, base + '/game.html'); await play(p, WORDS.easy); await play(p, WORDS.medium, 'medium');
      await open(p, base + url); await play(p, WORDS.old, 'easy'); await open(p, base + '/past-puzzles.html').catch(() => {}); await open(p, base + url);
      const name = mode === 'login' ? 'Pat' : 'Newbie'; await signIn(p, mode, name); await p.waitForTimeout(500);
      const s = await state(p, name), old = await state(p, name, OLD), what = url + ' ' + mode;
      assertEqual([s.words, s.cloudWords, s.board, s.pending], [[DONE, '{"4":"flaw"}', null], [DONE, '{"4":"flaw"}', null], [`${T}_easy`], null], what);
      assertEqual([old.words, old.cloudWords, s.stats[0]], [[null, null, null], null, mode === 'login' ? WON[0] : `1 1 1 ${T}`], what + ': replay stays behind'); await ctx.close();
    }
  }],
  ['an account game in progress survives a sign-in during a replay', async ({ browser, base }) => {
    const { ctx, page: p } = await mk(browser, { fake: fake(progress({ easy: '{"3":"she"}', 'easy:startedCounted': '1' }), { readDelayMs: 100 }) });
    await open(p, base + '/game.html'); await play(p, WORDS.easy); await open(p, `${base}/game.html?archive=${OLD}`); await signIn(p); await p.waitForTimeout(500);
    const s = await state(p); assertEqual([s.words[0], s.cloudWords[0], s.stats, s.board], ['{"3":"she"}', '{"3":"she"}', KEPT, []], 'kept'); await ctx.close();
  }],
  ['repeated callbacks, an interrupted transfer and a refused entry never double anything', async ({ browser, base }) => {
    const { ctx, page: p } = await mk(browser); await open(p, base + '/game.html'); await play(p, WORDS.easy); await p.goto(base + '/index.html'); await p.waitForTimeout(400); await signIn(p);
    // The leaderboard write fails the first time round.
    await p.route('**/firebase-firestore.js', async r => { const res = await r.fetch().catch(() => null); if(res) await r.fulfill({ response: res }); else await r.fallback(); });
    await p.addInitScript(() => { const t = setInterval(() => { const A = window.LetterLadderAuth; if(!A) return; clearInterval(t); const o = A.setDoc;
      A.setDoc = (ref, ...a) => ref.path.startsWith('leaderboardEntries/pat') && !localStorage.testAllow ? Promise.reject(new Error('offline')) : o(ref, ...a); }, 1); });
    await open(p, base + '/game.html?play=today'); await p.waitForTimeout(600);
    let s = await state(p); assertEqual([s.words[0], s.stats, s.board, s.pending], [DONE, WON, [], T], 'first try: counted, entry still owed');
    await open(p, base + '/game.html?play=today'); await p.waitForTimeout(500); await p.evaluate(() => { localStorage.testAllow = 1; });
    await open(p, base + '/game.html?play=today'); await p.waitForTimeout(700);
    s = await state(p); assertEqual([s.stats, s.board, s.pending], [WON, [`${T}_easy`], null], 'later try: entry filed, stats once');
    await p.evaluate(T => { localStorage['letterladder:pendingGuestBackfill'] = T; }, T);
    await p.evaluate(async T => { await Promise.all([1, 2, 3].map(async () => { const f = await transferGuestDaily(T); if(f) await f(); })); }, T); await p.waitForTimeout(500);
    s = await state(p); assertEqual([s.stats, s.board, s.scores], [WON, [`${T}_easy`], [`${T}_easy`]], 'three at once'); await ctx.close();
  }],
  ['three transfers at the same moment count one solve', async ({ browser, base }) => {
    const { ctx, page: p } = await mk(browser, { fake: { ...fake(), user: { uid: 'pat', email: 'pat@players.letterladder.io', isAnonymous: false } }, localStorage: { 'letterladder:accountUsername': 'Pat', [`letterladder:guest:${T}:easy`]: DONE, [`letterladder:guest:${T}:easy:solvedCounted`]: '1', [`letterladder:guest:${T}:easy:timerElapsedMs`]: '4000' } });
    await open(p, base + '/game.html'); await p.evaluate(async T => { await Promise.all([1, 2, 3].map(async () => { const f = await transferGuestDaily(T); if(f) await f(); })); }, T); await p.waitForTimeout(500);
    const s = await state(p); assertEqual([s.stats, s.board], [WON, [`${T}_easy`]], 'once'); await ctx.close();
  }],
  ['a second account can\'t claim the same guest game', async ({ browser, base }) => {
    const { ctx, page: p } = await mk(browser); await open(p, base + '/game.html'); await play(p, WORDS.easy); await signIn(p);
    await p.click('#account-icon-btn'); await Promise.all([p.waitForNavigation(), p.click('#account-logout-btn')]); await p.waitForTimeout(600);
    await open(p, base + '/game.html?play=today'); await signIn(p, 'create', 'Newbie'); await p.waitForTimeout(2300);
    const s = await state(p, 'Newbie'), pat = await state(p); assertEqual([s.words[0], s.board, pat.stats, pat.board], [null, [], WON, [`${T}_easy`]], 'only the first'); await ctx.close();
  }],
  ['a revealed solution counts as the loss it is; hints used practising after a solve don\'t count', async ({ browser, base }) => {
    const g = (k, v) => [`letterladder:guest:${T}:${k}`, v];
    const { ctx, page: p } = await mk(browser, { localStorage: Object.fromEntries([g('easy', DONE), g('easy:solutionRevealedAsLoss', '1'), g('easy:lossCounted', '1'), g('easy:timerElapsedMs', '9000'),
      g('medium', '{"4":"flaw"}'), g('medium:solvedCounted', '1'), g('medium:hintsAtSolve', '1'), g('medium:hintsUsed', '4'), g('medium:timerElapsedMs', '200000')]) });
    await open(p, base + '/game.html'); await signIn(p); await p.waitForTimeout(500); const s = await state(p);
    assertEqual([s.stats, s.board], [['51 50 0 2026-12-28', `41 41 5 ${T}`, '122 121 3 2026-12-28'], [`${T}_medium`]], 'stats, entries');
    assertEqual(await p.evaluate(T => { const e = JSON.parse(sessionStorage.getItem('__fake_fb')).docs[`leaderboardEntries/pat_${T}_medium`]; return [e.timeMs, e.hintsUsed, e.date, e.uid, e.displayName, e.isGuest]; }, T), [200000, 1, T, 'pat', 'Pat', false], 'result'); await ctx.close();
  }],
  ['only the entry for the solve that moved is hidden, and a failed attempt is made up for later', async ({ browser, base }) => {
    const other = (id, o) => ({ [`leaderboardEntries/${id}`]: { date: T, tier: 'easy', displayName: 'Guest', timeMs: 4000, hintsUsed: 0, visible: true, uid: 'anon1', isGuest: true, createdAt: 1, ...o } });
    const docs = { ...other(`anon1_${T}_easy`), ...other('anon1_2026-12-28_easy', { date: '2026-12-28' }), ...other(`anon1_${T}_medium`, { tier: 'medium', timeMs: 7000 }), ...other(`zed_${T}_easy`, { uid: 'zed', displayName: 'Zed' }) };
    const g = `letterladder:guest:${T}:easy`;
    const { ctx, page: p } = await mk(browser, { fake: { ...fake(docs), user: { uid: 'anon1', isAnonymous: true } }, localStorage: { [g]: DONE, [g + ':solvedCounted']: '1', [g + ':timerElapsedMs']: '4000' } });
    await p.route('**/guest-entry.js*', r => p.url().includes('index.html') || p.allow ? r.fallback() : r.abort());
    await p.goto(base + '/index.html'); await p.waitForTimeout(500); await signIn(p);
    const seen = () => p.evaluate(() => Object.entries(JSON.parse(sessionStorage.getItem('__fake_fb')).docs).filter(([k, v]) => k.startsWith('leaderboardEntries/') && v.visible).map(([k]) => k.slice(19)).sort());
    await open(p, base + '/game.html?play=today'); await p.waitForTimeout(600);
    assertEqual([(await state(p)).pending, (await seen()).length], [T, 5], 'could not hide it yet: still noted');
    p.allow = true; await open(p, base + '/game.html?play=today'); await p.waitForTimeout(700);
    assertEqual(await seen(), ['anon1_2026-12-28_easy', `anon1_${T}_medium`, `pat_${T}_easy`, `zed_${T}_easy`], 'only that one'); const s = await state(p);
    assertEqual([s.stats, s.pending, await p.evaluate(() => JSON.parse(sessionStorage.getItem('__fake_fb')).guest || null)], [WON, null, null], 'counted once, guest session let go'); await ctx.close();
  }],
  // The account already has its own entry (20 s); the guest signing in has another (4 s).
  ...[['game', 'game page'], ['home', 'home page']].map(([from, label]) => [`account already on the board, ${label}: its result is untouched and only this guest's own entry is hidden`, async ({ browser, base }) => {
    const { ctx, page: p } = await conflict(browser, base); const before = await entries(p);
    await p.goto(base + (from === 'game' ? '/game.html' : '/index.html')); await p.waitForTimeout(900); await signIn(p);
    if(from === 'home'){ assertEqual(await entries(p), before, 'nothing before the account is checked'); await open(p, base + '/game.html?play=today'); } await p.waitForTimeout(700);
    const mine = `anon1_${T}_easy`, want = { ...before, [mine]: { ...before[mine], visible: false } }, s = await state(p);
    assertEqual(await entries(p), want, 'every entry, in full'); assertEqual([s.stats, s.words[0], s.scores, s.pending], [KEPT, null, [], null], 'account otherwise as it was');
    assertEqual(await p.evaluate(T => [localStorage[`letterladder:guest:${T}:easy`], localStorage.getItem('letterladder:guestClaim')], T), [DONE, null], 'guest game kept, claim over');
    await open(p, base + '/game.html?play=today'); await p.waitForTimeout(500); assertEqual(await boardWrites(p), 0, 'reload: no further change');
    await p.click('#account-icon-btn'); await Promise.all([p.waitForNavigation(), p.click('#account-logout-btn')]); await p.waitForTimeout(400); await open(p, base + '/game.html?play=today'); await signIn(p); await p.waitForTimeout(500);
    assertEqual([await entries(p), await boardWrites(p)], [want, 0], 'signing in again: no further change'); await ctx.close();
  }]),
  ['same, if hiding fails: signed in, nothing lost, and the retry changes that one entry only', async ({ browser, base }) => {
    const { ctx, page: p } = await conflict(browser, base); const before = await entries(p);
    await p.addInitScript(() => { const t = setInterval(() => { const A = window.LetterLadderAuth; if(!A) return; clearInterval(t); const o = A.hideGuestEntries; A.hideGuestEntries = (...a) => localStorage.testAllow ? o(...a) : Promise.reject(new Error('offline')); }, 1); });
    await p.goto(base + '/game.html'); await p.waitForTimeout(900); await signIn(p);
    assertEqual([await p.evaluate(() => accountScope), await entries(p), (await state(p)).pending, await p.evaluate(T => localStorage[`letterladder:guest:${T}:easy`], T)], ['Pat', before, T, DONE], 'signed in, unchanged, to be retried');
    await p.evaluate(() => { localStorage.testAllow = 1; }); await open(p, base + '/game.html?play=today'); await p.waitForTimeout(600); const mine = `anon1_${T}_easy`;
    assertEqual([await entries(p), (await state(p)).pending], [{ ...before, [mine]: { ...before[mine], visible: false } }, null], 'retry'); await ctx.close();
  }],
  ['never hidden: two candidate entries, another time, an unfinished guest game, or an account that is not on the board', async ({ browser, base }) => {
    const e = o => ({ date: T, tier: 'easy', displayName: 'Guest', timeMs: 4000, hintsUsed: 0, visible: true, uid: 'anon1', isGuest: true, createdAt: 1, ...o });
    for(const [what, docs, ls] of [['two candidates', { 'leaderboardEntries/odd': e() }, {}], ['another time', { [`leaderboardEntries/anon1_${T}_easy`]: e({ timeMs: 4001 }) }, {}],
      ['account game only in progress', { [`leaderboardEntries/pat_${T}_easy`]: undefined, ...progress({ easy: '{"3":"she"}', 'easy:startedCounted': '1' }) }, {}],
      ['guest did not finish it', {}, { [`letterladder:guest:${T}:easy`]: '{"3":"her"}', [`letterladder:guest:${T}:easy:solvedCounted`]: undefined, [`letterladder:guest:${T}:easy:timerElapsedMs`]: undefined }]]){
      const { ctx, page: p } = await conflict(browser, base, docs, {}, ls); const before = await entries(p);
      await p.goto(base + '/game.html'); await p.waitForTimeout(900); await signIn(p); await p.waitForTimeout(400); assertEqual([await entries(p), await p.evaluate(() => accountScope)], [before, 'Pat'], what); await ctx.close();
    }
  }],
  ['an old or unrelated guest session is never claimed by a later sign-in', async ({ browser, base }) => {
    // Set aside by some earlier sign-in; its entry matches in day, puzzle and time.
    const old = { [`leaderboardEntries/old1_${T}_easy`]: { date: T, tier: 'easy', displayName: 'Guest', timeMs: 4000, hintsUsed: 0, visible: true, uid: 'old1', isGuest: true, createdAt: 1 } };
    const claim = o => JSON.stringify({ guest: 'old1', account: 'pat', day: T, ...o }), NOTE = { 'letterladder:pendingGuestBackfill': T };
    for(const [what, user, ls] of [['no guest session now, finished claim left behind', null, { 'letterladder:guestClaim': claim() }], ['no claim at all', null, {}],
      ['claim of another account', null, { ...NOTE, 'letterladder:guestClaim': claim({ account: 'sam' }) }], ['claim for another day', null, { ...NOTE, 'letterladder:guestClaim': claim({ day: '2026-12-28' }) }],
      ['claim names a different guest than the session', null, { ...NOTE, 'letterladder:guestClaim': claim({ guest: 'anon1' }) }]]){
      const { ctx, page: p } = await conflict(browser, base, old, { user, guest: { uid: 'old1', isAnonymous: true } }, ls); const before = await entries(p);
      await p.goto(base + '/game.html'); await p.waitForTimeout(900); await signIn(p); await p.waitForTimeout(400); assertEqual(await entries(p), before, what); await ctx.close();
    }
    // A current guest is claimed instead of the old one.
    const { ctx, page: p } = await conflict(browser, base, old, { guest: { uid: 'old1', isAnonymous: true } }, { ...NOTE, 'letterladder:guestClaim': claim() }); await p.goto(base + '/game.html'); await p.waitForTimeout(900); await signIn(p); await p.waitForTimeout(400);
    const e = await entries(p); assertEqual([e[`anon1_${T}_easy`].visible, e[`old1_${T}_easy`].visible], [false, true], 'current guest only'); await ctx.close();
  }],
  ['signed in at home: survives closing the browser, and logging out first does not delete it', async ({ browser, base }) => {
    const { ctx, page: p } = await mk(browser); await open(p, base + '/game.html'); await play(p, WORDS.easy); await p.goto(base + '/index.html'); await p.waitForTimeout(400); await signIn(p);
    const disk = await ctx.storageState(), cloud = await p.evaluate(() => JSON.parse(sessionStorage.getItem('__fake_fb')));
    const again = await mk(browser, { fake: cloud, localStorage: Object.fromEntries(disk.origins.flatMap(o => o.localStorage).map(x => [x.name, x.value])) });
    await open(again.page, base + '/game.html?play=today'); await again.page.waitForTimeout(700); let s = await state(again.page);
    assertEqual([s.words[0], s.stats, s.listed, s.pending], [DONE, WON, ['Pat easy'], null], 'a new browser session finishes it'); await again.ctx.close();
    await p.click('#account-icon-btn'); await Promise.all([p.waitForNavigation(), p.click('#logout-btn')]); await p.waitForTimeout(500);
    await signIn(p); await open(p, base + '/game.html?play=today'); await p.waitForTimeout(700); s = await state(p);
    assertEqual([s.words[0], s.stats, s.scores], [DONE, WON, [`${T}_easy`]], 'after logging out and in again'); await ctx.close();
  }],
  ['a wrong password changes nothing and the guest plays on', async ({ browser, base }) => {
    const { ctx, page: p } = await mk(browser); await open(p, base + '/game.html'); await play(p, ['her']); await p.click('#account-icon-btn'); await p.click('#account-login-link');
    await p.fill('#acct-username-field', 'Pat'); await p.fill('#acct-password-field', 'nope-nope'); await p.click('#acct-submit-btn'); await p.waitForFunction(() => document.getElementById('acct-form-error').textContent);
    await p.click('#acct-cancel-btn'); await play(p, ['hers']);
    assertEqual(await p.evaluate(() => [accountScope, accountScopeReady, isTierComplete('easy'), localStorage.getItem('letterladder:pendingGuestBackfill')]), ['guest', true, true, null], 'guest game'); await ctx.close();
  }],
  ['signed in at home, first game after midnight: yesterday\'s finished game is still filed under its own day', async ({ browser, base }) => {
    const late = new Date(T + 'T23:58:00-05:00'); const { ctx, page: p } = await mk(browser, { now: late }); await open(p, base + '/game.html'); await play(p, WORDS.easy);
    await p.goto(base + '/index.html'); await p.waitForTimeout(400); await signIn(p); await p.clock.setSystemTime(new Date('2026-12-30T00:05:00-05:00')).catch(() => {});
    await p.goto(base + '/game.html?play=today'); await ready(p); await p.waitForTimeout(800);
    if(await p.evaluate(() => dateKey) === '2026-12-30'){ const s = await state(p); assertEqual([s.words[0], s.stats[0], s.board], [DONE, WON[0], [`${T}_easy`]], 'filed for the 29th'); } else throw new Error('clock did not move');
    await ctx.close();
  }],
];
// `node tests/guest-transfer.test.js 0-5` runs part of the list.
const [a, b] = (process.argv[2] || '0-99').split('-').map(Number);
module.exports = run('Guest progress at sign-in', cases.slice(a, b + 1)).then(failed => process.exit(failed ? 1 : 0));
