/**
 * FreshTracker's single physical ESP32 identity.
 * Keep this identifier stable: produce selection must never create devices.
 */
export const DEVICE_ID = "FRESHTRACKER-ESP32-01";

export const DEVICE_PATHS = Object.freeze({
  root: `devices/${DEVICE_ID}`,
  latest: `devices/${DEVICE_ID}/latest`,
  sensorReadings: `devices/${DEVICE_ID}/sensorReadings`,
  diagnostics: `devices/${DEVICE_ID}/diagnostics`,
  monitoring: `deviceControl/${DEVICE_ID}/monitoring`,
  gasThresholds: `deviceConfig/${DEVICE_ID}/gasThresholds`,
});

export const MONITORING_MODES = Object.freeze({
  SAFE: 900_000,
  CAUTION: 300_000,
  HIGH: 60_000,
  CRITICAL: 30_000,
});
