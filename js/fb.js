// Firebase setup shared by the student and trainer pages.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where,
  getDocs, onSnapshot, serverTimestamp, writeBatch, arrayUnion,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./config.js";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export function googleSignIn(domainHint) {
  const p = new GoogleAuthProvider();
  const params = { prompt: "select_account" };
  if (domainHint) params.hd = domainHint;
  p.setCustomParameters(params);
  return signInWithPopup(auth, p);
}

export {
  signOut, onAuthStateChanged, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query,
  where, getDocs, onSnapshot, serverTimestamp, writeBatch, arrayUnion,
};
