// TEMPORARY, Testing only - remove before Live: delete this file and every line
// marked TRACE in index.html and game.html (and tests/signup-trace.test.js).
//
// Records what happens during one registration, for a tester who opens a page
// with ?trace=1. Kept in this tab's sessionStorage, so it survives the game
// page's reload; nothing is sent anywhere. Stores step names, timings and error
// codes only: never a username, email, password, account ID, token or message.
(function(){
  const ON = 'letterladder:traceOn', LOG = 'letterladder:trace';
  try{
    if(new URLSearchParams(location.search).get('trace') === '1') sessionStorage.setItem(ON, '1');
    if(sessionStorage.getItem(ON) !== '1') return;
  }catch(e){ return; }
  const page = /game\.html$/.test(location.pathname) ? 'game page' : 'home page';
  const read = () => { try{ return JSON.parse(sessionStorage.getItem(LOG)) || []; }catch(e){ return []; } };
  const add = text => { try{ const l = read(); if(l.length < 200) sessionStorage.setItem(LOG, JSON.stringify([...l, [Date.now(), page, text]])); }catch(e){} };
  // Only the fixed code, e.g. auth/too-many-requests - never the message.
  const code = e => (/^[a-z]+(\/[a-z-]+)?(-[a-z]+)*/.exec(String((e && e.code) || '')) || [(e && e.name) || 'unknown'])[0];

  // trace('text') notes an event; trace('step', promise) notes when the step
  // starts and how it ends, and hands back the same promise.
  window.signupTrace = (text, promise) => {
    if(!promise) return add(text);
    add(text + ': started');
    promise.then(() => add(text + ': SUCCEEDED'), e => add(text + ': FAILED ' + code(e)));
    return promise;
  };
  window.signupTrace.begin = emailGiven => {
    try{ sessionStorage.removeItem(LOG); }catch(e){}
    add(`registration started (email field filled in: ${emailGiven ? 'yes' : 'NO'})`);
  };
  const during = text => { if(read().length) add(text); };
  during('page loaded');
  addEventListener('pagehide', () => during('page left or reloaded'));
  addEventListener('error', e => during('page error: ' + code(e.error)));
  addEventListener('unhandledrejection', e => during('unhandled failure: ' + code(e.reason)));

  function report(){
    const l = read(); if(!l.length) return `Letter Ladder sign-up trace\nsite: ${location.host}\nNo registration recorded in this tab yet.`;
    return [`Letter Ladder sign-up trace`, `site: ${location.host}`, `began: ${new Date(l[0][0]).toISOString()}`,
      ...l.map(([t, p, text]) => `+${((t - l[0][0]) / 1000).toFixed(2)}s  ${p}  ${text}`)].join('\n');
  }
  addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div');
    box.id = 'signup-trace';
    box.style.cssText = 'position:fixed; left:8px; bottom:8px; right:8px; z-index:3000; pointer-events:none; font:12px/1.4 monospace;';
    box.innerHTML = `<textarea readonly hidden aria-label="Sign-up trace" style="pointer-events:auto; box-sizing:border-box; width:100%; height:45vh; font:inherit; color:#000; background:#fff;"></textarea>
      <button type="button" style="pointer-events:auto; padding:8px 10px; font:inherit; color:#000; background:#fff; border:1px solid #000; border-radius:6px;">TRACE ON: copy</button>`;
    document.body.appendChild(box);
    const [text, button] = box.children;
    button.addEventListener('click', async () => {
      if(!text.hidden){ text.hidden = true; button.textContent = 'TRACE ON: copy'; return; }
      text.value = report(); text.hidden = false;
      let copied = true;
      try{ await navigator.clipboard.writeText(text.value); }catch(e){ copied = false; text.select(); }
      button.textContent = copied ? 'Copied. Tap to close' : 'Copy the text above. Tap to close';
    });
  });
})();
