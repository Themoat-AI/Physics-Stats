import {
  calMPerPx, calRelUncertainty, formatQ, roundSig,
  type Analysis, type Calibration, type LengthUnit,
} from "./physics";

export interface Row {
  label: string;
  v: string;
  s: string;
  unit: string;
  note?: string;
  sub?: boolean;
}
export interface Section {
  title: string;
  rows: Row[];
}

/** Results grouped into sections, ready for a table. */
export function buildSections(a: Analysis, lu: LengthUnit, cal: Calibration | null): Section[] {
  const measurement: Row[] = [];
  if (cal) {
    const mm = calMPerPx(cal) * 1000;
    const [v, s] = roundSig(mm, mm * calRelUncertainty(cal, a.sigmaPx));
    measurement.push({ label: "Scale", v, s, unit: "mm/px",
      note: cal.source === "gravity" ? "from gravity" : `${cal.length} ${cal.unit} reference` });
  }
  measurement.push({ label: "Points fitted", v: String(a.nPoints), s: "", unit: "" });
  measurement.push({ label: "RMS fit residual", v: a.residualRmsPx.toFixed(2), s: "", unit: "px" });
  if (a.chi2Red !== null) {
    measurement.push({ label: "Reduced χ²", v: a.chi2Red.toFixed(2), s: "", unit: "",
      note: "≈ 1 means the click precision is right" });
  }
  if (a.sigmaEffPx > a.sigmaPx * 1.01) {
    measurement.push({ label: "Click scatter used", v: a.sigmaEffPx.toFixed(1), s: "", unit: "px",
      note: "scaled up by √χ²" });
  }

  const groups: Section[] = [{ title: "Measurement", rows: measurement }];
  for (const g of ["Motion", "Predictions", "Energy & force"] as const) {
    const rows: Row[] = [];
    for (const q of a.results.filter((r) => r.group === g)) {
      const f = formatQ(q, lu);
      rows.push({ label: q.label, v: f.v, s: f.s, unit: f.unit, note: q.note });
      if (q.id === "speed" && a.unit === "m") {
        for (const [unit, k] of [["km/h", 3.6], ["mph", 2.236936]] as const) {
          const [v, s] = roundSig(q.value * k, q.sigma === null ? null : q.sigma * k);
          rows.push({ label: "", v, s, unit, sub: true });
        }
      }
    }
    if (rows.length) groups.push({ title: g, rows });
  }
  return groups;
}

export function headline(a: Analysis, lu: LengthUnit, id: string) {
  const q = a.results.find((r) => r.id === id);
  if (!q || !Number.isFinite(q.value)) return null;
  const f = formatQ(q, lu);
  return { label: q.label, text: f.s ? `${f.v} ± ${f.s}` : f.v, unit: f.unit };
}
