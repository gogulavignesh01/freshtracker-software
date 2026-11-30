
import {
  ref,
  push,
  set,
  onValue,
  update,
} from "firebase/database";

import { database } from "./firebase";
import { DEVICE_ID, DEVICE_PATHS, MONITORING_MODES } from "./config/device";

// ==========================================
// VALIDATION
// ==========================================

function validateShipmentId(shipmentId) {
  if (
    typeof shipmentId !== "string" ||
    !shipmentId.trim() ||
    shipmentId.includes("/")
  ) {
    throw new Error("A valid shipment ID is required.");
  }
}

// ==========================================
// ADAPTIVE MONITORING COMMAND
// ==========================================

export async function writeMonitoringCommand(
  monitoringIntervalMs,
  mode
) {
  const normalizedMode = String(mode || "").toUpperCase();
  const expectedInterval = MONITORING_MODES[normalizedMode];
  const interval = Number(monitoringIntervalMs);

  if (!expectedInterval || interval !== expectedInterval) {
    throw new Error("Monitoring mode and interval do not match a supported profile.");
  }

  const commandRef = ref(
    database,
    DEVICE_PATHS.monitoring
  );

  await set(commandRef, {
    deviceId: DEVICE_ID,
    commandVersion: 1,
    monitoringIntervalMs: interval,
    mode: normalizedMode,
    updatedAt: Date.now(),
  });

  return true;
}

// ==========================================
// DEVICE-LEVEL LIVE SENSOR STREAM
// ==========================================

export function subscribeToLatestDeviceReading(
  callback,
  onError = console.error
) {
  if (typeof callback !== "function") {
    throw new Error("A device-reading callback is required.");
  }

  return onValue(
    ref(database, DEVICE_PATHS.latest),
    (snapshot) => {
      const value = snapshot.val();
      callback(
        value && typeof value === "object"
          ? { ...value, deviceId: value.deviceId || DEVICE_ID }
          : null
      );
    },
    (error) => {
      console.error("Latest device reading subscription failed:", error);
      onError(error);
    }
  );
}

export function subscribeToDeviceReadings(
  callback,
  onError = console.error
) {
  if (typeof callback !== "function") {
    throw new Error("A device-readings callback is required.");
  }

  return onValue(
    ref(database, DEVICE_PATHS.sensorReadings),
    (snapshot) => {
      const data = snapshot.val() || {};
      const readings = Object.entries(data)
        .filter(([, reading]) => reading && typeof reading === "object")
        .map(([id, reading]) => ({
          ...reading,
          id,
          deviceId: reading.deviceId || DEVICE_ID,
        }))
        .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
      callback(readings);
    },
    (error) => {
      console.error("Device readings subscription failed:", error);
      onError(error);
    }
  );
}

// ==========================================
// UPLOAD SHIPMENT DATA
// ==========================================

export async function uploadShipmentData(
  shipmentId,
  shipmentData
) {
  validateShipmentId(shipmentId);

  if (!shipmentData || typeof shipmentData !== "object") {
    throw new Error("Invalid shipment data.");
  }

  const shipmentRef = ref(
    database,
    `shipments/${shipmentId}/sensorReadings`
  );

  const newReadingRef = push(shipmentRef);

  await set(newReadingRef, {
    ...shipmentData,
    shipmentId,
    timestamp: Date.now(),
  });

  console.log("Shipment uploaded:", newReadingRef.key);

  return newReadingRef.key;
}

// ==========================================
// LOG SHIPMENT EVENTS
// ==========================================

export async function logShipmentEvent(
  shipmentId,
  eventType,
  title,
  message,
  severity = "INFO",
  metadata = {}
) {
  validateShipmentId(shipmentId);

  const eventsRef = ref(
    database,
    `shipments/${shipmentId}/eventLogs`
  );

  const newEventRef = push(eventsRef);

  const event = {
    shipmentId,
    eventType: String(eventType),
    title: String(title),
    message: String(message),
    severity: String(severity).toUpperCase(),
    metadata:
      metadata && typeof metadata === "object"
        ? metadata
        : {},
    timestamp: Date.now(),
  };

  await set(newEventRef, event);

  console.log("Shipment event logged:", event);

  return newEventRef.key;
}

// ==========================================
// LOG AUTOMATIC ALERT
// ==========================================

export async function logShipmentAlert(
  shipmentId,
  alertMessage,
  severity = "WARNING",
  metadata = {}
) {
  return logShipmentEvent(
    shipmentId,
    "SENSOR_ALERT",
    "Shipment Alert",
    alertMessage,
    severity,
    metadata
  );
}

// ==========================================
// SHIPMENT LIFECYCLE STATUS
// ==========================================

export function subscribeToShipmentStatus(
  shipmentId,
  callback,
  onError = console.error
) {
  validateShipmentId(shipmentId);

  return onValue(
    ref(database, `shipments/${shipmentId}/status`),
    (snapshot) => {
      const statusRecord = snapshot.val();
      callback(
        statusRecord && typeof statusRecord === "object"
          ? statusRecord
          : { status: "In Transit" }
      );
    },
    (error) => {
      console.error("Shipment status subscription failed:", error);
      onError(error);
    }
  );
}

