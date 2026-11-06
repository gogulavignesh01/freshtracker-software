
import { produceProfiles } from "../data/produceprofiles";

// ==========================================
// FRESHTRACKER - EXPERIMENTAL RISK ENGINE
// Weighted multi-factor prototype model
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

export function calculateProduceRisk(data) {
  const profile = produceProfiles[data.produce];

  if (!profile) {
    throw new Error("Unknown produce profile");
  }

  const missingInputs = [];

  // ----------------------------------------
  // 1. TEMPERATURE RISK
  // ----------------------------------------

  const temperatureRisk = rangeRisk(
    data.temperature,
    profile.temperature.min,
    profile.temperature.max
  );

  if (temperatureRisk === null) {
    missingInputs.push("Temperature");
  }

  // ----------------------------------------
  // 2. HUMIDITY RISK
  // ----------------------------------------

  const humidityRisk = rangeRisk(
    data.humidity,
    profile.humidity.min,
    profile.humidity.max
  );

  if (humidityRisk === null) {
    missingInputs.push("Humidity");
  }

  // ----------------------------------------
  // 3. EXPOSURE RISK
  // ----------------------------------------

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
    profile.exposureLimitHours > 0
  ) {
    exposureRisk = clamp(
      (exposureMinutes /
        (profile.exposureLimitHours * 60)) *
        100
    );
  } else {
    missingInputs.push("Exposure duration");
  }

  // ----------------------------------------
  // 4. MATURITY RISK
  // ----------------------------------------

  let maturityRisk = null;

  if (isValidNumber(profile.maturityRisk)) {
    const baseMaturityRisk = Number(profile.maturityRisk);

    maturityRisk =
      data.maturity === "Overripe"
        ? clamp(baseMaturityRisk * 1.5)
        : data.maturity === "Mature"
        ? clamp(baseMaturityRisk)
        : clamp(baseMaturityRisk * 0.5);
  } else {
    missingInputs.push("Maturity profile");
  }

  // ----------------------------------------
  // 5. INITIAL QUALITY RISK
  // ----------------------------------------

  let qualityRisk = null;

  if (isValidNumber(profile.qualityRisk)) {
    const baseQualityRisk = Number(profile.qualityRisk);

    qualityRisk =
      data.initialQuality === "Grade C"
        ? clamp(baseQualityRisk * 2)
        : data.initialQuality === "Grade B"
        ? clamp(baseQualityRisk)
        : 0;
  } else {
    missingInputs.push("Quality profile");
  }

  // ----------------------------------------
  // 6. PACKAGING RISK
  // ----------------------------------------

  let packagingRisk = null;

  if (isValidNumber(profile.packagingRisk)) {
    const basePackagingRisk = Number(profile.packagingRisk);

    packagingRisk =
      data.packaging === "Sealed Packaging"
        ? clamp(basePackagingRisk * 1.5)
        : data.packaging === "Open Packaging"
        ? clamp(basePackagingRisk)
        : clamp(basePackagingRisk * 0.5);
  } else {
    missingInputs.push("Packaging profile");
  }

  // ----------------------------------------
  // 7. GAS RESPONSE RISK
  // ----------------------------------------

  let gasRisk = null;

  if (isValidNumber(data.gasResponse)) {
    gasRisk = clamp(data.gasResponse);
  } else {
    missingInputs.push("Gas response");
  }

  // ----------------------------------------
  // 8. SHOCK RISK
  // ----------------------------------------

  let shockRisk = null;

  if (isValidNumber(data.shockCount)) {
    shockRisk = clamp(
      Number(data.shockCount) * 12
    );
  } else {
    missingInputs.push("Shock events");
  }

  // ----------------------------------------
  // 9. WEIGHT LOSS RISK
  // ----------------------------------------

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
    missingInputs.push("Weight history");
  }

  // ----------------------------------------
  // FACTOR OUTPUT
  // ----------------------------------------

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

  // ----------------------------------------
  // FACTOR WEIGHTS
  // Total = 100%
  // ----------------------------------------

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

  // ----------------------------------------
  // WEIGHTED RISK CALCULATION
  // Only available factors contribute.
  // Their weights are proportionally adjusted.
  // ----------------------------------------

  const availableFactors = Object.keys(weights).filter(
    (key) => {
      switch (key) {
        case "temperature":
          return temperatureRisk !== null;

        case "humidity":
          return humidityRisk !== null;

        case "exposure":
          return exposureRisk !== null;

        case "maturity":
          return maturityRisk !== null;

        case "initialQuality":
          return qualityRisk !== null;

        case "packaging":
          return packagingRisk !== null;

        case "gasResponse":
          return gasRisk !== null;

        case "shock":
          return shockRisk !== null;

        case "weightLoss":
          return weightRisk !== null;

        default:
          return false;
      }
    }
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

  // ----------------------------------------
  // FRESHNESS INDEX
  // ----------------------------------------

  const freshnessIndex = 100 - riskScore;

  // ----------------------------------------
  // RISK STATUS
  // ----------------------------------------

  const status =
    riskScore < 25
      ? "Low Risk"
      : riskScore < 50
      ? "Moderate Risk"
      : riskScore < 75
      ? "High Risk"
      : "Critical Risk";

  // ----------------------------------------
  // DATA COMPLETENESS
  // ----------------------------------------

  const dataCompleteness = Math.round(
    (availableFactors.length /
      Object.keys(weights).length) *
      100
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
  };
}
