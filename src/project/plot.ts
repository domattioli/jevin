// Plot: passes per run over time, against a baseline. Plain SVG and CSV, no dependencies.
import type { RunRecord } from "./history.ts";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Empty when a record has no such number. JSON keeps NaN as null. */
function fixed(v: number | null | undefined, digits: number): string {
  return typeof v === "number" ? v.toFixed(digits) : "";
}

export function toCsv(runs: RunRecord[]): string {
  const rows = ["run_id,at,label,passes,total,unusable_gates,spent_usd,seconds"];
  for (const r of runs) rows.push([r.runId, r.at, r.label ?? "", r.passes, r.total, r.unusableGates, fixed(r.spentUsd, 6), fixed(r.seconds, 1)].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","));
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
      parts.push(`<circle cx="${x(i)}" cy="${y(r.passes)}" r="4" fill="#2563eb"><title>${esc(`${r.at} ${r.label ?? ""} ${r.passes}/${r.total}${r.unusableGates ? `, ${r.unusableGates} unusable gate(s)` : ""}`)}</title></circle>`);
      // A run with unusable gates gets a red ring: its passes are not comparable with clean runs.
      if (r.unusableGates) parts.push(`<circle cx="${x(i)}" cy="${y(r.passes)}" r="8" fill="none" stroke="#dc2626" stroke-width="2"/>`);
    });
    const step = Math.max(1, Math.ceil(runs.length / 8));
    runs.forEach((r, i) => {
      if (i % step === 0 || i === runs.length - 1) parts.push(`<text x="${x(i)}" y="${H - B + 18}" text-anchor="middle" fill="#888">${esc(r.at.slice(5, 16).replace("T", " "))}</text>`);
    });
  } else {
    parts.push(`<text x="${L + pw / 2}" y="${T + ph / 2}" text-anchor="middle" fill="#888">no runs yet</text>`);
  }
  parts.push(`<text x="${L}" y="${H - 12}" fill="#888">blue: passes · grey dots: total · orange dashes: baseline · red ring: unusable gate</text>`);
  parts.push(`</svg>`);
  return parts.join("\n") + "\n";
}

export interface Series {
  id: string;
  kind: "check" | "gate";
  /** One value per run, null when absent. Check: score. Gate: p of the main question. */
  values: (number | null)[];
  outcomes: (string | null)[];
}

/** Score per check and Jev p per gate, one series per id, in run order. */
export function seriesOf(runs: RunRecord[]): Series[] {
  const map = new Map<string, Series>();
  const get = (id: string, kind: "check" | "gate") => {
    const key = `${kind}:${id}`;
    let s = map.get(key);
    if (!s) {
      s = { id, kind, values: runs.map(() => null), outcomes: runs.map(() => null) };
      map.set(key, s);
    }
    return s;
  };
  runs.forEach((r, i) => {
    for (const c of r.checks) {
      const s = get(c.id, "check");
      s.values[i] = c.score;
      s.outcomes[i] = c.outcome;
    }
    for (const g of r.gates) {
      const s = get(g.id, "gate");
      s.values[i] = g.p;
      s.outcomes[i] = g.outcome;
    }
  });
  // Checks with no score (exit-code only) still show outcomes, as 1 = pass, 0 = other.
  for (const s of map.values()) if (s.kind === "check" && s.values.every((v) => v === null)) s.values = s.outcomes.map((o) => (o === null ? null : o === "pass" ? 1 : 0));
  return [...map.values()];
}

const OUTCOME_COLOR: Record<string, string> = { pass: "#16a34a", fail: "#dc2626", unusable: "#d97706", error: "#7c3aed", skipped: "#888" };

