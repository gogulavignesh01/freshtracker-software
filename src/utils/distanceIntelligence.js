
const EARLY_DETERIORATION_THRESHOLD = 25;
const HIGH_RISK_THRESHOLD = 75;

// Determine the condition stage.
// "Confirmed spoiled" must come from a physical inspection or validated test.
export function getProduceCondition(riskScore, confirmedSpoiled = false) {
  if (confirmedSpoiled) {
    return {
      stage: "Confirmed Spoiled",
      level: 5,
      description: "Spoilage confirmed by inspection or validated testing.",
    };
  }

  if (riskScore >= HIGH_RISK_THRESHOLD) {
    return {
      stage: "High Spoilage Risk",
      level: 4,
      description: "High deterioration risk. Physical inspection recommended.",
    };
  }

  if (riskScore >= 50) {
    return {
      stage: "Deteriorating",
      level: 3,
      description: "Risk indicators are elevated.",
    };
  }

  if (riskScore >= EARLY_DETERIORATION_THRESHOLD) {
    return {
      stage: "Early Deterioration",
      level: 2,
      description: "Possible early deterioration indicators detected.",
    };
  }

  return {
    stage: "Fresh",
    level: 1,
    description: "No significant deterioration indicators in the current model.",
  };
}

// Estimate the rate at which risk changes with travelled distance.
// Requires multiple real readings at different GPS distances.
function calculateRiskPerKm(history) {
  if (!Array.isArray(history) || history.length < 3) {
    return null;
  }

  const valid = history.filter(
    (item) =>
      Number.isFinite(item.distanceKm) &&
      Number.isFinite(item.riskScore)
  );

  if (valid.length < 3) return null;

  const meanX =
    valid.reduce((sum, item) => sum + item.distanceKm, 0) /
    valid.length;

  const meanY =
    valid.reduce((sum, item) => sum + item.riskScore, 0) /
    valid.length;

  let numerator = 0;
  let denominator = 0;

  for (const item of valid) {
    numerator +=
      (item.distanceKm - meanX) * (item.riskScore - meanY);

    denominator += (item.distanceKm - meanX) ** 2;
  }

  if (denominator === 0) return null;

  return numerator / denominator;
}

function estimateDistanceToThreshold(
  currentRisk,
  threshold,
  riskPerKm
) {
  if (currentRisk >= threshold) return 0;

  if (riskPerKm === null || riskPerKm <= 0) {
    return null;
  }

  return Number(
    ((threshold - currentRisk) / riskPerKm).toFixed(1)
  );
}

export function calculateDistanceIntelligence({
  riskScore,
  distanceTravelledKm,
  totalRouteKm = null,
  riskHistory = [],
  confirmedSpoiled = false,
}) {
  const condition = getProduceCondition(
    riskScore,
    confirmedSpoiled
  );

  const riskPerKm = calculateRiskPerKm(riskHistory);

  const remainingRouteKm =
    Number.isFinite(totalRouteKm) &&
    Number.isFinite(distanceTravelledKm)
      ? Math.max(0, totalRouteKm - distanceTravelledKm)
      : null;

  const distanceToEarlyDeteriorationKm =
    estimateDistanceToThreshold(
      riskScore,
      EARLY_DETERIORATION_THRESHOLD,
      riskPerKm
    );

  const distanceToHighRiskKm =
    estimateDistanceToThreshold(
      riskScore,
      HIGH_RISK_THRESHOLD,
      riskPerKm
    );

  return {
    condition,
    riskPerKm:
      riskPerKm === null ? null : Number(riskPerKm.toFixed(4)),
    distanceTravelledKm,
    remainingRouteKm,
    distanceToEarlyDeteriorationKm,
    distanceToHighRiskKm,
    estimatedThresholdKm:
      distanceToEarlyDeteriorationKm === null
        ? null
        : Number(
            (distanceTravelledKm + distanceToEarlyDeteriorationKm).toFixed(1)
          ),
    confidence:
      riskHistory.length >= 10
        ? "Preliminary"
        : riskHistory.length >= 3
        ? "Low"
        : "Insufficient data",
    predictionAvailable:
      riskPerKm !== null && riskPerKm > 0,
  };
}
