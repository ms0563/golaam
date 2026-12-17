// Golaam-owned: where the ported browser worker's console.* calls go. Deviations: ../UPSTREAM.md.
//
// Upstream logs every browser stage to the console. Inside Golaam that output would draw over the
// terminal UI, or — under `-p --output-format=stream-json`, which is how the web UI drives Golaam —
// land on stdout in the middle of the protocol the server parses. Everything goes to Golaam's debug
// log instead (`golaam --debug`, or GOLAAM_DEBUG), prefixed as upstream prefixes it.
import { logForDebugging } from "../../../utils/debug.js";

function format(values: unknown[]): string {
  return values
    .map(value => typeof value === "string"
      ? value
      : value instanceof Error
        ? value.message
        : JSON.stringify(value))
    .join(" ");
}

export const upstreamLog = {
  info: (...values: unknown[]): void => logForDebugging(format(values), { level: "info" }),
  warn: (...values: unknown[]): void => logForDebugging(format(values), { level: "warn" }),
  error: (...values: unknown[]): void => logForDebugging(format(values), { level: "error" }),
};
