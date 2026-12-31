// Sign-in email protection (no server needed).
//
// A player signs in with username + password, but Firebase signs in with an
// email, so the login has to find the email from the username before the
// player is signed in. Instead of keeping a real email readable in the
// players document, we keep it encrypted with a key derived from the
// player's password: the login decrypts it with the password just typed.
// Anyone reading the document without the password sees only random bytes.
//
//   key  = PBKDF2-SHA256(password, random 16-byte salt, ITERATIONS)
//   data = AES-256-GCM(email, random 12-byte IV, bound to the account id)
//
// Account record formats (players/{uid}), all supported by the login:
//   authEmail     the sign-in address, readable. Only username-only addresses
//                 belong here (username@players.letterladder.io, or
//                 @letterladder.user if made on the home page; not personal).
//                 Older records may still hold a real email.
//   authEmailEnc  a real email, encrypted as above, once it is the account's
//                 sign-in address.
//   pendingEmailEnc  a new real email, encrypted the same way, from when its
//                 confirmation link is requested. Lets the username log in as
//                 soon as the link is clicked.
//   neither       records from before 30 Aug 2026, or rebuilt after going missing.
//
// A real email in authEmail (or in recoveryEmail, where records from before
// 30 Aug 2026 kept it) is readable by anyone who looks the username up. With
// CONVERT_OLD_RECORDS on, a login takes it out once an encrypted copy has been
// saved and shown to open. A site
// running the version before this one (v4) can still log these players in: its
// login reads authEmailEnc. A site from before that file existed could not.
//
// New accounts always start with a username-only address. An email given at
// sign-up is attached only once the player confirms it (requestEmailConfirmation),
// so Firebase never sends a password reset to an address nobody has confirmed.
//
// playerRecovery/{uid} holds the player's real email too: recoveryEmail once
// confirmed, pendingEmail while it isn't. It is private, and login doesn't depend
// on it: the encrypted copies above do that job. It is still tried last, for
// accounts without a usable copy, for as long as the published rules allow it.
// Without it, a player who has just reset their password (so the copies no longer
// open) logs in with their email once; that saves new copies.
//
// Limit: this is only as strong as the password. A weak password can still
// be guessed offline, one slow PBKDF2 guess at a time.

// Taking readable emails out of older records is OFF, on every site and address.
// All of them share the same account records, so this is a decision to make once,
// by changing this line: never by where the page is running. While it is off,
// records change exactly as they did with v4: encrypted copies are only added.
const CONVERT_OLD_RECORDS = false;

export const ITERATIONS = 600000;
const SYNTHETIC_DOMAINS = ['@players.letterladder.io', '@letterladder.user'];
const te = new TextEncoder(), td = new TextDecoder();
const b64 = bytes => { let s = ''; new Uint8Array(bytes).forEach(b => { s += String.fromCharCode(b); }); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const boundTo = uid => te.encode('letterladder:authEmail:v1:' + uid);

export function isSyntheticEmail(email){
  const e = String(email || '').trim().toLowerCase();
  return SYNTHETIC_DOMAINS.some(d => e.endsWith(d));
}
// Usernames can't contain "." so anything shaped like an email is an email.
export function looksLikeEmail(text){
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(text || '').trim());
}

async function deriveKey(password, salt, iterations){
  const base = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptEmail(email, password, uid){
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITERATIONS);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: boundTo(uid) }, key, te.encode(String(email).trim().toLowerCase()));
  return { v: 1, kdf: 'PBKDF2-SHA256', iter: ITERATIONS, alg: 'AES-256-GCM', salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

// Is this something encryptEmail made? (Not: does the password fit it.)
export function isEncryptedEmail(blob){
  const text = v => typeof v === 'string' && v.length > 0;
  return !!blob && typeof blob === 'object' && blob.v === 1 && blob.kdf === 'PBKDF2-SHA256' && blob.alg === 'AES-256-GCM' &&
    Number.isInteger(blob.iter) && blob.iter > 0 && blob.iter <= 10000000 && text(blob.salt) && text(blob.iv) && text(blob.ct);
}

// Returns the email, or null if the password (or account) doesn't match or
// the data isn't usable. Never returns anything that isn't an email address.
export async function decryptEmail(blob, password, uid){
  if(!isEncryptedEmail(blob)) return null;
  try{
    const key = await deriveKey(password, unb64(blob.salt), blob.iter);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv), additionalData: boundTo(uid) }, key, unb64(blob.ct));
    const email = td.decode(pt);
    return looksLikeEmail(email) ? email : null;
  }catch(e){
    return null;
  }
}

