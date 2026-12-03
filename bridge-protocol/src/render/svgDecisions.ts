/**
 * Pure, deterministic SVG of a decision model (Spec 85): the scene the canvas
 * draws, as a still image.
 *
 * The shapes are those of `renderMermaidDecisions`, DMN's decision requirements
 * diagram read from the bottom up:
 *
 * - an input is a stadium;
 * - a decision is a rectangle, its logic under its name and a table's rules as
 *   rows. The kind of logic is told by the border as well as the words, never
 *   by colour: a question is dashed, a table is plain, a person's decision is
 *   heavy;
 * - a `model` is a box with a bar down each side, a `source` or an `authority`
 *   a box with a notched left side;
 * - information is a solid arrow, knowledge a dotted arrow, authority a dotted
 *   line ending in a circle, and a bar a fine dotted line to the table that
 *   reads it;
 * - a group of questions (one request to the engine) is a frame around them.
 *
 * With a `run`, each decision also says what it gave, and a table marks the
 * rule that decided (see `decisionRunMarks`).
 *
 * Pure: no clock, no randomness, no I/O. The same input always renders the
 * same bytes.
 */
import type { LayoutBox } from "../autoLayout.js";
import { textWidth } from "../edgeLabels.js";
import { safeModel, type DecisionModelDefinition } from "../decision/definition.js";
import { DMD_BOX, DMD_LEGEND, decisionRoleWord } from "../decision/layout.js";
import { decisionScene, type DmdScene, type DmdSceneNode } from "../decision/scene.js";
import type { DmdRunMarks } from "../decision/runMarks.js";

export type DmdSvgTheme = "dark" | "light";

export interface DmdSvgOptions {
  /** Where the boxes are, as `decisionPositions` gives them. Omitted, the layout's own. */
  positions?: Readonly<Record<string, LayoutBox>>;
  /** Blank margin around the drawing. */
  padding?: number;
  /** The caption above. `false` draws none; omitted uses the model's name. */
  title?: string | false;
  theme?: DmdSvgTheme;
  /** One run to draw on the model. */
  marks?: DmdRunMarks;
}

interface Palette {
  bg: string;
  node: string;
  group: string;
  border: string;
  label: string;
  dim: string;
  edge: string;
  rule: string;
  title: string;
  /** A rule that held, an outcome given. */
  held: string;
  /** A decision that waits for a person, or failed. */
  waits: string;
}

/** The palette of the loom's other still images (`cli/src/render/svg.ts`). */
const PALETTES: Record<DmdSvgTheme, Palette> = {
  dark: {
    bg: "#030712",
    node: "#0f172a",
    group: "#0c1020",
    border: "#475569",
    label: "#e2e8f0",
    dim: "#64748b",
    edge: "#94a3b8",
    rule: "#334155",
    title: "#e2e8f0",
    held: "#22c55e",
    waits: "#f97316",
  },
  light: {
    bg: "#ffffff",
    node: "#f8fafc",
    group: "#f1f5f9",
    border: "#94a3b8",
    label: "#0f172a",
    dim: "#64748b",
    edge: "#64748b",
    rule: "#cbd5e1",
    title: "#0f172a",
    held: "#15803d",
    waits: "#c2410c",
  },
};

const FONT = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

const esc = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const n = (v: number): number => Math.round(v * 100) / 100;

/** Shorten `text` with an ellipsis until it fits `max` at `size`. */
export function fitText(text: string, max: number, size: number): string {
  if (textWidth(text, size) <= max) return text;
  const room = Math.max(1, Math.floor(max / (size * 0.55)) - 1);
  return `${text.slice(0, room).trimEnd()}…`;
}

/** The stroke of a decision's border: what tells a question, a table and a person apart. */
export function decisionBorder(logic: DmdSceneNode["logic"]): { width: number; dash: string | null } {
  if (logic === "question") return { width: 1.4, dash: "6 4" };
  if (logic === "person") return { width: 3, dash: null };
  return { width: 1.4, dash: null };
}

/** The outline of a `source` or an `authority`: a box whose left side is notched. */
export function notchedPath(box: LayoutBox, notch = 12): string {
  const { x, y, width: w, height: h } = box;
  return `M ${n(x)} ${n(y)} H ${n(x + w)} V ${n(y + h)} H ${n(x)} L ${n(x + notch)} ${n(y + h / 2)} Z`;
}

