
#include <Arduino.h>
#include <Wire.h>
#include <DHT.h>
#include <TinyGPSPlus.h>
#include "HX711.h"
#include <math.h>

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <time.h>

// ==========================================
// FRESHTRACKER - UNIFIED SENSOR + FIREBASE
// ESP32 WROOM-32
// ==========================================

// ---------- PIN CONFIGURATION ----------

#define DHT_PIN       4
#define DHT_TYPE      DHT11

#define MQ135_PIN     35
#define MQ3_PIN       34

#define HX711_DOUT    32
#define HX711_SCK     33

#define LED_PIN       18
#define BUZZER_PIN    26

#define GPS_RX        16
#define GPS_TX        17

#define SIM_RX        27
#define SIM_TX        14

#define MPU_ADDR      0x68

// ==========================================
// WIFI CONFIGURATION
// ==========================================

const char* WIFI_SSID = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// ==========================================
// FIREBASE CONFIGURATION
// ==========================================

const char* FIREBASE_API_KEY =
  "YOUR_FIREBASE_WEB_API_KEY";

const char* FIREBASE_EMAIL =
  "YOUR_FIREBASE_EMAIL";

const char* FIREBASE_PASSWORD =
  "YOUR_FIREBASE_PASSWORD";

const char* FIREBASE_DATABASE_URL =
  "https://freshtracker-acfef-default-rtdb.asia-southeast1.firebasedatabase.app";

// Permanent physical-device identity. Shipment association is dashboard-side.
static const char* DEVICE_ID = "FRESHTRACKER-ESP32-01";
static const char* FIRMWARE_VERSION = "2.0.0";
static const char* DEVICE_LATEST_PATH = "/devices/FRESHTRACKER-ESP32-01/latest";
static const char* DEVICE_READINGS_PATH = "/devices/FRESHTRACKER-ESP32-01/sensorReadings";
static const char* DEVICE_DIAGNOSTICS_PATH = "/devices/FRESHTRACKER-ESP32-01/diagnostics";
static const char* DEVICE_MONITORING_PATH = "/deviceControl/FRESHTRACKER-ESP32-01/monitoring";

// ==========================================
// TIMING CONFIGURATION
// ==========================================

const unsigned long SENSOR_INTERVAL = 2000UL;
const unsigned long MPU_INTERVAL = 20UL;
const unsigned long DEFAULT_MONITORING_INTERVAL = 900000UL; // SAFE: 15 min
const unsigned long COMMAND_POLL_INTERVAL = 5000UL;
const unsigned long DIAGNOSTICS_INTERVAL = 60000UL;
const unsigned long UPLOAD_RETRY_INTERVAL = 15000UL;
const unsigned long WIFI_RETRY_INTERVAL = 10000UL;
const unsigned long NTP_RETRY_INTERVAL = 30000UL;
const unsigned long TOKEN_REFRESH_MARGIN_MS = 120000UL;
const unsigned long MQ_OPERATIONAL_WARMUP_MS = 300000UL; // 5 min after boot

// ==========================================
// SENSOR OBJECTS
// ==========================================

DHT dht(DHT_PIN, DHT_TYPE);

TinyGPSPlus gps;

HardwareSerial gpsSerial(2);
HardwareSerial simSerial(1);

HX711 scale;

// ==========================================
// STATUS VARIABLES
// ==========================================

bool mpuOK = false;
bool mpuReadingValid = false;
bool shockDetected = false;
bool mq135Sampled = false;
bool mq3Sampled = false;

unsigned long sensorStartupMillis = 0;
unsigned long monitoringIntervalMs = DEFAULT_MONITORING_INTERVAL;
unsigned long lastFirebaseCommandPoll = 0;
unsigned long lastDiagnosticsUpload = 0;
unsigned long lastNtpSyncAttempt = 0;
unsigned long firebaseTokenLifetimeMs = 3300000UL;
bool sensorUploadPending = true;
String monitoringMode = "SAFE";

float temperature = NAN;
float humidity = NAN;

