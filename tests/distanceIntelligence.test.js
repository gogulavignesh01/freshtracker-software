import test from "node:test";
import assert from "node:assert/strict";
import { calculateDistanceIntelligence, getProduceCondition } from "../src/utils/distanceIntelligence.js";

test("distance intelligence computes remaining route and threshold estimate", () => {
  const result = calculateDistanceIntelligence({
    riskScore: 30,
    distanceTravelledKm: 20,
    totalRouteKm: 100,
    riskHistory: [
      { distanceKm: 0, riskScore: 10 },
      { distanceKm: 10, riskScore: 20 },
      { distanceKm: 20, riskScore: 30 },
    ],
  });

  assert.equal(result.remainingRouteKm, 80);
  assert.equal(result.riskPerKm, 1);
  assert.equal(result.distanceToHighRiskKm, 45);
  assert.equal(result.predictionAvailable, true);
});

test("distance forecast stays unavailable with insufficient observations", () => {
  const result = calculateDistanceIntelligence({
    riskScore: 10,
    distanceTravelledKm: 5,
    totalRouteKm: 25,
    riskHistory: [{ distanceKm: 5, riskScore: 10 }],
  });

  assert.equal(result.predictionAvailable, false);
  assert.equal(result.distanceToHighRiskKm, null);
  assert.equal(result.confidence, "Insufficient data");
});

test("confirmed spoilage requires an explicit inspection flag", () => {
  assert.equal(getProduceCondition(10, false).stage, "Fresh");
  assert.equal(getProduceCondition(10, true).stage, "Confirmed Spoiled");
});