function drawNode(node: DmdSceneNode, p: Palette, marks: DmdRunMarks | undefined, out: string[]): void {
  const { x, y, width: w, height: h } = node.box;
  const mark = marks?.nodes[node.key];
  const cx = x + w / 2;
  out.push(`<g data-focus="${esc(node.key)}">`);
  if (node.kind === "input") {
    out.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(h / 2)}" fill="${p.node}" stroke="${p.border}" stroke-width="1.2"/>`);
    out.push(`<text x="${n(cx)}" y="${n(y + h / 2 + 4)}" text-anchor="middle" font-size="12" fill="${p.label}">${esc(fitText(node.title, w - 20, 12))}</text>`);
  } else if (node.kind === "bar") {
    out.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="4" fill="${p.bg}" stroke="${p.rule}" stroke-width="1"/>`);
    out.push(`<text x="${n(cx)}" y="${n(y + h / 2 + 4)}" text-anchor="middle" font-size="11" fill="${p.dim}">${esc(fitText(mark?.note ?? node.title, w - 12, 11))}</text>`);
  } else if (node.kind === "knowledge") {
    if (node.knowledgeKind === "model") {
      out.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${p.node}" stroke="${p.border}" stroke-width="1.2"/>`);
      out.push(`<path d="M ${n(x + 8)} ${n(y)} V ${n(y + h)} M ${n(x + w - 8)} ${n(y)} V ${n(y + h)}" stroke="${p.border}" stroke-width="1.2" fill="none"/>`);
    } else {
      out.push(`<path d="${notchedPath(node.box)}" fill="${p.node}" stroke="${p.border}" stroke-width="1.2"/>`);
    }
    out.push(`<text x="${n(cx + 4)}" y="${n(y + h / 2 - 1)}" text-anchor="middle" font-size="12" fill="${p.label}">${esc(fitText(node.title, w - 34, 12))}</text>`);
    out.push(`<text x="${n(cx + 4)}" y="${n(y + h / 2 + 13)}" text-anchor="middle" font-size="10" font-style="italic" fill="${p.dim}">${esc(node.lines[0] ?? "")}</text>`);
  } else {
    const border = decisionBorder(node.logic);
    const stroke = mark?.state === "given" ? p.held : mark?.state === "waits" || mark?.state === "failed" ? p.waits : p.border;
    out.push(
      `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="6" fill="${p.node}" stroke="${stroke}" stroke-width="${border.width}"${border.dash ? ` stroke-dasharray="${border.dash}"` : ""}/>`,
    );
    // The right of the header says what a run gave, when one is drawn. Otherwise it says the box's role.
    const role = mark?.note ? "" : decisionRoleWord(node.logic);
    const noteWidth = mark?.note ? Math.min(w * 0.6, textWidth(mark.note, 11) + 6) : role ? role.length * DMD_BOX.roleCharWidth + DMD_BOX.roleGap : 0;
    out.push(`<text x="${n(x + DMD_BOX.padX)}" y="${n(y + 19)}" font-size="13" font-weight="600" fill="${p.label}">${esc(fitText(node.title, w - DMD_BOX.padX * 2 - noteWidth, 13))}</text>`);
    if (role) out.push(`<text x="${n(x + w - DMD_BOX.padX)}" y="${n(y + 18)}" text-anchor="end" font-size="10" fill="${p.dim}">${esc(role)}</text>`);
    if (mark?.note) {
      const color = mark.state === "given" ? p.held : mark.state === "idle" ? p.dim : p.waits;
      out.push(`<text x="${n(x + w - DMD_BOX.padX)}" y="${n(y + 19)}" text-anchor="end" font-size="11" font-weight="600" fill="${color}">${esc(fitText(mark.note, w * 0.6, 11))}</text>`);
    }
    node.lines.forEach((line, i) => {
      out.push(
        `<text x="${n(x + DMD_BOX.padX)}" y="${n(y + DMD_BOX.headerHeight + (i + 1) * DMD_BOX.lineHeight - 4)}" font-size="11" font-style="italic" fill="${p.dim}">${esc(fitText(line, w - DMD_BOX.padX * 2, 11))}</text>`,
      );
    });
    node.rows.forEach((row, i) => {
      const b = row.box;
      const state = marks?.rows[row.focus];
      if (i === 0) out.push(`<path d="M ${n(x)} ${n(b.y)} H ${n(x + w)}" stroke="${p.rule}" stroke-width="1"/>`);
      if (state === "decided") out.push(`<rect x="${n(x + 1.5)}" y="${n(b.y + 1)}" width="${n(w - 3)}" height="${n(b.height - 2)}" rx="3" fill="${p.held}" fill-opacity="0.16"/>`);
      const base = b.y + b.height / 2 + 4;
      const thenWidth = textWidth(row.then, 11);
      const textMax = w - DMD_BOX.padX * 2 - DMD_BOX.rowLabelWidth - thenWidth - 10;
      const ink = state === "decided" ? p.held : state === "passed" ? p.dim : p.label;
      // A rule that decided is marked by a triangle as well as by colour.
      const label = state === "decided" ? `▸ ${row.label}` : row.label;
      out.push(`<text data-focus="${esc(row.focus)}" x="${n(x + DMD_BOX.padX)}" y="${n(base)}" font-size="10" fill="${state === "decided" ? p.held : p.dim}">${esc(label)}</text>`);
      out.push(`<text x="${n(x + DMD_BOX.padX + DMD_BOX.rowLabelWidth)}" y="${n(base)}" font-size="11"${row.failure ? ' font-style="italic"' : ""} fill="${ink}">${esc(fitText(row.text, textMax, 11))}</text>`);
      out.push(`<text x="${n(x + w - DMD_BOX.padX)}" y="${n(base)}" text-anchor="end" font-size="11" font-weight="${state === "decided" ? 700 : 500}" fill="${state === "decided" ? p.held : p.edge}">${esc(row.then)}</text>`);
    });
  }
  out.push("</g>");
}

