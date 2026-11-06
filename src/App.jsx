
import { useState } from "react";

import { produceProfiles } from "./data/produceprofiles";
import { initialShipmentData } from "./data/shipmentData";

import { calculateProduceRisk } from "./utils/riskEngine";
import {
  calculateDistanceIntelligence,
} from "./utils/distanceIntelligence";

import SensorCard from "./components/SensorCard";
import FreshnessGauge from "./components/FreshnessGauge";
import RiskBreakdown from "./components/RiskBreakdown";
import RiskValidationReport from "./components/RiskValidationReport";

export default function App() {
  const [shipment, setShipment] = useState(
    initialShipmentData
  );

  const [selectedProduce, setSelectedProduce] =
    useState("okra");

  // Distance intelligence states
  const [distanceTravelledKm, setDistanceTravelledKm] =
    useState(0);

  const [totalRouteKm, setTotalRouteKm] =
    useState("");

  const [riskHistory, setRiskHistory] =
    useState([]);

  const [confirmedSpoiled, setConfirmedSpoiled] =
    useState(false);

  const updateProduce = (value) => {
    setSelectedProduce(value);

    setShipment((previous) => ({
      ...previous,
      produce: value,
      shipmentId: value.toUpperCase() + "-2026-001",
    }));

    // Start a new observation history for the new produce.
    setRiskHistory([]);
    setDistanceTravelledKm(0);
    setConfirmedSpoiled(false);
  };

  const risk = calculateProduceRisk({
    ...shipment,
    produce: selectedProduce,
  });

  const distanceIntelligence =
    calculateDistanceIntelligence({
      riskScore: risk.riskScore,
      distanceTravelledKm,
      totalRouteKm:
        totalRouteKm === ""
          ? null
          : Number(totalRouteKm),
      riskHistory,
      confirmedSpoiled,
    });

  const updateSensor = (field, value) => {
    setShipment((previous) => ({
      ...previous,
      [field]: Number(value),
    }));
  };

  // Record a risk observation at the current distance.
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
  };

  const alerts = [
    shipment.temperature >
      produceProfiles[selectedProduce].temperature.max
      ? "Temperature is above the selected produce profile range."
      : null,

    shipment.humidity <
      produceProfiles[selectedProduce].humidity.min
      ? "Humidity is below the selected produce profile range."
      : null,

    shipment.shockCount > 0
      ? "Physical shock events detected."
      : null,

    risk.riskScore >= 75
      ? "Critical deterioration risk. Inspect the produce immediately."
      : null,
  ].filter(Boolean);

  return (
    <div className="app">

      {/* HEADER */}

      <header className="topbar">
        <div>
          <h1>
            FreshTracker<span>Software</span>
          </h1>

          <p>
            Food Freshness & Shipment Intelligence
          </p>
        </div>

        <div className="connection">
          <span className="live-dot" />
          Prototype Dashboard
        </div>
      </header>

      <main className="dashboard">

        {/* WELCOME SECTION */}

        <section className="welcome">
          <div>
            <p className="eyebrow">
              FRESHNESS MONITORING SYSTEM
            </p>

            <h2>
              Shipment Intelligence Dashboard
            </h2>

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
              onChange={(e) =>
                updateProduce(e.target.value)
              }
            >
              {Object.entries(produceProfiles).map(
                ([key, profile]) => (
                  <option key={key} value={key}>
                    {profile.name}
                  </option>
                )
              )}
            </select>
          </div>

          <div>
            <label>Maturity</label>

            <select
              value={shipment.maturity}
              onChange={(e) =>
                setShipment((prev) => ({
                  ...prev,
                  maturity: e.target.value,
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
              onChange={(e) =>
                setShipment((prev) => ({
                  ...prev,
                  initialQuality: e.target.value,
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
              onChange={(e) =>
                setShipment((prev) => ({
                  ...prev,
                  packaging: e.target.value,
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
            value={shipment.temperature}
            unit="°C"
            icon="🌡️"
            description="Environmental temperature"
          />

          <SensorCard
            title="Humidity"
            value={shipment.humidity}
            unit="%"
            icon="💧"
            description="Relative humidity"
          />

          <SensorCard
            title="Gas Response"
            value={shipment.gasResponse}
            unit="/100"
            icon="🧪"
            description="Normalized prototype reading"
          />

          <SensorCard
            title="Shock Events"
            value={shipment.shockCount}
            unit=""
            icon="📦"
            description="Detected physical events"
          />

          <SensorCard
            title="Current Weight"
            value={shipment.weightKg.toFixed(2)}
            unit="kg"
            icon="⚖️"
            description="Load cell measurement"
          />

          <SensorCard
            title="Transit Duration"
            value={shipment.transitHours}
            unit="hrs"
            icon="🚚"
            description="Shipment transit time"
          />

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
              GPS: {shipment.latitude}, {shipment.longitude}
            </p>

          </div>

        </section>

        {/* SPOILAGE AND DISTANCE INTELLIGENCE */}

        <section className="distance-panel">

          <div className="distance-heading">

            <div>
              <p className="eyebrow">
                GPS + SENSOR INTELLIGENCE
              </p>

              <h3>
                Spoilage & Distance Intelligence
              </h3>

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
              <small>
                DISTANCE TO EARLY DETERIORATION
              </small>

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
              <small>
                ESTIMATED EARLY-DETERIORATION LOCATION
              </small>

              <strong>
                {distanceIntelligence.estimatedThresholdKm === null
                  ? "Not available"
                  : `${distanceIntelligence.estimatedThresholdKm} km from origin`}
              </strong>
            </div>

            <div className="distance-card">
              <small>FORECAST DATA QUALITY</small>

              <strong>
                {distanceIntelligence.confidence}
              </strong>
            </div>

          </div>

          {/* DISTANCE INPUTS */}

          <div className="distance-controls">

            <label>
              Planned route distance (km)

              <input
                type="number"
                min="1"
                placeholder="Enter total route distance"
                value={totalRouteKm}
                onChange={(e) =>
                  setTotalRouteKm(e.target.value)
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
                onChange={(e) =>
                  setDistanceTravelledKm(
                    Number(e.target.value)
                  )
                }
              />
            </label>

            <button
              type="button"
              onClick={recordReading}
            >
              Record Current Shipment Reading
            </button>

            <p>
              Recorded observations: {riskHistory.length}
            </p>

          </div>

          {!distanceIntelligence.predictionAvailable && (
            <p className="distance-note">
              Collect at least three observations at
              different distances with an increasing
              risk trend to enable the experimental
              distance forecast.
            </p>
          )}

          <p className="distance-note">
            This is a prototype estimate, not a confirmed
            spoilage location. Actual deterioration must
            be validated through physical produce inspection
            and experiments.
          </p>

          {/* PHYSICAL INSPECTION STATUS */}

          <div className="inspection-control">
            <label>
              <input
                type="checkbox"
                checked={confirmedSpoiled}
                onChange={(e) =>
                  setConfirmedSpoiled(e.target.checked)
                }
              />

              Spoilage confirmed by physical inspection
            </label>

            <p>
              Only select this after an actual physical
              inspection or validated spoilage test.
            </p>
          </div>

        </section>

        {/* RISK BREAKDOWN */}

        <RiskBreakdown factors={risk.factors} />

        {/* RISK VALIDATION REPORT */}

        <RiskValidationReport />

        {/* SENSOR SIMULATION */}

        <section className="control-panel">

          <div>
            <h3>Sensor Simulation Panel</h3>

            <p>
              Adjust sample readings to test the risk engine.
              These controls are not connected to physical sensors.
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
                onChange={(e) =>
                  updateSensor("temperature", e.target.value)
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
                onChange={(e) =>
                  updateSensor("humidity", e.target.value)
                }
              />
            </label>

            <label>
              Gas Response: {shipment.gasResponse}

              <input
                type="range"
                min="0"
                max="100"
                value={shipment.gasResponse}
                onChange={(e) =>
                  updateSensor("gasResponse", e.target.value)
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
                onChange={(e) =>
                  updateSensor("shockCount", e.target.value)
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
                onChange={(e) =>
                  updateSensor("weightKg", e.target.value)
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

        {/* FOOTER */}

        <footer>
          FreshTracker Software · Experimental Food
          Freshness Intelligence System · Prototype Version 1.0
        </footer>

      </main>
    </div>
  );
}
