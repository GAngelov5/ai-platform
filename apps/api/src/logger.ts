import { pino, type DestinationStream, type Logger } from "pino";
import { LOG_REDACT_PATHS } from "@platform/security";

export type { Logger };

/** Structured JSON logs with credential and content redaction. `destination` replaces stdout (tests read what was logged). */
export function createLogger(level: string, name = "api", destination?: DestinationStream): Logger {
  const options = {
    name,
    level,
    redact: { paths: LOG_REDACT_PATHS, censor: "[redacted]" },
    base: { service: name },
    timestamp: pino.stdTimeFunctions.isoTime,
  };
  return destination === undefined ? pino(options) : pino(options, destination);
}