export const UNREADABLE_LOGIN = "We couldn't load this account's sign-in details. Please use the Contact page and we'll help.";
export const WRONG_ACCOUNT = "We couldn't match that username to an account. Please use the Contact page and we'll help.";
export const TRY_EMAIL = 'Username or password is incorrect. If you recently reset your password or changed your email, log in with your email address.';
export const NO_ACCOUNT_FOR_EMAIL = 'No Letter Ladder account uses that email address.';

const wrongPassword = () => Object.assign(new Error('Username or password is incorrect.'), { code: 'auth/invalid-credential' });
// Firebase said no to this address and password (not a network or other error).
const isRefused = e => ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email'].includes(e && e.code);
const has = v => v !== undefined && v !== null && v !== '';

// The addresses this record's account may be registered under, best first.
// An address is never made up for a record that has a sign-in field.
//  1. authEmailEnc, if the password typed opens it.
//  2. authEmail, as stored.
//  3. pendingEmailEnc: Firebase switches the account to the new address when the
//     player clicks the link in the email, while 1 and 2 still hold the old one.
//  4. The player's playerRecovery record, if the rules let it be read before
//     signing in (after a password reset, the copies only open with the old one).
//  5. Only for records with no sign-in field at all: the two addresses
//     username-only accounts have been registered with.
async function* addressesFor({ player, password, readRecovery }){
  if(has(player.authEmailEnc)) yield await decryptEmail(player.authEmailEnc, password, player.uid);
  yield player.authEmail;
  if(has(player.pendingEmailEnc)) yield await decryptEmail(player.pendingEmailEnc, password, player.uid);
  yield player.recoveryEmail; // where records from before 30 Aug 2026 kept it
  const recovery = await readRecovery(player.uid);
  if(recovery){ yield recovery.recoveryEmail; yield recovery.pendingEmail; }
  if(!has(player.authEmailEnc) && !has(player.authEmail)) for(const domain of SYNTHETIC_DOMAINS) yield player.usernameLower + domain;
}

// The whole login, for both pages: typed name + password -> the signed-in
// player. Returns { username, user }, or { error } to show; throws Firebase's
// own error for a wrong password, no connection and so on. Never writes.
//   readPlayer(uid), readRecovery(uid): that record's data, or null
//   signIn(email): Firebase sign-in with the typed password
export async function signInPlayer({ typed, password, findPlayerByUsername, usernameToSyntheticEmail, readPlayer, readRecovery, signIn, signOut }){
  const name = String(typed || '').trim();
  const byEmail = looksLikeEmail(name);
  const player = byEmail ? null : await findPlayerByUsername(name);
  let lookupError = null, recoveryPrivate = false;
  const addresses = player ? addressesFor({ player, password, readRecovery: uid => readRecovery(uid).catch(e => {
    if(e && e.code === 'permission-denied') recoveryPrivate = true; else lookupError = e; // private is normal; anything else is a fault
    return null;
  }) }) : byEmail ? [name]
    // No record: only a username-only account can be meant, made on either page.
    : [usernameToSyntheticEmail(name), ...SYNTHETIC_DOMAINS.map(d => usernameToSyntheticEmail(name).replace(/@[^@]*$/, d))];

  const tried = new Set();
  let user = null, refusal = null;
  for await (const address of addresses){
    if(player && (typeof address !== 'string' || !looksLikeEmail(address))) continue;
    const email = address.trim().toLowerCase();
    if(tried.has(email)) continue;
    tried.add(email);
    try{ user = (await signIn(email)).user; break; }
    catch(e){ if(!isRefused(e)) throw e; refusal = e; }
  }
  if(!user){
    if(lookupError) throw lookupError;
    if(player && recoveryPrivate) return { error: TRY_EMAIL };
    // A real encrypted copy that didn't open is a wrong password.
    if(refusal && !player && !byEmail) throw refusal; // unknown username: Firebase's own reason
    if(refusal || isEncryptedEmail(player.authEmailEnc)) throw wrongPassword();
    return { error: UNREADABLE_LOGIN };
  }

  // Whose account is it? A username only ever signs in to the exact account
  // its record belongs to; anything else is signed straight out again.
  if(player){
    if(player.uid === user.uid) return { username: player.username, user };
    await signOut();
    return { error: WRONG_ACCOUNT };
  }
  const own = await readPlayer(user.uid).catch(() => null);
  if(own && own.deleted){ // a deletion that was cut short is finished first (delete-account.html)
    localStorage.setItem('letterladder:deletionPending', user.uid);
    window.location.replace('delete-account.html');
    return new Promise(() => {}); // the page is on its way out
  }
  if(own && own.username) return { username: own.username, user };
  if(!byEmail) return { username: name, user }; // username-only account whose record is missing
  await signOut();
  return { error: NO_ACCOUNT_FOR_EMAIL };
}

