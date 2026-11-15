export const initialShipmentData = {
  shipmentId: "OKRA-2026-001",

  produce: "okra",
  maturity: "Tender",
  initialQuality: "Grade A",
  packaging: "Ventilated Crate",

  origin: "Madurai",
  destination: "Chennai",

  temperature: 27.4,
  humidity: 78,

  mq135: 822,
  mq3: 650,

  gasResponse: 35,
  shockCount: 0,

  weightKg: 5.0,
  initialWeightKg: 5.0,

  latitude: 9.9252,
  longitude: 78.1198,

  transitHours: 6.7,
  exposureMinutes: 402,

  lastUpdated: new Date().toISOString(),
};

export const shipmentHistory = [
  {
    id: "OKRA-2026-001",
    produce: "Okra",
    origin: "Madurai",
    destination: "Chennai",
    status: "In Transit",
    transitHours: 6.7,
  },
];