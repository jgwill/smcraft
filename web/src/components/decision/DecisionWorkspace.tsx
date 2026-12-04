"use client";

/**
 * The designer, when the document is a decision model (`.dmdf.json`, Spec 85).
 *
 * A separate workspace, as the ERD's and the sequence's are: nothing in
 * `useDesignerStore` applies. It shares what is underneath: the same `?doc=`
 * parameter and file API, the same hub room keyed by the resolved path, the
 * same canvas package and the same stage layer, so a tour, a spotlight and a
 * mark work on a decision model as on the three other drawings.
 *
 * Layout, as the ERD workspace: the board has the screen, the header is one
 * row, the view controls float on the board, and status is a line over its
 * corner. On a phone the panel is a bottom sheet that starts closed behind a
 * dock; on a desktop it is the right column, which folds away.
 *
 * Every element answers to its focus name (`decision:band`, `rule:band.2`):
 * that is the selection, the `focus=` of the URL, and what the stage lights.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DecisionCanvas, DecisionLegend, elementName, fitLegibly } from "@miadi/stateloom-canvas";
import { createBridgeSession, type BridgeSession } from "@miadi/stateloom-react";
import {
  IDENTITY_VIEWPORT,
  barsRead,
  decisionElementBoxes,
  decisionPositions,
  emptyDecisionModel,
  fitToBoxes,
  isDecisionModelDefinition,
  normalizeNotes,
  outcomesOf,
  parseFocus,
  renderMermaidDecisions,
  requestGroups,
  safeModel,
  validateDecisionModel,
  zoomAt,
  type DecisionModelDefinition,
  type DmdDecision,
  type DmdMoved,
  type DmdValidationError,
  type LayoutBox,
  type Viewport,
} from "@miadi/stateloom-protocol";
import BoardBoundary from "@/components/BoardBoundary";
import DocSwitcher from "@/components/DocSwitcher";
import IssueIcon from "@/components/IssueIcon";
import LockIcon from "@/components/LockIcon";
import StageLayer from "@/components/stage/StageLayer";
import { docQuery, useRequestedDoc } from "@/lib/docParam";
import { loadRuntimeConfig } from "@/lib/runtimeConfig";
import { safely } from "@/lib/safely";
import { useFocusRequest, useUrlParam, writeFocus } from "@/lib/systemParam";
import { useSheetDrag } from "@/lib/useSheetDrag";

type Tab = "elements" | "notes" | "issues";

const layoutKey = (docPath: string): string => `stateloom:dmd-layout:${docPath}`;
const LOCK_KEY = "stateloom:dmd-lock";

/** Whether shapes start locked in place: a stored choice wins, and a touch screen starts locked. */
function readLocked(): boolean {
  try {
    const stored = localStorage.getItem(LOCK_KEY);
    if (stored !== null) return stored === "1";
    return window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

function readMoved(docPath: string): DmdMoved {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(layoutKey(docPath)) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as DmdMoved) : {};
  } catch {
    return {};
  }
}

