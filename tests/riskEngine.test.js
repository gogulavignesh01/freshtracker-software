import test from "node:test";
import assert from "node:assert/strict";
import { calculateProduceRisk } from "../src/utils/riskEngine.js";

test("risk engine returns bounded score and freshness complement", () => {
  const result = calculateProduceRisk({
    produce: "okra",
    temperature: 8,
    humidity: 95,
    exposureMinutes: 0,
    maturity: "Tender",
    initialQuality: "Grade A",
    packaging: "Ventilated Crate",
    gasResponse: 0,
    shockCount: 0,
    initialWeightKg: 5,
    weightKg: 5,
  });

  // Tender maturity and ventilated packaging retain small profile risks.
  assert.equal(result.riskScore, 1);
  assert.equal(result.freshnessIndex, 99);
  assert.equal(result.dataCompleteness, 100);
  assert.ok(result.riskScore >= 0 && result.riskScore <= 100);
});

test("valid ESP32 temperature and humidity override simulated values", () => {
  const result = calculateProduceRisk({
    produce: "okra",
    temperature: 40,
    humidity: 30,
    exposureMinutes: 0,
    maturity: "Tender",
    initialQuality: "Grade A",
    packaging: "Ventilated Crate",
    gasResponse: 0,
    shockCount: 0,
    initialWeightKg: 5,
    weightKg: 5,
    hardware: { temperature: 8, humidity: 95, mq135ADC: 1000, mq3ADC: 700 },
  });

  assert.equal(result.sensorReadings.temperature, 8);
  assert.equal(result.sensorReadings.humidity, 95);
  assert.equal(result.factors.temperature, 0);
  assert.equal(result.factors.humidity, 0);
});

test("unknown produce profile is rejected", () => {
  assert.throws(() => calculateProduceRisk({ produce: "unknown" }), /Unknown produce profile/);
});
