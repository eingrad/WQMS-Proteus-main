import winston from "winston";
import path from "path";

// Define log levels
const levels = {
  error: 0,
  warn: 1,
  info: 2,
  http: 3,
  debug: 4,
};

// Define colors for each level
const colors = {
  error: "red",
  warn: "yellow",
  info: "green",
  http: "magenta",
  debug: "blue",
};

winston.addColors(colors);

// Log level: LOG_LEVEL when it names a level above, else debug in development
// and info elsewhere (info carries startup and MQTT connection messages).
const level = () => {
  const requested = process.env.LOG_LEVEL?.trim().toLowerCase();
  if (requested && Object.prototype.hasOwnProperty.call(levels, requested)) {
    return requested;
  }
  const env = process.env.NODE_ENV || "development";
  return env === "development" ? "debug" : "info";
};

// Rotate the log files at 10 MB, keeping 5 of each (~100 MB at most).
const rotation = { maxsize: 10 * 1024 * 1024, maxFiles: 5, tailable: true };

// Define log format
const format = winston.format.combine(
  winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss:ms" }),
  winston.format.errors({ stack: true }),
  winston.format.splat(),
  winston.format.json()
);

// Define console format for development
const consoleFormat = winston.format.combine(
  winston.format.colorize({ all: true }),
  winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
  winston.format.printf(
    (info) =>
      `${info.timestamp} ${info.level}: ${info.message}${
        info.stack ? "\n" + info.stack : ""
      }`
  )
);

// Define transports
const transports = [
  // Console transport
  new winston.transports.Console({
    format: consoleFormat,
  }),
  // Error log file
  new winston.transports.File({
    filename: path.join("logs", "error.log"),
    level: "error",
    format,
    ...rotation,
  }),
  // Combined log file
  new winston.transports.File({
    filename: path.join("logs", "combined.log"),
    format,
    ...rotation,
  }),
];

// Create logger instance
const logger = winston.createLogger({
  level: level(),
  levels,
  format,
  transports,
  // Don't exit on handled exceptions
  exitOnError: false,
});

export default logger;
