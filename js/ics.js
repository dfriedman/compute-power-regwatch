/**
 * RFC 5545 client-side iCalendar (.ics) generator (75-octet folded lines, CRLF endings).
 */

function escapeIcsText(value) {
  return String(value || "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

function foldLine(line, limit = 75) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= limit) return line;
  const out = [];
  let cur = "";
  let curBytes = 0;
  for (const ch of line) {
    const chBytes = enc.encode(ch).length;
    if (curBytes + chBytes > limit) {
      out.push(cur);
      cur = " " + ch;
      curBytes = 1 + chBytes;
    } else {
      cur += ch;
      curBytes += chBytes;
    }
  }
  if (cur) out.push(cur);
  return out.join("\r\n");
}

function nextDayIso(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return dt.toISOString().slice(0, 10).replace(/-/g, "");
}

export function downloadDeadlineIcs(deadline) {
  const startDate = String(deadline.date || "").replace(/-/g, "");
  const endDate = nextDayIso(deadline.date);
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const prefix = deadline.dateCertainty === "target" || deadline.dateCertainty === "estimated" ? "~" : "";

  const rawLines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Compute & Power RegWatch//Regulatory Calendar//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(deadline.id)}@compute-power-regwatch`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${startDate}`,
    `DTEND;VALUE=DATE:${endDate}`,
    `SUMMARY:${escapeIcsText(`[${deadline.agency}] ${prefix}${deadline.title}`)}`,
    `DESCRIPTION:${escapeIcsText(`Certainty: ${deadline.dateCertainty || "hard"}. ${deadline.notes || ""} Source: ${deadline.sourceUrl || ""}`)}`,
    `URL:${deadline.sourceUrl || ""}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  const payload = rawLines.map((ln) => foldLine(ln, 75)).join("\r\n") + "\r\n";
  const blob = new Blob([payload], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${deadline.id || "regulatory-deadline"}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