int mq135Value = 0;
int mq3Value = 0;

float acceleration = NAN;
float dynamicAcceleration = 0;

long rawWeight = 0;
bool weightReady = false;

unsigned long shockCount = 0;

unsigned long lastSensorRead = 0;
unsigned long lastMPURead = 0;
unsigned long lastPrint = 0;
unsigned long lastShock = 0;
unsigned long alertUntil = 0;

unsigned long lastFirebaseUpload = 0;
unsigned long lastFirebaseLogin = 0;
unsigned long lastWiFiAttempt = 0;

String firebaseToken = "";

// ==========================================
// SHOCK SETTINGS
// ==========================================

const float SHOCK_THRESHOLD = 3.0;

// ==========================================
// CLOCK / TLS / FIREBASE HELPERS
// ==========================================

bool isClockSynchronized() {
  return time(nullptr) >= 1700000000;
}

unsigned long long currentEpochMillis() {
  const time_t now = time(nullptr);
  if (now < 1700000000) return 0ULL;
  return static_cast<unsigned long long>(now) * 1000ULL;
}

bool synchronizeClock() {
  if (WiFi.status() != WL_CONNECTED) return false;
  lastNtpSyncAttempt = millis();
  configTime(0, 0, "pool.ntp.org", "time.google.com", "time.cloudflare.com");
  Serial.println("Synchronizing device clock with NTP (UTC)...");

  const unsigned long startedAt = millis();
  while (!isClockSynchronized() && millis() - startedAt < 12000UL) {
    updateGPS();
    updateShockMonitor();
    delay(100);
  }

  if (!isClockSynchronized()) {
    Serial.println("NTP sync pending; Firebase TLS/auth will retry.");
    return false;
  }

  Serial.print("UTC epoch synchronized: ");
  Serial.println(static_cast<unsigned long>(time(nullptr)));
  return true;
}

// Requires an Arduino-ESP32 core with the built-in CA bundle API.
void configureFirebaseTls(WiFiClientSecure& client) {
  client.useBuiltinCACertBundle();
}

bool firebaseRequest(
  const char* method,
  const char* path,
  const String& payload,
  String* responseBody = nullptr
) {
  if (firebaseToken.length() == 0 || WiFi.status() != WL_CONNECTED) return false;

  WiFiClientSecure client;
  configureFirebaseTls(client);
  HTTPClient https;

  const String url = String(FIREBASE_DATABASE_URL) +
    String(path) + ".json?auth=" + firebaseToken;

  if (!https.begin(client, url)) {
    Serial.println("Firebase REST initialization failed.");
    return false;
  }

  https.setTimeout(12000);
  https.addHeader("Content-Type", "application/json");

  int httpCode = -1;
  if (strcmp(method, "GET") == 0) httpCode = https.GET();
  else if (strcmp(method, "PUT") == 0) httpCode = https.PUT(payload);
  else if (strcmp(method, "POST") == 0) httpCode = https.POST(payload);
  else {
    https.end();
    Serial.println("Unsupported Firebase REST method.");
    return false;
  }

  const String response = (httpCode > 0) ? https.getString() : "";
  if (responseBody != nullptr) *responseBody = response;
  if (httpCode == 401 || httpCode == 403) firebaseToken = "";
  https.end();

  if (httpCode < 200 || httpCode >= 300) {
    Serial.print("Firebase REST ");
    Serial.print(method);
    Serial.print(" failed, HTTP ");
    Serial.println(httpCode);
    if (response.length() > 0) Serial.println(response);
    return false;
  }
  return true;
}

bool isSupportedMonitoringCommand(const String& mode, unsigned long intervalMs) {
  if (mode == "SAFE") return intervalMs == 900000UL;
  if (mode == "CAUTION") return intervalMs == 300000UL;
  if (mode == "HIGH") return intervalMs == 60000UL;
  if (mode == "CRITICAL") return intervalMs == 30000UL;
  return false;
}

bool mqOperationalWarmupComplete() {
  return sensorStartupMillis != 0 &&
    millis() - sensorStartupMillis >= MQ_OPERATIONAL_WARMUP_MS;
}

