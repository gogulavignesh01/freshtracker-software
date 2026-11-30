
import { produceProfiles } from "../data/produceprofiles.js";

// ==========================================
// FRESHTRACKER - DYNAMIC RISK ENGINE
// Experimental weighted multi-factor model
// ==========================================

const clamp = (value, min = 0, max = 100) =>
  Math.max(min, Math.min(max, value));

const isValidNumber = (value) =>
  value !== null &&
  value !== undefined &&
  value !== "" &&
  Number.isFinite(Number(value));

const toNumber = (value, fallback = 0) =>
  isValidNumber(value) ? Number(value) : fallback;

// ==========================================
// SENSOR INPUT NORMALIZATION
// Supports existing dashboard and ESP32 fields
// ==========================================

function normalizeInput(data) {
  const hardware =
    data.hardware || data.latestHardwareReading || {};

  const hardwareTemperature =
    isValidNumber(hardware.temperature)
      ? hardware.temperature
      : null;

  const hardwareHumidity =
    isValidNumber(hardware.humidity)
      ? hardware.humidity
      : null;

  return {
    ...data,

    // Prefer actual ESP32 readings over simulation values.
    temperature:
      hardwareTemperature ?? data.temperature,

    humidity:
      hardwareHumidity ?? data.humidity,

    // Shock count comes from the MPU6500 firmware.
    shockCount:
      hardware.shockCount ?? data.shockCount,

    // Raw MQ ADC values are NOT calibrated gas-risk values.
    // Keep gasResponse null until we establish calibration.

    // HX711 raw readings are NOT calibrated kilograms.
    // Keep weightKg unchanged until calibrated.
  };
}
// ==========================================
// TEMPERATURE / HUMIDITY RISK
// ==========================================

function rangeRisk(value, min, max) {
  if (
    !isValidNumber(value) ||
    !isValidNumber(min) ||
    !isValidNumber(max)
  ) {
    return null;
  }

  const numericValue = Number(value);

  if (numericValue >= min && numericValue <= max) {
    return 0;
  }

  const distance =
    numericValue < min
      ? min - numericValue
      : numericValue - max;

  return clamp(distance * 5);
}

// ==========================================
// MAIN RISK CALCULATION
// ==========================================

