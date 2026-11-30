
import { useEffect, useState, useRef, useMemo } from "react";

import {
  logShipmentEvent,
  logShipmentAlert,
  uploadShipmentData,
  subscribeToShipmentReadings,
  subscribeToLatestDeviceReading,
  subscribeToShipmentEvents,
  subscribeToShipmentStatus,
  updateShipmentStatus,
  writeMonitoringCommand,
} from "./firebaseService";

import { DEVICE_ID } from "./config/device";

import FirebaseLogin from "./FirebaseLogin";

import { onAuthStateChanged } from "firebase/auth";
import { auth } from "./firebase";

import { produceProfiles } from "./data/produceprofiles";
import { initialShipmentData } from "./data/shipmentData";

import { calculateProduceRisk } from "./utils/riskEngine";
import { calculateDistanceIntelligence } from "./utils/distanceIntelligence";

import SensorCard from "./components/SensorCard";
import FreshnessGauge from "./components/FreshnessGauge";
import RiskBreakdown from "./components/RiskBreakdown";
import RiskValidationReport from "./components/RiskValidationReport";
import ShipmentAnalytics from "./components/ShipmentAnalytics";
import OperationsCenter from "./components/OperationsCenter";

import { testFirebaseConnection } from "./firebaseTest";

export default function App() {
  const [notificationPermission, setNotificationPermission] = useState(() =>
    typeof window !== "undefined" && "Notification" in window
      ? window.Notification.permission
      : "unsupported"
  );

  // ==========================================
  // NOTIFICATION PERMISSION
  // ==========================================

  const enableNotifications = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setNotificationPermission("unsupported");
      alert("Browser notifications are not supported.");
      return;
    }

    try {
      const permission = await Notification.requestPermission();
      setNotificationPermission(permission);

      if (permission === "granted") {
        new Notification("FreshTracker", {
          body: "Shipment monitoring notifications enabled!",
        });
      } else if (permission === "denied") {
        alert("Notifications are blocked for this site. Allow them in your browser site settings.");
      }
    } catch (error) {
      console.error("Notification permission error:", error);
      setNotificationPermission(
        typeof Notification !== "undefined" ? Notification.permission : "unsupported"
      );
    }
  };

  // ==========================================
  // REFS
  // ==========================================

  const previousRiskMode = useRef(null);
  const previousRiskShipment = useRef(initialShipmentData.shipmentId);
  const lastLoggedAlertSignature = useRef("");
  const activeShipmentRef = useRef(initialShipmentData.shipmentId);

  // ==========================================
  // APPLICATION STATES
  // ==========================================

  const [uploadingShipment, setUploadingShipment] = useState(false);
  const [shipmentUploadStatus, setShipmentUploadStatus] = useState("");

  const [monitoringMode, setMonitoringMode] = useState("STARTUP");

  const [shipment, setShipment] = useState(initialShipmentData);
  const [selectedProduce, setSelectedProduce] = useState("okra");

  // Firebase
  const [firebaseStatus, setFirebaseStatus] = useState("Not tested");
  const [testingFirebase, setTestingFirebase] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [operationPermission, setOperationPermission] = useState({ uid: null, allowed: false });
  const canManageOperations = Boolean(firebaseUser && operationPermission.uid === firebaseUser.uid && operationPermission.allowed);

  // Sensor readings
  const [firebaseReadings, setFirebaseReadings] = useState([]);
  const [loadedReadingKey, setLoadedReadingKey] = useState(null);
  const [latestHardwareReading, setLatestHardwareReading] = useState(null);

  // Shipment events
  const [shipmentEvents, setShipmentEvents] = useState([]);
  const [loadedEventKey, setLoadedEventKey] = useState(null);
  const [shipmentStatus, setShipmentStatus] = useState("In Transit");
  const [loadedStatusKey, setLoadedStatusKey] = useState(null);
  const [shipmentStatusMessage, setShipmentStatusMessage] = useState("");
  const [updatingShipmentStatus, setUpdatingShipmentStatus] = useState(false);

  // Distance intelligence
  const [distanceTravelledKm, setDistanceTravelledKm] = useState(0);
  const [totalRouteKm, setTotalRouteKm] = useState("");
  const [riskHistory, setRiskHistory] = useState([]);
  const [confirmedSpoiled, setConfirmedSpoiled] = useState(false);

  // Load-cell calibration
  const [weightTareOffset, setWeightTareOffset] = useState("");
  const [weightCalibrationFactor, setWeightCalibrationFactor] = useState("");
  const [knownWeightGrams, setKnownWeightGrams] = useState("");
  const [calibrationStatus, setCalibrationStatus] = useState("Not calibrated");

  // ==========================================
  // HELPERS
  // ==========================================

  const validNumber = (value) =>
    value !== null &&
    value !== undefined &&
    value !== "" &&
    Number.isFinite(Number(value));

  const getRiskMode = (score) => {
    if (score === null || score === undefined || score === "" || !Number.isFinite(Number(score))) return null;
    if (score >= 75) return "CRITICAL";
    if (score >= 50) return "HIGH";
    if (score >= 25) return "CAUTION";
    return "SAFE";
  };

  const notify = (title, body) => {
    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      try {
        new Notification(title, { body });
      } catch (error) {
        console.error("Notification error:", error);
      }
    }
  };

  // ==========================================
  // FIREBASE AUTHENTICATION
  // ==========================================

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
    });

    return () => unsubscribe();
  }, []);

  // Resolve write permissions from trusted Firebase custom claims.
  useEffect(() => {
    let active = true;
    if (!firebaseUser) return () => { active = false; };
    firebaseUser.getIdTokenResult()
      .then((token) => {
        if (!active) return;
        const role = String(token.claims.role || token.claims.freshTrackerRole || "").toLowerCase();
        setOperationPermission({ uid: firebaseUser.uid, allowed: role === "operator" || role === "admin" });
      })
      .catch((error) => {
        console.error("Firebase role claim lookup failed:", error);
        if (active) setOperationPermission({ uid: firebaseUser.uid, allowed: false });
      });
    return () => { active = false; };
  }, [firebaseUser]);

  // ==========================================
  // FIREBASE SHIPMENT HISTORY SUBSCRIPTION
  // Shipment history follows the selected shipment.
  // ==========================================

  useEffect(() => {
    if (!firebaseUser || !shipment.shipmentId) {
      return;
    }

    let isActive = true;
    const subscriptionKey = `${firebaseUser.uid}:${shipment.shipmentId}`;

    const unsubscribe = subscribeToShipmentReadings(
      shipment.shipmentId,
      (readings) => {
        if (!isActive) return;
        setFirebaseReadings(readings);
        setLoadedReadingKey(subscriptionKey);
      },
      (error) => {
        if (!isActive) return;
        console.error("Firebase shipment-history listener:", error);
        setLoadedReadingKey(subscriptionKey);
      }
    );

    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [firebaseUser, shipment.shipmentId]);

  // ==========================================
  // PHYSICAL ESP32 DEVICE SUBSCRIPTION
  // Independent of selected produce and shipment.
  // ==========================================

  useEffect(() => {
    if (!firebaseUser) {
      return;
    }

    let isActive = true;

    const unsubscribe = subscribeToLatestDeviceReading(
      (reading) => {
        if (!isActive) return;
        setLatestHardwareReading(reading);
      },
      (error) => {
        if (!isActive) return;
        console.error(`ESP32 (${DEVICE_ID}) listener failed:`, error);
      }
    );

    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [firebaseUser]);

  // ==========================================
  // FIREBASE SHIPMENT EVENT SUBSCRIPTION
  // ==========================================

  useEffect(() => {
    if (!firebaseUser || !shipment.shipmentId) {
      return;
    }

    let isActive = true;
    const subscriptionKey = `${firebaseUser.uid}:${shipment.shipmentId}`;

    const unsubscribe = subscribeToShipmentEvents(
      shipment.shipmentId,
      (events) => {
        if (!isActive) return;

        setShipmentEvents(events);
        setLoadedEventKey(subscriptionKey);
      },
      (error) => {
        if (!isActive) return;

        console.error("Firebase event listener:", error);
        setLoadedEventKey(subscriptionKey);
      }
    );

    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [firebaseUser, shipment.shipmentId]);

  // ==========================================
  // FIREBASE SHIPMENT STATUS SUBSCRIPTION
  // ==========================================

  useEffect(() => {
    if (!firebaseUser || !shipment.shipmentId) {
      return;
    }

    let isActive = true;
    const subscriptionKey = `${firebaseUser.uid}:${shipment.shipmentId}`;

    const unsubscribe = subscribeToShipmentStatus(
      shipment.shipmentId,
      (statusRecord) => {
        if (!isActive) return;
        setShipmentStatus(statusRecord?.status || "In Transit");
        setLoadedStatusKey(subscriptionKey);
      },
      (error) => {
        if (!isActive) return;
        console.error("Firebase shipment-status listener:", error);
        setLoadedStatusKey(subscriptionKey);
      }
    );

    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [firebaseUser, shipment.shipmentId]);

  // ==========================================
  // PRODUCE SELECTION
  // ==========================================

  const updateProduce = (value) => {
    if (!produceProfiles[value]) return;

    const newShipmentId =
      `${value.toUpperCase()}-2026-001`;

    activeShipmentRef.current = newShipmentId;
    previousRiskShipment.current = newShipmentId;
    previousRiskMode.current = null;
    lastLoggedAlertSignature.current = "";

    setSelectedProduce(value);

    setShipment((previous) => ({
      ...previous,
      produce: value,
      shipmentId: newShipmentId,
    }));

    setMonitoringMode("STARTUP");
    setRiskHistory([]);
    setDistanceTravelledKm(0);
    setConfirmedSpoiled(false);

    setFirebaseReadings([]);
    setShipmentEvents([]);
  };

  // ==========================================
  // LIVE HARDWARE VALUES
  // ==========================================

  const currentFirebaseKey =
    firebaseUser && shipment.shipmentId
      ? `${firebaseUser.uid}:${shipment.shipmentId}`
      : null;
  const readingLoading =
    Boolean(currentFirebaseKey) && loadedReadingKey !== currentFirebaseKey;
  const eventLoading =
    Boolean(currentFirebaseKey) && loadedEventKey !== currentFirebaseKey;
  const statusLoading =
    Boolean(currentFirebaseKey) && loadedStatusKey !== currentFirebaseKey;
  const visibleShipmentStatus =
    currentFirebaseKey && loadedStatusKey === currentFirebaseKey
      ? shipmentStatus
      : "In Transit";

  const visibleFirebaseReadings =
    currentFirebaseKey && loadedReadingKey === currentFirebaseKey
      ? firebaseReadings
      : [];
  const visibleShipmentEvents =
    currentFirebaseKey && loadedEventKey === currentFirebaseKey
      ? shipmentEvents
      : [];

  const hardware = firebaseUser ? latestHardwareReading : null;

  const gpsValid =
    hardware?.gpsValid === true &&
    validNumber(hardware?.latitude) &&
    validNumber(hardware?.longitude);

  const sensorStatus = {
    dht11:
      validNumber(hardware?.temperature) &&
      validNumber(hardware?.humidity),

    mq135: validNumber(hardware?.mq135ADC),

    mq3: validNumber(hardware?.mq3ADC),

    mpu6500:
      validNumber(hardware?.acceleration) &&
      validNumber(hardware?.dynamicAcceleration),

    hx711:
      hardware?.weightReady === true &&
      validNumber(hardware?.weightRaw),

    gps: gpsValid,

    sim800l: false,
  };

  const hardwareConnected = Boolean(hardware);

  // ==========================================
  // RISK CALCULATION
  // ==========================================

  const risk = calculateProduceRisk({
    ...shipment,
    produce: selectedProduce,
    hardware: latestHardwareReading,
  });

  // ==========================================
  // PHASE 2: ADAPTIVE MONITORING
  // ==========================================

  useEffect(() => {
    if (!canManageOperations) return;

    const score = Number(risk.riskScore);
    if (!Number.isFinite(score)) return;

    let nextMode = getRiskMode(score);
    if (!nextMode) return;

    // Hysteresis to reduce rapid mode switching.
    if (monitoringMode === "CRITICAL" && score > 70) {
      nextMode = "CRITICAL";
    } else if (
      monitoringMode === "HIGH" &&
      score > 45 &&
      score < 75
    ) {
      nextMode = "HIGH";
    } else if (
      monitoringMode === "CAUTION" &&
      score > 20 &&
      score < 50
    ) {
      nextMode = "CAUTION";
    }

    const intervals = {
      SAFE: 900000,
      CAUTION: 300000,
      HIGH: 60000,
      CRITICAL: 30000,
    };

    if (nextMode === monitoringMode) return;

    let cancelled = false;

    console.log("Sending adaptive monitoring command:", {
      deviceId: DEVICE_ID,
      riskScore: score,
      mode: nextMode,
      interval: intervals[nextMode],
    });

    writeMonitoringCommand(
      intervals[nextMode],
      nextMode
    )
      .then(() => {
        if (cancelled) return;

        console.log("Monitoring command successfully written.");
        setMonitoringMode(nextMode);
      })
      .catch((error) => {
        console.error("Monitoring command failed:", error);
      });

    return () => {
      cancelled = true;
    };
  }, [
    risk.riskScore,
    monitoringMode,
    firebaseUser,
    canManageOperations,
  ]);

  // ==========================================
  // PHASE 3: AUTOMATIC RISK CHANGE LOGGING
  // ==========================================

  useEffect(() => {
    if (!canManageOperations || !shipment.shipmentId) return;

    const score = Number(risk.riskScore);

    if (!Number.isFinite(score) || score < 0 || score > 100) return;

    // Shipment changes always establish a fresh baseline.
    if (previousRiskShipment.current !== shipment.shipmentId) {
      previousRiskShipment.current = shipment.shipmentId;
      previousRiskMode.current = null;
      lastLoggedAlertSignature.current = "";
    }

    const currentMode = getRiskMode(score);
    if (!currentMode) return;

    // First reading establishes the baseline.
    if (previousRiskMode.current === null) {
      previousRiskMode.current = currentMode;
      return;
    }

    if (previousRiskMode.current === currentMode) return;

    const previousMode = previousRiskMode.current;

    // Update immediately to prevent duplicate event writes.
    previousRiskMode.current = currentMode;

    const eventData = {
      riskScore: score,
      previousRiskMode: previousMode,
      currentRiskMode: currentMode,
      produce: selectedProduce,
      temperature: hardware?.temperature ?? null,
      humidity: hardware?.humidity ?? null,
      shipmentId: shipment.shipmentId,
    };

    logShipmentEvent(
      shipment.shipmentId,
      "RISK_LEVEL_CHANGED",
      `Risk level changed: ${previousMode} to ${currentMode}`,
      `Shipment risk score is now ${score}/100.`,
      currentMode === "CRITICAL" || currentMode === "HIGH"
        ? "critical"
        : "warning",
      eventData
    ).catch((error) => {
      console.error("Risk event logging failed:", error);
    });

    notify(
      `FreshTracker: ${currentMode}`,
      `Shipment risk changed from ${previousMode} to ${currentMode}. Score: ${score}/100.`
    );
  }, [
    risk.riskScore,
    firebaseUser,
    canManageOperations,
    shipment.shipmentId,
    selectedProduce,
    hardware,
  ]);

  // ==========================================
  // DISTANCE INTELLIGENCE
  // ==========================================

  const distanceIntelligence = calculateDistanceIntelligence({
    riskScore: risk.riskScore,
    distanceTravelledKm,
    totalRouteKm:
      totalRouteKm === "" ? null : Number(totalRouteKm),
    riskHistory,
    confirmedSpoiled,
  });

  // ==========================================
  // SENSOR SIMULATION
  // ==========================================

  const updateSensor = (field, value) => {
    setShipment((previous) => ({
      ...previous,
      [field]: Number(value),
    }));
  };

  // ==========================================
  // LOAD CELL CALIBRATION
  // ==========================================

  const currentWeightRaw =
    hardware?.weightReady === true &&
    validNumber(hardware?.weightRaw)
      ? Number(hardware.weightRaw)
      : null;

  const handleWeightTare = () => {
    if (currentWeightRaw === null) {
      setCalibrationStatus(
        "Waiting for valid HX711 reading"
      );
      return;
    }

    setWeightTareOffset(String(currentWeightRaw));
    setWeightCalibrationFactor("");
    setKnownWeightGrams("");

    setCalibrationStatus(
      "Zero offset captured. Reference weight required."
    );
  };

  const handleWeightCalibration = () => {
    if (currentWeightRaw === null) {
      setCalibrationStatus("Waiting for HX711 reading");
      return;
    }

    if (weightTareOffset === "") {
      setCalibrationStatus(
        "Set empty platform zero first"
      );
      return;
    }

    if (
      knownWeightGrams.trim() === "" ||
      !Number.isFinite(Number(knownWeightGrams)) ||
      Number(knownWeightGrams) <= 0
    ) {
      setCalibrationStatus(
        "Enter a valid reference weight"
      );
      return;
    }

    const rawDifference =
      currentWeightRaw - Number(weightTareOffset);

    if (rawDifference === 0) {
      setCalibrationStatus(
        "No raw reading change. Check load cell."
      );
      return;
    }

    const factor =
      rawDifference / Number(knownWeightGrams);

    if (!Number.isFinite(factor) || factor === 0) {
      setCalibrationStatus(
        "Invalid calibration factor"
      );
      return;
    }

    setWeightCalibrationFactor(String(factor));

    setCalibrationStatus(
      "Factor calculated. Verification required."
    );
  };

  const calibratedWeightGrams =
    currentWeightRaw !== null &&
    weightTareOffset !== "" &&
    weightCalibrationFactor !== "" &&
    Number(weightCalibrationFactor) !== 0
      ? (currentWeightRaw - Number(weightTareOffset)) /
        Number(weightCalibrationFactor)
      : null;

  const calibratedWeightKg =
    calibratedWeightGrams !== null
      ? calibratedWeightGrams / 1000
      : null;

  // ==========================================
  // FIREBASE CONNECTION TEST
  // ==========================================

  const handleFirebaseTest = async () => {
    try {
      setTestingFirebase(true);
      setFirebaseStatus("Connecting...");

      await testFirebaseConnection();

      setFirebaseStatus("Connected successfully!");
    } catch (error) {
      console.error("Firebase test error:", error);
      setFirebaseStatus(
        "Connection failed. Check console."
      );
    } finally {
      setTestingFirebase(false);
    }
  };

  // ==========================================
  // SHIPMENT UPLOAD
  // ==========================================

  const handleShipmentUpload = async () => {
    if (!canManageOperations) {
      setShipmentUploadStatus("An operator or admin role is required to upload shipment data.");
      return;
    }
    try {
      setUploadingShipment(true);
      setShipmentUploadStatus("");

      const shipmentData = {
        produce: selectedProduce,
        shipmentStatus: visibleShipmentStatus,

        shipmentDetails: {
          shipmentId: shipment.shipmentId,
          maturity: shipment.maturity,
          initialQuality: shipment.initialQuality,
          packaging: shipment.packaging,
          origin: shipment.origin,
          destination: shipment.destination,
        },

        sensors: {
          temperature: {
            value: shipment.temperature,
            unit: "°C",
            source: "Dashboard Simulation",
          },

          humidity: {
            value: shipment.humidity,
            unit: "%",
            source: "Dashboard Simulation",
          },

          mq135: {
            value: shipment.mq135 ?? 0,
            unit: "Raw ADC",
            source: "Dashboard Simulation",
          },

          mq3: {
            value: shipment.mq3 ?? 0,
            unit: "Raw ADC",
            source: "Dashboard Simulation",
          },

          shock: {
            events: shipment.shockCount,
            source: "Dashboard Simulation",
          },

          weight: {
            value: shipment.weightKg,
            unit: "kg",
            source: "Dashboard Simulation",
          },

          gps: {
            latitude: shipment.latitude,
            longitude: shipment.longitude,
          },
        },

        intelligence: {
          riskScore: risk.riskScore,
          freshnessIndex: risk.freshnessIndex,
          riskStatus: risk.status,
          distanceTravelledKm,
          confirmedSpoiled,
        },
      };

      const readingId = await uploadShipmentData(
        shipment.shipmentId,
        shipmentData
      );

      setShipmentUploadStatus(
        `Upload successful! Reading ID: ${readingId}`
      );

      await logShipmentEvent(
        shipment.shipmentId,
        "SHIPMENT_DATA_UPLOADED",
        "Dashboard shipment data uploaded",
        "A simulated shipment reading was uploaded to Firebase.",
        "info",
        {
          readingId,
          produce: selectedProduce,
          riskScore: risk.riskScore,
        }
      );
    } catch (error) {
      console.error("Shipment upload error:", error);

      setShipmentUploadStatus(
        "Upload failed: " + error.message
      );
    } finally {
      setUploadingShipment(false);
    }
  };

  // ==========================================
  // UPDATE SHIPMENT LIFECYCLE STATUS
  // ==========================================

  const handleShipmentStatusChange = async (nextStatus) => {
    const allowedStatuses = ["In Transit", "Delayed", "Delivered"];

    if (!allowedStatuses.includes(nextStatus) || !firebaseUser || !canManageOperations) {
      setShipmentStatusMessage("An operator or admin role is required to change shipment status.");
      return;
    }

    if (visibleShipmentStatus === "Delivered" && nextStatus !== "Delivered") {
      setShipmentStatusMessage("A delivered shipment cannot be moved back to an earlier status.");
      return;
    }

    if (nextStatus === visibleShipmentStatus) return;

    const previousStatus = visibleShipmentStatus;

    try {
      setUpdatingShipmentStatus(true);
      setShipmentStatusMessage("");

      await updateShipmentStatus(
        shipment.shipmentId,
        nextStatus,
        firebaseUser.email || firebaseUser.uid
      );

      await logShipmentEvent(
        shipment.shipmentId,
        "SHIPMENT_STATUS_CHANGED",
        `Shipment status: ${nextStatus}`,
        `Shipment status changed from ${previousStatus} to ${nextStatus}.`,
        nextStatus === "Delayed" ? "warning" : "info",
        {
          previousStatus,
          currentStatus: nextStatus,
          updatedBy: firebaseUser.email || firebaseUser.uid,
        }
      );

      setShipmentStatus(nextStatus);
      setShipmentStatusMessage(`Shipment status saved: ${nextStatus}`);
    } catch (error) {
      console.error("Shipment status update failed:", error);
      setShipmentStatusMessage(`Could not save shipment status: ${error.message}`);
    } finally {
      setUpdatingShipmentStatus(false);
    }
  };

  // ==========================================
  // RECORD RISK OBSERVATION
  // ==========================================

  const recordReading = () => {
    setRiskHistory((previous) => {
      const updated = [
        ...previous.filter(
          (item) =>
            item.distanceKm !== distanceTravelledKm
        ),
        {
          distanceKm: distanceTravelledKm,
          riskScore: risk.riskScore,
          timestamp: new Date().toISOString(),
        },
      ];

      return updated.sort(
        (a, b) => a.distanceKm - b.distanceKm
      );
    });

    if (canManageOperations) {
      logShipmentEvent(
        shipment.shipmentId,
        "RISK_OBSERVATION_RECORDED",
        "Risk observation recorded",
        `Risk score ${risk.riskScore}/100 recorded at ${distanceTravelledKm} km.`,
        "info",
        {
          riskScore: risk.riskScore,
          distanceTravelledKm,
          produce: selectedProduce,
        }
      ).catch((error) => {
        console.error("Observation event error:", error);
      });
    }
  };

  // ==========================================
  // SHIPMENT ALERTS
  // ==========================================

  const profile = produceProfiles[selectedProduce];

  // Use ESP32 readings whenever valid.
  // Otherwise, use dashboard simulation values.

  const alertTemperature = validNumber(hardware?.temperature)
    ? Number(hardware.temperature)
    : Number(shipment.temperature);

  const alertHumidity = validNumber(hardware?.humidity)
    ? Number(hardware.humidity)
    : Number(shipment.humidity);

  const alertShockCount = validNumber(hardware?.shockCount)
    ? Number(hardware.shockCount)
    : Number(shipment.shockCount);

  const alerts = useMemo(() => [
    alertTemperature > profile.temperature.max
      ? `Temperature is above the ${profile.name} profile range (${alertTemperature} °C).`
      : null,

    alertHumidity < profile.humidity.min
      ? `Humidity is below the ${profile.name} profile range (${alertHumidity}%).`
      : null,

    alertShockCount > 0
      ? `${alertShockCount} physical shock event(s) detected.`
      : null,

    risk.riskScore >= 75
      ? "Critical deterioration risk. Inspect the produce immediately."
      : null,
  ].filter(Boolean), [
    alertTemperature,
    alertHumidity,
    alertShockCount,
    profile,
    risk.riskScore,
  ]);

  // Use condition keys rather than changing sensor values so one ongoing
  // condition creates one alert, not a new alert for every 30-second sample.
  const alertSignature = [
    alertTemperature > profile.temperature.max ? "TEMP_HIGH" : null,
    alertHumidity < profile.humidity.min ? "HUMIDITY_LOW" : null,
    alertShockCount > 0 ? "SHOCK_DETECTED" : null,
    risk.riskScore >= 75 ? "CRITICAL_RISK" : null,
  ].filter(Boolean).join("|");

  // ==========================================
  // AUTOMATIC ALERT LOGGING
  // ==========================================

  useEffect(() => {
    if (!canManageOperations || !shipment.shipmentId) return;

    if (lastLoggedAlertSignature.current === alertSignature) {
      return;
    }

    lastLoggedAlertSignature.current = alertSignature;

    if (alerts.length === 0) return;

    const metadata = {
      produce: selectedProduce,
      riskScore: risk.riskScore,
      temperature: alertTemperature,
      humidity: alertHumidity,
      mq135ADC: hardware?.mq135ADC ?? null,
      mq3ADC: hardware?.mq3ADC ?? null,
      shockCount: alertShockCount,
      alerts,
    };

    logShipmentAlert(
      shipment.shipmentId,
      alerts.join(" "),
      "WARNING",
      metadata
    ).catch((error) => {
      console.error("Automatic alert logging failed:", error);
    });

    notify(
      "FreshTracker: Shipment Alert",
      alerts.join(" ")
    );
  }, [
    alertSignature,
    firebaseUser,
    canManageOperations,
    shipment.shipmentId,
    selectedProduce,
    risk.riskScore,
    alertTemperature,
    alertHumidity,
    alertShockCount,
    hardware,
    alerts,
  ]);

  // ==========================================
  // GPS MAP URL
  // ==========================================

  const gpsMapUrl = gpsValid
    ? `https://maps.google.com/maps?q=${hardware.latitude},${hardware.longitude}&z=16&output=embed`
    : "";

  // ==========================================
  // HISTORY HELPER
  // ==========================================

  const getReadingValue = (
    reading,
    hardwareField,
    simulationPath
  ) => {
    if (reading.source === "ESP32 Hardware") {
      return reading[hardwareField] ?? "N/A";
    }

    return simulationPath(reading) ?? "N/A";
  };

  // ==========================================
  // UI
  // ==========================================

  return (
    <div className="app">

      {/* NOTIFICATION CONTROL */}

      <section className="control-panel">
        <h3>Shipment Notifications</h3>

        <p>
          Enable browser notifications to receive alerts
          when shipment risk levels change or sensor alerts occur.
        </p>

        <p>
          Notification permission: <strong>{notificationPermission}</strong>
        </p>

        <button
          type="button"
          onClick={enableNotifications}
          disabled={notificationPermission === "unsupported"}
        >
          {notificationPermission === "granted"
            ? "Notifications Enabled"
            : notificationPermission === "denied"
            ? "Notifications Blocked – Check Site Settings"
            : "Enable Notifications"}
        </button>
      </section>

      {/* HEADER */}

      <header className="topbar">
        <div>
          <h1>
            FreshTracker<span>Software</span>
          </h1>

          <p>Food Freshness & Shipment Intelligence</p>
        </div>

        <div className="connection">
          <span className="live-dot" />

          {hardwareConnected
            ? "ESP32 Hardware Connected"
            : "Waiting for ESP32 Data"}
        </div>
      </header>

      <main className="dashboard">

        {/* HARDWARE DEBUG */}

        <section className="control-panel">
          <h3>Hardware Debug Information</h3>

          <p>Selected shipment history records: {visibleFirebaseReadings.length}</p>

          <p>Physical device ID: {DEVICE_ID}</p>

          <p>
            Latest device reading:{" "}
            {latestHardwareReading ? "FOUND" : "WAITING"}
          </p>

          <pre
            style={{
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
            }}
          >
            {JSON.stringify(latestHardwareReading, null, 2)}
          </pre>
        </section>

        <FirebaseLogin />

        {/* NOTIFICATION TEST */}

        <section className="control-panel">
          <h3>FreshTracker Notification Test</h3>

          <button
            type="button"
            onClick={() => {
              if (!("Notification" in window)) {
                alert("Notifications are not supported.");
                return;
              }

              if (Notification.permission === "granted") {
                new Notification("FreshTracker Test", {
                  body: "Success! Your notification system is working.",
                });
              } else {
                alert("Please enable notifications first.");
              }
            }}
          >
            Test Notification
          </button>
        </section>

        {/* FIREBASE CONNECTION TEST */}

        <section className="control-panel">
          <h3>Firebase Cloud Connection</h3>

          <p>
            Test communication between FreshTracker Software
            and Firebase Realtime Database.
          </p>

          <button
            type="button"
            onClick={handleFirebaseTest}
            disabled={testingFirebase}
          >
            {testingFirebase
              ? "Testing Connection..."
              : "Test Firebase Connection"}
          </button>

          <p>Status: {firebaseStatus}</p>
        </section>

        {/* STAGE 4: SHIPMENT LIFECYCLE */}

        <section className="control-panel">
          <h3>Shipment Lifecycle Management</h3>
          <p>
            Update the shipment's operational status. Every successful change
            is saved in Firebase and added to the shipment event history.
          </p>

          <div className="distance-grid">
            <div className="distance-card">
              <small>CURRENT SHIPMENT</small>
              <strong>{shipment.shipmentId}</strong>
            </div>
            <div className="distance-card">
              <small>CURRENT STATUS</small>
              <strong>{statusLoading ? "Loading..." : visibleShipmentStatus}</strong>
            </div>
            <div className="distance-card">
              <small>STATUS TRACKING</small>
              <strong>{firebaseUser ? "Firebase enabled" : "Login required"}</strong>
            </div>
          </div>

          <label className="shipment-status-control">
            Update shipment status
            <select
              value={visibleShipmentStatus}
              onChange={(event) => handleShipmentStatusChange(event.target.value)}
              disabled={!canManageOperations || statusLoading || updatingShipmentStatus || visibleShipmentStatus === "Delivered"}
            >
              <option value="In Transit">In Transit</option>
              <option value="Delayed">Delayed</option>
              <option value="Delivered">Delivered</option>
            </select>
          </label>

          {visibleShipmentStatus === "Delivered" && (
            <p className="shipment-status-note">
              This shipment is marked delivered. Its status is locked to prevent accidental reopening.
            </p>
          )}

          {shipmentStatusMessage && <p role="status">{shipmentStatusMessage}</p>}
        </section>

        {/* SHIPMENT UPLOAD */}

        <section className="control-panel">
          <h3>Shipment Data Upload</h3>

          <p>
            Upload simulated shipment sensor readings
            to Firebase Realtime Database.
          </p>

          <button
            type="button"
            onClick={handleShipmentUpload}
            disabled={uploadingShipment || !canManageOperations}
          >
            {uploadingShipment
              ? "Uploading Shipment..."
              : "Upload Test Shipment to Firebase"}
          </button>

          {shipmentUploadStatus && (
            <p>{shipmentUploadStatus}</p>
          )}
        </section>

        {/* HARDWARE STATUS */}

        <section className="control-panel">
          <h3>ESP32 Hardware Status</h3>

          <p>
            {hardwareConnected
              ? "Hardware readings are being received from Firebase."
              : "Waiting for the ESP32 to upload its first hardware reading."}
          </p>

          <div className="distance-grid">

            <div className="distance-card">
              <small>HARDWARE CONNECTION</small>
              <strong>
                {hardwareConnected ? "Connected" : "Waiting"}
              </strong>
            </div>

            <div className="distance-card">
              <small>DATA SOURCE</small>
              <strong>
                {hardware?.source || "No hardware data"}
              </strong>
            </div>

            <div className="distance-card">
              <small>DEVICE UPTIME</small>
              <strong>
                {hardware?.deviceUptimeMs != null
                  ? `${(hardware.deviceUptimeMs / 1000).toFixed(0)} sec`
                  : "Unavailable"}
              </strong>
            </div>

            <div className="distance-card">
              <small>GPS SATELLITES</small>
              <strong>
                {gpsValid ? hardware.satellites ?? 0 : "No Fix"}
              </strong>
            </div>

          </div>
        </section>

        {/* WELCOME */}

        <section className="welcome">
          <div>
            <p className="eyebrow">
              FRESHNESS MONITORING SYSTEM
            </p>

            <h2>Shipment Intelligence Dashboard</h2>

            <p>
              Monitor produce conditions and identify
              potential freshness deterioration.
            </p>
          </div>

          <div className="shipment-id">
            <small>SHIPMENT ID</small>
            <strong>{shipment.shipmentId}</strong>
          </div>
        </section>

        {/* PRODUCE SELECTION */}

        <section className="selection-panel">

          <div>
            <label>Select Produce</label>

            <select
              value={selectedProduce}
              onChange={(event) =>
                updateProduce(event.target.value)
              }
            >
              {Object.entries(produceProfiles).map(
                ([key, produceProfile]) => (
                  <option key={key} value={key}>
                    {produceProfile.name}
                  </option>
                )
              )}
            </select>
          </div>

          <div>
            <label>Maturity</label>

            <select
              value={shipment.maturity}
              onChange={(event) =>
                setShipment((previous) => ({
                  ...previous,
                  maturity: event.target.value,
                }))
              }
            >
              <option>Tender</option>
              <option>Mature</option>
              <option>Overripe</option>
            </select>
          </div>

          <div>
            <label>Initial Quality</label>

            <select
              value={shipment.initialQuality}
              onChange={(event) =>
                setShipment((previous) => ({
                  ...previous,
                  initialQuality: event.target.value,
                }))
              }
            >
              <option>Grade A</option>
              <option>Grade B</option>
              <option>Grade C</option>
            </select>
          </div>

          <div>
            <label>Packaging</label>

            <select
              value={shipment.packaging}
              onChange={(event) =>
                setShipment((previous) => ({
                  ...previous,
                  packaging: event.target.value,
                }))
              }
            >
              <option>Ventilated Crate</option>
              <option>Sealed Packaging</option>
              <option>Open Packaging</option>
            </select>
          </div>

        </section>

        {/* SENSOR CARDS */}

        <section className="sensor-grid">

          <SensorCard
            title="Temperature"
            value={sensorStatus.dht11 ? hardware.temperature : "N/A"}
            unit="°C"
            icon="🌡️"
            description="ESP32 DHT11"
          />

          <SensorCard
            title="Humidity"
            value={sensorStatus.dht11 ? hardware.humidity : "N/A"}
            unit="%"
            icon="💧"
            description="ESP32 DHT11"
          />

          <SensorCard
            title="MQ-135"
            value={sensorStatus.mq135 ? hardware.mq135ADC : "N/A"}
            unit="Raw ADC"
            icon="🧪"
            description="Air quality sensor"
          />

          <SensorCard
            title="MQ-3"
            value={sensorStatus.mq3 ? hardware.mq3ADC : "N/A"}
            unit="Raw ADC"
            icon="🔬"
            description="Gas response sensor"
          />

          <SensorCard
            title="Acceleration"
            value={
              sensorStatus.mpu6500
                ? Number(hardware.acceleration).toFixed(2)
                : "N/A"
            }
            unit="m/s²"
            icon="📳"
            description="MPU6500 total acceleration"
          />

          <SensorCard
            title="Dynamic Acceleration"
            value={
              sensorStatus.mpu6500
                ? Number(hardware.dynamicAcceleration).toFixed(2)
                : "N/A"
            }
            unit="m/s²"
            icon="⚡"
            description="Movement acceleration"
          />

          <SensorCard
            title="Shock Events"
            value={hardware?.shockCount ?? "N/A"}
            unit=""
            icon="📦"
            description="MPU6500 cumulative events"
          />

          <SensorCard
            title="Load Cell Raw"
            value={sensorStatus.hx711 ? hardware.weightRaw : "N/A"}
            unit="ADC"
            icon="⚖️"
            description="Uncalibrated HX711"
          />

          <SensorCard
            title="Transit Duration"
            value={shipment.transitHours}
            unit="hrs"
            icon="🚚"
            description="Shipment transit time"
          />

        </section>

        {/* INDIVIDUAL SENSOR STATUS */}

        <section className="control-panel">
          <h3>Individual Sensor Status & Live Readings</h3>

          <p>
            Last device update:{" "}
            {latestHardwareReading?.deviceUptimeMs != null
              ? `${(latestHardwareReading.deviceUptimeMs / 1000).toFixed(1)} seconds`
              : "Waiting for data"}
          </p>

          <div className="distance-grid">
            {Object.entries(sensorStatus).map(
              ([name, connected]) => (
                <div className="distance-card" key={name}>
                  <small>{name.toUpperCase()}</small>

                  <strong
                    style={{
                      color: connected ? "#16a34a" : "#dc2626",
                    }}
                  >
                    {connected
                      ? "Receiving data"
                      : name === "sim800l"
                      ? "Not yet implemented"
                      : "Unavailable"}
                  </strong>

                  <div
                    style={{
                      marginTop: "12px",
                      lineHeight: "1.9",
                    }}
                  >

                    {name === "dht11" && (
                      <>
                        <p>
                          Temperature:{" "}
                          <b>
                            {hardware?.temperature ?? "--"} °C
                          </b>
                        </p>

                        <p>
                          Humidity:{" "}
                          <b>
                            {hardware?.humidity ?? "--"} %
                          </b>
                        </p>
                      </>
                    )}

                    {name === "mq135" && (
                      <p>
                        Gas reading:{" "}
                        <b>{hardware?.mq135ADC ?? "--"} ADC</b>
                      </p>
                    )}

                    {name === "mq3" && (
                      <p>
                        Gas reading:{" "}
                        <b>{hardware?.mq3ADC ?? "--"} ADC</b>
                      </p>
                    )}

                    {name === "mpu6500" && (
                      <>
                        <p>
                          Acceleration:{" "}
                          <b>
                            {hardware?.acceleration != null
                              ? Number(hardware.acceleration).toFixed(2)
                              : "--"} m/s²
                          </b>
                        </p>

                        <p>
                          Dynamic acceleration:{" "}
                          <b>
                            {hardware?.dynamicAcceleration != null
                              ? Number(hardware.dynamicAcceleration).toFixed(2)
                              : "--"} m/s²
                          </b>
                        </p>

                        <p>
                          Shock count:{" "}
                          <b>{hardware?.shockCount ?? "--"}</b>
                        </p>
                      </>
                    )}

                    {name === "hx711" && (
                      <>
                        <p>
                          Raw weight reading:{" "}
                          <b>{hardware?.weightRaw ?? "--"}</b>
                        </p>

                        <p>
                          Calibration:{" "}
                          <b>
                            {hardware?.weightCalibrated
                              ? "Calibrated"
                              : "Not calibrated"}
                          </b>
                        </p>
                      </>
                    )}

                    {name === "gps" && (
                      <>
                        <p>
                          Latitude:{" "}
                          <b>{hardware?.latitude ?? "--"}</b>
                        </p>

                        <p>
                          Longitude:{" "}
                          <b>{hardware?.longitude ?? "--"}</b>
                        </p>

                        <p>
                          Satellites:{" "}
                          <b>{hardware?.satellites ?? 0}</b>
                        </p>
                      </>
                    )}

                    {name === "sim800l" && (
                      <p>
                        Wi-Fi communication is being used instead.
                      </p>
                    )}

                  </div>
                </div>
              )
            )}
          </div>

          <p>
            Live readings are retrieved from the latest ESP32
            hardware record stored in Firebase Realtime Database.
          </p>
        </section>

        {/* LIVE GPS MAP */}

        <section className="control-panel">
          <h3>Live Shipment GPS Tracking</h3>

          {gpsValid ? (
            <>
              <p>
                <strong>Latitude:</strong>{" "}
                {Number(hardware.latitude).toFixed(6)}
              </p>

              <p>
                <strong>Longitude:</strong>{" "}
                {Number(hardware.longitude).toFixed(6)}
              </p>

              <p>
                <strong>Satellites:</strong>{" "}
                {hardware.satellites ?? "N/A"}
              </p>

              <iframe
                title="FreshTracker live GPS map"
                src={gpsMapUrl}
                width="100%"
                height="350"
                style={{
                  border: 0,
                  borderRadius: "12px",
                }}
                loading="lazy"
                allowFullScreen
              />

              <a
                href={`https://www.google.com/maps?q=${hardware.latitude},${hardware.longitude}`}
                target="_blank"
                rel="noreferrer"
              >
                Open shipment location in Google Maps
              </a>
            </>
          ) : (
            <p>
              Waiting for a valid NEO-6M GPS fix.
              Map tracking will appear when valid coordinates
              are received.
            </p>
          )}
        </section>

        {/* LOAD CELL CALIBRATION */}

        <section className="control-panel weight-calibration">

          <p className="eyebrow">WEIGHT MONITORING</p>

          <h3>Load Cell Calibration</h3>

          <p>
            Configure the HX711 zero offset and calibration factor.
            A known reference weight is required for accurate mass
            measurements.
          </p>

          <div className="distance-grid">

            <div className="distance-card">
              <small>LIVE HX711 RAW READING</small>
              <strong>
                {currentWeightRaw !== null
                  ? currentWeightRaw
                  : "Waiting for reading"}
              </strong>
            </div>

            <div className="distance-card">
              <small>TARE OFFSET</small>
              <strong>{weightTareOffset || "Not set"}</strong>
            </div>

            <div className="distance-card">
              <small>CALIBRATION FACTOR</small>
              <strong>
                {weightCalibrationFactor
                  ? Number(weightCalibrationFactor).toFixed(4)
                  : "Not calibrated"}
              </strong>
            </div>

            <div className="distance-card">
              <small>ESTIMATED WEIGHT</small>
              <strong>
                {calibratedWeightKg === null
                  ? "Not calibrated"
                  : `${calibratedWeightKg.toFixed(3)} kg`}
              </strong>
            </div>

          </div>

          <div className="distance-controls">

            <button
              type="button"
              onClick={handleWeightTare}
              disabled={currentWeightRaw === null}
            >
              Set Empty Platform Zero
            </button>

            <label>
              Known Reference Weight (grams)

              <input
                type="number"
                min="1"
                step="1"
                placeholder="Example: 250"
                value={knownWeightGrams}
                onChange={(event) =>
                  setKnownWeightGrams(event.target.value)
                }
              />
            </label>

            <button
              type="button"
              onClick={handleWeightCalibration}
              disabled={
                currentWeightRaw === null ||
                weightTareOffset === "" ||
                knownWeightGrams.trim() === ""
              }
            >
              Calculate Calibration Factor
            </button>

          </div>

          <p>
            <strong>Calibration status:</strong>{" "}
            {calibrationStatus}
          </p>

          <p className="distance-note">
            This dashboard calibration is temporary and resets
            when the page is refreshed. The tare button captures
            the current dashboard reading; it does not physically
            tare the HX711 on the ESP32.
          </p>

          <p className="distance-note">
            Do not trust a weight estimate until the load cell
            responds correctly to a known reference weight and
            the result is independently verified.
          </p>

        </section>

        {/* RISK ANALYSIS */}

        <section className="analysis-grid">

          <FreshnessGauge
            freshness={risk.freshnessIndex}
            status={risk.status}
          />

          <div className="risk-summary">

            <p className="eyebrow">
              INTELLIGENCE OUTPUT
            </p>

            <h3>Potential Spoilage Risk</h3>

            <div className="risk-number">
              {risk.riskScore}
              <small>/100</small>
            </div>

            <p>
              {risk.status === "Low Risk"
                ? "Current conditions indicate relatively low risk."
                : risk.status === "Moderate Risk"
                ? "Some environmental conditions require attention."
                : risk.status === "High Risk"
                ? "Several conditions may accelerate freshness deterioration."
                : "Critical conditions require immediate investigation."}
            </p>

            <p>
              Data completeness: {risk.dataCompleteness}%
            </p>

            {risk.missingInputs?.length > 0 && (
              <p>
                Missing model inputs:{" "}
                {risk.missingInputs.join(", ")}
              </p>
            )}

            <div className="shipment-route">

              <div>
                <small>ORIGIN</small>
                <strong>{shipment.origin}</strong>
              </div>

              <span>→</span>

              <div>
                <small>DESTINATION</small>
                <strong>{shipment.destination}</strong>
              </div>

            </div>

            <p className="gps">
              GPS:{" "}
              {gpsValid
                ? `${hardware.latitude}, ${hardware.longitude}`
                : "Waiting for valid GPS fix"}
            </p>

          </div>

        </section>

        {/* DISTANCE INTELLIGENCE */}

        <section className="distance-panel">

          <div className="distance-heading">

            <div>
              <p className="eyebrow">
                GPS + SENSOR INTELLIGENCE
              </p>

              <h3>Spoilage & Distance Intelligence</h3>

              <p>
                Experimental estimate based on recorded
                risk changes over travelled distance.
              </p>
            </div>

            <span className="condition-badge">
              {distanceIntelligence.condition.stage}
            </span>

          </div>

          <p className="condition-description">
            {distanceIntelligence.condition.description}
          </p>

          <div className="distance-grid">

            <div className="distance-card">
              <small>DISTANCE TRAVELLED</small>
              <strong>
                {distanceTravelledKm.toFixed(1)} km
              </strong>
            </div>

            <div className="distance-card">
              <small>REMAINING ROUTE</small>
              <strong>
                {distanceIntelligence.remainingRouteKm === null
                  ? "Not configured"
                  : `${distanceIntelligence.remainingRouteKm.toFixed(1)} km`}
              </strong>
            </div>

            <div className="distance-card">
              <small>DISTANCE TO EARLY DETERIORATION</small>
              <strong>
                {distanceIntelligence.distanceToEarlyDeteriorationKm === null
                  ? "Insufficient data"
                  : `${distanceIntelligence.distanceToEarlyDeteriorationKm} km`}
              </strong>
            </div>

            <div className="distance-card">
              <small>DISTANCE TO HIGH RISK</small>
              <strong>
                {distanceIntelligence.distanceToHighRiskKm === null
                  ? "Insufficient data"
                  : `${distanceIntelligence.distanceToHighRiskKm} km`}
              </strong>
            </div>

            <div className="distance-card">
              <small>ESTIMATED EARLY-DETERIORATION LOCATION</small>
              <strong>
                {distanceIntelligence.estimatedThresholdKm === null
                  ? "Not available"
                  : `${distanceIntelligence.estimatedThresholdKm} km from origin`}
              </strong>
            </div>

            <div className="distance-card">
              <small>FORECAST DATA QUALITY</small>
              <strong>{distanceIntelligence.confidence}</strong>
            </div>

          </div>

          <div className="distance-controls">

            <label>
              Planned route distance (km)

              <input
                type="number"
                min="1"
                placeholder="Enter total route distance"
                value={totalRouteKm}
                onChange={(event) =>
                  setTotalRouteKm(event.target.value)
                }
              />
            </label>

            <label>
              Current travelled distance:{" "}
              {distanceTravelledKm.toFixed(1)} km

              <input
                type="range"
                min="0"
                max="500"
                step="1"
                value={distanceTravelledKm}
                onChange={(event) =>
                  setDistanceTravelledKm(Number(event.target.value))
                }
              />
            </label>

            <button
              type="button"
              onClick={recordReading}
            >
              Record Current Shipment Reading
            </button>

            <p>Recorded observations: {riskHistory.length}</p>

          </div>

          {!distanceIntelligence.predictionAvailable && (
            <p className="distance-note">
              Collect at least three observations at different
              distances with an increasing risk trend to enable
              the experimental distance forecast.
            </p>
          )}

          <p className="distance-note">
            This is a prototype estimate, not a confirmed
            spoilage location. Actual deterioration must be
            validated through physical produce inspection
            and experiments.
          </p>

          <div className="inspection-control">
            <label>
              <input
                type="checkbox"
                checked={confirmedSpoiled}
                onChange={(event) =>
                  setConfirmedSpoiled(event.target.checked)
                }
              />

              Spoilage confirmed by physical inspection
            </label>

            <p>
              Only select this after an actual physical inspection
              or validated spoilage test.
            </p>
          </div>

        </section>

        {/* RISK BREAKDOWN */}

        <RiskBreakdown factors={risk.factors} />

        {/* VALIDATION */}

        <RiskValidationReport />

        {/* SENSOR SIMULATION */}

        <section className="control-panel">

          <div>
            <h3>Sensor Simulation Panel</h3>

            <p>
              Adjust sample readings to test the risk engine.
              These controls are not connected to physical sensors.
              Valid ESP32 temperature, humidity and shock readings
              take priority in the risk calculation.
            </p>
          </div>

          <div className="simulation-grid">

            <label>
              Temperature: {shipment.temperature} °C

              <input
                type="range"
                min="0"
                max="45"
                step="0.1"
                value={shipment.temperature}
                onChange={(event) =>
                  updateSensor("temperature", event.target.value)
                }
              />
            </label>

            <label>
              Humidity: {shipment.humidity}%

              <input
                type="range"
                min="20"
                max="100"
                value={shipment.humidity}
                onChange={(event) =>
                  updateSensor("humidity", event.target.value)
                }
              />
            </label>

            <label>
              MQ-135 Raw ADC: {shipment.mq135 ?? 0}

              <input
                type="range"
                min="0"
                max="4095"
                value={shipment.mq135 ?? 0}
                onChange={(event) =>
                  updateSensor("mq135", event.target.value)
                }
              />
            </label>

            <label>
              MQ-3 Raw ADC: {shipment.mq3 ?? 0}

              <input
                type="range"
                min="0"
                max="4095"
                value={shipment.mq3 ?? 0}
                onChange={(event) =>
                  updateSensor("mq3", event.target.value)
                }
              />
            </label>

            <label>
              Shock Events: {shipment.shockCount}

              <input
                type="range"
                min="0"
                max="10"
                value={shipment.shockCount}
                onChange={(event) =>
                  updateSensor("shockCount", event.target.value)
                }
              />
            </label>

            <label>
              Current Weight: {shipment.weightKg.toFixed(2)} kg

              <input
                type="range"
                min="0"
                max="5"
                step="0.05"
                value={shipment.weightKg}
                onChange={(event) =>
                  updateSensor("weightKg", event.target.value)
                }
              />
            </label>

          </div>

        </section>

        {/* ALERTS */}

        <section className="alert-panel">

          <h3>Shipment Alerts</h3>

          {alerts.length > 0 ? (
            alerts.map((alert, index) => (
              <p className="alert-item" key={index}>
                ⚠️ {alert}
              </p>
            ))
          ) : (
            <p className="no-alert">
              ✓ No threshold alerts detected.
            </p>
          )}

        </section>

        {/* FIREBASE SENSOR HISTORY */}

        <section className="control-panel">

          <h3>All Vegetable Shipment History</h3>

          <p>
            Real-time shipment readings retrieved from
            Firebase Realtime Database.
          </p>

          <div className="distance-grid">

            <div className="distance-card">
              <small>CURRENT SHIPMENT</small>
              <strong>{shipment.shipmentId}</strong>
            </div>

            <div className="distance-card">
              <small>TOTAL STORED READINGS</small>
              <strong>{visibleFirebaseReadings.length}</strong>
            </div>

            <div className="distance-card">
              <small>DATABASE STATUS</small>
              <strong>
                {!firebaseUser
                  ? "Login required"
                  : readingLoading
                  ? "Loading..."
                  : "Listening for updates"}
              </strong>
            </div>

          </div>

          {!firebaseUser ? (
            <p>Please log in to view shipment readings.</p>
          ) : readingLoading ? (
            <p>Retrieving shipment history...</p>
          ) : visibleFirebaseReadings.length === 0 ? (
            <p>No shipment readings found.</p>
          ) : (
            <div className="firebase-history">

              <h4>All Stored Readings</h4>

              {visibleFirebaseReadings.map((reading, index) => {
                const isHardware =
                  reading.source === "ESP32 Hardware";

                const temperature = getReadingValue(
                  reading,
                  "temperature",
                  (item) => item.sensors?.temperature?.value
                );

                const humidity = getReadingValue(
                  reading,
                  "humidity",
                  (item) => item.sensors?.humidity?.value
                );

                const mq135 = getReadingValue(
                  reading,
                  "mq135ADC",
                  (item) => item.sensors?.mq135?.value
                );

                const mq3 = getReadingValue(
                  reading,
                  "mq3ADC",
                  (item) => item.sensors?.mq3?.value
                );

                const shock = getReadingValue(
                  reading,
                  "shockCount",
                  (item) => item.sensors?.shock?.events
                );

                const weight = isHardware
                  ? reading.weightRaw ?? "N/A"
                  : reading.sensors?.weight?.value ?? "N/A";

                const latitude = isHardware
                  ? reading.gpsValid
                    ? reading.latitude
                    : "No GPS fix"
                  : reading.sensors?.gps?.latitude ?? "N/A";

                const longitude = isHardware
                  ? reading.gpsValid
                    ? reading.longitude
                    : "No GPS fix"
                  : reading.sensors?.gps?.longitude ?? "N/A";

                return (
                  <div
                    key={`${reading.shipmentId}-${reading.id}`}
                    className="sensor-card"
                    style={{ marginBottom: "15px" }}
                  >

                    <h4>
                      {index === 0
                        ? "Latest Stored Reading"
                        : `Reading ${index + 1}`}
                    </h4>

                    <p>
                      <strong>Data Source:</strong>{" "}
                      {reading.source || "Dashboard Simulation"}
                    </p>

                    <p>
                      <strong>Shipment ID:</strong>{" "}
                      {reading.shipmentId || "N/A"}
                    </p>

                    <p>
                      <strong>Reading ID:</strong>{" "}
                      {reading.id}
                    </p>

                    <p>
                      <strong>Time:</strong>{" "}
                      {reading.timestamp
                        ? new Date(reading.timestamp).toLocaleString()
                        : isHardware
                        ? `Device uptime: ${(
                            (reading.deviceUptimeMs || 0) / 1000
                          ).toFixed(0)} seconds`
                        : "Unavailable"}
                    </p>

                    <p>
                      <strong>Produce:</strong>{" "}
                      {reading.produce || selectedProduce}
                    </p>

                    <p>
                      <strong>Shipment Status:</strong>{" "}
                      {reading.shipmentStatus || "Hardware monitoring"}
                    </p>

                    <p>
                      <strong>Temperature:</strong>{" "}
                      {temperature} °C
                    </p>

                    <p>
                      <strong>Humidity:</strong>{" "}
                      {humidity} %
                    </p>

                    <p>
                      <strong>MQ-135:</strong>{" "}
                      {mq135} Raw ADC
                    </p>

                    <p>
                      <strong>MQ-3:</strong>{" "}
                      {mq3} Raw ADC
                    </p>

                    <p>
                      <strong>Acceleration:</strong>{" "}
                      {isHardware
                        ? reading.acceleration ?? "N/A"
                        : "N/A"} m/s²
                    </p>

                    <p>
                      <strong>Dynamic Acceleration:</strong>{" "}
                      {isHardware
                        ? reading.dynamicAcceleration ?? "N/A"
                        : "N/A"} m/s²
                    </p>

                    <p>
                      <strong>Shock Events:</strong>{" "}
                      {shock}
                    </p>

                    <p>
                      <strong>Weight:</strong>{" "}
                      {weight} {isHardware ? "Raw ADC" : "kg"}
                    </p>

                    <p>
                      <strong>GPS:</strong>{" "}
                      {latitude}, {longitude}
                    </p>

                    <p>
                      <strong>GPS Satellites:</strong>{" "}
                      {isHardware
                        ? reading.satellites ?? "N/A"
                        : "N/A"}
                    </p>

                    <p>
                      <strong>Risk Score:</strong>{" "}
                      {reading.intelligence?.riskScore ?? "N/A"}/100
                    </p>

                    <p>
                      <strong>Freshness Index:</strong>{" "}
                      {reading.intelligence?.freshnessIndex ?? "N/A"}/100
                    </p>

                    <p>
                      <strong>Distance Travelled:</strong>{" "}
                      {reading.intelligence?.distanceTravelledKm ?? "N/A"} km
                    </p>

                    <p>
                      <strong>Physical Spoilage Confirmed:</strong>{" "}
                      {reading.intelligence?.confirmedSpoiled
                        ? "Yes"
                        : "No"}
                    </p>

                  </div>
                );
              })}

            </div>
          )}

        </section>

        {/* FIREBASE EVENT HISTORY */}

        <section className="control-panel">

          <h3>Shipment Event & Alert History</h3>

          <p>
            Automatic risk changes, sensor alerts and shipment
            activities recorded in Firebase.
          </p>

          <div className="distance-grid">

            <div className="distance-card">
              <small>TOTAL EVENTS</small>
              <strong>{visibleShipmentEvents.length}</strong>
            </div>

            <div className="distance-card">
              <small>CRITICAL EVENTS</small>
              <strong>
                {
                  visibleShipmentEvents.filter(
                    (event) =>
                      event.severity === "critical"
                  ).length
                }
              </strong>
            </div>

            <div className="distance-card">
              <small>ALERT EVENTS</small>
              <strong>
                {
                  visibleShipmentEvents.filter(
                    (event) =>
                      String(event.eventType || "").includes("ALERT")
                  ).length
                }
              </strong>
            </div>

          </div>

          {!firebaseUser ? (
            <p>Please log in to view shipment events.</p>
          ) : eventLoading ? (
            <p>Loading shipment events...</p>
          ) : visibleShipmentEvents.length === 0 ? (
            <p>
              No shipment events recorded yet. Risk changes and
              alerts will appear here when detected.
            </p>
          ) : (
            <div className="firebase-history">

              {visibleShipmentEvents.map((event, index) => (
                <div
                  className="sensor-card"
                  key={event.id || index}
                  style={{ marginBottom: "15px" }}
                >

                  <h4>{event.title || "Shipment Event"}</h4>

                  <p>
                    <strong>Event type:</strong>{" "}
                    {event.eventType || "N/A"}
                  </p>

                  <p>
                    <strong>Severity:</strong>{" "}
                    {event.severity || "info"}
                  </p>

                  <p>
                    <strong>Message:</strong>{" "}
                    {event.message || "No description"}
                  </p>

                  <p>
                    <strong>Time:</strong>{" "}
                    {event.timestamp
                      ? new Date(event.timestamp).toLocaleString()
                      : "Unavailable"}
                  </p>

                  {event.metadata && (
                    <details>
                      <summary>View event details</summary>

                      <pre
                        style={{
                          whiteSpace: "pre-wrap",
                          overflowWrap: "anywhere",
                        }}
                      >
                        {JSON.stringify(
                          event.metadata,
                          null,
                          2
                        )}
                      </pre>
                    </details>
                  )}

                </div>
              ))}

            </div>
          )}

        </section>

        {/* STAGES 6–10: OPERATIONS CENTER */}
        <OperationsCenter
          shipment={shipment}
          status={visibleShipmentStatus}
          hardware={hardware}
          risk={risk}
          firebaseUser={firebaseUser}
          onSelectShipment={(nextShipment) => {
            const nextProduce = produceProfiles[nextShipment.produce]
              ? nextShipment.produce
              : "okra";
            setSelectedProduce(nextProduce);
            setShipment((previous) => ({
              ...previous,
              ...nextShipment,
              produce: nextProduce,
            }));
            activeShipmentRef.current = nextShipment.shipmentId;
            previousRiskShipment.current = nextShipment.shipmentId;
            previousRiskMode.current = null;
            lastLoggedAlertSignature.current = "";
            setFirebaseReadings([]);
            setShipmentEvents([]);
            setLoadedReadingKey(null);
            setLoadedEventKey(null);
            setLoadedStatusKey(null);
            setShipmentStatus("In Transit");
            setDistanceTravelledKm(0);
            setRiskHistory([]);
            setConfirmedSpoiled(false);
          }}
        />

        {/* STAGE 5: SHIPMENT ANALYTICS & REPORTS */}
        <ShipmentAnalytics
          shipment={shipment}
          readings={visibleFirebaseReadings}
          events={visibleShipmentEvents}
          status={visibleShipmentStatus}
          isLoggedIn={Boolean(firebaseUser)}
          loading={readingLoading || eventLoading}
        />

        {/* FOOTER */}

        <footer>
          FreshTracker Software · Experimental Food Freshness
          Intelligence System · Prototype Version 1.0
        </footer>

      </main>
    </div>
  );
}
