
export default function FreshnessGauge({
  freshness,
  status,
}) {
  return (
    <div className="freshness-card">
      <h3>Freshness Intelligence</h3>

      <div
        className="freshness-gauge"
        style={{
          "--progress": `${freshness * 3.6}deg`,
        }}
      >
        <div className="gauge-inner">
          <strong>{freshness}%</strong>
          <span>Freshness Index</span>
        </div>
      </div>

      <div className="freshness-status">
        {status}
      </div>

      <p>
        Experimental freshness indicator based on
        current shipment conditions.
      </p>
    </div>
  );
}
