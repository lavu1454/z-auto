import { initializeApp, getApps, getApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, type Auth } from 'firebase/auth';

const configModules = import.meta.glob<{ default?: FirebaseOptions }>(
  '../../firebase-applet-config.json',
  { eager: true },
);

const rawConfig = Object.values(configModules)[0]?.default;
const firebaseConfig: FirebaseOptions | null =
  rawConfig && typeof rawConfig.apiKey === 'string' && typeof rawConfig.projectId === 'string'
    ? rawConfig
    : null;

const app = firebaseConfig
  ? getApps().length
    ? getApp()
    : initializeApp(firebaseConfig)
  : null;

export const firebaseAuth: Auth | null = app ? getAuth(app) : null;
export const googleAuthProvider = new GoogleAuthProvider();

export function isFirebaseClientConfigured(): boolean {
  return firebaseAuth !== null;
}

export const signInWithGoogle = () => {
  if (!firebaseAuth) {
    return Promise.reject(
      new Error('Firebase authentication is not configured in this environment.'),
    );
  }
  return signInWithPopup(firebaseAuth, googleAuthProvider);
};

export const signOutFirebase = async () => {
  if (!firebaseAuth) return;
  await signOut(firebaseAuth);
};

/**
 * Obtains a fresh short-lived Firebase ID token on demand without persisting raw tokens in localStorage.
 */
export async function getCurrentFirebaseIdToken(): Promise<string | null> {
  if (!firebaseAuth) return null;
  await firebaseAuth.authStateReady();
  const user = firebaseAuth.currentUser;
  if (!user) return null;
  return user.getIdToken();
}
