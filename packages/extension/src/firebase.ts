import { initializeApp, type FirebaseApp } from "firebase/app";
import { initializeAppCheck, CustomProvider } from "firebase/app-check";
import { firebaseConfig, firebaseConfigured } from "./firebase.config";
import { bridge } from "./bridge";

let app: FirebaseApp | null = null;

/**
 * One Firebase app for the extension. App Check uses a custom provider whose tokens come from the paired local
 * server (minted with the service account). Tokens are only requested when a cloud call is made.
 */
export function firebaseApp(): FirebaseApp {
  if (!firebaseConfigured) throw new Error("Firebase not configured (src/firebase.config.ts)");
  if (!app) {
    app = initializeApp(firebaseConfig);
    initializeAppCheck(app, {
      provider: new CustomProvider({ getToken: () => bridge.appCheckToken(firebaseConfig.appId) }),
      isTokenAutoRefreshEnabled: false,
    });
  }
  return app;
}
