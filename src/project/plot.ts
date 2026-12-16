// Plot: passes per run over time, against a baseline. Plain SVG and CSV, no dependencies.
import type { RunRecord } from "./history.ts";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function toCsv(runs: RunRecord[]): string {
  const rows = ["run_id,at,label,passes,total,unusable_gates,spent_usd,seconds"];
  for (const r of runs) rows.push([r.runId, r.at, r.label ?? "", r.passes, r.total, r.unusableGates, r.spentUsd.toFixed(6), r.seconds.toFixed(1)].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","));
  return rows.join("\n") + "\n";
}

export function toSvg(runs: RunRecord[], baseline: RunRecord | undefined, title: string): string {
  const W = 720, H = 360, L = 56, R = 24, T = 48, B = 56;
  const pw = W - L - R, ph = H - T - B;
  const maxY = Math.max(1, ...runs.map((r) => r.total), baseline?.total ?? 0);
  const x = (i: number) => L + (runs.length <= 1 ? pw / 2 : (i * pw) / (runs.length - 1));
  const y = (v: number) => T + ph - (v / maxY) * ph;
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui, sans-serif" font-size="12">`);
  parts.push(`<title>${esc(title)}</title>`);
  parts.push(`<text x="${L}" y="24" font-size="15" font-weight="600" fill="currentColor">${esc(title)}</text>`);
  // grid and axis
  const ticks = Math.min(maxY, 5);
  for (let k = 0; k <= ticks; k++) {
    const v = Math.round((k * maxY) / ticks);
    parts.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#8884" stroke-width="1"/>`);
    parts.push(`<text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" fill="#888">${v}</text>`);
  }
  parts.push(`<text x="14" y="${T + ph / 2}" transform="rotate(-90 14 ${T + ph / 2})" text-anchor="middle" fill="#888">passes</text>`);
  if (baseline) {
    parts.push(`<line x1="${L}" x2="${W - R}" y1="${y(baseline.passes)}" y2="${y(baseline.passes)}" stroke="#d97706" stroke-width="2" stroke-dasharray="6 4"/>`);
    parts.push(`<text x="${W - R}" y="${y(baseline.passes) - 6}" text-anchor="end" fill="#d97706">baseline ${baseline.passes}/${baseline.total}${baseline.label ? ` (${esc(baseline.label)})` : ""}</text>`);
  }
  if (runs.length) {
    const totals = runs.map((r, i) => `${x(i)},${y(r.total)}`).join(" ");
    parts.push(`<polyline points="${totals}" fill="none" stroke="#8888" stroke-width="1.5" stroke-dasharray="2 3"/>`);
    const pts = runs.map((r, i) => `${x(i)},${y(r.passes)}`).join(" ");
    parts.push(`<polyline points="${pts}" fill="none" stroke="#2563eb" stroke-width="2.5"/>`);
    runs.forEach((r, i) => {
      parts.push(`<circle cx="${x(i)}" cy="${y(r.passes)}" r="4" fill="#2563eb"><title>${esc(`${r.at} ${r.label ?? ""} ${r.passes}/${r.total}`)}</title></circle>`);
    });
    const step = Math.max(1, Math.ceil(runs.length / 8));
    runs.forEach((r, i) => {
      if (i % step === 0 || i === runs.length - 1) parts.push(`<text x="${x(i)}" y="${H - B + 18}" text-anchor="middle" fill="#888">${esc(r.at.slice(5, 16).replace("T", " "))}</text>`);
    });
  } else {
    parts.push(`<text x="${L + pw / 2}" y="${T + ph / 2}" text-anchor="middle" fill="#888">no runs yet</text>`);
  }
  parts.push(`<text x="${L}" y="${H - 12}" fill="#888">blue: passes · grey dots: total · orange dashes: baseline</text>`);
  parts.push(`</svg>`);
  return parts.join("\n") + "\n";
}