export async function updateShipmentStatus(
  shipmentId,
  status,
  updatedBy = "dashboard"
) {
  validateShipmentId(shipmentId);

  const allowedStatuses = ["In Transit", "Delayed", "Delivered"];
  if (!allowedStatuses.includes(status)) {
    throw new Error("Unsupported shipment status.");
  }

  const updatedAt = Date.now();
  await set(ref(database, `shipments/${shipmentId}/status`), {
    shipmentId,
    status,
    updatedBy,
    updatedAt,
  });

  await update(ref(database, `shipmentDirectory/${shipmentId}`), {
    status,
    updatedBy,
    updatedAt,
  });

  return true;
}

// ==========================================
// SUBSCRIBE TO SHIPMENT EVENTS
// ==========================================

export function subscribeToShipmentEvents(
  shipmentId,
  callback,
  onError = console.error
) {
  validateShipmentId(shipmentId);

  const eventsRef = ref(
    database,
    `shipments/${shipmentId}/eventLogs`
  );

  return onValue(
    eventsRef,
    (snapshot) => {
      const data = snapshot.val() || {};

      const events = Object.entries(data)
        .filter(
          ([, event]) =>
            event && typeof event === "object"
        )
        .map(([id, event]) => ({
          ...event,
          id,
          shipmentId,
        }))
        .sort(
          (a, b) =>
            Number(b.timestamp || 0) -
            Number(a.timestamp || 0)
        );

      callback(events);
    },
    (error) => {
      console.error("Event subscription failed:", error);
      onError(error);
    }
  );
}

// ==========================================
// NORMALIZE FIREBASE READINGS
// ==========================================

function normalizeReadings(data, shipmentId) {
  if (!data || typeof data !== "object") {
    return [];
  }

  return Object.entries(data)
    .filter(
      ([, reading]) =>
        reading && typeof reading === "object"
    )
    .map(([id, reading]) => ({
      ...reading,
      id,
      shipmentId,
    }))
    .sort((a, b) => {
      // Prefer actual timestamp.
      // Device uptime is only a fallback because it resets
      // whenever the ESP32 restarts.
      const timeA = Number(
        a.timestamp ?? a.deviceUptimeMs ?? 0
      );

      const timeB = Number(
        b.timestamp ?? b.deviceUptimeMs ?? 0
      );

      return timeB - timeA;
    });
}

// ==========================================
// SUBSCRIBE TO ONE SHIPMENT
// ==========================================

export function subscribeToShipmentReadings(
  shipmentId,
  callback,
  onError = console.error
) {
  validateShipmentId(shipmentId);

  const readingsRef = ref(
    database,
    `shipments/${shipmentId}/sensorReadings`
  );

  return onValue(
    readingsRef,
    (snapshot) => {
      callback(
        normalizeReadings(snapshot.val(), shipmentId)
      );
    },
    (error) => {
      console.error(
        "Shipment subscription failed:",
        error
      );

      onError(error);
    }
  );
}

// ==========================================
// SUBSCRIBE TO ALL SHIPMENTS
// ==========================================

export function subscribeToAllShipmentReadings(
  callback,
  onError = console.error
) {
  const shipmentsRef = ref(database, "shipments");

  return onValue(
    shipmentsRef,
    (snapshot) => {
      const data = snapshot.val() || {};
      const readings = [];

      Object.entries(data).forEach(
        ([shipmentId, shipment]) => {
          const shipmentReadings = normalizeReadings(
            shipment?.sensorReadings,
            shipmentId
          );

          readings.push(...shipmentReadings);
        }
      );

      readings.sort(
        (a, b) =>
          Number(b.timestamp ?? b.deviceUptimeMs ?? 0) -
          Number(a.timestamp ?? a.deviceUptimeMs ?? 0)
      );

      callback(readings);
    },
    (error) => {
      console.error(
        "Firebase reading retrieval failed:",
        error
      );

      onError(error);
    }
  );
}

// ==========================================
// SUBSCRIBE TO ALL SHIPMENT EVENTS
// ==========================================

export function subscribeToAllShipmentEvents(
  callback,
  onError = console.error
) {
  const shipmentsRef = ref(database, "shipments");

  return onValue(
    shipmentsRef,
    (snapshot) => {
      const data = snapshot.val() || {};
      const events = [];

      Object.entries(data).forEach(
        ([shipmentId, shipment]) => {
          const eventData = shipment?.eventLogs || {};

          Object.entries(eventData).forEach(
            ([id, event]) => {
              if (!event || typeof event !== "object") {
                return;
              }

              events.push({
                ...event,
                id,
                shipmentId,
              });
            }
          );
        }
      );

      events.sort(
        (a, b) =>
          Number(b.timestamp || 0) -
          Number(a.timestamp || 0)
      );

      callback(events);
    },
    (error) => {
      console.error(
        "All shipment events retrieval failed:",
        error
      );

      onError(error);
    }
  );
}
