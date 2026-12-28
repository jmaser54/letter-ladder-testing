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
//   authEmail     the sign-in address, readable. Always for username-only
//                 accounts (username@players.letterladder.io, or
//                 @letterladder.user if made on the home page; not personal).
//                 Real emails in older records, and in ones made on a site
//                 that doesn't have this file yet.
//   authEmailEnc  a real email, encrypted as above. Accounts made here with an
//                 email before 28 Dec 2026.
//   neither       records from before 30 Aug 2026, or rebuilt after going missing.
//
// Signing in NEVER changes these fields. The same records are used by every
// deployed version of the site, and replacing authEmail with authEmailEnc
// locks the player out of any version that can't read the new one.
//
// New accounts always start with a username-only address. An email given at
// sign-up is attached only once the player confirms it (requestEmailConfirmation),
// so Firebase never sends a password reset to an address nobody has confirmed.
//
// playerRecovery/{uid} holds the player's real email too: recoveryEmail once
// confirmed, pendingEmail while it isn't. Login reads it when the address above
// doesn't work, which is what lets a username log in after an email is confirmed
// or a password is reset. If the database rules ever make that record owner-only,
// login needs another way (a small server function) first.
//
// Limit: this is only as strong as the password. A weak password can still
// be guessed offline, one slow PBKDF2 guess at a time.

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
export const NO_ACCOUNT_FOR_EMAIL = 'No Letter Ladder account uses that email address.';

const wrongPassword = () => Object.assign(new Error('Username or password is incorrect.'), { code: 'auth/invalid-credential' });
// Firebase said no to this address and password (not a network or other error).
const isRefused = e => ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email'].includes(e && e.code);
const has = v => v !== undefined && v !== null && v !== '';

// The addresses this record's account may be registered under, best first.
// An address is never made up for a record that has a sign-in field.
//  1. authEmailEnc, if the password typed opens it.
//  2. authEmail, as stored.
//  3. The player's own playerRecovery record. This is what keeps username
//     login working after a password reset (the encrypted copy only opens with
//     the old password) and after an email change (Firebase switches to the new
//     address when the player clicks the link in the email; authEmail and
//     authEmailEnc still hold the old one, and pendingEmail the new one).
//  4. Only for records with no sign-in field at all: the two addresses
//     username-only accounts have been registered with.
async function* addressesFor({ player, password, readRecovery }){
  if(has(player.authEmailEnc)) yield await decryptEmail(player.authEmailEnc, password, player.uid);
  yield player.authEmail;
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
  let lookupError = null;
  const addresses = player ? addressesFor({ player, password, readRecovery: uid => readRecovery(uid).catch(e => {
    if(!e || e.code !== 'permission-denied') lookupError = e; // no permission = nothing to find there; anything else is a fault
    return null;
  }) }) : [byEmail ? name : usernameToSyntheticEmail(name)];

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
export const EMAIL_SENT = 'Account created! We sent a link to confirm your email. It may take several minutes, so check your spam folder. You can\u2019t reset your password by email until you confirm. You may need to log in again afterward.';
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

// The two moments an encrypted copy has to be made: the player changes their
// password on the profile page (the old copy no longer
// opens), or a missing record was just rebuilt at login. A readable authEmail
// is left exactly as it is: it doesn't depend on the password, and converting
// it would lock the player out of any site version that can't read the copy.
export async function saveEncryptedEmail({ user, password, db, doc, getDoc, setDoc }){
  if(!user || user.isAnonymous || !user.email || isSyntheticEmail(user.email)) return 'username-only account - nothing to encrypt';
  const ref = doc(db, 'players', user.uid);
  const snap = await getDoc(ref);
  if(!snap.exists()) return 'no players document yet';
  const data = snap.data();
  if(data.authEmail && !data.authEmailEnc) return 'readable sign-in email left as it is';
  await setDoc(ref, { authEmailEnc: await encryptEmail(user.email, password, user.uid) }, { merge: true });
  return 'saved encrypted email';
}
