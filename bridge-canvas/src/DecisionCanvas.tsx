/**
 * The decision model's design surface (Spec 85): the fourth drawing, beside
 * `<StateMachineCanvas>`, `<EntityRelationshipCanvas>` and `<SequenceCanvas>`.
 *
 * Same contract: props in, callbacks out, no store, no socket. The host owns
 * the definition, the box positions and the viewport; this component draws them
 * and reports what the hand did. Same gestures: wheel pans, ⌃/⌘ wheel zooms at
 * the pointer, a drag on the board pans, a drag on a box moves it, two fingers
 * pinch. Same `--slc-*` variables, so a host that themed the other canvases has
 * themed this one.
 *
 * It draws `decisionScene`, the scene the still image draws (`renderSvgDecisions`),
 * so `smcx render` writes what the board shows. The drawing is DMN's decision
 * requirements diagram read from the bottom up: an input is a stadium, a
 * decision a rectangle with its logic under its name and a table's rules as
 * rows. The three kinds of logic are told by their border, never by colour: a
 * question is dashed, a table plain, a person's decision heavy.
 *
 * Every element answers to its focus name (`decision:band`, `input:action`,
 * `knowledge:JevStudy`, `bar:owner_at`, `group:gate`, `rule:band.2`): that is
 * what `selection` holds, what `onSelect` reports, and the `data-focus` each
 * element carries.
 *
 * With `marks` (`decisionRunMarks`), one run is drawn on the model: what each
 * decision gave, the rule that decided, and the lines that rule read.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  DMD_BOX,
  DMD_LEGEND,
  decisionBorder,
  decisionRoleWord,
  decisionScene,
  fitText,
  fitToBoxes,
  notchedPath,
  panBy,
  safeModel,
  screenDeltaToWorld,
  textWidth,
  viewportTransform,
  zoomAt,
  type DecisionModelDefinition,
  type DmdRunMarks,
  type DmdSceneNode,
  type EdgePoint,
  type LayoutBox,
  type Viewport,
} from "@miadi/stateloom-protocol";
import { themeStyle, type CanvasTheme } from "./theme.js";

export interface DecisionCanvasTarget {
  kind: "element" | "canvas";
  /** The element's focus name. */
  id?: string;
}

export interface DecisionCanvasProps {
  definition: DecisionModelDefinition;
  /** Element key → box. The host owns these; `decisionPositions` gives them. */
  positions: Record<string, LayoutBox>;
  viewport: Viewport;
  onViewportChange: (viewport: Viewport) => void;
  /** The selected element's focus name. */
  selection?: string | null;
  /** Focus names of the elements that fail validation. */
  errorElements?: readonly string[];
  readOnly?: boolean;
  /** Change this to re-fit the board to its boxes (a new document, a re-layout). */
  fitKey?: string | number;
  /** One run to draw on the model. */
  marks?: DmdRunMarks | null;
  onSelect?: (focus: string) => void;
  onClearSelection?: () => void;
  /** A box was dragged. `key` is the element's focus name. */
  onElementMove?: (key: string, box: LayoutBox) => void;
  onContextMenu?: (clientX: number, clientY: number, target: DecisionCanvasTarget) => void;
  emptyHint?: ReactNode;
  theme?: Partial<CanvasTheme>;
  className?: string;
  style?: CSSProperties;
  svgId?: string;
}

const WHEEL_LINE_HEIGHT = 16;
const WHEEL_PAGE_HEIGHT = 400;
/** Movement under this many screen pixels is a click, not a drag. */
const DRAG_THRESHOLD = 4;

function wheelPixels(delta: number, mode: number): number {
  if (mode === 1) return delta * WHEEL_LINE_HEIGHT;
  if (mode === 2) return delta * WHEEL_PAGE_HEIGHT;
  return delta;
}