function drawScene(scene: DmdScene, p: Palette, marks: DmdRunMarks | undefined, out: string[]): void {
  for (const g of scene.groups) {
    const b = g.box;
    out.push(`<g data-focus="${esc(g.focus)}">`);
    out.push(`<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.width)}" height="${n(b.height)}" rx="10" fill="${p.group}" stroke="${p.rule}" stroke-width="1" stroke-dasharray="2 4"/>`);
    out.push(`<text x="${n(b.x + 12)}" y="${n(b.y + 16)}" font-size="11" fill="${p.dim}">${esc(fitText(`${g.name}: one request to the engine`, b.width - 24, 11))}</text>`);
    out.push("</g>");
  }
  for (const e of scene.edges) {
    const on = marks?.edges[`${e.from}\u0000${e.to}`];
    const color = on ? p.held : p.edge;
    if (e.kind === "information") {
      out.push(`<path d="${e.path}" fill="none" stroke="${color}" stroke-width="${on ? 2 : 1.3}" marker-end="url(#dmd-arrow${on ? "-on" : ""})"/>`);
    } else if (e.kind === "knowledge") {
      out.push(`<path d="${e.path}" fill="none" stroke="${p.edge}" stroke-width="1.2" stroke-dasharray="2 4" marker-end="url(#dmd-arrow)"/>`);
    } else if (e.kind === "authority") {
      out.push(`<path d="${e.path}" fill="none" stroke="${p.edge}" stroke-width="1.2" stroke-dasharray="2 4" marker-end="url(#dmd-dot)"/>`);
    } else {
      out.push(`<path d="${e.path}" fill="none" stroke="${p.rule}" stroke-width="1" stroke-dasharray="1 4"/>`);
    }
  }
  for (const node of scene.nodes) drawNode(node, p, marks, out);
}

const LEGEND = DMD_LEGEND.map((l) => `${l.border}: ${l.text}`).join(" · ");

/** Render `model` as one SVG document. */
export function renderSvgDecisions(model: DecisionModelDefinition, opts: DmdSvgOptions = {}): string {
  const def = safeModel(model);
  const p = PALETTES[opts.theme === "light" ? "light" : "dark"];
  const pad = opts.padding ?? 32;
  const scene = decisionScene(def, opts.positions);
  const name = typeof def.settings?.name === "string" ? def.settings.name : "";
  const title = opts.title === false ? null : (opts.title ?? (name || "decision model"));
  const version = typeof def.settings?.version === "string" && def.settings.version ? ` · version ${def.settings.version}` : "";
  const count = (kind: DmdSceneNode["kind"], word: string): string => {
    const k = scene.nodes.filter((x) => x.kind === kind).length;
    return `${k} ${word}${k === 1 ? "" : "s"}`;
  };
  const subtitle = opts.marks?.caption ?? `decision model${version} · ${count("input", "input")} · ${count("decision", "decision")} · ${count("bar", "bar")}`;
  const head = title === null ? 0 : 50;
  const foot = 26;
  const b = scene.bounds;
  const width = Math.max(b.width, 420) + pad * 2;
  const height = b.height + pad * 2 + head + foot;
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}" font-family="${FONT}">`,
  );
  out.push("<defs>");
  out.push(`<marker id="dmd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${p.edge}"/></marker>`);
  out.push(`<marker id="dmd-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${p.held}"/></marker>`);
  out.push(`<marker id="dmd-dot" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7"><circle cx="5" cy="5" r="3.4" fill="${p.bg}" stroke="${p.edge}" stroke-width="1.4"/></marker>`);
  out.push("</defs>");
  out.push(`<rect width="${n(width)}" height="${n(height)}" fill="${p.bg}"/>`);
  if (title !== null) {
    out.push(`<text x="${pad}" y="${pad + 6}" font-size="17" font-weight="600" fill="${p.title}">${esc(fitText(title, width - pad * 2, 17))}</text>`);
    out.push(`<text x="${pad}" y="${pad + 25}" font-size="11" fill="${p.dim}">${esc(fitText(subtitle, width - pad * 2, 11))}</text>`);
  }
  out.push(`<g transform="translate(${n(pad - b.x)} ${n(pad + head - b.y)})">`);
  drawScene(scene, p, opts.marks, out);
  out.push("</g>");
  out.push(`<text x="${pad}" y="${n(height - 14)}" font-size="10" fill="${p.dim}">${esc(fitText(LEGEND, width - pad * 2, 10))}</text>`);
  out.push("</svg>");
  return out.join("\n") + "\n";
}