export function calculateProduceRisk(inputData) {
  const data = normalizeInput(inputData);

  const profile = produceProfiles[data.produce];

  if (!profile) {
    throw new Error(
      `Unknown produce profile: ${data.produce}`
    );
  }

  const missingInputs = [];

  // 1. TEMPERATURE RISK

  const temperatureRisk = rangeRisk(
    data.temperature,
    profile.temperature.min,
    profile.temperature.max
  );

  if (temperatureRisk === null) {
    missingInputs.push("Temperature");
  }

  // 2. HUMIDITY RISK

  const humidityRisk = rangeRisk(
    data.humidity,
    profile.humidity.min,
    profile.humidity.max
  );

  if (humidityRisk === null) {
    missingInputs.push("Humidity");
  }

  // 3. EXPOSURE RISK

  let exposureMinutes = null;

  if (isValidNumber(data.exposureMinutes)) {
    exposureMinutes = Number(data.exposureMinutes);
  } else if (isValidNumber(data.transitHours)) {
    exposureMinutes = Number(data.transitHours) * 60;
  }

  let exposureRisk = null;

  if (
    exposureMinutes !== null &&
    isValidNumber(profile.exposureLimitHours) &&
    Number(profile.exposureLimitHours) > 0
  ) {
    exposureRisk = clamp(
      (exposureMinutes /
        (Number(profile.exposureLimitHours) * 60)) *
        100
    );
  } else {
    missingInputs.push("Exposure duration");
  }

  // 4. MATURITY RISK

  let maturityRisk = null;

  if (isValidNumber(profile.maturityRisk)) {
    const base = Number(profile.maturityRisk);

    maturityRisk =
      data.maturity === "Overripe"
        ? clamp(base * 1.5)
        : data.maturity === "Mature"
        ? clamp(base)
        : clamp(base * 0.5);
  } else {
    missingInputs.push("Maturity profile");
  }

  // 5. INITIAL QUALITY RISK

  let qualityRisk = null;

  if (isValidNumber(profile.qualityRisk)) {
    const base = Number(profile.qualityRisk);

    qualityRisk =
      data.initialQuality === "Grade C"
        ? clamp(base * 2)
        : data.initialQuality === "Grade B"
        ? clamp(base)
        : 0;
  } else {
    missingInputs.push("Quality profile");
  }

  // 6. PACKAGING RISK

  let packagingRisk = null;

  if (isValidNumber(profile.packagingRisk)) {
    const base = Number(profile.packagingRisk);

    packagingRisk =
      data.packaging === "Sealed Packaging"
        ? clamp(base * 1.5)
        : data.packaging === "Open Packaging"
        ? clamp(base)
        : clamp(base * 0.5);
  } else {
    missingInputs.push("Packaging profile");
  }

  // 7. GAS RESPONSE RISK
  // Requires a calibrated/normalized 0-100 input.

  let gasRisk = null;

  if (isValidNumber(data.gasResponse)) {
    gasRisk = clamp(Number(data.gasResponse));
  } else {
    missingInputs.push("Calibrated gas response");
  }

  // 8. SHOCK RISK

  let shockRisk = null;

  if (isValidNumber(data.shockCount)) {
    shockRisk = clamp(
      Number(data.shockCount) * 12
    );
  } else {
    missingInputs.push("Shock events");
  }

  // 9. WEIGHT LOSS RISK
  // Requires calibrated weight in kilograms.

  let weightLoss = null;
  let weightRisk = null;

  if (
    isValidNumber(data.initialWeightKg) &&
    isValidNumber(data.weightKg) &&
    Number(data.initialWeightKg) > 0
  ) {
    weightLoss = Math.max(
      0,
      ((Number(data.initialWeightKg) -
        Number(data.weightKg)) /
        Number(data.initialWeightKg)) *
        100
    );

    weightRisk = clamp(weightLoss * 5);
  } else {
    missingInputs.push("Calibrated weight history");
  }

  // ==========================================
  // FACTOR VALUES
  // ==========================================

  const factors = {
    temperature: temperatureRisk ?? 0,
    humidity: humidityRisk ?? 0,
    exposure: exposureRisk ?? 0,
    maturity: maturityRisk ?? 0,
    initialQuality: qualityRisk ?? 0,
    packaging: packagingRisk ?? 0,
    gasResponse: gasRisk ?? 0,
    shock: shockRisk ?? 0,
    weightLoss: weightRisk ?? 0,
  };

  // ==========================================
  // FACTOR WEIGHTS
  // Total = 100%
  // ==========================================

  const weights = {
    temperature: 0.20,
    humidity: 0.12,
    exposure: 0.20,
    maturity: 0.08,
    initialQuality: 0.10,
    packaging: 0.05,
    gasResponse: 0.10,
    shock: 0.08,
    weightLoss: 0.07,
  };

  const validFactors = {
    temperature: temperatureRisk !== null,
    humidity: humidityRisk !== null,
    exposure: exposureRisk !== null,
    maturity: maturityRisk !== null,
    initialQuality: qualityRisk !== null,
    packaging: packagingRisk !== null,
    gasResponse: gasRisk !== null,
    shock: shockRisk !== null,
    weightLoss: weightRisk !== null,
  };

  // ==========================================
  // WEIGHTED RISK
  // Available factors are proportionally weighted.
  // ==========================================

  const availableFactors = Object.keys(weights).filter(
    (key) => validFactors[key]
  );

  const availableWeight = availableFactors.reduce(
    (total, key) => total + weights[key],
    0
  );

  const weightedRisk =
    availableWeight > 0
      ? availableFactors.reduce(
          (total, key) =>
            total + factors[key] * weights[key],
          0
        ) / availableWeight
      : 0;

  const riskScore = Math.round(
    clamp(weightedRisk)
  );

  // ==========================================
  // FRESHNESS INDEX
  // ==========================================

  const freshnessIndex = 100 - riskScore;

  // ==========================================
  // RISK STATUS
  // ==========================================

  const status =
    riskScore < 25
      ? "Low Risk"
      : riskScore < 50
      ? "Moderate Risk"
      : riskScore < 75
      ? "High Risk"
      : "Critical Risk";

  // ==========================================
  // DATA COMPLETENESS
  // ==========================================

  const dataCompleteness = Math.round(
    (availableFactors.length /
      Object.keys(weights).length) * 100
  );

  return {
    riskScore,
    freshnessIndex,
    status,
    factors,

    weightLoss:
      weightLoss === null
        ? null
        : Number(weightLoss.toFixed(2)),

    dataCompleteness,
    missingInputs,

    sensorReadings: {
      temperature: data.temperature ?? null,
      humidity: data.humidity ?? null,
      mq135ADC: data.hardware?.mq135ADC ??
        data.latestHardwareReading?.mq135ADC ?? null,
      mq3ADC: data.hardware?.mq3ADC ??
        data.latestHardwareReading?.mq3ADC ?? null,
      weightRaw: data.hardware?.weightRaw ??
        data.latestHardwareReading?.weightRaw ?? null,
    },
  };
}
