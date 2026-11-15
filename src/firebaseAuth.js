
import { signInWithEmailAndPassword, signOut } from "firebase/auth";
import { auth } from "./firebase";

// Sign in to Firebase
export async function loginToFirebase(email, password) {
  try {
    const userCredential = await signInWithEmailAndPassword(
      auth,
      email,
      password
    );

    return userCredential.user;
  } catch (error) {
    console.error("Firebase login failed:", error);
    throw error;
  }
}

// Sign out from Firebase
export async function logoutFromFirebase() {
  await signOut(auth);
}
