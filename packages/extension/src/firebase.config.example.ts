// Copy to firebase.config.ts (the build does this automatically if the file is missing).
// firebase.config.ts is git-ignored. Values come from Firebase console > Project settings > Your apps > Web app.
// Leave the strings empty to run fully local: the cloud step is then disabled and Gemini Nano still works.
export const firebaseConfig = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  appId: "",
};
export const firebaseConfigured = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId);
