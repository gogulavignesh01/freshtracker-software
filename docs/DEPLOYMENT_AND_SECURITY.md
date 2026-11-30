# FreshTracker deployment and security guide

## Stage 11 — production readiness

### Configuration
- Keep Firebase web configuration in local Vite environment variables named VITE_FIREBASE_*. These are public client configuration, not secrets.
- Never commit .env files, secrets.h, service-account JSON, private keys, or ESP32 passwords.
- Keep ESP32 credentials in the ignored local secrets.h; use secrets.example.h only as a placeholder.
- Use HTTPS hosting and configure the production domain in Firebase Authentication authorized domains.
- Prefer separate Firebase projects for development and production.

### Realtime Database rules
The repository database.rules.json is a role-aware starting policy for this application's current paths. Review it against your actual database structure and test it in Firebase Emulator / Rules Playground before publishing. It denies unauthenticated access and requires an authenticated custom claim for writes.

Supported claims: role=admin, role=operator, role=viewer. The legacy alias freshTrackerRole is also accepted.
Assign claims only from a trusted server using Firebase Admin SDK. Example server-side operation: admin.auth().setCustomUserClaims(uid, { role: 'operator' }). Never put this operation in React/browser code.
After claims change, sign out/in or force-refresh the ID token. Accounts without an operator/admin claim are read-only in the Operations Center.

ESP32 compatibility requirement: firmware signs in with the Firebase email/password account configured in local secrets.h. That account must receive an operator custom claim for the rules above to permit sensor uploads and monitoring commands. Do not publish these rules until the firmware account has the claim and the policy has been tested. Prefer a dedicated device identity over a shared human account.

### Data limitations
- MQ135/MQ3 values are raw ADC counts, not ppm.
- HX711 values are raw counts until calibration is independently verified.
- Freshness remaining-hours is a heuristic derived from the prototype risk score, not a validated shelf-life or food-safety prediction.
- GPS route points are sampled from device GPS updates; they are not guaranteed continuous tracking.
- ONLINE/OFFLINE is inferred from diagnostics heartbeat age; UNKNOWN means no usable heartbeat timestamp exists.
- Browser role checks improve the interface, but Firebase Database Rules are the actual data-access boundary.

### Deployment checklist
1. Configure production environment variables in the hosting provider.
2. Verify Firebase Authentication providers and authorized domains.
3. Test database rules with viewer, operator, admin, and ESP32 identities.
4. Verify the ESP32 identity can write latest readings, history and diagnostics.
5. Verify viewer writes are denied.
6. Deploy the dashboard over HTTPS.
7. Verify backups, monitoring, and a rollback plan.
8. Never use prototype freshness estimates as a food-safety release decision.