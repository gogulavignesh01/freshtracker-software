
import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import {
  loginToFirebase,
  logoutFromFirebase,
} from "./firebaseAuth";
import { auth } from "./firebase";

export default function FirebaseLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [user, setUser] = useState(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setCheckingAuth(false);
    });

    return () => unsubscribe();
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();

    try {
      setLoading(true);
      setMessage("");

      await loginToFirebase(email, password);

      setPassword("");
      setMessage("Firebase authentication successful!");
    } catch (error) {
      setMessage("Login failed: " + error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logoutFromFirebase();
      setMessage("Logged out successfully.");
    } catch (error) {
      setMessage("Logout failed: " + error.message);
    }
  };

  if (checkingAuth) {
    return <section className="control-panel">Checking Firebase login...</section>;
  }

  return (
    <section className="control-panel">
      <h3>Firebase Authentication</h3>

      {user ? (
        <>
          <p>Authenticated successfully!</p>
          <p>User: {user.email}</p>
          <button type="button" onClick={handleLogout}>
            Logout
          </button>
        </>
      ) : (
        <form onSubmit={handleLogin}>
          <label>
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Enter device account email"
              required
            />
          </label>

          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              required
            />
          </label>

          <button type="submit" disabled={loading}>
            {loading ? "Signing in..." : "Login to Firebase"}
          </button>
        </form>
      )}

      {message && <p>{message}</p>}
    </section>
  );
}
