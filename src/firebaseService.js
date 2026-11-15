import {
  ref,
  push,
  set,
  onValue,
} from "firebase/database";

import { database } from "./firebase";

export async function uploadShipmentData(shipmentId, shipmentData) {
  try {
    const shipmentRef = ref(
      database,
      `shipments/${shipmentId}/sensorReadings`
    );

    const newReadingRef = push(shipmentRef);

    await set(newReadingRef, {
      ...shipmentData,
      timestamp: Date.now(),
    });

    console.log("Shipment data uploaded successfully!");

    return newReadingRef.key;
  } catch (error) {
    console.error("Shipment upload failed:", error);
    throw error;
  }
}
// Retrieve shipment readings from Firebase in real time
export function subscribeToShipmentReadings(
  shipmentId,
  callback
) {
  const readingsRef = ref(
    database,
    `shipments/${shipmentId}/sensorReadings`
  );

  const unsubscribe = onValue(
    readingsRef,
    (snapshot) => {
      const data = snapshot.val() || {};

      const readings = Object.entries(data)
        .map(([id, reading]) => ({
          id,
          ...reading,
        }))
        .sort(
          (a, b) =>
            (b.timestamp || 0) -
            (a.timestamp || 0)
        );

      callback(readings);
    },
    (error) => {
      console.error(
        "Firebase reading retrieval failed:",
        error
      );
    }
  );

  return unsubscribe;
}

export function subscribeToAllShipmentReadings(callback) {
  const shipmentsRef = ref(database, "shipments");

  const unsubscribe = onValue(
    shipmentsRef,
    (snapshot) => {
      const data = snapshot.val() || {};

      const readings = Object.entries(data).flatMap(
        ([shipmentId, shipment]) => {
          const sensorReadings = shipment?.sensorReadings || {};

          return Object.entries(sensorReadings).map(
            ([id, reading]) => ({
              id,
              shipmentId,
              ...reading,
            })
          );
        }
      );

      readings.sort(
        (a, b) => (b.timestamp || 0) - (a.timestamp || 0)
      );

      callback(readings);
    },
    (error) => {
      console.error("Firebase history retrieval failed:", error);
    }
  );

  return unsubscribe;
}