// Sign-up with an email, on both pages, after the account and its players record
// exist: ask Firebase to send the confirmation link, the same way the profile page
// does for a new email. Firebase switches the account to the address only when the
// link is clicked. Never throws: returns whether the link was requested, and the
// account works either way.
//   verify(user, email): Firebase's verifyBeforeUpdateEmail
//   savePending(uid, email or null): writes pendingEmail in playerRecovery
export async function requestEmailConfirmation({ user, email, verify, savePending }){
  try{
    // Saved first: once the link is clicked, username login needs to find it.
    await savePending(user.uid, email);
    await verify(user, email);
    return true;
  }catch(e){
    console.error('[account] could not request the confirmation email:', e);
    // Firebase said no: the address isn't pending. (If only the connection failed,
    // the link may still have gone out, so it is kept.)
    if(!e || e.code !== 'auth/network-request-failed') await savePending(user.uid, null).catch(() => {});
    return false;
  }
}
export const EMAIL_SENT = 'Account created! Check your inbox or spam folder for a confirmation link.';
export const EMAIL_NOT_SENT = 'Account created, but we couldn\u2019t send the confirmation email. You can add your email from Profile.';
export function showSignupNotice(sent){
  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay'; // also pauses the game's timer
  overlay.innerHTML = `
    <div class="leaderboard-prompt-card" role="dialog" aria-modal="true" aria-labelledby="signup-notice">
      <p id="signup-notice" style="margin:0 0 18px; text-align:center; font-size:0.95rem; line-height:1.5;">${sent ? EMAIL_SENT : EMAIL_NOT_SENT}</p>
      <div class="leaderboard-prompt-actions"><button type="button" class="btn-primary" id="signup-notice-ok">OK</button></div>
    </div>`;
  document.body.appendChild(overlay);
  const ok = overlay.querySelector('#signup-notice-ok');
  ok.addEventListener('click', () => overlay.remove());
  ok.focus({ preventScroll: true });
}

// Keeps the encrypted copies login needs up to date: the account's real address
// (authEmailEnc), and a new address still waiting for its link to be clicked
// (pendingEmailEnc). Called whenever the page has just had the player's password:
// sign-up, login, and password or email changes in Profile. With
// CONVERT_OLD_RECORDS on, then takes readable
// real emails out of the record, in the same write as (or after) the copy that
// replaces them. Writes nothing when the record is already right.
export async function refreshLoginCopies({ user, password, db, doc, getDoc, setDoc, deleteField }){
  if(!user || user.isAnonymous) return 'no account';
  const read = async (name) => { const s = await getDoc(doc(db, name, user.uid)); return s.exists() ? s.data() : null; };
  const [player, recovery] = await Promise.all([read('players'), read('playerRecovery')]);
  if(!player) return 'no players document yet';
  const clean = v => { const e = typeof v === 'string' ? v.trim().toLowerCase() : ''; return looksLikeEmail(e) && !isSyntheticEmail(e) ? e : null; };
  const current = clean(user.email), waiting = clean(recovery && recovery.pendingEmail);
  const readable = CONVERT_OLD_RECORDS && deleteField ? ['authEmail', 'recoveryEmail'].filter(k => clean(player[k])) : [];
  const changes = {};
  if(current && (readable.length || current !== clean(player.authEmail)) && await decryptEmail(player.authEmailEnc, password, user.uid) !== current){
    changes.authEmailEnc = await encryptEmail(current, password, user.uid);
    if(readable.length && await decryptEmail(changes.authEmailEnc, password, user.uid) !== current) throw new Error('the encrypted copy does not open');
  }
  if(waiting && waiting !== current){
    if(await decryptEmail(player.pendingEmailEnc, password, user.uid) !== waiting) changes.pendingEmailEnc = await encryptEmail(waiting, password, user.uid);
  }else if(has(player.pendingEmailEnc)) changes.pendingEmailEnc = null;
  if(readable.length){
    // Kept where only the player can read it, before it goes from the public record.
    const own = clean(player.recoveryEmail) || current;
    if(own && !clean(recovery && recovery.recoveryEmail)) await setDoc(doc(db, 'playerRecovery', user.uid), { recoveryEmail: own }, { merge: true });
    for(const k of readable) changes[k] = deleteField();
    if(!current && changes.authEmail) changes.authEmail = user.email; // a username-only account after all
  }
  if(!Object.keys(changes).length) return 'already up to date';
  await setDoc(doc(db, 'players', user.uid), changes, { merge: true });
  return 'saved: ' + Object.keys(changes).join(', ');
}