const button = "rounded border border-gray-700 bg-gray-800 px-2 py-1 text-xs text-gray-200 hover:bg-gray-700";
const heading = "mb-1 mt-3 text-[11px] font-semibold uppercase tracking-wide text-gray-500";
const chip = (on: boolean): string => `${button} ${on ? "border-blue-500 text-blue-300" : ""}`;

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export default function DecisionWorkspace() {
  const requested = useRequestedDoc();
  const [docPath, setDocPath] = useState("");
  const [def, setDef] = useState<DecisionModelDefinition | null>(null);
  const [moved, setMoved] = useState<DmdMoved>({});
  // Locked: a drag that starts on a shape pans the board instead of moving the shape. A tap still selects.
  const [locked, setLocked] = useState(false);
  const [viewport, setViewport] = useState<Viewport>({ ...IDENTITY_VIEWPORT });
  const [fitKey, setFitKey] = useState(0);
  /** The selected element's focus name. */
  const [selection, setSelection] = useState<string | null>(null);
  const [status, setStatusState] = useState<{ text: string; tone: "ok" | "warn" }>({ text: "loading…", tone: "ok" });
  const setStatus = useCallback((message: string, tone: "ok" | "warn" = "ok") => setStatusState({ text: message, tone }), []);
  // Routine news steps back to its dot after a moment, so it never covers a corner of the drawing. A warning stays.
  const [statusQuiet, setStatusQuiet] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setStatusQuiet(true), 4000);
    return () => {
      clearTimeout(timer);
      setStatusQuiet(false);
    };
  }, [status]);
  const [tab, setTab] = useState<Tab>("elements");
  // Phone only: the sheet starts closed so the board owns the screen.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Desktop only: the right column can be folded away.
  const [panelHidden, setPanelHidden] = useState(false);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const sheet = useSheetDrag({ onClose: () => setSheetOpen(false), restVh: 62, tallVh: 92 });
  const [peers, setPeers] = useState(0);
  const sessionRef = useRef<BridgeSession | null>(null);

  // Load the document, then join its room.
  useEffect(() => {
    let cancelled = false;
    let session: BridgeSession | null = null;
    (async () => {
      const body = await (await fetch(`/api/file${docQuery(requested)}`, { cache: "no-store" })).json();
      if (cancelled) return;
      if (body.error) return setStatus(body.error, "warn");
      const path: string = body.path ?? "";
      let loaded: DecisionModelDefinition | null = null;
      try {
        const parsed = body.content ? normalizeNotes(JSON.parse(body.content)) : null;
        if (isDecisionModelDefinition(parsed)) loaded = parsed;
      } catch {
        // Falls through to the unreadable-document message below.
      }
      if (body.exists && !loaded) return setStatus(`${path} is not a readable decision model`, "warn");
      const name = (path.split("/").pop() ?? "Untitled").replace(/\.dmdf\.json$/i, "");
      setDocPath(path);
      setDef(loaded ?? emptyDecisionModel("Default", name));
      setLocked(readLocked());
      setMoved(readMoved(path));
      setSelection(null);
      setFitKey((k) => k + 1);
      setStatus(body.exists ? "loaded" : "new document — the first edit writes it");

      const { bridgeUrl } = await loadRuntimeConfig();
      if (cancelled || !bridgeUrl) return;
      session = createBridgeSession({
        url: bridgeUrl,
        role: "web",
        docId: path,
        name: "web-designer",
        onFull: (e) => {
          const incoming: unknown = e.def;
          if (!isDecisionModelDefinition(incoming)) return;
          setDef(incoming);
          setStatus("updated live");
        },
        // A decision model has no PatchOp vocabulary; anything arriving as a patch is not for this board.
        onPatch: () => {},
        onPresence: (list) => setPeers(list.length),
      });
      sessionRef.current = session;
      session.connect();
    })().catch((e) => !cancelled && setStatus(String(e), "warn"));
    return () => {
      cancelled = true;
      sessionRef.current = null;
      session?.disconnect();
    };
  }, [requested, setStatus]);

  /** The document as the readers read it: every list a list, whatever a hand wrote. */
  const model = useMemo(() => (def ? safely(() => safeModel(def), null) : null), [def]);

  // A malformed document lays out as nothing rather than taking the page down; the board says why.
  const positions = useMemo<Record<string, LayoutBox>>(() => (def ? safely(() => decisionPositions(def, moved), {}) : {}), [def, moved]);
  const stageBoxes = useMemo(() => (def ? safely(() => decisionElementBoxes(def, positions), []) : []), [def, positions]);

  const problems = useMemo<DmdValidationError[]>(() => {
    if (!def) return [];
    let failure = "";
    const found = safely<DmdValidationError[] | null>(() => validateDecisionModel(def), null, (m) => (failure = m));
    return found ?? [{ ruleId: "D000", message: `The document could not be checked (${failure}): a field is not the shape Spec 85 gives it` }];
  }, [def]);
  const errors = problems.filter((p) => p.severity !== "warning");
  const warnings = problems.filter((p) => p.severity === "warning");
  const errorElements = useMemo(() => errors.map((p) => p.element ?? "").filter(Boolean), [errors]);

  const moveElement = useCallback(
    (key: string, box: LayoutBox) => {
      setMoved((prev) => {
        const next = { ...prev, [key]: { x: Math.round(box.x), y: Math.round(box.y) } };
        try {
          localStorage.setItem(layoutKey(docPath), JSON.stringify(next));
        } catch {
          // A full or disabled store costs the arrangement, not the document.
        }
        return next;
      });
    },
    [docPath],
  );

  const arrange = (): void => {
    setMoved({});
    try {
      localStorage.removeItem(layoutKey(docPath));
    } catch {
      /* as above */
    }
    setFitKey((k) => k + 1);
  };

  const boardSize = (): { width: number; height: number } => {
    const rect = boardRef.current?.getBoundingClientRect();
    return { width: rect?.width ?? 0, height: rect?.height ?? 0 };
  };

  const toggleLock = (): void => {
    const next = !locked;
    setLocked(next);
    try {
      localStorage.setItem(LOCK_KEY, next ? "1" : "0");
    } catch {
      // The choice then lasts for this visit only.
    }
    setStatus(next ? "shapes locked — a drag anywhere moves the view" : "shapes unlocked — drag one to move it");
  };

  const zoomBy = (factor: number): void => {
    const { width, height } = boardSize();
    setViewport((vp) => zoomAt(vp, factor, { x: width / 2, y: height / 2 }));
  };

  /** Bring one element to the middle of the board at a size its words can be read at. A rule shows inside its table. */
  const showOnBoard = (focus: string): void => {
    const rule = /^rule:(.+)\.[^.]+$/.exec(focus);
    const frame = stageBoxes.find((b) => b.focus === (rule ? `decision:${rule[1]}` : focus))?.box;
    const { width, height } = boardSize();
    if (!frame || !width) return;
    setViewport(fitToBoxes([frame], width, height, { padding: 36, maxScale: 1.25 }));
    setSelection(focus);
    sheet.close();
  };

  // On open the board shows the whole drawing when its words can be read at
  // that size. On a narrow screen they cannot: there it opens on the tables and
  // the people who rule, where the outcome is read, at a readable size. "Fit"
  // still shows the whole.
  const opened = useRef("");
  useEffect(() => {
    if (!model || !docPath || opened.current === docPath || stageBoxes.length === 0) return;
    const { width, height } = boardSize();
    if (!width) return;
    opened.current = docPath;
    const whole = fitToBoxes(stageBoxes.filter((b) => !b.focus.startsWith("rule:")).map((b) => b.box), width, height);
    if (whole.scale >= 0.4) return;
    const deciding = new Set(model.decisions.filter((d) => d.logic?.kind === "table" || d.logic?.kind === "person").map((d) => `decision:${d.name}`));
    const boxes = stageBoxes.filter((b) => deciding.has(b.focus)).map((b) => b.box);
    if (boxes.length) setViewport(fitLegibly(boxes, width, height, { padding: 20, floor: 0.6, maxScale: 1 }));
  }, [model, docPath, stageBoxes]);

  // A focus from the URL, the system strip or an agent (Spec 82): select it and
  // show it. A person's selection becomes the focus in turn.
  const focusRequest = useFocusRequest();
  const stageFocus = useUrlParam("focus");
  const appliedFocus = useRef(-1);
  useEffect(() => {
    if (!def || appliedFocus.current === focusRequest.nonce) return;
    appliedFocus.current = focusRequest.nonce;
    const wanted = focusRequest.focus;
    if (wanted && parseFocus(wanted) && stageBoxes.some((b) => b.focus === wanted)) showOnBoard(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def, focusRequest, stageBoxes]);
  useEffect(() => {
    if (selection) writeFocus(selection);
  }, [selection]);

  const openTab = (next: Tab): void => {
    // Tapping the tab you are already reading closes the sheet, so the dock is both switcher and dismiss control.
    if (sheetOpen && tab === next) sheet.close();
    else setSheetOpen(true);
    setTab(next);
  };

  const fileName = docPath.split("/").pop() || "…";
  const tabs: { id: Tab; label: string; icon: ReactNode; badge?: number }[] = [
    { id: "elements", label: "Elements", icon: "▭" },
    { id: "notes", label: "Notes", icon: "✎" },
    { id: "issues", label: "Issues", icon: <IssueIcon />, badge: errors.length || undefined },
  ];
  const shown = (id: Tab): string => (tab === id ? "" : "hidden md:block");

  const copyMermaid = (): void => {
    if (def) navigator.clipboard?.writeText(renderMermaidDecisions(def)).then(() => setStatus("mermaid copied"));
  };

  const selectedName = selection ? elementName(selection) : "";

  return (
    <div className="app-shell dock-offset flex flex-col overflow-hidden bg-gray-950 text-gray-200" onClick={() => menuOpen && setMenuOpen(false)}>
      {/* One row at every width. What does not fit a phone goes behind ⋯, never onto a second line. */}
      <header className="relative z-40 flex items-center gap-2 border-b border-gray-800 bg-gray-900 px-2 py-1.5 text-xs md:px-3 md:py-2">
        <span className="font-semibold text-blue-300">DECISION</span>
        <DocSwitcher />
        <span className="min-w-0 flex-1 truncate text-gray-400" title={docPath}>
          {text(model?.settings.name) || fileName}
          <span className="hidden text-gray-600 lg:inline"> · {fileName}</span>
        </span>

        <div className="hidden shrink-0 items-center gap-2 md:flex">
          <button className={button} onClick={arrange} title="Forget the dragged positions and lay the board out again">
            ⤢ Arrange
          </button>
          <button className={button} onClick={copyMermaid}>
            Copy mermaid
          </button>
          <button
            className={button}
            onClick={() => setPanelHidden((h) => !h)}
            aria-pressed={!panelHidden}
            title={panelHidden ? "Show the panel" : "Hide the panel — the board takes the full width"}
          >
            {panelHidden ? "⟨ Panel" : "Panel ⟩"}
          </button>
        </div>

        <div className="relative shrink-0 md:hidden">
          <button
            className="rounded border border-gray-700 bg-gray-800 px-3 py-1.5 text-sm leading-none text-gray-200"
            aria-label="More actions"
            aria-expanded={menuOpen}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((o) => !o);
            }}
          >
            ⋯
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-full z-50 mt-1 w-56 overflow-hidden rounded-lg border border-gray-700 bg-gray-900 py-1 shadow-xl">
              {(
                [
                  ["⤢ Arrange the board", arrange],
                  ["Copy as mermaid", copyMermaid],
                ] as const
              ).map(([label, run]) => (
                <button
                  key={label}
                  className="block w-full px-4 py-3 text-left text-sm text-gray-200 hover:bg-gray-800"
                  onClick={() => {
                    setMenuOpen(false);
                    run();
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <div ref={boardRef} className="relative min-w-0 flex-1 overflow-hidden">
          {def && (
            <BoardBoundary what="diagram" resetKey={def}>
              <DecisionCanvas
                definition={def}
                positions={positions}
                viewport={viewport}
                onViewportChange={setViewport}
                selection={selection}
                readOnly={locked}
                errorElements={errorElements}
                fitKey={fitKey}
                onSelect={setSelection}
                onClearSelection={() => setSelection(null)}
                onElementMove={moveElement}
                emptyHint="No decision yet. An agent adds one with the decision tools, or write the .dmdf.json by hand."
              />
            </BoardBoundary>
          )}
          {/* The stage (Spec 83): what an agent lights, and the person's marks. */}
          {def && <StageLayer docPath={docPath || null} kind="decision" viewport={viewport} setViewport={setViewport} boxes={stageBoxes} boardRef={boardRef} focus={stageFocus} />}

          {/* Status costs no layout: it is a line over the board's corner. */}
          <div
            className={`pointer-events-none absolute left-2 top-2 flex max-w-[75%] items-center gap-1.5 rounded bg-gray-950/70 px-1.5 py-0.5 text-[11px] ${
              status.tone === "warn" ? "text-amber-300" : "text-gray-500"
            }`}
            role="status"
          >
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${status.tone === "warn" ? "bg-amber-400" : "bg-emerald-500"}`} />
            <span className={`truncate transition-opacity duration-500 ${statusQuiet && status.tone === "ok" ? "opacity-0" : "opacity-100"}`}>
              {status.text}
              {peers > 1 ? ` · ${peers} in the room` : ""}
            </span>
          </div>

          {/* How to read it: the three roles, told by their border. On a phone each box's own word says it. */}
          {def && <DecisionLegend className="absolute bottom-3 left-3 hidden md:flex" />}

          {/* View controls live on the board they act on. */}
          <div className="absolute bottom-3 right-3 flex flex-col overflow-hidden rounded-lg border border-gray-700 bg-gray-900/90 shadow-lg backdrop-blur">
            <button
              title={locked ? "Shapes are locked: dragging moves the view. Tap to unlock." : "Lock the shapes in place, so dragging only moves the view"}
              aria-label="Lock shapes in place"
              aria-pressed={locked}
              onClick={toggleLock}
              className={`flex h-10 w-10 items-center justify-center border-b border-gray-800 hover:bg-gray-800 md:h-8 md:w-8 ${
                locked ? "bg-blue-950/60 text-blue-300" : "text-gray-400"
              }`}
            >
              <LockIcon locked={locked} />
            </button>
            {(
              [
                ["＋", "Zoom in", () => zoomBy(1.25)],
                ["−", "Zoom out", () => zoomBy(0.8)],
                ["⛶", "Fit the whole diagram", () => setFitKey((k) => k + 1)],
              ] as const
            ).map(([glyph, title, run]) => (
              <button
                key={title}
                title={title}
                aria-label={title}
                onClick={run}
                className="h-10 w-10 border-b border-gray-800 text-base leading-none text-gray-200 last:border-b-0 hover:bg-gray-800 md:h-8 md:w-8 md:text-sm"
              >
                {glyph}
              </button>
            ))}
          </div>

          {/* Phone: the way from a tapped element to its details, without the sheet opening by itself over the board. */}
          {selection && !sheetOpen && (
            <button
              className="absolute bottom-3 left-1/2 max-w-[60%] -translate-x-1/2 truncate rounded-full border border-blue-500/60 bg-gray-900/95 px-4 py-2 text-sm text-blue-200 shadow-lg md:hidden"
              onClick={() => {
                setTab("elements");
                setSheetOpen(true);
              }}
            >
              ✎ {selectedName}
            </button>
          )}
        </div>

        {sheetOpen && <div className="fixed inset-0 z-20 bg-black/50 md:hidden" onClick={sheet.close} aria-hidden="true" />}

        {model && (
          <aside
            style={sheet.sheetStyle}
            className={`safe-x fixed inset-x-0 bottom-0 z-30 flex h-[var(--sheet-h)] flex-col overflow-hidden rounded-t-2xl border-t border-gray-800 bg-gray-900 shadow-2xl transition-[transform,height] duration-200 ease-out ${
              sheetOpen ? "translate-y-0" : "pointer-events-none translate-y-full"
            } md:pointer-events-auto md:static md:z-auto md:h-auto md:w-80 md:translate-y-0 md:rounded-none md:border-l md:border-t-0 md:shadow-none md:transition-none ${
              panelHidden ? "md:hidden" : ""
            }`}
          >
            <div className="md:hidden" {...sheet.zoneProps}>
              <div className="flex justify-center pb-1 pt-2">
                <span className="h-1.5 w-12 rounded-full bg-gray-600" />
              </div>
              <div className="flex items-center justify-between border-b border-gray-800 px-4 pb-2">
                <h2 className="text-sm font-semibold text-gray-300">{tabs.find((t) => t.id === tab)?.label}</h2>
                <button onClick={sheet.close} className="-mr-2 px-3 py-2 text-lg text-gray-400" aria-label="Close panel">
                  ✕
                </button>
              </div>
            </div>

            <div className="touch-targets dock-offset flex-1 overflow-y-auto overscroll-contain p-3">
              <section className={shown("elements")}>
                <ElementLists model={model} selection={selection} onPick={setSelection} />
                {selection && (
                  <>
                    <div className={`${heading} flex items-center justify-between gap-2`}>
                      <span className="truncate text-sm normal-case tracking-normal text-gray-200">{selectedName}</span>
                      <button
                        className={`${button} normal-case tracking-normal`}
                        onClick={() => showOnBoard(selection)}
                        title="Bring this element to the middle of the board at a readable size"
                      >
                        ◎ Show on board
                      </button>
                    </div>
                    <ElementDetails model={model} focus={selection} onPick={setSelection} />
                  </>
                )}
                {!selection && <p className="mt-3 text-[11px] text-gray-600">Select an element on the board, or here, to read what the document says about it.</p>}
              </section>

              <section className={shown("notes")}>
                <div className={`${heading} max-md:mt-0`}>Notes</div>
                <NotesRead model={model} onPick={setSelection} />
              </section>

              <section className={shown("issues")}>
                <div className={`${heading} max-md:mt-0 ${problems.length === 0 ? "md:hidden" : ""}`}>Issues</div>
                {errors.map((p, i) => (
                  <button key={`e${i}`} className="block w-full py-0.5 text-left text-[11px] text-red-300" onClick={() => p.element && setSelection(p.element)}>
                    [{p.ruleId}] {p.message}
                  </button>
                ))}
                {warnings.map((p, i) => (
                  <button key={`w${i}`} className="block w-full py-0.5 text-left text-[11px] text-amber-300" onClick={() => p.element && setSelection(p.element)}>
                    [{p.ruleId}] {p.message}
                  </button>
                ))}
                {problems.length === 0 && <div className="py-0.5 text-[11px] text-gray-600 md:hidden">The document is valid.</div>}
              </section>
            </div>
          </aside>
        )}
      </div>

      {/* Tab dock (phone). The issue count is on screen at all times. */}
      <nav className="dock-safe safe-x fixed inset-x-0 bottom-0 z-40 flex border-t border-gray-800 bg-gray-900/95 backdrop-blur-md md:hidden">
        {tabs.map((t) => {
          const current = sheetOpen && tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => openTab(t.id)}
              aria-pressed={current}
              className={`relative flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${current ? "text-blue-400" : "text-gray-500"}`}
            >
              <span className="flex h-4 items-center text-base leading-none">{t.icon}</span>
              <span>{t.label}</span>
              {t.badge !== undefined && (
                <span className="absolute right-1/2 top-1 min-w-[16px] translate-x-5 rounded-full border border-red-900/80 bg-red-950/80 px-1 text-[10px] leading-4 text-red-200">
                  {t.badge}
                </span>
              )}
              {current && <span className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-blue-400" />}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

/** Every element by kind, each a button that selects it. */
function ElementLists({ model, selection, onPick }: { model: DecisionModelDefinition; selection: string | null; onPick: (focus: string) => void }) {
  const groups = requestGroups(model).filter((g) => g.declared);
  const ofKind = (kind: string): string[] => model.decisions.filter((d) => d.logic?.kind === kind).map((d) => text(d.name)).filter(Boolean);
  const unset = model.decisions.filter((d) => !["question", "table", "person"].includes(text(d.logic?.kind))).map((d) => text(d.name)).filter(Boolean);
  // The three roles apart, as on the drawing: what the engine judges, what code decides by rule, where a person rules.
  const lists: [string, string, string[]][] = [
    ["Judgment · questions the engine answers", "decision", ofKind("question")],
    ["Policy · tables", "decision", ofKind("table")],
    ["Policy · bars", "bar", (model.bars ?? []).map((b) => text(b.name)).filter(Boolean)],
    ["A person rules", "decision", ofKind("person")],
    ["Decisions with no logic yet", "decision", unset],
    ["Inputs", "input", (model.inputs ?? []).map((i) => text(i.name)).filter(Boolean)],
    ["Groups · one request each", "group", groups.map((g) => g.name)],
    ["Knowledge", "knowledge", (model.knowledge ?? []).map((k) => text(k.name)).filter(Boolean)],
  ];
  return (
    <>
      {lists
        .filter(([, , list]) => list.length)
        .map(([label, kind, list], n) => (
          <div key={label}>
            <div className={heading} style={n === 0 ? { marginTop: 0 } : undefined}>
              {label}
            </div>
            <div className="flex flex-wrap gap-1">
              {[...new Set(list)].map((name) => (
                <button key={name} className={chip(selection === `${kind}:${name}`)} onClick={() => onPick(`${kind}:${name}`)}>
                  {name}
                </button>
              ))}
            </div>
          </div>
        ))}
    </>
  );
}

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="py-0.5 text-[11px] leading-snug text-gray-300">
    <span className="text-gray-500">{label} </span>
    {children}
  </div>
);

const Para = ({ children }: { children: ReactNode }) => <p className="py-0.5 text-[11px] leading-snug text-gray-300">{children}</p>;

function Names({ kind, list, onPick }: { kind: string; list: string[]; onPick: (focus: string) => void }) {
  return (
    <span className="inline-flex flex-wrap gap-1 align-middle">
      {list.map((name) => (
        <button key={name} className="rounded border border-gray-700 px-1.5 text-[11px] text-gray-300 hover:bg-gray-800" onClick={() => onPick(`${kind}:${name}`)}>
          {name}
        </button>
      ))}
    </span>
  );
}

/** What the document says about one element, in the panel. Reading only: nothing here changes the file. */
function ElementDetails({ model, focus, onPick }: { model: DecisionModelDefinition; focus: string; onPick: (focus: string) => void }) {
  const at = focus.indexOf(":");
  const kind = focus.slice(0, at);
  const name = focus.slice(at + 1);
  const decisionNames = new Set(model.decisions.map((d) => d.name));
  const refKind = (n: string): string => (decisionNames.has(n) ? "decision" : "input");

  if (kind === "input") {
    const input = (model.inputs ?? []).find((i) => i.name === name);
    if (!input) return <Para>The document has no input of this name.</Para>;
    const readers = model.decisions.filter((d) => names(d.requires).includes(name)).map((d) => d.name);
    return (
      <>
        <Line label="input">{text(input.type) || "text"}</Line>
        {text(input.description) && <Para>{text(input.description)}</Para>}
        {readers.length > 0 && (
          <Line label="read by">
            <Names kind="decision" list={readers} onPick={onPick} />
          </Line>
        )}
      </>
    );
  }

  if (kind === "knowledge") {
    const k = (model.knowledge ?? []).find((x) => x.name === name);
    if (!k) return <Para>The document has no knowledge of this name.</Para>;
    const users = model.decisions.filter((d) => [...names(d.knowledge), ...names(d.authority)].includes(name)).map((d) => d.name);
    return (
      <>
        <Line label="knowledge">{text(k.kind) || "source"}</Line>
        {text(k.ref) && <Line label="ref">{text(k.ref)}</Line>}
        {text(k.description) && <Para>{text(k.description)}</Para>}
        {users.length > 0 && (
          <Line label="used by">
            <Names kind="decision" list={users} onPick={onPick} />
          </Line>
        )}
      </>
    );
  }

  if (kind === "bar") {
    const bar = (model.bars ?? []).find((b) => b.name === name);
    if (!bar) return <Para>The document has no bar of this name.</Para>;
    const tables = [...safely(() => barsRead(model), new Map<string, string[]>())].filter(([, list]) => list.includes(name)).map(([table]) => table);
    return (
      <>
        <Line label="policy · bar">{typeof bar.value === "number" ? String(bar.value) : "no value"}</Line>
        {typeof bar.calibrated_from === "number" && <Line label="calibrated from">{bar.calibrated_from} ruling(s)</Line>}
        {text(bar.description) && <Para>{text(bar.description)}</Para>}
        {tables.length > 0 && (
          <Line label="read by">
            <Names kind="decision" list={tables} onPick={onPick} />
          </Line>
        )}
      </>
    );
  }

  if (kind === "group") {
    const group = requestGroups(model).find((g) => g.name === name);
    const written = (model.groups ?? []).find((g) => g.name === name);
    if (!group) return <Para>The document has no group of this name.</Para>;
    return (
      <>
        <Line label="group">one request to the engine: its questions see the same snapshot, and each is answered without the others</Line>
        {text(written?.description) && <Para>{text(written?.description)}</Para>}
        <Line label="questions">
          <Names kind="decision" list={group.questions} onPick={onPick} />
        </Line>
      </>
    );
  }

  const rule = kind === "rule" ? /^(.+)\.([^.]+)$/.exec(name) : null;
  const decision = model.decisions.find((d) => d.name === (rule ? rule[1] : name));
  if (!decision) return <Para>The document has no decision of this name.</Para>;

  if (rule) {
    const logic = decision.logic?.kind === "table" ? decision.logic : null;
    if (rule[2] === "failure") {
      return (
        <>
          <Line label="failure route of">
            <Names kind="decision" list={[decision.name]} onPick={onPick} />
          </Line>
          <Line label="then">{text(logic?.failure?.then) || "nothing"}</Line>
          {text(logic?.failure?.description) && <Para>{text(logic?.failure?.description)}</Para>}
        </>
      );
    }
    const r = logic?.rules?.[Number(rule[2]) - 1];
    if (!r) return <Para>The table has no rule of this number.</Para>;
    return (
      <>
        <Line label={`rule ${rule[2]} of`}>
          <Names kind="decision" list={[decision.name]} onPick={onPick} />
        </Line>
        {text(r.when) && <Para>{text(r.when)}</Para>}
        {text(r.if) && <pre className="my-1 overflow-x-auto whitespace-pre-wrap rounded bg-gray-950 p-2 font-mono text-[11px] text-gray-300">{text(r.if)}</pre>}
        <Line label="then">{text(r.from) ? `the choice of ${text(r.from)}` : text(r.then) || "nothing"}</Line>
      </>
    );
  }

  return <DecisionDetails model={model} decision={decision} refKind={refKind} onPick={onPick} />;
}

function DecisionDetails({
  model,
  decision,
  refKind,
  onPick,
}: {
  model: DecisionModelDefinition;
  decision: DmdDecision;
  refKind: (name: string) => string;
  onPick: (focus: string) => void;
}) {
  const logic = decision.logic;
  const requires = names(decision.requires);
  const group = requestGroups(model).find((g) => g.questions.includes(decision.name));
  const outcomes = safely(() => outcomesOf(decision), []);
  const events = Object.entries(decision.events ?? {});
  return (
    <>
      {logic?.kind === "question" && (
        <>
          <Line label="judgment">a {text(logic.type) || "question"} question the engine answers</Line>
          {text(logic.instructions) && <Para>{text(logic.instructions)}</Para>}
          {logic.type === "noul" && logic.criteria && (
            <>
              <Line label="true">{text((logic.criteria as Record<string, unknown>).true)}</Line>
              <Line label="false">{text((logic.criteria as Record<string, unknown>).false)}</Line>
            </>
          )}
          {Object.entries(logic.options ?? {}).map(([option, criterion]) => (
            <Line key={option} label={option}>
              {text(criterion)}
            </Line>
          ))}
          {names(logic.levels).map((level, i) => (
            <Line key={i} label={String(i)}>
              {level}
            </Line>
          ))}
          {group && (
            <Line label="asked in">
              {group.declared ? <Names kind="group" list={[group.name]} onPick={onPick} /> : `a request of its own (${group.name})`}
            </Line>
          )}
        </>
      )}
      {logic?.kind === "table" && (
        <>
          <Line label="policy">a table, hit policy {text(logic.hit) || "not stated"}: code decides by rule, from what it requires</Line>
          {(logic.rules ?? []).map((r, i) => (
            <button
              key={i}
              className="block w-full rounded px-1 py-1 text-left text-[11px] leading-snug text-gray-300 hover:bg-gray-800"
              onClick={() => onPick(`rule:${decision.name}.${i + 1}`)}
            >
              <span className="text-gray-500">{i + 1} </span>
              {text(r.when) || text(r.if)}
              <span className="text-gray-400"> → {text(r.from) ? `from ${text(r.from)}` : text(r.then)}</span>
            </button>
          ))}
          {logic.failure && (
            <button
              className="block w-full rounded px-1 py-1 text-left text-[11px] italic leading-snug text-gray-300 hover:bg-gray-800"
              onClick={() => onPick(`rule:${decision.name}.failure`)}
            >
              <span className="not-italic text-gray-500">fails </span>
              no valid answer
              <span className="not-italic text-gray-400"> → {text(logic.failure.then)}</span>
            </button>
          )}
        </>
      )}
      {logic?.kind === "person" && (
        <>
          <Line label="a person rules">{text(logic.who) || "nobody named"}</Line>
          {text(logic.description) && <Para>{text(logic.description)}</Para>}
        </>
      )}
      {!logic?.kind && <Para>This decision has no logic yet.</Para>}
      {text(decision.description) && <Para>{text(decision.description)}</Para>}
      {outcomes.length > 0 && logic?.kind !== "question" && <Line label="outcomes">{outcomes.join(", ")}</Line>}
      {requires.length > 0 && (
        <Line label="requires">
          <span className="inline-flex flex-wrap gap-1 align-middle">
            {requires.map((r) => (
              <button key={r} className="rounded border border-gray-700 px-1.5 text-[11px] text-gray-300 hover:bg-gray-800" onClick={() => onPick(`${refKind(r)}:${r}`)}>
                {r}
              </button>
            ))}
          </span>
        </Line>
      )}
      {names(decision.knowledge).length > 0 && (
        <Line label="knowledge">
          <Names kind="knowledge" list={names(decision.knowledge)} onPick={onPick} />
        </Line>
      )}
      {names(decision.authority).length > 0 && (
        <Line label="authority">
          <Names kind="knowledge" list={names(decision.authority)} onPick={onPick} />
        </Line>
      )}
      {(events.length > 0 || text(decision.event)) && (
        <Line label="fires">
          {[...events.map(([outcome, event]) => `${event} on ${outcome}`), text(decision.event)].filter(Boolean).join(", ")}
          {text(decision.machine) ? ` of ${text(decision.machine)}` : ""}
        </Line>
      )}
      {text(decision.notes).trim() && (
        <>
          <div className={heading}>Notes</div>
          <Para>{text(decision.notes)}</Para>
        </>
      )}
    </>
  );
}

/** The notes the document carries: on the model, then on each element that has one. */
function NotesRead({ model, onPick }: { model: DecisionModelDefinition; onPick: (focus: string) => void }) {
  const noted: [string, string, string][] = [];
  for (const [kind, list] of [
    ["input", model.inputs ?? []],
    ["knowledge", model.knowledge ?? []],
    ["decision", model.decisions],
  ] as const) {
    for (const item of list as { name?: unknown; notes?: unknown }[]) {
      if (text(item.name) && text(item.notes).trim()) noted.push([kind, text(item.name), text(item.notes)]);
    }
  }
  const own = text(model.settings.notes).trim();
  return (
    <>
      {text(model.settings.description) && <Para>{text(model.settings.description)}</Para>}
      {own ? (
        <p className="whitespace-pre-wrap py-1 text-[11px] leading-snug text-gray-300">{own}</p>
      ) : (
        <p className="py-1 text-[11px] text-gray-600">No note on the model.</p>
      )}
      {noted.map(([kind, name, notes]) => (
        <div key={`${kind}:${name}`} className="mt-2">
          <button className={chip(false)} onClick={() => onPick(`${kind}:${name}`)}>
            {name}
          </button>
          <p className="whitespace-pre-wrap py-1 text-[11px] leading-snug text-gray-300">{notes}</p>
        </div>
      ))}
    </>
  );
}
