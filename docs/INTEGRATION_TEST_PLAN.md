# FreshTracker final integration test plan

Run after pulling all implementation commits.

## 1. Code quality
- [ ] npm ci
- [ ] npm run lint
- [ ] npm test
- [ ] npm run build

## 2. Authentication and roles
- [ ] Sign in with no role claim; confirm read-only role.
- [ ] Viewer: confirm shipment creation and route saving are disabled.
- [ ] Operator: create a shipment and save route configuration.
- [ ] Admin: confirm admin claim is detected.
- [ ] Firebase Rules deny unauthenticated writes and viewer writes.
- [ ] Confirm ESP32 account has operator claim before publishing role rules.

## 3. Shipment lifecycle and directory
- [ ] Confirm existing selected shipment is listed.
- [ ] Create a new produce shipment with origin and destination.
- [ ] Confirm it appears in shipmentDirectory and shipments/{id}/metadata.
- [ ] Switch between shipments; verify readings, events and status belong to the selected shipment.
- [ ] Change status to Delayed and Delivered; verify status and event log persist.

## 4. GPS and geofence
- [ ] Confirm GPS waiting state when there is no valid fix.
- [ ] With valid GPS, verify route point append after movement of at least 100 m or one minute.
- [ ] Configure destination coordinates and radius.
- [ ] Move into/out of radius in a controlled test; verify geofence arrival/exit events.
- [ ] Verify invalid coordinates and radius are rejected.

## 5. Freshness and sensor analytics
- [ ] Confirm estimates unavailable without a usable risk score.
- [ ] Confirm estimate changes with risk score and produce profile.
- [ ] Compare values against known sample readings.
- [ ] Confirm labels state estimates are heuristic, not validated shelf-life guarantees.
- [ ] Confirm historical averages, risk counts, timeline and CSV export.

## 6. Device health
- [ ] Confirm firmware version, Wi-Fi state, RSSI and sensor diagnostics appear.
- [ ] Disconnect ESP32 Wi-Fi; wait over 90 seconds and confirm OFFLINE.
- [ ] Restore Wi-Fi and confirm ONLINE after a fresh heartbeat.
- [ ] Confirm missing heartbeat is UNKNOWN, not falsely OFFLINE.
- [ ] Confirm UI does not claim remote hardware power cycling.

## 7. Firmware regression
- [ ] Compile and flash ESP32 WROOM-32 firmware.
- [ ] Confirm Wi-Fi and Firebase authentication.
- [ ] Confirm latest sensor data and 30-second historical records.
- [ ] Confirm diagnostics heartbeat and adaptive monitoring commands.
- [ ] Confirm GPS and sensor health values match physical hardware.

## 8. Release
- [ ] Review/test database.rules.json in Firebase Emulator / Rules Playground.
- [ ] Verify production environment variables and HTTPS hosting.
- [ ] Confirm backups and rollback procedure.
- [ ] Do not treat raw gas ADC, uncalibrated weight or heuristic freshness estimates as certified measurements.