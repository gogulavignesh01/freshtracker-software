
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

const char* SHIPMENT_ID = "OKRA-2026-001";

// ==========================================
// TIMING CONFIGURATION
// ==========================================

const unsigned long SENSOR_INTERVAL = 2000;
const unsigned long MPU_INTERVAL = 20;
const unsigned long FIREBASE_INTERVAL = 10000;
const unsigned long TOKEN_REFRESH_INTERVAL = 3000000;
const unsigned long WIFI_RETRY_INTERVAL = 10000;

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
bool shockDetected = false;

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
    return;
  }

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

  if (!connectWiFi()) {
    return false;
  }

  WiFiClientSecure client;

  // TEMPORARY TESTING ONLY.
  // Replace with certificate verification
  // before deployment.

  client.setInsecure();

  HTTPClient https;

  String url =
    "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key="
    + String(FIREBASE_API_KEY);

  if (!https.begin(client, url)) {
    Serial.println("Firebase login connection failed");
    return false;
  }

  https.addHeader(
    "Content-Type",
    "application/json"
  );

  DynamicJsonDocument requestDoc(512);

  requestDoc["email"] = FIREBASE_EMAIL;
  requestDoc["password"] = FIREBASE_PASSWORD;
  requestDoc["returnSecureToken"] = true;

  String requestBody;

  serializeJson(requestDoc, requestBody);

  int httpCode = https.POST(requestBody);

  String response = https.getString();

  Serial.print("Firebase login HTTP: ");
  Serial.println(httpCode);

  if (httpCode != 200) {

    Serial.println(response);

    https.end();

    return false;
  }

  DynamicJsonDocument responseDoc(2048);

  DeserializationError error =
    deserializeJson(responseDoc, response);

  if (error) {

    Serial.println("Token parsing failed");

    https.end();

    return false;
  }

  firebaseToken =
    responseDoc["idToken"].as<String>();

  https.end();

  if (firebaseToken.length() == 0) {
    return false;
  }

  lastFirebaseLogin = millis();

  Serial.println("Firebase authentication successful!");

  return true;
}

// ==========================================
// FIREBASE TOKEN MANAGEMENT
// ==========================================

bool ensureFirebaseLogin() {

  if (firebaseToken.length() == 0 ||
      millis() - lastFirebaseLogin >=
      TOKEN_REFRESH_INTERVAL) {

    firebaseToken = "";

    return firebaseLogin();
  }

  return true;
}

// ==========================================
// FIREBASE SENSOR UPLOAD
// ==========================================

bool uploadSensorData() {

  if (!ensureFirebaseLogin()) {

    Serial.println("Firebase authentication unavailable");

    return false;
  }

  WiFiClientSecure client;

  // TEMPORARY TESTING ONLY.
  client.setInsecure();

  HTTPClient https;

  String url =
    String(FIREBASE_DATABASE_URL) +
    "/shipments/" +
    String(SHIPMENT_ID) +
    "/sensorReadings.json?auth=" +
    firebaseToken;

  if (!https.begin(client, url)) {

    Serial.println("Database connection failed");

    return false;
  }

  https.addHeader(
    "Content-Type",
    "application/json"
  );

  DynamicJsonDocument data(1024);

  data["shipmentId"] = SHIPMENT_ID;
  data["source"] = "ESP32 Hardware";
  data["device"] = "ESP32 WROOM-32";
  data["deviceUptimeMs"] = millis();

  // DHT11
  if (isfinite(temperature)) {
    data["temperature"] = temperature;
  } else {
    data["temperature"] = nullptr;
  }

  if (isfinite(humidity)) {
    data["humidity"] = humidity;
  } else {
    data["humidity"] = nullptr;
  }

  // GAS SENSORS
  data["mq135ADC"] = mq135Value;
  data["mq3ADC"] = mq3Value;

  // MPU6500
  if (mpuOK && isfinite(acceleration)) {

    data["acceleration"] = acceleration;
    data["dynamicAcceleration"] = dynamicAcceleration;

  } else {

    data["acceleration"] = nullptr;
    data["dynamicAcceleration"] = nullptr;
  }

  data["shockCount"] = shockCount;
  data["shockDetected"] = shockDetected;

  // GPS
  bool gpsValid =
    gps.location.isValid() &&
    gps.location.age() < 5000;

  data["gpsValid"] = gpsValid;

  if (gpsValid) {

    data["latitude"] = gps.location.lat();
    data["longitude"] = gps.location.lng();

    data["satellites"] = gps.satellites.value();

  } else {

    data["latitude"] = nullptr;
    data["longitude"] = nullptr;
  }

  // HX711 - NOT CALIBRATED YET
  data["weightRaw"] = weightReady ? rawWeight : 0;

  data["weightReady"] = weightReady;

  data["weightCalibrated"] = false;

  String payload;

  serializeJson(data, payload);

  int httpCode = https.POST(payload);

  Serial.print("Firebase upload HTTP code: ");
  Serial.println(httpCode);

  String response = https.getString();

  if (httpCode == 200) {

    Serial.println("SUCCESS: Sensor data uploaded!");

    Serial.println(response);

    https.end();

    return true;
  }

  Serial.println("Firebase upload failed!");

  Serial.println(response);

  https.end();

  return false;
}

// ==========================================
// SERIAL MONITOR OUTPUT
// ==========================================

void printSensorData() {

  Serial.println();
  Serial.println("========== FRESHTRACKER ==========");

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

  // Firebase authentication
  if (WiFi.status() == WL_CONNECTED) {
    firebaseLogin();
  }

  lastSensorRead = millis();
  lastPrint = millis();
  lastFirebaseUpload = millis();
}

// ==========================================
// MAIN LOOP
// ==========================================

void loop() {

  // GPS continuous parsing
  updateGPS();

  // MPU monitoring
  updateShockMonitor();

  // Sensor readings every 2 seconds
  if (millis() - lastSensorRead >= SENSOR_INTERVAL) {

    lastSensorRead = millis();

    readSensors();
  }

  // Serial output
  if (millis() - lastPrint >= SENSOR_INTERVAL) {

    lastPrint = millis();

    printSensorData();

    // Cumulative shock count remains unchanged
    shockDetected = false;
  }

  // WiFi reconnection
  if (WiFi.status() != WL_CONNECTED &&
      millis() - lastWiFiAttempt >= WIFI_RETRY_INTERVAL) {

    lastWiFiAttempt = millis();

    connectWiFi();
  }

  // Firebase upload
  if (millis() - lastFirebaseUpload >= FIREBASE_INTERVAL) {

    lastFirebaseUpload = millis();

    if (WiFi.status() == WL_CONNECTED) {

      uploadSensorData();

    } else {

      Serial.println("Firebase upload skipped: WiFi offline");
    }
  }
}