// ==========================================
// MPU6500 FUNCTIONS
// ==========================================

void writeMPU(byte reg, byte value) {

  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(value);
  Wire.endTransmission();
}

bool readMPURegisters(byte reg, byte* buffer, byte length) {

  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);

  if (Wire.endTransmission(false) != 0) {
    return false;
  }

  byte received = Wire.requestFrom(
    MPU_ADDR, length
  );

  if (received != length) {
    return false;
  }

  for (byte i = 0; i < length; i++) {
    buffer[i] = Wire.read();
  }

  return true;
}

int16_t combineBytes(byte highByte, byte lowByte) {

  return (int16_t)(
    ((uint16_t)highByte << 8) | lowByte
  );
}

bool initializeMPU6500() {

  byte whoAmI = 0;

  if (!readMPURegisters(0x75, &whoAmI, 1)) {
    return false;
  }

  Serial.print("MPU WHO_AM_I: 0x");
  Serial.println(whoAmI, HEX);

  if (whoAmI != 0x70) {
    return false;
  }

  writeMPU(0x6B, 0x01);
  delay(100);

  writeMPU(0x1A, 0x03);
  writeMPU(0x19, 19);
  writeMPU(0x1C, 0x00);
  writeMPU(0x1B, 0x00);

  delay(100);

  return true;
}

bool readAcceleration(float &ax, float &ay, float &az) {

  byte data[6];

  if (!readMPURegisters(0x3B, data, 6)) {
    return false;
  }

  int16_t rawX = combineBytes(data[0], data[1]);
  int16_t rawY = combineBytes(data[2], data[3]);
  int16_t rawZ = combineBytes(data[4], data[5]);

  const float scaleFactor = 16384.0;
  const float gravity = 9.80665;

  ax = (rawX / scaleFactor) * gravity;
  ay = (rawY / scaleFactor) * gravity;
  az = (rawZ / scaleFactor) * gravity;

  return true;
}

// ==========================================
// SHOCK MONITORING
// ==========================================

void updateShockMonitor() {

  if (!mpuOK) return;

  if (millis() - lastMPURead < MPU_INTERVAL) {
    return;
  }

  lastMPURead = millis();

  float ax, ay, az;

  if (!readAcceleration(ax, ay, az)) {
    mpuReadingValid = false;
    return;
  }

  mpuReadingValid = true;
  acceleration = sqrt(
    ax * ax + ay * ay + az * az
  );

  dynamicAcceleration = fabs(
    acceleration - 9.80665
  );

  if (dynamicAcceleration >= SHOCK_THRESHOLD) {

    if (millis() - lastShock >= 1000) {

      shockDetected = true;
      lastShock = millis();

      shockCount++;

      digitalWrite(LED_PIN, HIGH);
      digitalWrite(BUZZER_PIN, HIGH);

      alertUntil = millis() + 300;

      Serial.println("!!! SHOCK DETECTED !!!");

      Serial.print("Dynamic acceleration: ");
      Serial.println(dynamicAcceleration);

      Serial.print("Shock count: ");
      Serial.println(shockCount);
    }
  }

  if (alertUntil != 0 && millis() >= alertUntil) {

    digitalWrite(LED_PIN, LOW);
    digitalWrite(BUZZER_PIN, LOW);

    alertUntil = 0;
  }
}

// ==========================================
// GPS MONITORING
// ==========================================

void updateGPS() {

  while (gpsSerial.available()) {
    gps.encode(gpsSerial.read());
  }
}

// ==========================================
// SENSOR READINGS
// ==========================================

void readSensors() {

  temperature = dht.readTemperature();
  humidity = dht.readHumidity();

  mq135Value = analogRead(MQ135_PIN);
  mq3Value = analogRead(MQ3_PIN);
  mq135Sampled = true;
  mq3Sampled = true;

  weightReady = scale.is_ready();

  if (weightReady) {
    rawWeight = scale.read();
  }
}

