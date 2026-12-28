// The "How to Play" modal (one copy for every page that shows it) and the
// logged-out onboarding gate. A classic script loaded in <head>, so the gate
// can open before any page content exists.
(function(){
  // Set when the gate is dismissed; only carries that dismissal across the
  // pages of the same visit (this tab). Never stored permanently.
  const VISIT_KEY = 'letterladder:howToPlayThisVisit';
  const ACCOUNT_KEY = 'letterladder:accountUsername'; // present while signed in
  // If Firebase hasn't answered by then (blocked, offline), treat the visitor
  // as logged out rather than leave the page covered.
  const PATIENCE_MS = 10000;

  const css = `
  .howto-overlay{ position:fixed; inset:0; background: rgba(0,0,0,0.7); display:flex; align-items:center; justify-content:center; z-index:1200; padding:16px; }
  .howto-overlay[data-howto-gate]{ z-index:2000; }
  /* Plain page colour while we wait to hear whether a remembered sign-in still holds. */
  .howto-overlay[data-howto-pending]{ background: var(--bg, #1B2A41); }
  /* While the modal is up the page can't scroll, and can't stretch the screen
     wider than the phone (which would push the modal off the right edge). */
  html:has(.howto-overlay), html:has(.howto-overlay) body{ overflow:hidden; }
  .howto-card{ background: var(--bg-panel); border-radius:18px; padding:20px 20px 22px; max-width:380px; width:100%; max-height:100%; overflow-y:auto; position:relative; box-sizing:border-box; box-shadow:0 20px 60px rgba(0,0,0,0.5); color: var(--ink); outline:none; }
  .howto-close{ position:absolute; top:12px; right:12px; background:none; border:none; color:var(--ink-dim); font-size:1.4rem; cursor:pointer; width:32px; height:32px; display:flex; align-items:center; justify-content:center; border-radius:50%; touch-action:manipulation; padding:0; }
  .howto-close:hover{ background: rgba(245,239,224,0.2); }
  .htp-head{ display:grid; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); align-items:center; gap:10px; padding:0 0 12px; border-bottom:1px solid rgba(245,239,224,0.18); } /* title centred on the card; logo sits left of it */
  .htp-logo{ width:72px; height:72px; flex:none; justify-self:end; margin:-6px -15px -6px -18px; /* trims the image's own clear border */ }
  .htp-wordmark{ font-family:'Fraunces',serif; font-weight:700; font-size:1.8rem; line-height:1.1; white-space:nowrap; }
  .htp-title{ font-family:'Fraunces',serif; font-weight:700; font-size:1.5rem; text-align:center; margin:14px 0 16px; }
  .htp-cols{ display:grid; grid-template-columns:minmax(0,1fr) 1px auto; column-gap:16px; }
  .htp-rule{ background: rgba(245,239,224,0.18); }
  .htp-text{ margin:0; align-self:center; font-family:'Nunito','Inter',system-ui,sans-serif; line-height:1.6; font-size:1.1rem; }
  .htp-ladder{ display:flex; flex-direction:column-reverse; align-items:center; gap:3px; margin:0; padding:0; list-style:none; }
  .htp-rung{ font-family:'Fraunces',serif; font-weight:600; font-size:0.95rem; letter-spacing:0.05em; text-transform:uppercase; background:var(--rung); color:#1B2A41; width:104px; height:36px; line-height:36px; border-radius:7px; text-align:center; box-shadow:0 1px 2px rgba(0,0,0,0.25); }
  .htp-rung.htp-anchor{ background: var(--amber); }
  .htp-arrow{ display:block; color: var(--amber); }
  .htp-foot{ border-top:1px solid rgba(245,239,224,0.18); margin-top:16px; padding-top:14px; text-align:center; }
  .htp-foot p{ margin:0; }
  .htp-foot p + p{ margin-top:0.8em; }
  .htp-foot a{ color:var(--ink-dim); text-decoration:none; border-bottom:1px dotted var(--ink-dim); touch-action:manipulation; }
  @media(max-width:359px){
    .howto-overlay{ padding:10px; }
    .howto-card{ padding:16px 14px 18px; }
    .htp-cols{ column-gap:10px; }
    .htp-text{ font-size:0.98rem; }
    .htp-wordmark{ font-size:1.4rem; }
    .htp-rung{ width:88px; }
  }`;
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  // Listed bottom-up; the column is reversed so AT sits at the bottom.
  const ARROW = '<li aria-hidden="true"><svg class="htp-arrow" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1 14.5 8H10v7H6V8H1.5z"/></svg></li>';
  const LADDER = ['AT', 'CAT', 'CART', 'CRATE']
    .map((w, i, all) => `<li class="htp-rung${i === 0 || i === all.length - 1 ? ' htp-anchor' : ''}">${w}</li>`).join(ARROW);

  const HTML = `
    <div class="howto-card" role="dialog" aria-modal="true" aria-labelledby="htp-title" tabindex="-1">
      <button type="button" class="howto-close" aria-label="Close">&times;</button>
      <div class="htp-head">
        <img class="htp-logo" src="logo-transparent.png" alt="">
        <div class="htp-wordmark">Letter Ladder</div>
      </div>
      <h2 class="htp-title" id="htp-title">How to Play</h2>
      <div class="htp-cols">
        <p class="htp-text">Add exactly one letter to the word below, then rearrange the letters to make a new word.</p>
        <div class="htp-rule" aria-hidden="true"></div>
        <ol class="htp-ladder" aria-label="Example ladder, from AT up to CRATE">${LADDER}</ol>
      </div>
      <div class="htp-foot">
        <p>New puzzles drop daily at 12am EST.</p>
        <p><a href="how-to-play.html">Read the full rules</a></p>
      </div>
    </div>`;

  let gate = null;       // the open onboarding overlay, if any
  let inerted = [];      // page content switched off behind it
  let watcher = null;

  const read = (store, key) => { try{ return window[store].getItem(key); }catch(e){ return null; } };
  const forgetVisit = () => { try{ sessionStorage.removeItem(VISIT_KEY); }catch(e){} };
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

  function build(){
    const overlay = document.createElement('div');
    overlay.className = 'howto-overlay';
    overlay.innerHTML = HTML;
    return overlay;
  }
  function wire(overlay, close){
    overlay.querySelector('.howto-close').addEventListener('click', close);
    // Added a tick later so the click that opened the modal can't close it.
    setTimeout(() => overlay.addEventListener('click', e => { if(e.target === overlay) close(); }), 0);
  }

  // The "?" button.
  function open(){
    const overlay = build();
    wire(overlay, () => overlay.remove());
    document.body.appendChild(overlay);
  }

  function inertOthers(){
    for(const el of document.body.children){
      if(el !== gate && !el.inert && el.tagName !== 'SCRIPT'){ el.inert = true; inerted.push(el); }
    }
  }
  function closeGate(){
    if(!gate) return;
    watcher.disconnect();
    inerted.forEach(el => { el.inert = false; });
    inerted = [];
    gate.remove();
    gate = null;
    document.dispatchEvent(new Event('howto:closed'));
  }
  // Block the whole page. Empty until we know what belongs on it.
  function cover(){
    gate = document.createElement('div');
    gate.className = 'howto-overlay';
    gate.setAttribute('data-howto-gate', '');
    gate.setAttribute('data-howto-pending', '');
    document.body.appendChild(gate);
    // The page is still being parsed: switch off whatever arrives after this.
    watcher = new MutationObserver(inertOthers);
    watcher.observe(document.body, { childList: true });
    inertOthers();
  }
  function showOnboarding(){
    gate.removeAttribute('data-howto-pending');
    gate.innerHTML = HTML;
    wire(gate, () => { dismissed = true; leaveIfDecided(); });
    gate.querySelector('.howto-card').focus({ preventScroll: true });
  }
  // A dismissal takes effect only once the sign-in state is known.
  function leaveIfDecided(){
    if(!decided || !dismissed) return;
    try{ sessionStorage.setItem(VISIT_KEY, today()); }catch(e){}
    closeGate();
  }
  function decide(user){
    decided = true;
    if(user && !user.isAnonymous){ signedIn = true; forgetVisit(); closeGate(); return; }
    if(!gate) return;
    if(gate.hasAttribute('data-howto-pending')) showOnboarding();
    else leaveIfDecided();
  }

  // Already dismissed earlier in this visit? Only moving between our own pages
  // (or Back/Forward) continues a visit. A reload, a typed address, a bookmark,
  // an outside link, the /s/ share link or a new day starts a new one.
  function sameVisit(){
    if(read('sessionStorage', VISIT_KEY) !== today()) return false;
    const nav = performance.getEntriesByType('navigation')[0];
    const type = nav ? nav.type : 'navigate';
    if(type === 'back_forward') return true;
    const site = new URL('.', location.href).href;
    return type === 'navigate' && document.referrer.startsWith(site) && !document.referrer.startsWith(site + 's/');
  }

  let decided = false;   // has the sign-in state been settled?
  let dismissed = false; // has the visitor closed the onboarding modal?
  let signedIn = false;

  // Back can restore a page exactly as it was, signed in, after a log out.
  window.addEventListener('pageshow', e => {
    if(e.persisted && signedIn && !read('localStorage', ACCOUNT_KEY)) location.reload();
  });

  window.LetterLadderHowTo = {
    open,
    // Called first thing in <body>: nothing below is usable until decided.
    gate(){
      // Already dismissed this visit: the answer is "no modal" either way.
      if(sameVisit()) return;
      forgetVisit();
      cover();
      if(!read('localStorage', ACCOUNT_KEY)) showOnboarding();
      setTimeout(() => { if(!decided) decide(null); }, PATIENCE_MS);
    },
    // Called with every auth state; the first one settles the gate. Signing
    // out reloads the page, which runs gate() again.
    authChanged: decide,
  };
})();