/** Small multiples: one panel per check score or gate p. Dot color = outcome. Gate panels show the 0.3 and 0.7 lines. */
export function toTrendSvg(runs: RunRecord[], title: string): string {
  const series = seriesOf(runs);
  const cols = 2, PW = 340, PH = 120, G = 24, T = 44;
  const rows = Math.max(1, Math.ceil(series.length / cols));
  const W = cols * PW + (cols + 1) * G, H = T + rows * (PH + G) + 24;
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui, sans-serif" font-size="11">`);
  parts.push(`<title>${esc(title)}</title>`);
  parts.push(`<text x="${G}" y="26" font-size="15" font-weight="600" fill="currentColor">${esc(title)}</text>`);
  if (!series.length) parts.push(`<text x="${W / 2}" y="${T + PH / 2}" text-anchor="middle" fill="#888">no runs yet</text>`);
  series.forEach((s, k) => {
    const ox = G + (k % cols) * (PW + G), oy = T + Math.floor(k / cols) * (PH + G);
    const vals = s.values.filter((v): v is number => v !== null);
    let lo = s.kind === "gate" ? 0 : Math.min(...vals), hi = s.kind === "gate" ? 1 : Math.max(...vals);
    if (!vals.length) (lo = 0), (hi = 1);
    if (hi === lo) (lo -= 0.5), (hi += 0.5);
    const iw = PW - 50, ih = PH - 34;
    const x = (i: number) => ox + 40 + (runs.length <= 1 ? iw / 2 : (i * iw) / (runs.length - 1));
    const y = (v: number) => oy + 20 + ih - ((v - lo) / (hi - lo)) * ih;
    parts.push(`<rect x="${ox}" y="${oy}" width="${PW}" height="${PH}" fill="none" stroke="#8884"/>`);
    parts.push(`<text x="${ox + 6}" y="${oy + 14}" font-weight="600" fill="currentColor">${esc(`${s.kind} ${s.id}`)}${s.kind === "gate" ? " (Jev p)" : ""}</text>`);
    parts.push(`<text x="${ox + 36}" y="${y(hi) + 4}" text-anchor="end" fill="#888">${+hi.toFixed(3)}</text>`);
    parts.push(`<text x="${ox + 36}" y="${y(lo) + 4}" text-anchor="end" fill="#888">${+lo.toFixed(3)}</text>`);
    if (s.kind === "gate")
      for (const t of [0.3, 0.7]) parts.push(`<line x1="${ox + 40}" x2="${ox + 40 + iw}" y1="${y(t)}" y2="${y(t)}" stroke="#8886" stroke-dasharray="3 3"/>`);
    const pts = s.values.map((v, i) => (v === null ? null : `${x(i)},${y(v)}`)).filter(Boolean).join(" ");
    if (pts) parts.push(`<polyline points="${pts}" fill="none" stroke="#2563eb" stroke-width="1.5"/>`);
    s.values.forEach((v, i) => {
      const o = s.outcomes[i];
      if (o === null) return; // not in this run
      // An error, a skip or a failed score has no value. Its dot sits on the lower edge, below the scale.
      parts.push(`<circle cx="${x(i)}" cy="${v === null ? oy + PH - 6 : y(v)}" r="3.5" fill="${OUTCOME_COLOR[o] ?? "#888"}"><title>${esc(`${runs[i].at} ${runs[i].label ?? ""} ${o} ${v ?? "no value"}`)}</title></circle>`);
    });
  });
  parts.push(`<text x="${G}" y="${H - 8}" fill="#888">dot color: green pass · red fail · amber unusable · purple error · grey skipped · on the lower edge: no value</text>`);
  parts.push(`</svg>`);
  return parts.join("\n") + "\n";
}

/** Items whose outcome differs from the baseline run. An item that only one of the two runs has is "absent" in the other. */
export function diffFromBaseline(latest: RunRecord, baseline: RunRecord): { id: string; kind: "check" | "gate"; was: string; now: string }[] {
  const out: { id: string; kind: "check" | "gate"; was: string; now: string }[] = [];
  const cmp = (kind: "check" | "gate", a: { id: string; outcome: string }[], b: { id: string; outcome: string }[]) => {
    const before = new Map(b.map((x) => [x.id, x.outcome]));
    for (const x of a) {
      const was = before.get(x.id) ?? "absent";
      if (was !== x.outcome) out.push({ id: x.id, kind, was, now: x.outcome });
      before.delete(x.id);
    }
    for (const [id, was] of before) out.push({ id, kind, was, now: "absent" });
  };
  cmp("check", latest.checks, baseline.checks);
  cmp("gate", latest.gates, baseline.gates);
  return out;
}
