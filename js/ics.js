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

function tzOffsetHours(tzName, year, month, day, hour) {
  if (tzName === "UTC") return 0;
  if (tzName === "America/Phoenix") return -7;
  if (tzName === "Australia/Brisbane") return 10;
  if (tzName === "Australia/Perth") return 8;
  if (tzName === "Australia/Sydney" || tzName === "Australia/Melbourne") {
    // Southern Hemisphere DST: first Sunday in October 02:00 AEST -> first Sunday in April 03:00 AEDT
    const apr1 = new Date(Date.UTC(year, 3, 1));
    const dstEndDay = 1 + ((7 - apr1.getUTCDay()) % 7);
    const oct1 = new Date(Date.UTC(year, 9, 1));
    const dstStartDay = 1 + ((7 - oct1.getUTCDay()) % 7);
    const cur = Date.UTC(year, month - 1, day, hour);
    const end = Date.UTC(year, 3, dstEndDay, 3);
    const start = Date.UTC(year, 9, dstStartDay, 2);
    return cur < end || cur >= start ? 11 : 10;
  }
  if (["Europe/London", "Europe/Dublin", "Europe/Brussels", "Europe/Berlin", "Europe/Amsterdam", "Europe/Paris"].includes(tzName)) {
    // European DST: last Sunday in March 01:00 UTC -> last Sunday in October 01:00 UTC
    const mar31 = new Date(Date.UTC(year, 2, 31));
    const dstStartDay = 31 - mar31.getUTCDay();
    const oct31 = new Date(Date.UTC(year, 9, 31));
    const dstEndDay = 31 - oct31.getUTCDay();
    const cur = Date.UTC(year, month - 1, day, hour);
    const start = Date.UTC(year, 2, dstStartDay, 1);
    const end = Date.UTC(year, 9, dstEndDay, 1);
    const inEuDst = cur >= start && cur < end;
    const baseEu = tzName === "Europe/London" || tzName === "Europe/Dublin" ? 0 : 1;
    return baseEu + (inEuDst ? 1 : 0);
  }
  // British Columbia & Alberta moved to permanent daylight time (UTC-7 / UTC-6) after Mar 8, 2026 (IANA tzdata 2026b/2026c)
  const cur = Date.UTC(year, month - 1, day, hour);
  const permDst2026 = Date.UTC(2026, 2, 8, 2);
  if (tzName === "America/Vancouver" && cur >= permDst2026) return -7;
  if (tzName === "America/Edmonton" && cur >= permDst2026) return -6;
  // North American DST: 2nd Sunday in March 02:00 -> 1st Sunday in November 02:00
  const mar1 = new Date(Date.UTC(year, 2, 1));
  const dstStartDay = 1 + ((7 - mar1.getUTCDay()) % 7) + 7;
  const nov1 = new Date(Date.UTC(year, 10, 1));
  const dstEndDay = 1 + ((7 - nov1.getUTCDay()) % 7);
  const start = Date.UTC(year, 2, dstStartDay, 2);
  const end = Date.UTC(year, 10, dstEndDay, 2);
  const inDst = cur >= start && cur < end;
  const std = {
    "America/New_York": -5,
    "America/Toronto": -5,
    "America/Chicago": -6,
    "America/Denver": -7,
    "America/Edmonton": -7,
    "America/Los_Angeles": -8,
    "America/Vancouver": -8,
  };
  const base = std[tzName] !== undefined ? std[tzName] : -5;
  return base + (inDst ? 1 : 0);
}

function formatUtcStamp(dateObj) {
  return dateObj.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
}

export function buildDeadlineVeventLines(deadline, stamp) {
  const startDate = String(deadline.date || "").replace(/-/g, "");
  const endDate = nextDayIso(deadline.date);
  const prefix = deadline.dateCertainty === "target" || deadline.dateCertainty === "estimated" ? "~" : "";

  let dtLines;
  let tzNote = "";
  if (deadline.cutoffTime && /^\d{2}:\d{2}$/.test(deadline.cutoffTime) && deadline.cutoffTimezone) {
    const [y, m, d] = deadline.date.split("-").map(Number);
    const [hh, mm] = deadline.cutoffTime.split(":").map(Number);
    const offHrs = tzOffsetHours(deadline.cutoffTimezone, y, m, d, hh);
    const utcStart = new Date(Date.UTC(y, m - 1, d, hh - offHrs, mm, 0));
    const kind = deadline.cutoffKind || "filing_cutoff";
    const durMins = kind === "meeting" ? 60 : 30;
    const utcEnd = new Date(utcStart.getTime() + durMins * 60000);
    dtLines = [`DTSTART:${formatUtcStamp(utcStart)}`, `DTEND:${formatUtcStamp(utcEnd)}`];
    if (kind === "watch") {
      tzNote = ` Watch reminder (expected after ${deadline.cutoffTime} ${deadline.cutoffTimezone}).`;
    } else if (kind === "meeting") {
      tzNote = ` Meeting start: ${deadline.cutoffTime} ${deadline.cutoffTimezone}.`;
    } else {
      tzNote = ` Filing cutoff: ${deadline.cutoffTime} ${deadline.cutoffTimezone}.`;
    }
  } else {
    dtLines = [`DTSTART;VALUE=DATE:${startDate}`, `DTEND;VALUE=DATE:${endDate}`];
  }

  return [
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(deadline.id)}@compute-power-regwatch`,
    `DTSTAMP:${stamp}`,
    ...dtLines,
    `SUMMARY:${escapeIcsText(`[${deadline.agency}] ${prefix}${deadline.title}`)}`,
    `DESCRIPTION:${escapeIcsText(`Certainty: ${deadline.dateCertainty || "hard"}.${tzNote} ${deadline.notes || ""} Source: ${deadline.sourceUrl || ""}`)}`,
    `URL:${deadline.sourceUrl || ""}`,
    "END:VEVENT",
  ];
}

export function buildMultiDeadlineIcsContent(deadlines, calName = "Compute & Power RegWatch — My Watchlist") {
  const stamp = formatUtcStamp(new Date());
  const rawLines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Compute & Power RegWatch//Regulatory Calendar//EN",
    "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:${escapeIcsText(calName)}`,
  ];
  for (const dl of deadlines || []) {
    if (!dl || !dl.date) continue;
    rawLines.push(...buildDeadlineVeventLines(dl, stamp));
  }
  rawLines.push("END:VCALENDAR");
  return rawLines.map((ln) => foldLine(ln, 75)).join("\r\n") + "\r\n";
}

function triggerIcsBlobDownload(payload, filename) {
  const blob = new Blob([payload], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadDeadlineIcs(deadline) {
  const payload = buildMultiDeadlineIcsContent([deadline], `RegWatch — ${deadline.agency || "Deadline"}`);
  triggerIcsBlobDownload(payload, `${deadline.id || "regulatory-deadline"}.ics`);
}

export function downloadMultiDeadlineIcs(deadlines, filename = "regwatch-watchlist.ics", calName = "Compute & Power RegWatch — My Watchlist") {
  const payload = buildMultiDeadlineIcsContent(deadlines, calName);
  triggerIcsBlobDownload(payload, filename);
}