interface Gesture {
  kind: "pan" | "move";
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  /** The box that moves. */
  key?: string;
  /** What a click without a drag selects. */
  pick?: string;
  origin?: LayoutBox;
  moved: boolean;
}

/** What hovering an element says: what the document says about it. */
function titleOf(def: DecisionModelDefinition, node: DmdSceneNode): string {
  const list =
    node.kind === "input" ? def.inputs : node.kind === "decision" ? def.decisions : node.kind === "knowledge" ? def.knowledge : def.bars;
  const item = (list ?? []).find((x) => x?.name === node.name) as { description?: unknown; notes?: unknown; logic?: { instructions?: unknown } } | undefined;
  const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
  return [text(item?.logic?.instructions), text(item?.description), text(item?.notes) ? `Notes: ${text(item?.notes)}` : ""].filter(Boolean).join("\n\n");
}

export function DecisionCanvas({
  definition,
  positions,
  viewport,
  onViewportChange,
  selection = null,
  errorElements,
  readOnly = false,
  fitKey,
  marks,
  onSelect,
  onClearSelection,
  onElementMove,
  onContextMenu,
  emptyHint,
  theme,
  className,
  style,
  svgId,
}: DecisionCanvasProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const gestureRef = useRef<Gesture | null>(null);
  const pointersRef = useRef(new Map<number, EdgePoint>());
  const pinchRef = useRef<{ distance: number; mid: EdgePoint } | null>(null);
  const markerId = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const def = useMemo(() => safeModel(definition), [definition]);
  const scene = useMemo(() => decisionScene(def, positions), [def, positions]);

  const toCanvasPoint = useCallback((clientX: number, clientY: number): EdgePoint => {
    const rect = svgRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  }, []);

  // Fit on demand. Keyed rather than automatic so a box being dragged toward
  // the edge never makes the board jump under the hand.
  useEffect(() => {
    if (fitKey === undefined) return;
    const rect = svgRef.current?.getBoundingClientRect();
    const boxes = [...scene.nodes.map((n) => n.box), ...scene.groups.map((g) => g.box)];
    if (!rect || boxes.length === 0) return;
    onViewportChange(fitToBoxes(boxes, rect.width, rect.height));
    // The scene is read at the moment of the fit, not watched.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  // Native, because React's wheel listener is passive and cannot stop the page
  // from zooming out from under the board.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const vp = viewportRef.current;
      const dx = wheelPixels(e.deltaX, e.deltaMode);
      const dy = wheelPixels(e.deltaY, e.deltaMode);
      if (e.ctrlKey || e.metaKey) {
        onViewportChange(zoomAt(vp, Math.exp(-dy * 0.0025), toCanvasPoint(e.clientX, e.clientY)));
        return;
      }
      const moveX = e.shiftKey ? -(dx || dy) : -dx;
      const moveY = e.shiftKey ? 0 : -dy;
      if (moveX !== 0 || moveY !== 0) onViewportChange(panBy(vp, moveX, moveY));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [onViewportChange, toCanvasPoint]);

  const pinchState = (): { distance: number; mid: EdgePoint } | null => {
    const pts = [...pointersRef.current.values()];
    if (pts.length < 2) return null;
    const [a, b] = pts;
    return { distance: Math.hypot(b.x - a.x, b.y - a.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };

  /** `key` is the box a drag moves; `pick` is what a click selects (a rule's row selects the rule, and drags its table). */
  const onPointerDown = (e: ReactPointerEvent<SVGElement>, key?: string, pick?: string): void => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, toCanvasPoint(e.clientX, e.clientY));
    if (pointersRef.current.size >= 2) {
      // A second finger turns whatever was happening into a pinch.
      gestureRef.current = null;
      pinchRef.current = pinchState();
      return;
    }
    const movable = key !== undefined && !readOnly && !!positions[key];
    gestureRef.current = {
      kind: movable ? "move" : "pan",
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      key,
      pick: pick ?? key,
      origin: movable ? positions[key] : undefined,
      moved: false,
    };
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>): void => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, toCanvasPoint(e.clientX, e.clientY));
    }
    if (pinchRef.current) {
      const next = pinchState();
      if (!next) return;
      const prev = pinchRef.current;
      const panned = panBy(viewportRef.current, next.mid.x - prev.mid.x, next.mid.y - prev.mid.y);
      onViewportChange(zoomAt(panned, next.distance / prev.distance, next.mid));
      pinchRef.current = next;
      return;
    }
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    if (!g.moved && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) < DRAG_THRESHOLD) return;
    g.moved = true;
    if (g.kind === "pan") {
      onViewportChange(panBy(viewportRef.current, e.clientX - g.lastX, e.clientY - g.lastY));
    } else if (g.key && g.origin) {
      const d = screenDeltaToWorld(viewportRef.current, e.clientX - g.startX, e.clientY - g.startY);
      onElementMove?.(g.key, { ...g.origin, x: g.origin.x + d.x, y: g.origin.y + d.y });
    }
    g.lastX = e.clientX;
    g.lastY = e.clientY;
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>): void => {
    pointersRef.current.delete(e.pointerId);
    if (pinchRef.current) {
      if (pointersRef.current.size < 2) pinchRef.current = null;
      return;
    }
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gestureRef.current = null;
    if (g.moved) return;
    if (g.pick) onSelect?.(g.pick);
    else onClearSelection?.();
  };

  const errors = new Set(errorElements ?? []);
  const menu = (id: string) => (e: React.MouseEvent): void => {
    if (!onContextMenu) return;
    e.preventDefault();
    e.stopPropagation();
    onContextMenu(e.clientX, e.clientY, { kind: "element", id });
  };

  const shapeClass = (node: DmdSceneNode, extra = ""): string =>
    ["slc-node", extra, errors.has(node.key) ? "slc-node--error" : "", selection === node.key ? "slc-node--selected" : ""].filter(Boolean).join(" ");

  const drawNode = (node: DmdSceneNode): ReactNode => {
    const { x, y, width: w, height: h } = node.box;
    const cx = x + w / 2;
    const mark = marks?.nodes[node.key];
    const title = titleOf(def, node);
    const common = {
      "data-focus": node.key,
      className: readOnly ? "slc-node--static" : "slc-node--draggable",
      onPointerDown: (e: ReactPointerEvent<SVGElement>) => onPointerDown(e, node.key),
      onContextMenu: menu(node.key),
    };
    if (node.kind === "input") {
      return (
        <g key={node.key} {...common}>
          {title && <title>{title}</title>}
          <rect x={x} y={y} width={w} height={h} rx={h / 2} className={shapeClass(node, "slc-dmd-input")} />
          <text x={cx} y={y + h / 2 + 4} textAnchor="middle" className="slc-dmd-text">
            {fitText(node.title, w - 20, 12)}
          </text>
        </g>
      );
    }
    if (node.kind === "bar") {
      return (
        <g key={node.key} {...common}>
          {title && <title>{title}</title>}
          <rect x={x} y={y} width={w} height={h} rx={4} className={shapeClass(node, "slc-dmd-bar")} />
          <text x={cx} y={y + h / 2 + 4} textAnchor="middle" className={`slc-dmd-bar-text${mark ? " slc-dmd-bar-text--tried" : ""}`}>
            {fitText(mark?.note ?? node.title, w - 12, 11)}
          </text>
        </g>
      );
    }
    if (node.kind === "knowledge") {
      return (
        <g key={node.key} {...common}>
          {title && <title>{title}</title>}
          {node.knowledgeKind === "model" ? (
            <>
              <rect x={x} y={y} width={w} height={h} className={shapeClass(node)} />
              <path d={`M ${x + 8} ${y} V ${y + h} M ${x + w - 8} ${y} V ${y + h}`} className="slc-dmd-side" />
            </>
          ) : (
            <path d={notchedPath(node.box)} className={shapeClass(node)} />
          )}
          <text x={cx + 4} y={y + h / 2 - 1} textAnchor="middle" className="slc-dmd-text">
            {fitText(node.title, w - 34, 12)}
          </text>
          <text x={cx + 4} y={y + h / 2 + 13} textAnchor="middle" className="slc-dmd-line">
            {node.lines[0] ?? ""}
          </text>
        </g>
      );
    }
    const border = decisionBorder(node.logic);
    const state = mark?.state;
    // The right of the header says what a run gave, when one is drawn. Otherwise it says the box's role.
    const role = mark?.note ? "" : decisionRoleWord(node.logic);
    const noteWidth = mark?.note ? Math.min(w * 0.6, textWidth(mark.note, 11) + 6) : role ? role.length * DMD_BOX.roleCharWidth + DMD_BOX.roleGap : 0;
    const hasNotes = (def.decisions.find((d) => d.name === node.name) as { notes?: unknown } | undefined)?.notes;
    return (
      <g key={node.key} {...common}>
        {title && <title>{title}</title>}
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx={6}
          className={shapeClass(node, `slc-dmd-decision${state === "given" ? " slc-dmd-decision--given" : state === "waits" || state === "failed" ? " slc-dmd-decision--waits" : ""}`)}
          // The border is what tells a question, a table and a person's decision apart.
          style={{ strokeWidth: selection === node.key ? Math.max(border.width, 2.5) : border.width, strokeDasharray: border.dash ?? undefined }}
        />
        {typeof hasNotes === "string" && hasNotes.trim() && (
          <rect x={x + w - 24} y={y - 5} width={13} height={5} rx={1.5} className="slc-note-mark" />
        )}
        <text x={x + DMD_BOX.padX} y={y + 19} className="slc-dmd-name">
          {fitText(node.title, w - DMD_BOX.padX * 2 - noteWidth, 13)}
        </text>
        {role && (
          <text x={x + w - DMD_BOX.padX} y={y + 18} textAnchor="end" className="slc-dmd-role">
            {role}
          </text>
        )}
        {mark?.note && (
          <text x={x + w - DMD_BOX.padX} y={y + 19} textAnchor="end" className={`slc-dmd-note slc-dmd-note--${mark.state}`}>
            {fitText(mark.note, w * 0.6, 11)}
          </text>
        )}
        {node.lines.map((line, i) => (
          <text key={i} x={x + DMD_BOX.padX} y={y + DMD_BOX.headerHeight + (i + 1) * DMD_BOX.lineHeight - 4} className="slc-dmd-line">
            {fitText(line, w - DMD_BOX.padX * 2, 11)}
          </text>
        ))}
        {node.rows.map((row, i) => {
          const b = row.box;
          const rowState = marks?.rows[row.focus];
          const base = b.y + b.height / 2 + 4;
          const textMax = w - DMD_BOX.padX * 2 - DMD_BOX.rowLabelWidth - textWidth(row.then, 11) - 10;
          const picked = selection === row.focus;
          return (
            <g
              key={row.focus}
              data-focus={row.focus}
              className={`slc-dmd-row${rowState ? ` slc-dmd-row--${rowState}` : ""}${picked ? " slc-dmd-row--selected" : ""}${errors.has(row.focus) ? " slc-dmd-row--error" : ""}`}
              onPointerDown={(e) => onPointerDown(e, node.key, row.focus)}
              onContextMenu={menu(row.focus)}
            >
              {i === 0 && <path d={`M ${x} ${b.y} H ${x + w}`} className="slc-dmd-rule" />}
              <rect x={x + 1.5} y={b.y + 1} width={w - 3} height={b.height - 2} rx={3} className="slc-dmd-row-plate" />
              <text x={x + DMD_BOX.padX} y={base} className="slc-dmd-row-label">
                {rowState === "decided" ? `▸ ${row.label}` : row.label}
              </text>
              <text x={x + DMD_BOX.padX + DMD_BOX.rowLabelWidth} y={base} className={`slc-dmd-row-text${row.failure ? " slc-dmd-row-text--failure" : ""}`}>
                {fitText(row.text, textMax, 11)}
              </text>
              <text x={x + w - DMD_BOX.padX} y={base} textAnchor="end" className="slc-dmd-row-then">
                {row.then}
              </text>
            </g>
          );
        })}
      </g>
    );
  };

  return (
    <div className={`slc-pane${className ? ` ${className}` : ""}`} style={{ ...themeStyle(theme), ...style }}>
      <svg
        ref={svgRef}
        id={svgId}
        className="slc-surface"
        onPointerDown={(e) => onPointerDown(e)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(e) => {
          if (!onContextMenu) return;
          e.preventDefault();
          onContextMenu(e.clientX, e.clientY, { kind: "canvas" });
        }}
      >
        <defs>
          <marker id={`${markerId}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className="slc-dmd-head" />
          </marker>
          <marker id={`${markerId}-arrow-on`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className="slc-dmd-head slc-dmd-head--on" />
          </marker>
          <marker id={`${markerId}-dot`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7">
            <circle cx="5" cy="5" r="3.4" className="slc-dmd-dot" />
          </marker>
        </defs>
        <g transform={viewportTransform(viewport)}>
          {scene.groups.map((g) => (
            <g key={g.focus} data-focus={g.focus} onPointerDown={(e) => onPointerDown(e, undefined, g.focus)} onContextMenu={menu(g.focus)}>
              <rect
                x={g.box.x}
                y={g.box.y}
                width={g.box.width}
                height={g.box.height}
                rx={10}
                className={`slc-dmd-group${selection === g.focus ? " slc-dmd-group--selected" : ""}${errors.has(g.focus) ? " slc-dmd-group--error" : ""}`}
              />
              <text x={g.box.x + 12} y={g.box.y + 16} className="slc-dmd-group-label">
                {fitText(`${g.name}: one request to the engine`, g.box.width - 24, 11)}
              </text>
            </g>
          ))}
          {scene.edges.map((e, i) => {
            const on = e.kind === "information" && marks?.edges[`${e.from}\u0000${e.to}`];
            const end =
              e.kind === "bar" ? undefined : e.kind === "authority" ? `url(#${markerId}-dot)` : `url(#${markerId}-arrow${on ? "-on" : ""})`;
            return <path key={i} d={e.path} className={`slc-dmd-edge slc-dmd-edge--${e.kind}${on ? " slc-dmd-edge--on" : ""}`} markerEnd={end} />;
          })}
          {scene.nodes.map(drawNode)}
        </g>
      </svg>
      {scene.nodes.length === 0 && emptyHint && <div className="slc-erd-empty">{emptyHint}</div>}
    </div>
  );
}

/**
 * The legend of a decision model's drawing: the three roles and the border that
 * tells each. A host lays it over a corner of its board. It reads the same
 * words the still image prints (`DMD_LEGEND`), so every surface says one thing.
 */
export function DecisionLegend({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <div className={`slc-dmd-legend${className ? ` ${className}` : ""}`} style={style} role="note" aria-label="How to read this drawing">
      {DMD_LEGEND.map((entry) => {
        const border = decisionBorder(entry.role);
        return (
          <div key={entry.role} className="slc-dmd-legend-row">
            <svg width={26} height={14} aria-hidden="true">
              <rect x={1.5} y={1.5} width={23} height={11} rx={3} className="slc-dmd-legend-box" style={{ strokeWidth: Math.min(border.width, 2.4), strokeDasharray: border.dash ? "4 3" : undefined }} />
            </svg>
            <span>{entry.text}</span>
          </div>
        );
      })}
    </div>
  );
}

export default DecisionCanvas;
