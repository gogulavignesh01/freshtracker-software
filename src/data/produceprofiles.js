
export const produceProfiles = {
  okra: {
    name: "Okra",
    category: "Vegetable",

    temperature: { min: 7, max: 10 },
    humidity: { min: 90, max: 100 },

    exposureLimitHours: 24,

    maturityRisk: 15,
    qualityRisk: 10,
    packagingRisk: 10,
  },

  tomato: {
    name: "Tomato",
    category: "Vegetable",

    // Initial setting for mature-green tomatoes.
    temperature: { min: 12.5, max: 15 },
    humidity: { min: 90, max: 95 },

    exposureLimitHours: 48,

    maturityRisk: 12,
    qualityRisk: 10,
    packagingRisk: 8,
  },

  brinjal: {
    name: "Brinjal",
    category: "Vegetable",

    temperature: { min: 10, max: 12 },
    humidity: { min: 90, max: 95 },

    exposureLimitHours: 36,

    maturityRisk: 12,
    qualityRisk: 10,
    packagingRisk: 8,
  },

  banana: {
    name: "Banana",
    category: "Fruit",

    temperature: { min: 13, max: 14 },
    humidity: { min: 90, max: 95 },

    exposureLimitHours: 72,

    maturityRisk: 18,
    qualityRisk: 12,
    packagingRisk: 8,
  },

  mango: {
    name: "Mango",
    category: "Fruit",

    // Covers mature-green and partially ripe conditions
    // as a simplified prototype range.
    temperature: { min: 10, max: 13 },
    humidity: { min: 90, max: 95 },

    exposureLimitHours: 72,

    maturityRisk: 18,
    qualityRisk: 12,
    packagingRisk: 8,
  },

  apple: {
    name: "Apple",
    category: "Fruit",

    // Generic initial setting; cultivar-specific
    // storage requirements may differ.
    temperature: { min: 0, max: 1 },
    humidity: { min: 90, max: 95 },

    exposureLimitHours: 120,

    maturityRisk: 8,
    qualityRisk: 8,
    packagingRisk: 5,
  },
};