// ==========================================
// WIFI CONNECTION
// ==========================================

bool connectWiFi() {

  if (WiFi.status() == WL_CONNECTED) {
    return true;
  }

  Serial.println("Connecting to WiFi...");

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long startTime = millis();

  while (WiFi.status() != WL_CONNECTED &&
         millis() - startTime < 15000) {

    updateGPS();
    updateShockMonitor();

    delay(10);
  }

  if (WiFi.status() == WL_CONNECTED) {

    Serial.println("WiFi Connected!");

    Serial.print("IP Address: ");
    Serial.println(WiFi.localIP());

    return true;
  }

  Serial.println("WiFi connection failed!");

  return false;
}

// ==========================================
// FIREBASE AUTHENTICATION
// ==========================================

bool firebaseLogin() {
  if (!connectWiFi()) return false;
  if (!isClockSynchronized() && !synchronizeClock()) {
    Serial.println("Firebase login skipped: device clock is not synchronized.");
    return false;
  }

  WiFiClientSecure client;
  configureFirebaseTls(client);
  HTTPClient https;

  const String url =
    "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" +
    String(FIREBASE_API_KEY);
  if (!https.begin(client, url)) {
    Serial.println("Firebase Authentication connection failed.");
    return false;
  }

  https.setTimeout(12000);
  https.addHeader("Content-Type", "application/json");

  DynamicJsonDocument requestDoc(768);
  requestDoc["email"] = FIREBASE_EMAIL;
  requestDoc["password"] = FIREBASE_PASSWORD;
  requestDoc["returnSecureToken"] = true;

  String requestBody;
  serializeJson(requestDoc, requestBody);
  const int httpCode = https.POST(requestBody);
  const String response = (httpCode > 0) ? https.getString() : "";

  Serial.print("Firebase login HTTP: ");
  Serial.println(httpCode);
  if (httpCode != 200) {
    if (response.length() > 0) Serial.println(response);
    https.end();
    return false;
  }

  DynamicJsonDocument responseDoc(3072);
  const DeserializationError parseError = deserializeJson(responseDoc, response);
  if (parseError) {
    Serial.print("Firebase token response parse failed: ");
    Serial.println(parseError.c_str());
    https.end();
    return false;
  }

  firebaseToken = responseDoc["idToken"].as<String>();
  const String expiresInText = responseDoc["expiresIn"] | "3600";
  const long expiresInSeconds = expiresInText.toInt();
  https.end();

  if (firebaseToken.length() == 0) {
    Serial.println("Firebase did not return an ID token.");
    return false;
  }

  const unsigned long lifetimeSeconds = expiresInSeconds > 0
    ? static_cast<unsigned long>(expiresInSeconds) : 3600UL;
  const unsigned long lifetimeMs = lifetimeSeconds * 1000UL;
  firebaseTokenLifetimeMs = lifetimeMs > TOKEN_REFRESH_MARGIN_MS
    ? lifetimeMs - TOKEN_REFRESH_MARGIN_MS : lifetimeMs;

  lastFirebaseLogin = millis();
  Serial.println("Firebase authentication successful.");
  return true;
}

// FIREBASE TOKEN MANAGEMENT
// ==========================================

bool ensureFirebaseLogin() {
  if (firebaseToken.length() == 0 ||
      millis() - lastFirebaseLogin >= firebaseTokenLifetimeMs) {
    firebaseToken = "";
    return firebaseLogin();
  }
  return true;
}

// FIREBASE SENSOR UPLOAD
// ==========================================

