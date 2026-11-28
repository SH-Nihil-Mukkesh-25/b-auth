import { initializeApp, type FirebaseApp } from "firebase/app";
import { initializeAppCheck, CustomProvider } from "firebase/app-check";
import { firebaseConfig, firebaseConfigured } from "./firebase.config";

let app: FirebaseApp | null = null;
type TokenSource = (appId: string) => Promise<{ token: string; expireTimeMillis: number }>;
let tokenSource: TokenSource = () => Promise.reject(new Error("NOT_PAIRED: no App Check token source"));

/** Where App Check tokens come from: the paired local server, reached through the background service worker. */
export function setAppCheckTokenSource(f: TokenSource) { tokenSource = f; }

/**
 * One Firebase app (in the offscreen document). App Check uses a custom provider whose tokens come from the paired
 * local server (minted with the service account). Tokens are only requested when a cloud call is made.
 */
export function firebaseApp(): FirebaseApp {
  if (!firebaseConfigured) throw new Error("Firebase not configured (src/firebase.config.ts)");
  if (!app) {
    app = initializeApp(firebaseConfig);
    initializeAppCheck(app, {
      provider: new CustomProvider({ getToken: () => tokenSource(firebaseConfig.appId) }),
      isTokenAutoRefreshEnabled: false,
    });
  }
  return app;
}
