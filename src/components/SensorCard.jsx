
export default function SensorCard({
  title,
  value,
  unit,
  icon,
  description,
}) {
  return (
    <div className="sensor-card">
      <div className="sensor-top">
        <span className="sensor-icon">{icon}</span>
        <span className="sensor-label">{title}</span>
      </div>

      <div className="sensor-value">
        {value}
        <small>{unit}</small>
      </div>

      <p className="sensor-description">
        {description}
      </p>
    </div>
  );
}