bool uploadSensorData() {
  if (!ensureFirebaseLogin()) {
    Serial.println("Sensor upload deferred: Firebase authentication unavailable.");
    return false;
  }

  const bool temperatureValid = isfinite(temperature);
  const bool humidityValid = isfinite(humidity);
  const bool mpuValid = mpuOK && mpuReadingValid && isfinite(acceleration);
  const bool gpsValid = gps.location.isValid() &&
    gps.location.age() < 5000 &&
    isfinite(gps.location.lat()) && isfinite(gps.location.lng());
  const bool mqWarmupComplete = mqOperationalWarmupComplete();
  const unsigned long long timestampMs = currentEpochMillis();

  DynamicJsonDocument data(4096);
  data["deviceId"] = DEVICE_ID;
  data["source"] = "ESP32 Hardware";
  data["device"] = "ESP32 WROOM-32";
  data["firmwareVersion"] = FIRMWARE_VERSION;
  data["deviceUptimeMs"] = millis();
  data["timestampValid"] = timestampMs > 0;
  if (timestampMs > 0) data["timestamp"] = timestampMs;
  else data["timestamp"] = nullptr;

  if (temperatureValid) data["temperature"] = temperature;
  else data["temperature"] = nullptr;
  if (humidityValid) data["humidity"] = humidity;
  else data["humidity"] = nullptr;

  // MQ readings stay raw ADC counts, never converted to ppm.
  data["mq135ADC"] = mq135Sampled ? mq135Value : 0;
  data["mq3ADC"] = mq3Sampled ? mq3Value : 0;
  data["mq135WarmedUp"] = mq135Sampled && mqWarmupComplete;
  data["mq3WarmedUp"] = mq3Sampled && mqWarmupComplete;
  data["mq135Valid"] = mq135Sampled && mqWarmupComplete;
  data["mq3Valid"] = mq3Sampled && mqWarmupComplete;

  if (mpuValid) {
    data["acceleration"] = acceleration;
    data["dynamicAcceleration"] = dynamicAcceleration;
  } else {
    data["acceleration"] = nullptr;
    data["dynamicAcceleration"] = nullptr;
  }
  data["mpu6500Valid"] = mpuValid;
  data["shockCount"] = shockCount;
  data["shockDetected"] = shockDetected;

  data["gpsValid"] = gpsValid;
  if (gpsValid) {
    data["latitude"] = gps.location.lat();
    data["longitude"] = gps.location.lng();
  } else {
    data["latitude"] = nullptr;
    data["longitude"] = nullptr;
  }
  data["satellites"] = gps.satellites.isValid() ? gps.satellites.value() : 0;

  // HX711 remains raw-only until calibration is independently verified.
  if (weightReady) data["weightRaw"] = rawWeight;
  else data["weightRaw"] = nullptr;
  data["weightReady"] = weightReady;
  data["weightCalibrated"] = false;

  JsonObject sensors = data.createNestedObject("sensors");
  JsonObject dhtHealth = sensors.createNestedObject("dht11");
  dhtHealth["valid"] = temperatureValid && humidityValid;
  dhtHealth["temperatureValid"] = temperatureValid;
  dhtHealth["humidityValid"] = humidityValid;

  JsonObject mq135Health = sensors.createNestedObject("mq135");
  mq135Health["sampled"] = mq135Sampled;
  mq135Health["warmedUp"] = mq135Sampled && mqWarmupComplete;
  mq135Health["valid"] = mq135Sampled && mqWarmupComplete;
  mq135Health["unit"] = "raw_adc";
  mq135Health["rawADC"] = mq135Sampled ? mq135Value : 0;

  JsonObject mq3Health = sensors.createNestedObject("mq3");
  mq3Health["sampled"] = mq3Sampled;
  mq3Health["warmedUp"] = mq3Sampled && mqWarmupComplete;
  mq3Health["valid"] = mq3Sampled && mqWarmupComplete;
  mq3Health["unit"] = "raw_adc";
  mq3Health["rawADC"] = mq3Sampled ? mq3Value : 0;

  JsonObject mpuHealth = sensors.createNestedObject("mpu6500");
  mpuHealth["initialized"] = mpuOK;
  mpuHealth["valid"] = mpuValid;

  JsonObject weightHealth = sensors.createNestedObject("hx711");
  weightHealth["ready"] = weightReady;
  weightHealth["valid"] = weightReady;
  weightHealth["calibrated"] = false;
  weightHealth["unit"] = "raw_counts";

  JsonObject gpsHealth = sensors.createNestedObject("gps");
  gpsHealth["valid"] = gpsValid;
  gpsHealth["satellites"] = gps.satellites.isValid() ? gps.satellites.value() : 0;

  String payload;
  serializeJson(data, payload);

  // latest is overwritten; sensorReadings appends a new history record.
  const bool latestOk = firebaseRequest("PUT", DEVICE_LATEST_PATH, payload);
  const bool historyOk = firebaseRequest("POST", DEVICE_READINGS_PATH, payload);

  if (latestOk && historyOk) {
    sensorUploadPending = false;
    shockDetected = false; // clear the latched event only after both writes succeed
    Serial.println("Device latest snapshot and history record uploaded.");
    return true;
  }

  Serial.println("Device upload incomplete; firmware will retry.");
  return false;
}

