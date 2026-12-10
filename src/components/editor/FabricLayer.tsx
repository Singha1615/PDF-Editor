"use client";
import { useEffect, useRef } from "react";
import { ActiveSelection, Canvas, Ellipse, FabricObject, IText, Path, Rect, type TPointerEventInfo, type TMat2D } from "fabric";
import type { ObjectType, DocPage, EditObject, Rotation, TextObject, Tool } from "@/types/editor";
import { t as tr } from "@/lib/i18n";
import { useEditor } from "@/stores/editor";
import { pageToViewMatrix, uprightObjectRotation, viewSize } from "@/lib/pdf/coordinates";
import { applyFabricDefaults, createFabricObject, getMeta, objectIdOf, patchFromFabric, syncFabricObject } from "@/lib/canvas/fabricObjects";
import { makeObject, findObject } from "@/lib/pdf/model";
import { normalizeInk, simplifyPoints } from "@/lib/canvas/geometry";
import { fontInfo } from "@/lib/pdf/fonts";

const DRAG_TOOLS: Tool[] = ["rect", "ellipse", "line", "arrow", "highlight", "redact", "formText", "formCheckbox"];

interface Props {
  page: DocPage;
  scale: number;
  rotation: Rotation;
  /** Called when the user clicks the page with a tool the Fabric layer does not handle (editText). */
  onPageClick?: (pt: { x: number; y: number }) => void;
}

