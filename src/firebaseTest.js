
import { ref, set, get } from "firebase/database";
import { database } from "./firebase";

export async function testFirebaseConnection() {
  try {
    const testRef = ref(database, "connectionTest");

    // Write sample data
    await set(testRef, {
      project: "FreshTracker",
      status: "Connected",
      message: "Firebase connection successful!",
      timestamp: Date.now()
    });

    // Read the data back
    const snapshot = await get(testRef);

    if (snapshot.exists()) {
      console.log("Firebase connection successful!");
      console.log("Data received:", snapshot.val());
      return snapshot.val();
    }

    console.log("No data found.");
    return null;

  } catch (error) {
    console.error("Firebase connection failed:", error);
    throw error;
  }
}