// ==========================================
// DEVICE MONITORING COMMAND POLLING
// ==========================================

bool pollMonitoringCommand() {
  if (!ensureFirebaseLogin()) return false;

  String response;
  if (!firebaseRequest("GET", DEVICE_MONITORING_PATH, "", &response)) return false;

  DynamicJsonDocument commandDoc(1024);
  const DeserializationError parseError = deserializeJson(commandDoc, response);
  if (parseError) {
    Serial.print("Monitoring command JSON parse failed: ");
    Serial.println(parseError.c_str());
    return false;
  }

  JsonObjectConst command = commandDoc.as<JsonObjectConst>();
  if (command.isNull()) return true;

  const String requestedMode = String(command["mode"] | "");
  const unsigned long requestedInterval = command["monitoringIntervalMs"] | 0UL;
  if (!isSupportedMonitoringCommand(requestedMode, requestedInterval)) {
    Serial.println("Ignored invalid device monitoring command.");
    return false;
  }

  if (requestedMode != monitoringMode || requestedInterval != monitoringIntervalMs) {
    monitoringMode = requestedMode;
    monitoringIntervalMs = requestedInterval;
    sensorUploadPending = true;
    lastFirebaseUpload = millis() - UPLOAD_RETRY_INTERVAL;
    Serial.print("Monitoring command applied: ");
    Serial.print(monitoringMode);
    Serial.print(" / ");
    Serial.print(monitoringIntervalMs);
    Serial.println(" ms");
  }
  return true;
}

// ==========================================
// DEVICE DIAGNOSTICS / HEARTBEAT
// ==========================================

bool uploadDeviceDiagnostics() {
  if (!ensureFirebaseLogin()) return false;

  const unsigned long long timestampMs = currentEpochMillis();
  const bool temperatureValid = isfinite(temperature);
  const bool humidityValid = isfinite(humidity);
  const bool gpsValid = gps.location.isValid() && gps.location.age() < 5000;

  DynamicJsonDocument diagnostics(2048);
  diagnostics["deviceId"] = DEVICE_ID;
  diagnostics["device"] = "ESP32 WROOM-32";
  diagnostics["firmwareVersion"] = FIRMWARE_VERSION;
  diagnostics["status"] = "ONLINE";
  diagnostics["online"] = true;
  diagnostics["deviceUptimeMs"] = millis();
  diagnostics["wifiConnected"] = WiFi.status() == WL_CONNECTED;
  diagnostics["wifiRssi"] = WiFi.RSSI();
  diagnostics["ipAddress"] = WiFi.localIP().toString();
  diagnostics["monitoringMode"] = monitoringMode;
  diagnostics["monitoringIntervalMs"] = monitoringIntervalMs;
  diagnostics["timestampValid"] = timestampMs > 0;
  if (timestampMs > 0) {
    diagnostics["timestamp"] = timestampMs;
    diagnostics["lastSeen"] = timestampMs;
  } else {
    diagnostics["timestamp"] = nullptr;
    diagnostics["lastSeen"] = nullptr;
  }

  JsonObject sensors = diagnostics.createNestedObject("sensors");
  JsonObject dhtHealth = sensors.createNestedObject("dht11");
  dhtHealth["valid"] = temperatureValid && humidityValid;
  dhtHealth["temperatureValid"] = temperatureValid;
  dhtHealth["humidityValid"] = humidityValid;

  JsonObject mq135Health = sensors.createNestedObject("mq135");
  mq135Health["sampled"] = mq135Sampled;
  mq135Health["warmedUp"] = mq135Sampled && mqOperationalWarmupComplete();
  mq135Health["valid"] = mq135Sampled && mqOperationalWarmupComplete();

  JsonObject mq3Health = sensors.createNestedObject("mq3");
  mq3Health["sampled"] = mq3Sampled;
  mq3Health["warmedUp"] = mq3Sampled && mqOperationalWarmupComplete();
  mq3Health["valid"] = mq3Sampled && mqOperationalWarmupComplete();

  JsonObject mpuHealth = sensors.createNestedObject("mpu6500");
  mpuHealth["initialized"] = mpuOK;
  mpuHealth["valid"] = mpuOK && mpuReadingValid;

  JsonObject weightHealth = sensors.createNestedObject("hx711");
  weightHealth["ready"] = weightReady;
  weightHealth["valid"] = weightReady;
  weightHealth["calibrated"] = false;

  JsonObject gpsHealth = sensors.createNestedObject("gps");
  gpsHealth["valid"] = gpsValid;

  String payload;
  serializeJson(diagnostics, payload);
  return firebaseRequest("PUT", DEVICE_DIAGNOSTICS_PATH, payload);
}

