/**
 * Backend unit tests: `npm test`. Tests live in tests/ (outside src/, so the
 * production build never includes them) and need no database, Redis or broker.
 */
module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  transform: {
    "^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tests/tsconfig.json" }],
  },
};
