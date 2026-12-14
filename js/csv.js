/**
 * Shared RFC-4180 CSV builder and download trigger with UTF-8 BOM
 * so Excel on Windows/macOS renders currency (£, ¢) and accents (Québec) cleanly.
 */

export function csvCell(value) {
  const s = String(value ?? "").replace(/"/g, '""');
  return `"${s}"`;
}

export function buildCsv(headers, rows) {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(","));
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

export function triggerDownload(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerCsvDownload(headers, rows, filename) {
  const csv = buildCsv(headers, rows);
  triggerDownload(csv, filename, "text/csv;charset=utf-8");
}