// SERIAL MONITOR OUTPUT
// ==========================================

void printSensorData() {

  Serial.println();
  Serial.println("========== FRESHTRACKER ==========");
  Serial.print("Device ID: ");
  Serial.println(DEVICE_ID);
  Serial.print("Monitoring: ");
  Serial.print(monitoringMode);
  Serial.print(" / ");
  Serial.print(monitoringIntervalMs);
  Serial.println(" ms");
  Serial.print("Clock synchronized: ");
  Serial.println(isClockSynchronized() ? "YES" : "NO");

  if (isfinite(temperature)) {

    Serial.print("Temperature: ");
    Serial.print(temperature);
    Serial.println(" C");

  } else {

    Serial.println("Temperature: ERROR");
  }

  if (isfinite(humidity)) {

    Serial.print("Humidity: ");
    Serial.print(humidity);
    Serial.println(" %");

  } else {

    Serial.println("Humidity: ERROR");
  }

  Serial.print("MQ135 ADC: ");
  Serial.println(mq135Value);

  Serial.print("MQ3 ADC: ");
  Serial.println(mq3Value);
  Serial.print("MQ operational warmup: ");
  Serial.println(mqOperationalWarmupComplete() ? "COMPLETE" : "IN PROGRESS");
  Serial.println("MQ readings are raw ADC counts, not ppm.");

  if (mpuOK) {

    Serial.print("Acceleration: ");
    Serial.print(acceleration);
    Serial.println(" m/s2");

    Serial.print("Dynamic acceleration: ");
    Serial.print(dynamicAcceleration);
    Serial.println(" m/s2");

    Serial.print("Shock count: ");
    Serial.println(shockCount);

  } else {

    Serial.println("MPU6500: Unavailable");
  }

  if (gps.location.isValid() &&
      gps.location.age() < 5000) {

    Serial.print("Latitude: ");
    Serial.println(gps.location.lat(), 6);

    Serial.print("Longitude: ");
    Serial.println(gps.location.lng(), 6);

    Serial.print("Satellites: ");
    Serial.println(gps.satellites.value());

  } else {

    Serial.println("GPS: Waiting for valid fix");
  }

  if (weightReady) {

    Serial.print("HX711 Raw: ");
    Serial.println(rawWeight);

  } else {

    Serial.println("HX711: Not ready");
  }

  Serial.print("Shock status: ");

  Serial.println(
    shockDetected ? "DETECTED" : "NORMAL"
  );

  Serial.println("==================================");
}

// ==========================================
// SETUP
// ==========================================

