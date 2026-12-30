// When a guest's result moves to their account, the guest's own leaderboard entry
// has to come off the board, or one solve is listed twice. Only the anonymous
// Firebase user that filed the entry may change it (firestore.rules), and signing
// in replaces that user. So the guest's session is set aside first, in a second
// Firebase app instance, and used once - to hide that one entry, the same change
// the profile's leaderboard toggle makes. Nothing is deleted.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, updateCurrentUser, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, query, where, getDocs, setDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

let guestApp = null;
const appFor = app => guestApp || (guestApp = initializeApp(app.options, 'guest'));

// Call just before signing in. Kept by Firebase across page loads.
export async function keepGuest(app, user){
  if(user && user.isAnonymous) await updateCurrentUser(getAuth(appFor(app)), user);
}

// Call once the account has the results. times: { easy: 41000, ... }, the solves
// that moved; only an entry with exactly that day, puzzle and time is hidden.
// Throws if it couldn't be done yet (offline); safe to repeat.
export async function hideGuestEntries(app, day, times){
  const auth = getAuth(appFor(app));
  await auth.authStateReady();
  if(!auth.currentUser) return; // this guest never filed anything
  const mine = await getDocs(query(collection(getFirestore(appFor(app)), 'leaderboardEntries'), where('uid', '==', auth.currentUser.uid), where('date', '==', day)));
  if(mine.metadata && mine.metadata.fromCache) throw new Error('offline');
  for(const d of mine.docs){
    const entry = d.data();
    if(entry.visible && times[entry.tier] === entry.timeMs) await setDoc(d.ref, { visible: false }, { merge: true });
  }
  await signOut(auth);
}
