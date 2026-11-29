
import { useState } from "react";

export default function WeightCalibration({
  weightRaw,
  weightReady,
}) {
  const [tareOffset, setTareOffset] = useState("");
  const [knownWeight, setKnownWeight] = useState("");
  const [calibrationFactor, setCalibrationFactor] = useState("");
  const [status, setStatus] = useState("Not calibrated");

  const raw = Number(weightRaw);

  const validRaw =
    weightReady === true && Number.isFinite(raw);

  const calibratedGrams =
    validRaw &&
    tareOffset !== "" &&
    calibrationFactor !== "" &&
    Number(calibrationFactor) !== 0
      ? (raw - Number(tareOffset)) /
        Number(calibrationFactor)
      : null;

  const calibratedKg =
    calibratedGrams !== null
      ? calibratedGrams / 1000
      : null;

  const handleTare = () => {
    if (!validRaw) {
      setStatus("Waiting for HX711 reading");
      return;
    }

    setTareOffset(String(raw));
    setCalibrationFactor("");
    setKnownWeight("");
    setStatus("Zero offset captured");
  };

  const handleCalibration = () => {
    if (!validRaw || tareOffset === "") {
      setStatus("Capture the empty platform zero first");
      return;
    }

    if (
      knownWeight.trim() === "" ||
      !Number.isFinite(Number(knownWeight)) ||
      Number(knownWeight) <= 0
    ) {
      setStatus("Enter a valid reference weight in grams");
      return;
    }

    const difference = raw - Number(tareOffset);

    if (difference === 0) {
      setStatus("No raw reading change. Check load cell.");
      return;
    }

    const factor = difference / Number(knownWeight);

    setCalibrationFactor(String(factor));
    setStatus("Factor calculated — verification required");
  };

  return (
    <section className="control-panel weight-calibration">
      <h2>Load Cell Calibration</h2>

      <div className="weight-grid">
        <div className="weight-item">
          <span>HX711 Raw Reading</span>
          <strong>{validRaw ? raw : "Waiting..."}</strong>
        </div>

        <div className="weight-item">
          <span>Tare Offset</span>
          <strong>
            {tareOffset === "" ? "--" : tareOffset}
          </strong>
        </div>

        <div className="weight-item">
          <span>Calibration Factor</span>
          <strong>
            {calibrationFactor === ""
              ? "Not set"
              : Number(calibrationFactor).toFixed(4)}
          </strong>
        </div>

        <div className="weight-item">
          <span>Estimated Weight</span>
          <strong>
            {calibratedKg === null
              ? "Not calibrated"
              : `${calibratedKg.toFixed(3)} kg`}
          </strong>
        </div>
      </div>

      <button
        type="button"
        onClick={handleTare}
        disabled={!validRaw}
      >
        Set Empty Platform Zero
      </button>

      <div className="calibration-input">
        <label htmlFor="known-weight">
          Known Reference Weight (grams)
        </label>

        <input
          id="known-weight"
          type="number"
          min="1"
          step="1"
          placeholder="Example: 250"
          value={knownWeight}
          onChange={(e) => setKnownWeight(e.target.value)}
        />
      </div>

      <button
        type="button"
        onClick={handleCalibration}
        disabled={
          !validRaw ||
          tareOffset === "" ||
          knownWeight.trim() === ""
        }
      >
        Calculate Calibration Factor
      </button>

      <p className="calibration-status">
        Status: {status}
      </p>

      <p className="calibration-note">
        Weight estimates are not reliable until the load cell
        is tested with a known reference weight and verified.
      </p>
    </section>
  );
}