export function FabricLayer({ page, scale, rotation, onPageClick }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<Canvas | null>(null);
  const objectsRef = useRef(new Map<string, FabricObject>());
  const reconcilingRef = useRef(false);
  const onPageClickRef = useRef(onPageClick);
  useEffect(() => {
    onPageClickRef.current = onPageClick;
  }, [onPageClick]);

  const objects = useEditor((s) => s.history.present.objects[page.id]);
  const tool = useEditor((s) => s.tool);
  const readOnly = useEditor((s) => !!s.readOnlyReason);
  const selectionPageId = useEditor((s) => s.selectionPageId);
  const selectedIds = useEditor((s) => s.selectedObjectIds);

  /* ---------- create / dispose the canvas ---------- */
  useEffect(() => {
    applyFabricDefaults();
    const host = hostRef.current!;
    const el = document.createElement("canvas");
    host.appendChild(el);
    const size = viewSize(page, scale, rotation);
    const canvas = new Canvas(el, {
      width: size.width,
      height: size.height,
      preserveObjectStacking: true,
      uniformScaling: true,
      enableRetinaScaling: true,
      selectionColor: "rgba(36,89,214,0.08)",
      selectionBorderColor: "#2459d6",
      stopContextMenu: false,
      targetFindTolerance: 4,
    });
    canvas.setViewportTransform(pageToViewMatrix(page, scale, rotation) as TMat2D);
    canvasRef.current = canvas;
    const map = objectsRef.current;
    return () => {
      canvasRef.current = null;
      map.clear();
      void canvas.dispose();
      host.innerHTML = "";
    };
    // The canvas is created once per mounted page; size changes are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  /* ---------- zoom / rotation ---------- */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const size = viewSize(page, scale, rotation);
    canvas.setDimensions(size);
    canvas.setViewportTransform(pageToViewMatrix(page, scale, rotation) as TMat2D);
    canvas.getObjects().forEach((o) => o.setCoords());
    canvas.requestRenderAll();
  }, [page, scale, rotation]);

  /* ---------- reconcile model -> fabric ---------- */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    const list = objects ?? [];
    const map = objectsRef.current;

    (async () => {
      reconcilingRef.current = true;
      // Objects inside a multi-selection have group-relative coordinates; release first.
      const active = canvas.getActiveObject();
      const restoreIds = active instanceof ActiveSelection ? active.getObjects().map((o) => objectIdOf(o)).filter(Boolean) : null;
      if (restoreIds) canvas.discardActiveObject();

      const wanted = new Set(list.map((o) => o.id));
      for (const [id, fo] of map) {
        if (!wanted.has(id)) {
          if ((fo as IText).isEditing) (fo as IText).exitEditing();
          canvas.remove(fo);
          map.delete(id);
        }
      }
      for (const o of list) {
        const existing = map.get(o.id);
        if (existing && syncFabricObject(existing, o)) continue;
        const created = await createFabricObject(o);
        if (cancelled) return;
        if (existing) {
          canvas.remove(existing);
          map.delete(o.id);
        }
        if (created) {
          canvas.add(created);
          map.set(o.id, created);
        }
      }
      // z-order
      list.forEach((o, i) => {
        const fo = map.get(o.id);
        if (fo && canvas.getObjects().indexOf(fo) !== i) canvas.moveObjectTo(fo, i);
      });
      applyInteractivity(canvas, map, useEditor.getState().tool, !!useEditor.getState().readOnlyReason);
      if (restoreIds?.length) selectIds(canvas, map, restoreIds as string[]);
      canvas.requestRenderAll();
      reconcilingRef.current = false;
    })();
    return () => {
      cancelled = true;
    };
  }, [objects]);

  /* ---------- selection store -> canvas ---------- */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const map = objectsRef.current;
    const current = canvas.getActiveObjects().map((o) => objectIdOf(o));
    if (selectionPageId !== page.id) {
      if (current.length && !canvas.getActiveObjects().some((o) => (o as IText).isEditing)) {
        canvas.discardActiveObject();
        canvas.requestRenderAll();
      }
      return;
    }
    const same = current.length === selectedIds.length && selectedIds.every((id) => current.includes(id));
    if (!same) {
      selectIds(canvas, map, selectedIds);
      canvas.requestRenderAll();
    }
  }, [selectionPageId, selectedIds, page.id]);

  /* ---------- tools ---------- */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    applyInteractivity(canvas, objectsRef.current, tool, readOnly);
    canvas.isDrawingMode = false;
    if (tool === "ink" && !readOnly) {
      canvas.isDrawingMode = true;
      import("fabric").then(({ PencilBrush }) => {
        const st = useEditor.getState().toolStyle;
        const brush = new PencilBrush(canvas);
        brush.color = st.color;
        brush.width = st.strokeWidth;
        canvas.freeDrawingBrush = brush;
      });
    }
    canvas.defaultCursor = tool === "select" ? "default" : tool === "text" || tool === "editText" ? "text" : "crosshair";
    canvas.requestRenderAll();
  }, [tool, readOnly]);

  /* ---------- events ---------- */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const map = objectsRef.current;
    let drag: { start: { x: number; y: number }; preview: FabricObject | null; tool: Tool } | null = null;
    let guides: { x?: number; y?: number } = {};

    const store = () => useEditor.getState();

    const syncSelection = () => {
      if (reconcilingRef.current) return;
      const ids = canvas
        .getActiveObjects()
        .map((o) => objectIdOf(o))
        .filter((x): x is string => !!x);
      store().setSelection(ids.length ? page.id : null, ids);
    };

    const onModified = (e: { target?: FabricObject }) => {
      const target = e.target;
      if (!target) return;
      const model = store().history.present;
      const targets = target instanceof ActiveSelection ? target.getObjects() : [target];
      const patches: { id: string; patch: Partial<EditObject> }[] = [];
      for (const fo of targets) {
        const id = objectIdOf(fo);
        if (!id) continue;
        const prev = findObject(model, id);
        if (!prev) continue;
        patches.push({ id, patch: patchFromFabric(fo, prev) });
      }
      guides = {};
      if (!patches.length) return;
      store().updateObjects(patches, tr("hist.transform"));
    };

    const snap = (e: { target?: FabricObject }) => {
      const t = e.target;
      if (!t) return;
      const threshold = 6 / scale;
      const c = t.getCenterPoint();
      const candidatesX = [page.width / 2];
      const candidatesY = [page.height / 2];
      for (const [, fo] of map) {
        if (fo === t || (t instanceof ActiveSelection && t.getObjects().includes(fo))) continue;
        const oc = fo.getCenterPoint();
        candidatesX.push(oc.x);
        candidatesY.push(oc.y);
      }
      guides = {};
      let dx = 0;
      let dy = 0;
      for (const x of candidatesX) if (Math.abs(c.x - x) < threshold) { dx = x - c.x; guides.x = x; break; }
      for (const y of candidatesY) if (Math.abs(c.y - y) < threshold) { dy = y - c.y; guides.y = y; break; }
      if (dx || dy) {
        t.set({ left: (t.left ?? 0) + dx, top: (t.top ?? 0) + dy });
        t.setCoords();
      }
    };

    const drawGuides = () => {
      if (guides.x === undefined && guides.y === undefined) return;
      const ctx = canvas.getTopContext();
      const v = canvas.viewportTransform;
      ctx.save();
      ctx.setTransform(v[0], v[1], v[2], v[3], v[4], v[5]);
      ctx.strokeStyle = "#e0368a";
      ctx.lineWidth = 1 / scale;
      ctx.setLineDash([4 / scale, 3 / scale]);
      ctx.beginPath();
      if (guides.x !== undefined) {
        ctx.moveTo(guides.x, 0);
        ctx.lineTo(guides.x, page.height);
      }
      if (guides.y !== undefined) {
        ctx.moveTo(0, guides.y);
        ctx.lineTo(page.width, guides.y);
      }
      ctx.stroke();
      ctx.restore();
    };

    const upright = uprightObjectRotation(rotation);

    const onDown = (opt: TPointerEventInfo) => {
      const s = store();
      if (s.readOnlyReason) return;
      const t = s.tool;
      const p = opt.scenePoint;
      if (p.x < 0 || p.y < 0 || p.x > page.width || p.y > page.height) return;
      if (t === "text") {
        if (opt.target && opt.target instanceof IText) return;
        startNewText(p);
        return;
      }
      if (t === "comment") {
        const obj = makeObject("comment", page.id, { x: p.x, y: p.y, width: 20, height: 20, rotation: upright });
        s.addObjects([obj], tr("hist.addComment"));
        s.setTool("select");
        return;
      }
      if (t === "editText") {
        onPageClickRef.current?.({ x: p.x, y: p.y });
        return;
      }
      if (DRAG_TOOLS.includes(t)) {
        drag = { start: { x: p.x, y: p.y }, preview: null, tool: t };
      }
    };

    const onMove = (opt: TPointerEventInfo) => {
      if (!drag) return;
      const p = opt.scenePoint;
      const a = drag.start;
      const st = store().toolStyle;
      if (drag.preview) canvas.remove(drag.preview);
      let preview: FabricObject;
      if (drag.tool === "line" || drag.tool === "arrow") {
        preview = new Path(`M ${a.x} ${a.y} L ${p.x} ${p.y}`, { stroke: st.color, strokeWidth: st.strokeWidth, fill: "", selectable: false, evented: false });
      } else if (drag.tool === "ellipse") {
        preview = new Ellipse({
          left: (a.x + p.x) / 2,
          top: (a.y + p.y) / 2,
          originX: "center",
          originY: "center",
          rx: Math.abs(p.x - a.x) / 2,
          ry: Math.abs(p.y - a.y) / 2,
          stroke: st.color,
          strokeWidth: st.strokeWidth,
          fill: "",
          selectable: false,
          evented: false,
        });
      } else {
        const fill = drag.tool === "highlight" ? "rgba(255,235,59,0.45)" : drag.tool === "redact" ? "rgba(0,0,0,0.7)" : "rgba(36,89,214,0.06)";
        preview = new Rect({
          left: Math.min(a.x, p.x),
          top: Math.min(a.y, p.y),
          originX: "left",
          originY: "top",
          width: Math.abs(p.x - a.x),
          height: Math.abs(p.y - a.y),
          fill,
          stroke: drag.tool === "rect" ? st.color : "#2459d6",
          strokeWidth: drag.tool === "rect" ? st.strokeWidth : 1,
          strokeDashArray: drag.tool === "rect" ? undefined : [4, 3],
          selectable: false,
          evented: false,
        });
      }
      drag.preview = preview;
      canvas.add(preview);
      canvas.requestRenderAll();
    };

    const onUp = (opt: TPointerEventInfo) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (d.preview) canvas.remove(d.preview);
      const p = opt.scenePoint;
      const a = d.start;
      const s = store();
      const st = s.toolStyle;
      const dragged = Math.hypot(p.x - a.x, p.y - a.y) > 3 / scale;
      let obj: EditObject;
      if (d.tool === "line" || d.tool === "arrow") {
        let end = p;
        if (!dragged) {
          // Click: horizontal (as displayed) segment of 120pt.
          const rad = (upright * Math.PI) / 180;
          end = { x: a.x + 120 * Math.cos(rad), y: a.y + 120 * Math.sin(rad) } as typeof p;
        }
        const len = Math.hypot(end.x - a.x, end.y - a.y);
        const angle = (Math.atan2(end.y - a.y, end.x - a.x) * 180) / Math.PI;
        obj = makeObject(d.tool, page.id, { x: (a.x + end.x) / 2, y: (a.y + end.y) / 2, width: len, height: st.strokeWidth, rotation: (angle + 360) % 360 }, {
          stroke: st.color,
          strokeWidth: st.strokeWidth,
        } as Partial<EditObject>);
      } else {
        const defaults: Record<string, [number, number]> = {
          rect: [120, 80],
          ellipse: [120, 80],
          highlight: [160, 18],
          redact: [160, 20],
          formText: [160, 22],
          formCheckbox: [14, 14],
        };
        const swap = rotation % 180 !== 0;
        let [w, h] = defaults[d.tool];
        if (swap) [w, h] = [h, w];
        const box = dragged
          ? { x: (a.x + p.x) / 2, y: (a.y + p.y) / 2, width: Math.abs(p.x - a.x), height: Math.abs(p.y - a.y) }
          : { x: a.x, y: a.y, width: w, height: h };
        const extra: Partial<EditObject> = {};
        if (d.tool === "rect" || d.tool === "ellipse") Object.assign(extra, { stroke: st.color, strokeWidth: st.strokeWidth });
        if (d.tool === "formText" || d.tool === "formCheckbox") {
          const n = Object.values(s.history.present.objects).flat().filter((o) => o.type === d.tool).length + 1;
          Object.assign(extra, { name: d.tool === "formText" ? `text_${n}` : `checkbox_${n}` });
        }
        obj = makeObject(d.tool as ObjectType, page.id, { ...box, rotation: 0 }, extra);
      }
      s.addObjects([obj], tr("hist.add", { what: tr(`obj.${d.tool as ObjectType}`) }));
      s.setTool("select");
    };

    const startNewText = (p: { x: number; y: number }) => {
      const st = store().toolStyle;
      const t = new IText("", {
        left: p.x,
        top: p.y,
        originX: "left",
        originY: "top",
        angle: upright,
        fontFamily: fontInfo(st.fontFamily).css,
        fontSize: st.fontSize,
        fill: "#111111",
        objectCaching: false,
        cursorColor: "#111111",
      });
      canvas.add(t);
      canvas.setActiveObject(t);
      t.enterEditing();
      t.hiddenTextarea?.focus();
      const finish = () => {
        t.off("editing:exited", finish);
        const text = t.text ?? "";
        const c = t.getCenterPoint();
        const w = t.width ?? 0;
        const h = t.height ?? 0;
        canvas.remove(t);
        const s = store();
        if (text.trim()) {
          const obj = makeObject("text", page.id, { x: c.x, y: c.y, width: w, height: h, rotation: upright }, {
            text,
            fontFamily: st.fontFamily,
            fontSize: st.fontSize,
          } as Partial<TextObject>);
          s.addObjects([obj], tr("hist.addText"));
        }
        s.setTool("select");
      };
      t.on("editing:exited", finish);
    };

    const onTextExited = (e: { target: FabricObject }) => {
      const fo = e.target as IText;
      const id = objectIdOf(fo);
      if (!id) return;
      const prev = findObject(store().history.present, id);
      if (!prev || prev.type !== "text") return;
      const text = fo.text ?? "";
      if (!text.trim()) {
        store().deleteObjects([id]);
        return;
      }
      if (text !== prev.text) store().updateObjects([{ id, patch: { text, width: fo.width ?? prev.width, height: fo.height ?? prev.height } }], tr("hist.editText"));
    };

    const onPathCreated = (e: { path: FabricObject }) => {
      const path = e.path as Path;
      canvas.remove(path);
      const pts: { x: number; y: number }[] = [];
      for (const cmd of path.path) {
        const c = cmd as unknown as (string | number)[];
        for (let i = 1; i + 1 < c.length; i += 2) pts.push({ x: c[i] as number, y: c[i + 1] as number });
      }
      if (pts.length < 2) return;
      const st = store().toolStyle;
      const simple = simplifyPoints(pts, 0.4);
      const n = normalizeInk(simple, st.strokeWidth);
      const obj = makeObject("ink", page.id, { x: n.x, y: n.y, width: n.width, height: n.height }, {
        points: n.points,
        stroke: st.color,
        strokeWidth: st.strokeWidth,
      } as Partial<EditObject>);
      store().addObjects([obj], "Draw", false);
    };

    canvas.on("object:modified", onModified);
    canvas.on("object:moving", snap);
    canvas.on("after:render", drawGuides);
    canvas.on("selection:created", syncSelection);
    canvas.on("selection:updated", syncSelection);
    canvas.on("selection:cleared", syncSelection);
    canvas.on("mouse:down", onDown);
    canvas.on("mouse:move", onMove);
    canvas.on("mouse:up", onUp);
    canvas.on("text:editing:exited", onTextExited as never);
    canvas.on("path:created", onPathCreated as never);
    return () => {
      canvas.off("object:modified", onModified);
      canvas.off("object:moving", snap);
      canvas.off("after:render", drawGuides);
      canvas.off("selection:created", syncSelection);
      canvas.off("selection:updated", syncSelection);
      canvas.off("selection:cleared", syncSelection);
      canvas.off("mouse:down", onDown);
      canvas.off("mouse:move", onMove);
      canvas.off("mouse:up", onUp);
      canvas.off("text:editing:exited", onTextExited as never);
      canvas.off("path:created", onPathCreated as never);
    };
  }, [page, scale, rotation]);

  const passThrough = tool === "textSelect";
  return (
    <div
      ref={hostRef}
      className="absolute inset-0"
      style={{ zIndex: 3, pointerEvents: passThrough ? "none" : "auto" }}
      data-page-layer={page.id}
    />
  );
}

function applyInteractivity(canvas: Canvas, map: Map<string, FabricObject>, tool: Tool, readOnly: boolean) {
  const selecting = tool === "select" && !readOnly;
  canvas.selection = selecting;
  canvas.skipTargetFind = !selecting && tool !== "text";
  for (const fo of map.values()) {
    const isText = fo instanceof IText;
    fo.selectable = selecting || (tool === "text" && isText);
    fo.evented = selecting || (tool === "text" && isText);
    fo.hoverCursor = selecting ? "move" : null;
  }
  if (!selecting && tool !== "text") canvas.discardActiveObject();
}

function selectIds(canvas: Canvas, map: Map<string, FabricObject>, ids: string[]) {
  const objs = ids.map((id) => map.get(id)).filter((o): o is FabricObject => !!o && o.selectable !== false);
  canvas.discardActiveObject();
  if (objs.length === 1) canvas.setActiveObject(objs[0]);
  else if (objs.length > 1) canvas.setActiveObject(new ActiveSelection(objs, { canvas }));
}

export { getMeta };
