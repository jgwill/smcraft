/**
 * A decision model as a scene: every box with its words, every line with its
 * curve, every group with its frame, placed (Spec 85).
 *
 * The canvas and the still image both draw this scene and nothing else, so a
 * picture `smcx render` writes shows what the board shows. The scene holds no
 * colour and no font: those belong to whoever draws it.
 *
 * Pure: same definition, same positions, same scene.
 */
import type { LayoutBox } from "../autoLayout.js";
import { routeEdges } from "../edgeRoutes.js";
import { safeModel, type DecisionModelDefinition } from "./definition.js";
import {
  barText,
  decisionAutoLayout,
  decisionEdges,
  decisionGroupBoxes,
  decisionRowBox,
  decisionText,
  dmdKey,
  type DmdEdge,
  type DmdGroupBox,
  type DmdRowText,
} from "./layout.js";

/** A box someone moved: only where it is. Its size is always the layout's. */
export type DmdMoved = Readonly<Record<string, { x: number; y: number } | undefined>>;

/** The layout's boxes, each one moved to where a person left it. A key the document no longer has is dropped. */
export function decisionPositions(model: DecisionModelDefinition, moved: DmdMoved = {}): Record<string, LayoutBox> {
  const auto = decisionAutoLayout(model);
  const out: Record<string, LayoutBox> = {};
  for (const [key, box] of Object.entries(auto)) {
    const m = Object.prototype.hasOwnProperty.call(moved, key) ? moved[key] : undefined;
    out[key] = m && Number.isFinite(m.x) && Number.isFinite(m.y) ? { ...box, x: m.x, y: m.y } : box;
  }
  return out;
}

export type DmdNodeKind = "input" | "decision" | "knowledge" | "bar";

export interface DmdSceneRow extends DmdRowText {
  box: LayoutBox;
}

export interface DmdSceneNode {
  /** The element's focus name, `decision:band`. */
  key: string;
  kind: DmdNodeKind;
  name: string;
  /** What the box is headed with: the name, or `owner_at = 0.5` for a bar. */
  title: string;
  box: LayoutBox;
  /** A decision's kind of logic, which is what its border says. */
  logic?: "question" | "table" | "person";
  /** `source`, `model` or `authority`. */
  knowledgeKind?: string;
  lines: string[];
  rows: DmdSceneRow[];
}

export interface DmdSceneEdge extends DmdEdge {
  /** SVG path data, in the scene's own coordinates. */
  path: string;
}

export interface DmdScene {
  nodes: DmdSceneNode[];
  groups: DmdGroupBox[];
  edges: DmdSceneEdge[];
  /** The box around everything drawn. */
  bounds: LayoutBox;
}

const named = <T extends { name?: unknown }>(list: readonly T[] | undefined): (T & { name: string })[] => {
  const seen = new Set<string>();
  const out: (T & { name: string })[] = [];
  for (const item of list ?? []) {
    if (!item || typeof item.name !== "string" || !item.name || seen.has(item.name)) continue;
    seen.add(item.name);
    out.push(item as T & { name: string });
  }
  return out;
};

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** How far beside a box a line passes: half the room between two boxes of a row. */
const SIDE = 17;

