
import { produceProfiles } from "../data/produceprofiles";
import { calculateProduceRisk } from "./riskEngine";

// ==========================================
// FRESHTRACKER - RISK VALIDATION
// 6 produce types × 4 test scenarios
// ==========================================

const clamp = (value, min = 0, max = 100) =>
  Math.max(min, Math.min(max, value));

function createTestInput(produce, scenario) {
  const profile = produceProfiles[produce];

  const normalTemperature =
    (profile.temperature.min + profile.temperature.max) / 2;

  const normalHumidity =
    (profile.humidity.min + profile.humidity.max) / 2;

  const baseInput = {
    produce,
    temperature: normalTemperature,
    humidity: normalHumidity,
    transitHours: 1,
    maturity: "Tender",
    initialQuality: "Grade A",
    packaging: "Ventilated Crate",
    gasResponse: 5,
    shockCount: 0,
    initialWeightKg: 10,
    weightKg: 10,
  };

  switch (scenario) {
    case "Normal":
      return baseInput;

    case "Warm":
      return {
        ...baseInput,
        temperature: profile.temperature.max + 8,
      };

    case "High Humidity Deviation":
      return {
        ...baseInput,
        humidity: profile.humidity.min - 20,
      };

    case "Adverse":
      return {
        ...baseInput,
        temperature: profile.temperature.max + 8,
        humidity: profile.humidity.min - 20,
        transitHours: profile.exposureLimitHours * 1.5,
        maturity: "Overripe",
        initialQuality: "Grade C",
        packaging: "Sealed Packaging",
        gasResponse: 80,
        shockCount: 3,
        weightKg: 9,
      };

    default:
      throw new Error(`Unknown test scenario: ${scenario}`);
  }
}

// ==========================================
// RUN VALIDATION
// ==========================================

export function runRiskValidation() {
  const results = [];

  const produceTypes = Object.keys(produceProfiles);

  const scenarios = [
    "Normal",
    "Warm",
    "High Humidity Deviation",
    "Adverse",
  ];

  // ----------------------------------------
  // Generate test results
  // ----------------------------------------

  produceTypes.forEach((produce) => {
    scenarios.forEach((scenario) => {
      const input = createTestInput(produce, scenario);

      const result = calculateProduceRisk(input);

      results.push({
        produce,
        produceName: produceProfiles[produce].name,
        scenario,
        riskScore: result.riskScore,
        freshnessIndex: result.freshnessIndex,
        status: result.status,
        dataCompleteness: result.dataCompleteness,
        factors: result.factors,
      });
    });
  });

  // ----------------------------------------
  // Group results by produce type
  // ----------------------------------------

  const produceResults = produceTypes.map((produce) => {
    const produceCases = results.filter(
      (item) => item.produce === produce
    );

    const normal = produceCases.find(
      (item) => item.scenario === "Normal"
    );

    const warm = produceCases.find(
      (item) => item.scenario === "Warm"
    );

    const humidity = produceCases.find(
      (item) => item.scenario === "High Humidity Deviation"
    );

    const adverse = produceCases.find(
      (item) => item.scenario === "Adverse"
    );

    return {
      produce,
      produceName: produceProfiles[produce].name,
      normalRisk: normal.riskScore,
      warmRisk: warm.riskScore,
      humidityRisk: humidity.riskScore,
      adverseRisk: adverse.riskScore,

      warmRiskIncreased:
        warm.riskScore > normal.riskScore,

      humidityRiskIncreased:
        humidity.riskScore > normal.riskScore,

      adverseRiskIncreased:
        adverse.riskScore > normal.riskScore,

      passed:
        warm.riskScore > normal.riskScore &&
        humidity.riskScore > normal.riskScore &&
        adverse.riskScore > normal.riskScore,
    };
  });

  // ----------------------------------------
  // Validation checks
  // ----------------------------------------

  const checks = [
    {
      name: "Four scenarios generated per produce",
      passed: results.length === produceTypes.length * 4,
    },
    {
      name: "All risk scores within 0–100",
      passed: results.every(
        (item) =>
          Number.isFinite(item.riskScore) &&
          item.riskScore >= 0 &&
          item.riskScore <= 100
      ),
    },
    {
      name: "Warm condition increases risk",
      passed: produceResults.every(
        (item) => item.warmRiskIncreased
      ),
    },
    {
      name: "Humidity deviation increases risk",
      passed: produceResults.every(
        (item) => item.humidityRiskIncreased
      ),
    },
    {
      name: "Combined adverse condition increases risk",
      passed: produceResults.every(
        (item) => item.adverseRiskIncreased
      ),
    },
    {
      name: "All produce types pass",
      passed: produceResults.every(
        (item) => item.passed
      ),
    },
  ];

  const passedProduceTypes = produceResults.filter(
    (item) => item.passed
  ).length;

  const overallPass = checks.every(
    (check) => check.passed
  );

  return {
    totalCases: results.length,
    totalProduceTypes: produceTypes.length,
    passedProduceTypes,
    overallPass,
    results,
    produceResults,
    checks,
  };
}
