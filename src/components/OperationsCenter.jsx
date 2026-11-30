import { useEffect, useRef, useState } from "react";
import { onValue, push, ref, set } from "firebase/database";
import { database } from "../firebase";
import { produceProfiles } from "../data/produceprofiles";

const numberOrNull = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;

function distanceKm(aLat, aLng, bLat, bLng) {
  const toRad = (value) => (value * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const value = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function shipmentFromRecord(id, record) {
  const metadata = record?.metadata || {};
  return {
    shipmentId: id,
    produce: metadata.produce || id.split("-")[0].toLowerCase(),
    maturity: metadata.maturity || "Tender",
    initialQuality: metadata.initialQuality || "Grade A",
    packaging: metadata.packaging || "Ventilated Crate",
    origin: metadata.origin || "Not set",
    destination: metadata.destination || "Not set",
    temperature: 27.4,
    humidity: 78,
    mq135: 0,
    mq3: 0,
    shockCount: 0,
    weightKg: 0,
    initialWeightKg: 0,
    latitude: metadata.originLatitude ?? 0,
    longitude: metadata.originLongitude ?? 0,
    transitHours: 0,
    exposureMinutes: 0,
    lastUpdated: new Date().toISOString(),
  };
}

export default function OperationsCenter({ shipment, status = "In Transit", onSelectShipment, hardware, risk, firebaseUser }) {
  const [shipments, setShipments] = useState([]);
  const [loadingShipments, setLoadingShipments] = useState(true);
  const [createMessage, setCreateMessage] = useState("");
  const [newProduce, setNewProduce] = useState("okra");
  const [newOrigin, setNewOrigin] = useState("");
  const [newDestination, setNewDestination] = useState("");
  const [routeConfig, setRouteConfig] = useState({ destinationLatitude: "", destinationLongitude: "", geofenceRadiusKm: "1" });
  const [routeStartPoint, setRouteStartPoint] = useState("");
  const [routeEndPoint, setRouteEndPoint] = useState("");
  const [mapSearchType, setMapSearchType] = useState("vegetable wholesale markets");
  const [routeMessage, setRouteMessage] = useState("");
  const [routeConfigLoaded, setRouteConfigLoaded] = useState(false);
  const [routePointCount, setRoutePointCount] = useState(0);
  const [diagnostics, setDiagnostics] = useState(null);
  const [role, setRole] = useState("viewer");
  const [roleSource, setRoleSource] = useState("No authenticated session");
  const [now, setNow] = useState(null);
  const lastGeofenceState = useRef(null);
  const lastRoutePoint = useRef(null);

  useEffect(() => {
    if (!firebaseUser) return undefined;
    return onValue(ref(database, "shipmentDirectory"), (snapshot) => {
      const data = snapshot.val() || {};
      const records = Object.entries(data)
        .filter(([, value]) => value && typeof value === "object")
        .map(([id, value]) => ({
          ...shipmentFromRecord(id, value),
          status: value.status || "In Transit",
          createdAt: value.createdAt || null,
        }))
        .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
      const current = records.some((item) => item.shipmentId === shipment?.shipmentId)
        ? records
        : [{ ...shipment, status }, ...records];
      setShipments(current);
      setLoadingShipments(false);
    }, (error) => {
      console.error("Shipment directory listener:", error);
      setLoadingShipments(false);
    });
  }, [firebaseUser, shipment, status]);

  useEffect(() => {
    let active = true;
    async function readClaims() {
      if (!firebaseUser) return;
      try {
        const token = await firebaseUser.getIdTokenResult();
        if (!active) return;
        const claimedRole = String(token.claims.role || token.claims.freshTrackerRole || "").toLowerCase();
        const normalized = ["admin", "operator", "viewer"].includes(claimedRole) ? claimedRole : "viewer";
        setRole(normalized);
        setRoleSource(claimedRole ? "Firebase custom claim" : "No role claim · read-only until assigned");
      } catch (error) {
        console.error("Role claim lookup failed:", error);
        if (active) {
          setRole("viewer");
          setRoleSource("Unable to verify role");
        }
      }
    }
    readClaims();
    return () => { active = false; };
  }, [firebaseUser]);

  useEffect(() => {
    if (!firebaseUser) return undefined;
    return onValue(ref(database, "devices/FRESHTRACKER-ESP32-01/diagnostics"), (snapshot) => {
      setDiagnostics(snapshot.val() || null);
    }, (error) => console.error("Device diagnostics subscription:", error));
  }, [firebaseUser]);

  useEffect(() => {
    if (!firebaseUser || !shipment?.shipmentId) return undefined;
    lastGeofenceState.current = null;
    lastRoutePoint.current = null;
    return onValue(ref(database, `shipments/${shipment.shipmentId}/routeConfig`), (snapshot) => {
      const value = snapshot.val() || {};
      setRouteConfig({
        destinationLatitude: value.destinationLatitude ?? "",
        destinationLongitude: value.destinationLongitude ?? "",
        geofenceRadiusKm: value.geofenceRadiusKm ?? "1",
      });
      setRouteStartPoint(value.startPoint || shipment?.origin || "");
      setRouteEndPoint(value.endPoint || shipment?.destination || "");
      setRouteConfigLoaded(true);
    }, (error) => {
      console.error("Route configuration subscription:", error);
      setRouteConfigLoaded(true);
    });
  }, [firebaseUser, shipment?.shipmentId, shipment?.origin, shipment?.destination]);

  useEffect(() => {
    if (!firebaseUser || !shipment?.shipmentId) return undefined;
    return onValue(ref(database, `shipments/${shipment.shipmentId}/routePoints`), (snapshot) => {
      const points = snapshot.val() || {};
      setRoutePointCount(Object.keys(points).length);
    }, (error) => console.error("Route history subscription:", error));
  }, [firebaseUser, shipment?.shipmentId]);

  const canOperate = Boolean(firebaseUser) && role !== "viewer";
  const canAdmin = Boolean(firebaseUser) && role === "admin";
  const currentGps = hardware?.gpsValid === true &&
    numberOrNull(hardware?.latitude) !== null &&
    numberOrNull(hardware?.longitude) !== null;
  const heartbeatTime = numberOrNull(diagnostics?.lastSeen ?? diagnostics?.timestamp);

  useEffect(() => {
    if (heartbeatTime === null) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [heartbeatTime]);

  const heartbeatAgeSeconds = heartbeatTime === null || now === null
    ? null
    : Math.max(0, (now - heartbeatTime) / 1000);
  const deviceState = diagnostics?.online === false || heartbeatAgeSeconds === null
    ? "UNKNOWN"
    : heartbeatAgeSeconds > 90 ? "OFFLINE" : "ONLINE";

  const destinationLatitude = numberOrNull(routeConfig.destinationLatitude);
  const destinationLongitude = numberOrNull(routeConfig.destinationLongitude);
  const destinationDistance = currentGps && destinationLatitude !== null && destinationLongitude !== null
    ? distanceKm(Number(hardware.latitude), Number(hardware.longitude), destinationLatitude, destinationLongitude)
    : null;

  useEffect(() => {
    if (!firebaseUser || !shipment?.shipmentId || !currentGps || role === "viewer") return;
    const latitude = Number(hardware.latitude);
    const longitude = Number(hardware.longitude);
    const point = { latitude, longitude, timestamp: numberOrNull(hardware.timestamp) || Date.now() };
    const previous = lastRoutePoint.current;
    const movedKm = previous ? distanceKm(previous.latitude, previous.longitude, latitude, longitude) : Infinity;
    if (!previous || movedKm >= 0.1 || point.timestamp - previous.timestamp >= 60000) {
      lastRoutePoint.current = point;
      push(ref(database, `shipments/${shipment.shipmentId}/routePoints`), point)
        .catch((error) => console.error("Route point write failed:", error));
    }
  }, [firebaseUser, shipment?.shipmentId, currentGps, hardware?.latitude, hardware?.longitude, hardware?.timestamp, role]);

  useEffect(() => {
    if (!firebaseUser || !shipment?.shipmentId || destinationDistance === null || !canOperate) return;
    const radius = Math.max(0.05, Number(routeConfig.geofenceRadiusKm) || 1);
    const inside = destinationDistance <= radius;
    const previous = lastGeofenceState.current;
    if (previous === null) {
      lastGeofenceState.current = inside;
      return;
    }
    if (previous !== inside) {
      lastGeofenceState.current = inside;
      const eventRef = push(ref(database, `shipments/${shipment.shipmentId}/eventLogs`));
      set(eventRef, {
        shipmentId: shipment.shipmentId,
        eventType: inside ? "GEOFENCE_ARRIVAL" : "GEOFENCE_EXIT",
        title: inside ? "Destination geofence entered" : "Destination geofence exited",
        message: inside ? "The live GPS position entered the configured destination radius." : "The live GPS position moved outside the configured destination radius.",
        severity: inside ? "INFO" : "WARNING",
        timestamp: Date.now(),
        metadata: { distanceKm: destinationDistance, radiusKm: radius, latitude: hardware.latitude, longitude: hardware.longitude },
      }).catch((error) => console.error("Geofence event write failed:", error));
    }
  }, [firebaseUser, shipment?.shipmentId, destinationDistance, routeConfig.geofenceRadiusKm, canOperate, hardware?.latitude, hardware?.longitude]);

  const createShipment = async () => {
    if (!canOperate) {
      setCreateMessage("An operator or admin account is required to create shipments.");
      return;
    }
    const produce = newProduce;
    const datePart = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    const shipmentId = `${produce.toUpperCase()}-${datePart}-${Date.now().toString().slice(-5)}`;
    const record = {
      metadata: {
        shipmentId, produce, origin: newOrigin.trim() || "Not set",
        destination: newDestination.trim() || "Not set",
        maturity: "Tender", initialQuality: "Grade A", packaging: "Ventilated Crate",
        createdAt: new Date().toISOString(), createdBy: firebaseUser.uid,
      },
      status: { shipmentId, status: "In Transit", updatedBy: firebaseUser.uid, updatedAt: Date.now() },
    };
    try {
      await set(ref(database, `shipments/${shipmentId}/metadata`), record.metadata);
      await set(ref(database, `shipmentDirectory/${shipmentId}`), {
        shipmentId, produce, origin: record.metadata.origin, destination: record.metadata.destination,
        status: "In Transit", createdAt: record.metadata.createdAt, createdBy: firebaseUser.uid,
      });
      await set(ref(database, `shipments/${shipmentId}/status`), record.status);
      const eventRef = push(ref(database, `shipments/${shipmentId}/eventLogs`));
      await set(eventRef, {
        shipmentId, eventType: "SHIPMENT_CREATED", title: "Shipment created",
        message: `A new ${produceProfiles[produce].name} shipment was created.`,
        severity: "INFO", timestamp: Date.now(), metadata: { createdBy: firebaseUser.uid },
      });
      const next = shipmentFromRecord(shipmentId, record);
      onSelectShipment(next);
      setCreateMessage(`Created and selected ${shipmentId}.`);
    } catch (error) {
      console.error("Shipment creation failed:", error);
      setCreateMessage(`Could not create shipment: ${error.message}`);
    }
  };

  const saveRoute = async () => {
    const startPoint = routeStartPoint.trim();
    const endPoint = routeEndPoint.trim();
    const latitude = numberOrNull(routeConfig.destinationLatitude);
    const longitude = numberOrNull(routeConfig.destinationLongitude);
    const radius = numberOrNull(routeConfig.geofenceRadiusKm);
    const hasAnyCoordinates = latitude !== null || longitude !== null;
    const validCoordinates = latitude !== null && latitude >= -90 && latitude <= 90 &&
      longitude !== null && longitude >= -180 && longitude <= 180;
    if (!startPoint || !endPoint) {
      setRouteMessage("Enter both a starting point and a destination.");
      return;
    }
    if (hasAnyCoordinates && !validCoordinates) {
      setRouteMessage("Enter both valid destination coordinates, or leave both blank to use address-only mapping.");
      return;
    }
    if (radius === null || radius <= 0 || radius > 100) {
      setRouteMessage("Enter a geofence radius greater than 0 and no more than 100 km.");
      return;
    }
    try {
      await set(ref(database, `shipments/${shipment.shipmentId}/routeConfig`), {
        startPoint,
        endPoint,
        ...(validCoordinates ? { destinationLatitude: latitude, destinationLongitude: longitude } : {}),
        geofenceRadiusKm: radius,
        updatedAt: Date.now(),
        updatedBy: firebaseUser.uid,
      });
      setRouteMessage(validCoordinates
        ? "Starting point, destination, route and geofence settings saved."
        : "Starting point and destination saved. Add destination coordinates later to enable the GPS geofence.");
    } catch (error) {
      setRouteMessage(`Could not save route: ${error.message}`);
    }
  };

  const temperature = numberOrNull(hardware?.temperature);
  const humidity = numberOrNull(hardware?.humidity);
  const produceProfile = produceProfiles[shipment?.produce] || produceProfiles.okra;
  const tempDeviation = temperature === null ? null : Math.max(0, produceProfile.temperature.min - temperature, temperature - produceProfile.temperature.max);
  const humidityDeviation = humidity === null ? null : Math.max(0, produceProfile.humidity.min - humidity, humidity - produceProfile.humidity.max);
  const estimatedRemainingHours = risk && Number.isFinite(Number(risk.riskScore))
    ? Math.max(0, produceProfile.exposureLimitHours * (1 - Math.min(100, Math.max(0, Number(risk.riskScore))) / 100))
    : null;
  const freshnessBand = estimatedRemainingHours === null ? "Insufficient data" :
    estimatedRemainingHours <= produceProfile.exposureLimitHours * 0.2 ? "Urgent inspection" :
    estimatedRemainingHours <= produceProfile.exposureLimitHours * 0.5 ? "Monitor closely" : "Within heuristic estimate";
  const riskScore = numberOrNull(risk?.riskScore);
  const routeRiskLevel = riskScore === null ? "UNKNOWN" :
    riskScore >= 75 ? "CRITICAL" : riskScore >= 50 ? "HIGH" :
    riskScore >= 25 ? "CAUTION / MEDIUM" : "SAFE";
  const routeRiskGuidance = riskScore === null
    ? "Risk data is unavailable. Review the shipment condition before choosing a route."
    : riskScore >= 75
      ? "CRITICAL: prioritize prompt delivery to an appropriate receiving or distribution centre and inspect the produce. This is an advisory, not an automatic reroute."
      : riskScore >= 50
        ? "HIGH: prioritize a direct route and monitor the shipment closely."
        : riskScore >= 25
          ? "CAUTION / MEDIUM: monitor condition and consider a suitable nearby market or distribution centre."
          : "SAFE: normal route planning. Continue routine monitoring.";
  const routeMapQuery = routeStartPoint.trim() && routeEndPoint.trim()
    ? `https://maps.google.com/maps?saddr=${encodeURIComponent(routeStartPoint.trim())}&daddr=${encodeURIComponent(routeEndPoint.trim())}&output=embed`
    : "";
  const nearbyMapQuery = routeEndPoint.trim() || routeStartPoint.trim();
  const nearbyMapUrl = nearbyMapQuery
    ? `https://maps.google.com/maps?q=${encodeURIComponent(mapSearchType + " near " + nearbyMapQuery)}&output=embed`
    : "";
  const googleDirectionsUrl = routeStartPoint.trim() && routeEndPoint.trim()
    ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(routeStartPoint.trim())}&destination=${encodeURIComponent(routeEndPoint.trim())}`
    : "";
  const googleNearbyUrl = nearbyMapQuery
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapSearchType + " near " + nearbyMapQuery)}`
    : "";

  return (
    <section className="control-panel operations-center">
      <p className="eyebrow">STAGES 6–10 · OPERATIONS, ROUTING & RELIABILITY</p>
      <h3>Operations Center</h3>
      {!firebaseUser ? <p>Log in to manage shipments, routes, device health and access roles.</p> : (
        <>
          <div className="operations-grid">
            <div className="distance-card"><small>ACCESS ROLE</small><strong>{role.toUpperCase()}</strong></div>
            <div className="distance-card"><small>ROLE SOURCE</small><strong>{roleSource}</strong></div>
            <div className="distance-card"><small>DEVICE HEARTBEAT</small><strong>{deviceState}</strong></div>
            <div className="distance-card"><small>LAST SEEN</small><strong>{heartbeatAgeSeconds === null ? "Unknown" : `${Math.round(heartbeatAgeSeconds)} sec ago`}</strong></div>
          </div>

          <div className="operations-section">
            <h4>Stage 6 · Multi-shipment management</h4>
            <p>Create and switch between shipment records stored in Firebase. Existing sensor history is retained.</p>
            <div className="operations-form-grid">
              <label>Existing shipment<select value={shipment?.shipmentId || ""} onChange={(event) => {
                const selected = shipments.find((item) => item.shipmentId === event.target.value);
                if (selected) onSelectShipment(selected);
              }} disabled={loadingShipments}>
                {shipments.map((item) => <option key={item.shipmentId} value={item.shipmentId}>{item.shipmentId} · {item.status}</option>)}
              </select></label>
              <label>New produce<select value={newProduce} onChange={(event) => setNewProduce(event.target.value)}>
                {Object.entries(produceProfiles).map(([key, item]) => <option key={key} value={key}>{item.name}</option>)}
              </select></label>
              <label>Origin<input value={newOrigin} onChange={(event) => setNewOrigin(event.target.value)} placeholder="e.g. Madurai" /></label>
              <label>Destination<input value={newDestination} onChange={(event) => setNewDestination(event.target.value)} placeholder="e.g. Chennai" /></label>
            </div>
            <div className="operations-actions"><button type="button" onClick={createShipment} disabled={!canOperate}>Create shipment</button></div>
            {createMessage && <p role="status">{createMessage}</p>}
            <p className="operations-note">{loadingShipments ? "Loading shipment directory…" : `${shipments.length} shipment record(s) found.`} The directory is indexed separately so shipment history is not downloaded just to populate this list. The currently selected legacy shipment is retained.</p>
          </div>

          <div className="operations-section">
            <h4>Market Finder · Live route map</h4>
            <p>Enter any town, city, village, market or full address. The map is embedded here and is not restricted to Madurai or Chennai.</p>
            <div className="operations-form-grid">
              <label>Starting point<input value={routeStartPoint} onChange={(event) => setRouteStartPoint(event.target.value)} placeholder="e.g. Dindigul, Tamil Nadu" /></label>
              <label>Destination point<input value={routeEndPoint} onChange={(event) => setRouteEndPoint(event.target.value)} placeholder="e.g. Koyambedu Market, Chennai" /></label>
              <label>Nearby place to find<select value={mapSearchType} onChange={(event) => setMapSearchType(event.target.value)}>
                <option value="vegetable wholesale markets">Vegetable wholesale markets</option>
                <option value="vegetable markets">Vegetable markets</option>
                <option value="vegetable distribution centres">Vegetable distribution centres</option>
                <option value="agricultural produce markets">Agricultural produce markets</option>
              </select></label>
            </div>
            <div className="operations-grid">
              <div className="distance-card"><small>CURRENT SHIPMENT RISK</small><strong>{routeRiskLevel}{riskScore === null ? "" : ` · ${riskScore}/100`}</strong></div>
              <div className="distance-card"><small>ROUTE ADVISORY</small><strong>{riskScore === null ? "Awaiting risk data" : riskScore >= 75 ? "Urgent delivery review" : riskScore >= 50 ? "Prioritize direct route" : riskScore >= 25 ? "Monitor route" : "Normal planning"}</strong></div>
            </div>
            <p className="operations-note">{routeRiskGuidance} Risk bands use the existing FreshTracker limits: SAFE 0–24, CAUTION/MEDIUM 25–49, HIGH 50–74 and CRITICAL 75–100. Monitoring intervals remain 15 min, 5 min, 1 min and 30 sec respectively.</p>
            <div className="operations-actions">
              <button type="button" onClick={saveRoute} disabled={!canOperate || !routeConfigLoaded}>Save route to selected shipment</button>
              <a href={googleDirectionsUrl || undefined} target="_blank" rel="noreferrer" aria-disabled={!googleDirectionsUrl} className={!googleDirectionsUrl ? "operations-link disabled" : "operations-link"}>Open directions in Google Maps</a>
              <a href={googleNearbyUrl || undefined} target="_blank" rel="noreferrer" aria-disabled={!googleNearbyUrl} className={!googleNearbyUrl ? "operations-link disabled" : "operations-link"}>Open nearby places in Google Maps</a>
            </div>
            {routeMessage && <p role="status">{routeMessage}</p>}
            <div className="operations-map-frame">
              {routeMapQuery ? <iframe title="Shipment route map" src={routeMapQuery} loading="lazy" referrerPolicy="no-referrer-when-downgrade" allowFullScreen /> :
                <div className="operations-map-placeholder">Enter both a starting point and destination to display the route here.</div>}
            </div>
            <div className="operations-map-frame">
              {nearbyMapUrl ? <iframe title="Nearby vegetable markets and distribution centres" src={nearbyMapUrl} loading="lazy" referrerPolicy="no-referrer-when-downgrade" allowFullScreen /> :
                <div className="operations-map-placeholder">Enter a starting point or destination to search nearby markets and distribution centres.</div>}
            </div>
            <p className="operations-note">Nearby search is centred on the destination when supplied, otherwise the starting point. Google Maps supplies place listings and directions; availability, opening hours and suitability must be confirmed with the provider.</p>
          </div>

          <div className="operations-section">
            <h4>Stage 7 · GPS route and destination geofence</h4>
            <div className="operations-grid">
              <div className="distance-card"><small>GPS FIX</small><strong>{currentGps ? "Valid" : "Waiting"}</strong></div>
              <div className="distance-card"><small>STORED ROUTE POINTS</small><strong>{routePointCount}</strong></div>
              <div className="distance-card"><small>DISTANCE TO DESTINATION</small><strong>{destinationDistance === null ? "Not configured" : `${destinationDistance.toFixed(2)} km`}</strong></div>
              <div className="distance-card"><small>GEOFENCE</small><strong>{destinationDistance === null ? "Inactive" : destinationDistance <= (Number(routeConfig.geofenceRadiusKm) || 1) ? "Inside radius" : "Outside radius"}</strong></div>
            </div>
            <div className="operations-form-grid">
              <label>Destination latitude<input type="number" min="-90" max="90" step="any" value={routeConfig.destinationLatitude} onChange={(event) => setRouteConfig((old) => ({ ...old, destinationLatitude: event.target.value }))} /></label>
              <label>Destination longitude<input type="number" min="-180" max="180" step="any" value={routeConfig.destinationLongitude} onChange={(event) => setRouteConfig((old) => ({ ...old, destinationLongitude: event.target.value }))} /></label>
              <label>Geofence radius (km)<input type="number" min="0.05" max="100" step="0.05" value={routeConfig.geofenceRadiusKm} onChange={(event) => setRouteConfig((old) => ({ ...old, geofenceRadiusKm: event.target.value }))} /></label>
            </div>
            <div className="operations-actions"><button type="button" onClick={saveRoute} disabled={!canOperate || !routeConfigLoaded}>Save route & geofence</button></div>
            {routeMessage && <p role="status">{routeMessage}</p>}
            <p className="operations-note">GPS points are appended when the device moves at least 100 m or one minute passes. Geofence entry/exit is logged as shipment events. GPS route points require a valid outdoor GPS fix.</p>
          </div>

          <div className="operations-section">
            <h4>Stage 8 · Freshness prediction</h4>
            <div className="operations-grid">
              <div className="distance-card"><small>HEURISTIC REMAINING FRESHNESS</small><strong>{estimatedRemainingHours === null ? "Unavailable" : `~${estimatedRemainingHours.toFixed(1)} hours`}</strong></div>
              <div className="distance-card"><small>MODEL GUIDANCE</small><strong>{freshnessBand}</strong></div>
              <div className="distance-card"><small>TEMPERATURE DEVIATION</small><strong>{tempDeviation === null ? "N/A" : `${tempDeviation.toFixed(1)} °C`}</strong></div>
              <div className="distance-card"><small>HUMIDITY DEVIATION</small><strong>{humidityDeviation === null ? "N/A" : `${humidityDeviation.toFixed(1)} %`}</strong></div>
            </div>
            <p className="operations-note">This is a transparent prototype estimate derived from the existing 0–100 risk score and produce exposure limit. It is not a trained shelf-life model, laboratory measurement, or food-safety guarantee. Calibrate with validated produce-specific datasets before operational use.</p>
          </div>

          <div className="operations-section">
            <h4>Stage 9 · Device health and offline detection</h4>
            <div className="operations-grid">
              <div className="distance-card"><small>WIFI</small><strong>{diagnostics?.wifiConnected === true ? "Connected" : diagnostics?.wifiConnected === false ? "Disconnected" : "Unknown"}</strong></div>
              <div className="distance-card"><small>WIFI RSSI</small><strong>{numberOrNull(diagnostics?.wifiRssi) === null ? "N/A" : `${diagnostics.wifiRssi} dBm`}</strong></div>
              <div className="distance-card"><small>FIRMWARE</small><strong>{diagnostics?.firmwareVersion || "Unknown"}</strong></div>
              <div className="distance-card"><small>MONITORING MODE</small><strong>{diagnostics?.monitoringMode || "Unknown"}</strong></div>
            </div>
            <div className="operations-health-list">
              {["dht11", "mq135", "mq3", "mpu6500", "hx711", "gps"].map((name) => (
                <span key={name}><b>{name.toUpperCase()}</b> {diagnostics?.sensors?.[name]?.valid === true ? "Healthy" : diagnostics?.sensors?.[name] ? "Check sensor" : "Unknown"}</span>
              ))}
            </div>
            <p className="operations-note">ONLINE means a heartbeat was received within 90 seconds. UNKNOWN means no timestamp is available. The dashboard detects outages; it cannot remotely power-cycle or physically repair the ESP32.</p>
          </div>

          <div className="operations-section">
            <h4>Stage 10 · User roles and access control</h4>
            <p>Current role: <strong>{role.toUpperCase()}</strong>. Shipment creation, route configuration and GPS writes are enabled for operators and admins. Viewer accounts are read-only.</p>
            <div className="operations-grid">
              <div className="distance-card"><small>VIEWER</small><strong>Read dashboard</strong></div>
              <div className="distance-card"><small>OPERATOR</small><strong>Manage shipments</strong></div>
              <div className="distance-card"><small>ADMIN</small><strong>Full operations</strong></div>
            </div>
            <p className="operations-note">Roles are read from Firebase Authentication custom claims named role or freshTrackerRole. Accounts without an explicit role claim are read-only by default. UI checks are not a security boundary: configure matching Realtime Database rules and issue claims from a trusted Admin SDK environment before production. Never grant roles from client-side code.</p>
            {canAdmin && <p>Admin claim detected. Assign roles through your trusted server/Admin SDK, not this browser.</p>}
          </div>
        </>
      )}
    </section>
  );
}