/** A path through `points` with its corners rounded. Every segment is horizontal or vertical. */
function roundedPath(points: readonly (readonly [number, number])[], radius = 8): string {
  const pts = points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  if (pts.length < 2) return "";
  let d = `M ${r2(pts[0][0])} ${r2(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1];
    const [x, y] = pts[i];
    const [nx, ny] = pts[i + 1];
    const before = Math.hypot(x - px, y - py);
    const after = Math.hypot(nx - x, ny - y);
    const r = Math.min(radius, before / 2, after / 2);
    if (r < 0.5) {
      d += ` L ${r2(x)} ${r2(y)}`;
      continue;
    }
    const ax = x - ((x - px) / before) * r;
    const ay = y - ((y - py) / before) * r;
    const bx = x + ((nx - x) / after) * r;
    const by = y + ((ny - y) / after) * r;
    d += ` L ${r2(ax)} ${r2(ay)} Q ${r2(x)} ${r2(y)} ${r2(bx)} ${r2(by)}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L ${r2(last[0])} ${r2(last[1])}`;
}

/**
 * The path of every line.
 *
 * - Information runs upward: out of the top of what is read, into the bottom of
 *   the decision that reads it, each end at a place of its own on its face. A
 *   line whose decision is not above what it reads falls back to the loom's
 *   general router.
 * - Knowledge and authority never cross a row of boxes: each leaves its source
 *   sideways, rises or falls beside the column, runs in a lane of its own just
 *   above the decision (above its group's frame when it has one), and drops
 *   into the decision's top. Lines from one source share that lane, so they
 *   read as one line with a drop to each decision.
 * - A bar's line goes to the table by the general router.
 */
export function routeDecisionEdges(
  lines: readonly DmdEdge[],
  boxOf: ReadonlyMap<string, LayoutBox>,
  groups: readonly DmdGroupBox[] = [],
): DmdSceneEdge[] {
  const out: (DmdSceneEdge | null)[] = lines.map(() => null);
  const cx = (b: LayoutBox): number => b.x + b.width / 2;

  // Information, upward.
  const upward = lines
    .map((e, i) => ({ e, i, s: boxOf.get(e.from)!, t: boxOf.get(e.to)! }))
    .filter((x) => x.e.kind === "information" && x.t.y + x.t.height <= x.s.y);
  const faces = new Map<string, { i: number; toward: number }[]>();
  const attach = (face: string, i: number, toward: number): void => {
    faces.set(face, [...(faces.get(face) ?? []), { i, toward }]);
  };
  for (const u of upward) {
    attach(`${u.e.from}\u0000out`, u.i, cx(u.t));
    attach(`${u.e.to}\u0000in`, u.i, cx(u.s));
  }
  const slot = new Map<string, number>();
  for (const [face, list] of faces) {
    const [key, role] = face.split("\u0000");
    const box = boxOf.get(key)!;
    const ordered = [...list].sort((a, b) => a.toward - b.toward || a.i - b.i);
    // The ends keep to the middle of the face, clear of the corners.
    const span = Math.min(box.width * 0.72, Math.max(0, ordered.length - 1) * 26);
    ordered.forEach((a, n) => {
      const x = ordered.length === 1 ? cx(box) : cx(box) - span / 2 + (span * n) / (ordered.length - 1);
      slot.set(`${a.i}\u0000${role}`, x);
    });
  }
  for (const u of upward) {
    const sx = slot.get(`${u.i}\u0000out`)!;
    const tx = slot.get(`${u.i}\u0000in`)!;
    const sy = u.s.y;
    const ty = u.t.y + u.t.height;
    // A box that stands between the two ends is passed beside it, on its nearer side, never behind it.
    const between = [...boxOf]
      .filter(([key, b]) => key !== u.e.from && key !== u.e.to && b.y + b.height > ty + 4 && b.y < sy - 4)
      .map(([, b]) => b)
      .sort((p, q) => q.y - p.y);
    let px = sx;
    let py = sy;
    let path = `M ${r2(sx)} ${r2(sy)}`;
    for (const b of between) {
      // One box of a row is passed; the line is then above that row.
      if (b.y + b.height > py - 2) continue;
      const mid = b.y + b.height / 2;
      const lineX = px + ((tx - px) * (py - mid)) / Math.max(1, py - ty);
      if (lineX < b.x - 10 || lineX > b.x + b.width + 10) continue;
      const wx = lineX >= cx(b) ? b.x + b.width + SIDE : b.x - SIDE;
      const bottom = b.y + b.height;
      const bend = Math.max(18, (py - bottom) * 0.5);
      path += ` C ${r2(px)} ${r2(py - bend)} ${r2(wx)} ${r2(bottom + bend)} ${r2(wx)} ${r2(bottom)} L ${r2(wx)} ${r2(b.y)}`;
      px = wx;
      py = b.y;
    }
    const bend = Math.max(18, (py - ty) * 0.5);
    out[u.i] = { ...u.e, path: `${path} C ${r2(px)} ${r2(py - bend)} ${r2(tx)} ${r2(ty + bend)} ${r2(tx)} ${r2(ty)}` };
  }

  // Knowledge and authority, each source in a lane of its own.
  const sources: string[] = [];
  for (const e of lines) if ((e.kind === "knowledge" || e.kind === "authority") && !sources.includes(e.from)) sources.push(e.from);
  const frameOf = new Map<string, LayoutBox>();
  for (const g of groups) for (const q of g.questions) frameOf.set(dmdKey("decision", q), g.box);
  const drops = new Map<string, number>();
  lines.forEach((e, i) => {
    if (e.kind !== "knowledge" && e.kind !== "authority") return;
    const k = boxOf.get(e.from)!;
    const t = boxOf.get(e.to)!;
    const lane = sources.indexOf(e.from);
    const fromRight = cx(k) >= cx(t);
    const nth = drops.get(`${e.to}\u0000${fromRight}`) ?? 0;
    drops.set(`${e.to}\u0000${fromRight}`, nth + 1);
    const inset = Math.min(t.width / 2 - 4, 18 + nth * 14);
    const tx = fromRight ? t.x + t.width - inset : t.x + inset;
    const top = (frameOf.get(e.to) ?? t).y;
    const laneY = top - 10 - lane * 8;
    const riser = fromRight ? k.x - 14 - lane * 9 : k.x + k.width + 14 + lane * 9;
    const ky = k.y + k.height / 2;
    out[i] = {
      ...e,
      path: roundedPath([
        [fromRight ? k.x : k.x + k.width, ky],
        [riser, ky],
        [riser, laneY],
        [tx, laneY],
        // An authority's line ends in a circle, which stands clear of the box.
        [tx, e.kind === "authority" ? t.y - 5 : t.y],
      ]),
    };
  });

  // Everything else by the general router.
  const rest = lines.map((e, i) => ({ e, i })).filter((x) => !out[x.i]);
  const curves = routeEdges(
    rest.map((x) => ({ from: x.e.from, to: x.e.to })),
    (name) => boxOf.get(name)!,
  );
  rest.forEach((x, n) => {
    out[x.i] = { ...x.e, path: curves[n].path };
  });
  return out as DmdSceneEdge[];
}

/** The scene of `model`, at `positions` (as `decisionPositions` gives them) or at the layout's own. */
export function decisionScene(model: DecisionModelDefinition, positions?: Readonly<Record<string, LayoutBox>>): DmdScene {
  const def = safeModel(model);
  const at = positions ?? decisionAutoLayout(def);
  const nodes: DmdSceneNode[] = [];

  for (const input of named(def.inputs)) {
    const key = dmdKey("input", input.name);
    const box = at[key];
    if (box) nodes.push({ key, kind: "input", name: input.name, title: input.name, box, lines: [], rows: [] });
  }
  for (const d of named(def.decisions)) {
    const key = dmdKey("decision", d.name);
    const box = at[key];
    if (!box) continue;
    const text = decisionText(d);
    const kind = d.logic?.kind;
    nodes.push({
      key,
      kind: "decision",
      name: d.name,
      title: d.name,
      box,
      ...(kind === "question" || kind === "table" || kind === "person" ? { logic: kind } : {}),
      lines: text.lines,
      rows: text.rows.map((row, i) => ({ ...row, box: decisionRowBox(box, text.lines.length, i) })),
    });
  }
  for (const k of named(def.knowledge)) {
    const key = dmdKey("knowledge", k.name);
    const box = at[key];
    if (box) {
      nodes.push({
        key,
        kind: "knowledge",
        name: k.name,
        title: k.name,
        box,
        knowledgeKind: typeof k.kind === "string" ? k.kind : "source",
        lines: [typeof k.kind === "string" && k.kind ? k.kind : "source"],
        rows: [],
      });
    }
  }
  for (const b of named(def.bars)) {
    const key = dmdKey("bar", b.name);
    const box = at[key];
    if (box) nodes.push({ key, kind: "bar", name: b.name, title: barText(b), box, lines: [], rows: [] });
  }

  const boxOf = new Map(nodes.map((n) => [n.key, n.box]));
  const lines = decisionEdges(def).filter((e) => boxOf.has(e.from) && boxOf.has(e.to));
  const groups = decisionGroupBoxes(def, at);
  const edges = routeDecisionEdges(lines, boxOf, groups);

  const all = [...nodes.map((n) => n.box), ...groups.map((g) => g.box)];
  const bounds = all.length
    ? (() => {
        const x = Math.min(...all.map((b) => b.x));
        const y = Math.min(...all.map((b) => b.y));
        return {
          x,
          y,
          width: Math.max(...all.map((b) => b.x + b.width)) - x,
          height: Math.max(...all.map((b) => b.y + b.height)) - y,
        };
      })()
    : { x: 0, y: 0, width: 0, height: 0 };
  return { nodes, groups, edges, bounds };
}
