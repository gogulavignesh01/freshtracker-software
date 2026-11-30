import { useMemo } from "react";

function numericValue(...values) {
  for (const value of values) {
    if (value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return null;
}

function readingMetrics(reading) {
  const hardware = reading?.source === "ESP32 Hardware";
  return {
    timestamp: numericValue(reading?.timestamp),
    temperature: numericValue(
      hardware ? reading?.temperature : reading?.sensors?.temperature?.value,
      reading?.temperature
    ),
    humidity: numericValue(
      hardware ? reading?.humidity : reading?.sensors?.humidity?.value,
      reading?.humidity
    ),
    mq135: numericValue(
      hardware ? reading?.mq135ADC : reading?.sensors?.mq135?.value,
      reading?.mq135ADC
    ),
    mq3: numericValue(
      hardware ? reading?.mq3ADC : reading?.sensors?.mq3?.value,
      reading?.mq3ADC
    ),
    risk: numericValue(reading?.intelligence?.riskScore, reading?.riskScore),
  };
}

function average(values) {
  const valid = values.filter((value) => value !== null);
  return valid.length
    ? valid.reduce((total, value) => total + value, 0) / valid.length
    : null;
}

function csvCell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export default function ShipmentAnalytics({
  shipment,
  readings = [],
  events = [],
  status = "In Transit",
  isLoggedIn = false,
  loading = false,
}) {
  const analytics = useMemo(() => {
    const orderedReadings = [...readings]
      .filter((item) => item && typeof item === "object")
      .sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
    const metrics = orderedReadings.map((reading) => ({
      reading,
      ...readingMetrics(reading),
    }));
    const latest = metrics.slice(-10);
    const statusEvents = events
      .filter((event) => event.eventType === "SHIPMENT_STATUS_CHANGED")
      .sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
    const deliveredEvent = statusEvents.find(
      (event) => event.metadata?.currentStatus === "Delivered"
    );
    const firstTimestamp = metrics.find((item) => item.timestamp)?.timestamp ?? null;
    const observedDurationMs =
      deliveredEvent?.timestamp && firstTimestamp
        ? Math.max(0, Number(deliveredEvent.timestamp) - firstTimestamp)
        : null;
    const riskCounts = { SAFE: 0, CAUTION: 0, HIGH: 0, CRITICAL: 0 };
    events.forEach((event) => {
      if (event.eventType === "RISK_LEVEL_CHANGED") {
        const mode = String(event.metadata?.currentRiskMode || "").toUpperCase();
        if (Object.prototype.hasOwnProperty.call(riskCounts, mode)) {
          riskCounts[mode] += 1;
        }
      }
    });
    return {
      metrics,
      latest,
      averageTemperature: average(metrics.map((item) => item.temperature)),
      averageHumidity: average(metrics.map((item) => item.humidity)),
      maximumRisk: metrics.reduce(
        (maximum, item) => item.risk === null ? maximum : Math.max(maximum, item.risk),
        null
      ),
      alertCount: events.filter((event) =>
        String(event.eventType || "").includes("ALERT")
      ).length,
      criticalEventCount: events.filter(
        (event) => String(event.severity || "").toLowerCase() === "critical"
      ).length,
      riskCounts,
      statusEvents,
      observedDurationMs,
    };
  }, [readings, events]);

  const exportReport = () => {
    const columns = [
      "recordType", "shipmentId", "timestamp", "status", "temperatureC",
      "humidityPct", "mq135RawADC", "mq3RawADC", "riskScore",
      "eventType", "title", "message",
    ];
    const rows = [columns];
    analytics.metrics.forEach((item) => {
      rows.push([
        "SENSOR_READING",
        shipment?.shipmentId,
        item.timestamp ? new Date(item.timestamp).toISOString() : "",
        item.reading.shipmentStatus || status,
        item.temperature,
        item.humidity,
        item.mq135,
        item.mq3,
        item.risk,
        "",
        "",
        "",
      ]);
    });
    events.forEach((event) => {
      rows.push([
        "SHIPMENT_EVENT",
        shipment?.shipmentId,
        event.timestamp ? new Date(event.timestamp).toISOString() : "",
        event.metadata?.currentStatus || "",
        event.metadata?.temperature ?? "",
        event.metadata?.humidity ?? "",
        event.metadata?.mq135ADC ?? "",
        event.metadata?.mq3ADC ?? "",
        event.metadata?.riskScore ?? "",
        event.eventType || "",
        event.title || "",
        event.message || "",
      ]);
    });
    const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `freshtracker-${shipment?.shipmentId || "shipment"}-report.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const formatAverage = (value, unit) =>
    value === null ? "Not available" : `${value.toFixed(1)} ${unit}`;
  const formatDuration = (milliseconds) => {
    if (milliseconds === null) return "Not available";
    const hours = milliseconds / 3600000;
    return hours < 1
      ? `${Math.round(milliseconds / 60000)} min`
      : `${hours.toFixed(1)} hrs`;
  };

  const maxTrendTemperature = Math.max(
    1,
    ...analytics.latest.map((item) => item.temperature ?? 0)
  );
  const maxTrendHumidity = Math.max(
    1,
    ...analytics.latest.map((item) => item.humidity ?? 0)
  );

  return (
    <section className="control-panel shipment-analytics">
      <div className="shipment-analytics-heading">
        <div>
          <p className="eyebrow">STAGE 5 · OPERATIONAL INSIGHTS</p>
          <h3>Shipment Analytics & Reports</h3>
          <p>
            Analytics for the selected shipment, calculated from its Firebase
            sensor readings and event history.
          </p>
        </div>
        <button type="button" onClick={exportReport} disabled={!isLoggedIn || loading || (readings.length === 0 && events.length === 0)}>
          Export CSV Report
        </button>
      </div>

      {!isLoggedIn ? (
        <p>Please log in to view shipment analytics and export reports.</p>
      ) : loading ? (
        <p>Loading shipment analytics...</p>
      ) : (
        <>
          <div className="shipment-analytics-grid">
            <div className="distance-card"><small>SHIPMENT ID</small><strong>{shipment?.shipmentId || "N/A"}</strong></div>
            <div className="distance-card"><small>CURRENT STATUS</small><strong>{status}</strong></div>
            <div className="distance-card"><small>SENSOR RECORDS</small><strong>{readings.length}</strong></div>
            <div className="distance-card"><small>EVENTS RECORDED</small><strong>{events.length}</strong></div>
            <div className="distance-card"><small>ALERT EVENTS</small><strong>{analytics.alertCount}</strong></div>
            <div className="distance-card"><small>CRITICAL EVENTS</small><strong>{analytics.criticalEventCount}</strong></div>
          </div>

          <div className="shipment-analytics-grid">
            <div className="distance-card"><small>AVERAGE TEMPERATURE</small><strong>{formatAverage(analytics.averageTemperature, "°C")}</strong></div>
            <div className="distance-card"><small>AVERAGE HUMIDITY</small><strong>{formatAverage(analytics.averageHumidity, "%")}</strong></div>
            <div className="distance-card"><small>HIGHEST RECORDED RISK</small><strong>{analytics.maximumRisk === null ? "Not available" : `${analytics.maximumRisk.toFixed(1)}/100`}</strong></div>
            <div className="distance-card"><small>OBSERVED TRACKING DURATION</small><strong>{formatDuration(analytics.observedDurationMs)}</strong></div>
          </div>

          <div className="shipment-analytics-section">
            <h4>Recent sensor trends · latest 10 records</h4>
            {analytics.latest.length === 0 ? (
              <p>No historical sensor records are available for this shipment yet.</p>
            ) : (
              <div className="shipment-trend-list">
                {analytics.latest.slice().reverse().map((item, index) => (
                  <div className="shipment-trend-row" key={item.reading.id || item.timestamp || index}>
                    <span>{item.timestamp ? new Date(item.timestamp).toLocaleTimeString() : "Time unavailable"}</span>
                    <div className="shipment-trend-bars">
                      <div className="shipment-trend-line">
                        <small>Temp</small>
                        <div className="shipment-trend-track"><div style={{ width: `${Math.max(0, Math.min(100, ((item.temperature ?? 0) / maxTrendTemperature) * 100))}%` }} /></div>
                        <b>{item.temperature === null ? "—" : item.temperature.toFixed(1) + "°C"}</b>
                      </div>
                      <div className="shipment-trend-line">
                        <small>Humidity</small>
                        <div className="shipment-trend-track"><div style={{ width: `${Math.max(0, Math.min(100, ((item.humidity ?? 0) / maxTrendHumidity) * 100))}%` }} /></div>
                        <b>{item.humidity === null ? "—" : item.humidity.toFixed(1) + "%"}</b>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="shipment-analytics-section">
            <h4>Risk-level change history</h4>
            <div className="shipment-risk-counts">
              {Object.entries(analytics.riskCounts).map(([mode, count]) => (
                <div className="distance-card" key={mode}><small>{mode}</small><strong>{count}</strong></div>
              ))}
            </div>
            <p className="shipment-analytics-note">
              Counts represent recorded risk-level transitions, not time spent in each risk state.
            </p>
          </div>

          <div className="shipment-analytics-section">
            <h4>Delivery performance</h4>
            {analytics.statusEvents.length === 0 ? (
              <p>No status-change history is available yet. Delivery duration will be estimated when a Delivered status event is recorded.</p>
            ) : (
              <ol className="shipment-status-timeline">
                {analytics.statusEvents.map((event) => (
                  <li key={event.id || event.timestamp}>
                    <strong>{event.metadata?.currentStatus || "Status updated"}</strong>
                    <span>{event.timestamp ? new Date(event.timestamp).toLocaleString() : "Time unavailable"}</span>
                  </li>
                ))}
              </ol>
            )}
            <p className="shipment-analytics-note">
              Observed tracking duration is measured from the first stored sensor reading to the Delivered status event. It is not a verified carrier transit time.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
