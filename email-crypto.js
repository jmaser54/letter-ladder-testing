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
//   authEmailEnc  a real email, encrypted as above. New accounts here.
//   neither       records from before 30 Aug 2026, or rebuilt after going missing.
//
// Signing in NEVER changes these fields. The same records are used by every
// deployed version of the site, and replacing authEmail with authEmailEnc
// locks the player out of any version that can't read the new one.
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

export const ENCRYPTED_LOGIN_FAILED = "Username or password is incorrect. If you've reset your password recently, log in with your email address instead.";
export const UNREADABLE_LOGIN = "We couldn't read this account's sign-in details. Please log in with your email address instead.";
export const WRONG_ACCOUNT = "We couldn't match that username to your account. Please log in with your email address instead.";
export const NO_ACCOUNT_FOR_EMAIL = 'No Letter Ladder account uses that email address.';

// Works out which address to sign in with: { email, player, via, error }.
// No email means stop and show `error`; an address is never made up for a
// record that has a sign-in field we can't use.
//  - An email typed into the username box: used as-is, no lookup.
//  - authEmailEnc: decrypted with the password just typed. Fails on a wrong
//    password, or after a password reset (log in with the email instead).
//  - authEmail: used as stored.
//  - A record with no sign-in field: the address username-only accounts were
//    registered with. Sign-up has used two, so both are tried (alsoTry);
//    identifySignedInPlayer then checks it really is this record's account.
//  - No record at all: this page's own username-only address, as always.
export async function resolveSignInEmail({ input, password, findPlayerByUsername, usernameToSyntheticEmail }){
  const typed = String(input || '').trim();
  if(looksLikeEmail(typed)) return { email: typed, player: null, via: 'email' };
  const player = await findPlayerByUsername(typed);
  const has = field => !!player && player[field] !== undefined && player[field] !== null && player[field] !== '';
  if(has('authEmailEnc')){
    const email = await decryptEmail(player.authEmailEnc, password, player.uid);
    if(email) return { email, player, via: 'encrypted' };
    if(!has('authEmail')) return { email: null, player, via: 'encrypted', error: isEncryptedEmail(player.authEmailEnc) ? ENCRYPTED_LOGIN_FAILED : UNREADABLE_LOGIN };
  }
  if(has('authEmail')){
    if(typeof player.authEmail !== 'string' || !looksLikeEmail(player.authEmail)) return { email: null, player, via: 'unrecognized', error: UNREADABLE_LOGIN };
    return { email: player.authEmail, player, via: isSyntheticEmail(player.authEmail) ? 'synthetic' : 'plain' };
  }
  if(player) return { email: player.usernameLower + SYNTHETIC_DOMAINS[0], alsoTry: player.usernameLower + SYNTHETIC_DOMAINS[1], player, via: 'registered', error: ENCRYPTED_LOGIN_FAILED };
  return { email: usernameToSyntheticEmail(typed), player: null, via: 'registered' };
}

// Firebase said no to this address and password (not a network or other error).
export const isRefused = e => ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(e && e.code);

// Signs in with the address resolveSignInEmail found.
export async function signInResolved(resolved, signIn){
  try{ return await signIn(resolved.email); }
  catch(e){ if(!resolved.alsoTry || !isRefused(e)) throw e; }
  return signIn(resolved.alsoTry);
}

// After Firebase accepts the password: whose account is it? The signed-in
// account must be the one the username led to (or, if two records share a
// username, one whose own record has that username). Returns { username } or
// { error }; on an error the caller must sign out again.
export async function identifySignedInPlayer({ uid, resolved, typed, readPlayer }){
  const { player, via } = resolved;
  if(player && player.uid === uid) return { username: player.username };
  const own = await readPlayer(uid).catch(() => null);
  if(via === 'email') return own && own.username ? { username: own.username } : { error: NO_ACCOUNT_FOR_EMAIL };
  if(player) return own && own.username && own.usernameLower === player.usernameLower ? { username: own.username } : { error: WRONG_ACCOUNT };
  return { username: (own && own.username) || String(typed).trim() };
}

// For the two moments the encrypted copy has to be made outside sign-up: the
// player changes their password on the profile page (the old copy no longer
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
