
import { initializeApp } from "firebase/app";
import { getDatabase } from "firebase/database";
import { getAuth } from "firebase/auth";

const firebaseConfig = {
  apiKey: "AIzaSyBQOiT0-0SGAMftsQjhl9HFekz9PpinNOM",
  authDomain: "freshtracker-acfef.firebaseapp.com",
  databaseURL: "https://freshtracker-acfef-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "freshtracker-acfef",
  storageBucket: "freshtracker-acfef.firebasestorage.app",
  messagingSenderId: "194133796157",
  appId: "1:194133796157:web:e284c997fb131450cd9154",
  measurementId: "G-HCV5HLJBHQ"
};

const app = initializeApp(firebaseConfig);

export const database = getDatabase(app);

export const auth = getAuth(app);

export default app;
