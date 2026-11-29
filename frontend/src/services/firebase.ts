// Firebase Authentication (Google sign-in). The Firebase SDK is loaded only when the button is
// used. The resulting ID token is exchanged with the AVerity backend, which verifies it and issues
// the normal AVerity session, so roles and permissions are still enforced server-side.
const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
};

export const firebaseConfigured = Boolean(config.apiKey && config.authDomain && config.projectId);

/** Opens the Google sign-in popup and returns a Firebase ID token. */
export async function signInWithGoogle(): Promise<string> {
  if (!firebaseConfigured) throw new Error("Firebase sign-in is not configured");
  const [{ initializeApp, getApps }, { getAuth, GoogleAuthProvider, signInWithPopup, signOut }] = await Promise.all([
    import("firebase/app"),
    import("firebase/auth"),
  ]);
  const app = getApps()[0] ?? initializeApp(config);
  const auth = getAuth(app);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const result = await signInWithPopup(auth, provider);
  const idToken = await result.user.getIdToken();
  // AVerity keeps its own session; the Firebase session is not needed after the exchange.
  await signOut(auth);
  return idToken;
}
