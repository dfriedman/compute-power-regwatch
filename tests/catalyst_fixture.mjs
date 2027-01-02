import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Reduced deadlines and deal fields from b77a590. Exercise the real producer
// without relying on mutable live statuses, a cached signal or the host clock.
export function buildCatalystSnapshots(...dates) {
  const script = `
import json, sys
from datetime import datetime, timezone
from pathlib import Path
from scripts.build_stress_radar import build_stress_radar_payload

source = Path("tests/fixtures/catalysts_2027_01_01")
print(json.dumps([build_stress_radar_payload(
    source, reference_date=datetime.fromisoformat(day).replace(tzinfo=timezone.utc)
) for day in sys.argv[1:]]))
`;
  return JSON.parse(execFileSync("python", ["-c", script, ...dates], {
    cwd: fileURLToPath(new URL("../", import.meta.url)), encoding: "utf8",
  }));
}
