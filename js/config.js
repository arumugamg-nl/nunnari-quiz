// =====================================================================
//  STEP 1 OF SETUP: paste your Firebase settings here.
//  Firebase console → Project settings (gear icon) → "Your apps" → Web app → "SDK setup and configuration" → Config
// =====================================================================
export const firebaseConfig = {
  apiKey: "AIzaSyC3laxTVBjWCQQRIc9b6mB_mAH-h7zoqgk",
  authDomain: "nunnari-academy-quiz.firebaseapp.com",
  projectId: "nunnari-academy-quiz",
  storageBucket: "nunnari-academy-quiz.firebasestorage.app",
  messagingSenderId: "216690542828",
  appId: "1:216690542828:web:06dcc305ba71f0bb1dfdc9"
};



// App settings you can change
export const APP = {
  name: "Nunnari Quiz",
  org: "Nunnari Academy",
  course: "AI-Powered Computing Foundations & Career Pathways",
  // Options students pick from on first login
  departments: ["AIDS – Batch 1", "AIDS – Batch 2", "B.Sc. AI", "B.Sc. CS", "BCA"],
  maxWarnings: 2,        // 2 warnings; the 3rd violation ends the quiz
  autosaveSeconds: 60,   // answers are saved to the database at most once a minute (every 2.5 min for a 75-min quiz); every click is also kept on the PC itself
};