void setup() {

  Serial.begin(115200);

  delay(1000);
  sensorStartupMillis = millis();

  pinMode(LED_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);

  digitalWrite(LED_PIN, LOW);
  digitalWrite(BUZZER_PIN, LOW);

  analogReadResolution(12);

  Wire.begin(21, 22);

  dht.begin();

  gpsSerial.begin(
    9600,
    SERIAL_8N1,
    GPS_RX,
    GPS_TX
  );

  // SIM800L UART only.
  // No modem power or AT communication yet.

  simSerial.begin(
    9600,
    SERIAL_8N1,
    SIM_RX,
    SIM_TX
  );

  scale.begin(
    HX711_DOUT,
    HX711_SCK
  );

  Serial.println();
  Serial.println("================================");
  Serial.println(" FRESHTRACKER INITIALIZATION");
  Serial.println("================================");

  // MPU6500
  mpuOK = initializeMPU6500();

  Serial.println(
    mpuOK ? "MPU6500: Detected"
          : "MPU6500: Initialization failed"
  );

  // HX711
  Serial.println(
    scale.is_ready() ? "HX711: Detected"
                     : "HX711: Not ready"
  );

  Serial.println("DHT11: Initialized");
  Serial.println("MQ135: Initialized");
  Serial.println("MQ3: Initialized");
  Serial.println("GPS: Initialized");
  Serial.println("LED: Initialized");
  Serial.println("Buzzer: Initialized");
  Serial.println("SIM800L: UART initialized");

  Serial.println("--------------------------------");
  Serial.println("Sensor initialization complete");
  Serial.println("--------------------------------");

  // WiFi
  WiFi.mode(WIFI_STA);

  connectWiFi();

  // NTP is synchronized before certificate-validated HTTPS is used.
  if (WiFi.status() == WL_CONNECTED) {
    synchronizeClock();
    firebaseLogin();
  }

  lastSensorRead = millis();
  lastPrint = millis();
  lastFirebaseUpload = millis() - UPLOAD_RETRY_INTERVAL;
  lastFirebaseCommandPoll = millis() - COMMAND_POLL_INTERVAL;
  lastDiagnosticsUpload = millis() - DIAGNOSTICS_INTERVAL;
}

// ==========================================
// MAIN LOOP
// ==========================================

void loop() {
  updateGPS();
  updateShockMonitor();

  const unsigned long now = millis();

  if (now - lastSensorRead >= SENSOR_INTERVAL) {
    lastSensorRead = now;
    readSensors();
  }

  if (now - lastPrint >= SENSOR_INTERVAL) {
    lastPrint = now;
    printSensorData();
  }

  if (WiFi.status() != WL_CONNECTED &&
      now - lastWiFiAttempt >= WIFI_RETRY_INTERVAL) {
    lastWiFiAttempt = now;
    connectWiFi();
  }

  if (WiFi.status() == WL_CONNECTED) {
    if (!isClockSynchronized() &&
        now - lastNtpSyncAttempt >= NTP_RETRY_INTERVAL) {
      synchronizeClock();
    }

    if (now - lastFirebaseCommandPoll >= COMMAND_POLL_INTERVAL) {
      lastFirebaseCommandPoll = now;
      pollMonitoringCommand();
    }

    if (now - lastDiagnosticsUpload >= DIAGNOSTICS_INTERVAL) {
      lastDiagnosticsUpload = now;
      if (!uploadDeviceDiagnostics()) {
        Serial.println("Device diagnostics heartbeat upload failed.");
      }
    }

    const bool regularUploadDue =
      !sensorUploadPending &&
      now - lastFirebaseUpload >= monitoringIntervalMs;

    // Once a scheduled upload is due, keep it pending until both writes succeed.
    // Failed attempts then retry at the shorter retry interval.
    if (regularUploadDue) {
      sensorUploadPending = true;
    }

    if (sensorUploadPending &&
        now - lastFirebaseUpload >= UPLOAD_RETRY_INTERVAL) {
      lastFirebaseUpload = now;
      uploadSensorData();
    }
  }
}
