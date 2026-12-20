import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export const signInWithGoogle = () => signInWithPopup(firebaseAuth, googleAuthProvider);
export const signOutFirebase = () => signOut(firebaseAuth);

/**
 * Obtains a fresh short-lived Firebase ID token on demand without persisting raw tokens in localStorage.
 */
export async function getCurrentFirebaseIdToken(): Promise<string | null> {
  await firebaseAuth.authStateReady();
  const user = firebaseAuth.currentUser;
  if (!user) return null;
  return user.getIdToken();
}
