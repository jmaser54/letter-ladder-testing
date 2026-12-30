// A guest who signs in must not be listed twice for one daily puzzle: not when
// their solve moves to the account, nor when the account already had its own
// entry (which stays). Only the anonymous Firebase user that filed the guest's
// entry may change it (firestore.rules), and signing in replaces that user. So
// the guest's session is set aside first, in a second Firebase app instance, and
// used once - to hide that one entry, the same change the profile's leaderboard
// toggle makes. Nothing is deleted.
//
// The claim records which sign-in this was: the guest session it replaced, the
// account it led to and the daily puzzle's date. It lasts as long as the pending
// transfer (game.html transferGuestDaily). It says which session a sign-in
// replaced on this device, not who the person is.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, updateCurrentUser, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, query, where, getDocs, setDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

let guestApp = null;
const appFor = app => guestApp || (guestApp = initializeApp(app.options, 'guest'));

const CLAIM_KEY = 'letterladder:guestClaim';

// Call right before the sign-in request. Returns claimedBy(accountUid), to call
// once that request has succeeded, or null if no guest session is being replaced.
export async function keepGuest(app, auth){
  const user = auth.currentUser;
  if(!user || !user.isAnonymous) return null;
  await updateCurrentUser(getAuth(appFor(app)), user);
  if(!auth.currentUser || auth.currentUser.uid !== user.uid) return null; // changed meanwhile
  return account => {
    try{ localStorage.setItem(CLAIM_KEY, JSON.stringify({ guest: user.uid, account, day: localStorage.getItem('letterladder:pendingGuestBackfill') })); }
    catch(e){ console.error('[leaderboard] guest session not claimed:', e); } // never in the way of signing in
  };
}

// Call once the account has its result for each puzzle. times: the guest's own
// solves, { easy: 41000, ... }. Hides only the entry this sign-in's guest filed
// for that day and puzzle with that time; if anything doesn't match, it is left
// alone. Throws if it couldn't be done yet (offline); safe to repeat.
export async function hideGuestEntries(app, account, day, times){
  const leave = why => console.error(`[leaderboard] guest entry for ${day} left as it is: ${why}`);
  let claim = null;
  try{ claim = JSON.parse(localStorage.getItem(CLAIM_KEY)); }catch(e){}
  if(!claim) return; // this sign-in replaced no guest session
  if(claim.account !== account || claim.day !== day) return leave('claimed by another sign-in');
  const auth = getAuth(appFor(app));
  await auth.authStateReady();
  const guest = auth.currentUser;
  if(!guest || !guest.isAnonymous || guest.uid !== claim.guest) return leave('not the guest session that was replaced');
  const mine = await getDocs(query(collection(getFirestore(appFor(app)), 'leaderboardEntries'), where('uid', '==', guest.uid), where('date', '==', day)));
  if(mine.metadata && mine.metadata.fromCache) throw new Error('offline');
  for(const tier of Object.keys(times)){
    const found = mine.docs.filter(d => d.data().tier === tier);
    if(!found.length) continue; // never filed (timer off)
    const entry = found[0].data();
    if(found.length > 1 || found[0].id !== `${guest.uid}_${day}_${tier}` || entry.uid !== guest.uid || entry.timeMs !== times[tier]){ leave(`${tier} is not clearly the guest's result`); continue; }
    if(entry.visible) await setDoc(found[0].ref, { visible: false }, { merge: true });
  }
  await signOut(auth);
}
