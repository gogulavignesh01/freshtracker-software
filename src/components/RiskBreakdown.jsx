
export default function RiskBreakdown({ factors }) {
  const labels = {
    temperature: "Temperature",
    humidity: "Humidity",
    exposure: "Exposure Duration",
    maturity: "Maturity",
    initialQuality: "Initial Quality",
    packaging: "Packaging",
    gasResponse: "Gas Sensor Response",
    shock: "Physical Shock",
    weightLoss: "Weight Loss",
  };

  return (
    <div className="risk-card">
      <h3>Risk Factor Analysis</h3>

      {Object.entries(factors).map(([key, value]) => (
        <div className="risk-row" key={key}>
          <div className="risk-heading">
            <span>{labels[key]}</span>
            <strong>{Math.round(value)}%</strong>
          </div>

          <div className="risk-track">
            <div
              className="risk-fill"
              style={{
                width: `${value}%`,
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
