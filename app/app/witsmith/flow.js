/**
 * Draws a behaviour as a flowchart, from the words the server gives for it (GET /witsmith and POST /witsmith/check). The questions are
 * on the left, checked from the top; what is done runs to the right. A block with blocks inside is a frame around them.
 *
 * Long rows are wrapped, like lines of text, to the width given, so that a real plan reads down the page instead of off its edge.
 * Rules and frames can be folded away to a single box (click their heading). {@link viewer} adds zoom, dragging about, folding all
 * at once, and a window of its own (behaviours/flowchart.html, which follows this page or keeps to one behaviour).
 */
window.WitsmithFlow = (function () {
    "use strict";
    const NS = "http://www.w3.org/2000/svg", LINE = "#56657f", H = 40, GAP = 34, ROW = 30, PAD = 14, HEAD = 26, LINES = 22;
    const C = window.WitsmithBlocks ? window.WitsmithBlocks.COLOUR : {when: "#8a5a0c", fly: "#2461bd", look: "#0b766c", flow: "#ab4712", people: "#7a2ba8", team: "#4d6b1f"}, FONT = "600 13px Segoe UI, system-ui, sans-serif";
    const pen = document.createElement("canvas").getContext("2d");

    function el(to, tag, attrs, text) {
        const e = document.createElementNS(NS, tag);
        for (const k in attrs) e.setAttribute(k, attrs[k]);
        if (text !== undefined) e.textContent = text;
        if (to) to.appendChild(e);
        return e;
    }

    function wide(text) {
        pen.font = FONT;
        return Math.ceil(pen.measureText(text).width);
    }

    /** Every block id inside a list of blocks, at any depth. */
    function ids(list, out = []) {
        list.forEach(b => { out.push(b.id); (b.inside || []).forEach(p => ids(p.blocks, out)); });
        return out;
    }

    const count = list => ids(list).length;

    /**
     * Works out sizes: a list of blocks side by side, wrapped into lines no wider than room; frames as large as what is in them.
     * A folded frame is one box.
     */
    function size(list, room, folded) {
        const items = list.map(b => {
            const has = b.inside && b.inside.some(p => p.blocks.length);
            if (!has) return {b: b, w: wide(b.text) + 28, h: H};
            if (folded.has(b.id)) {
                const text = "▸ " + b.text + "  (" + count(b.inside.flatMap(p => p.blocks)) + " inside)";
                return {b: b, w: wide(text) + 28, h: H, folded: text, hidden: ids(b.inside.flatMap(p => p.blocks))};
            }
            const parts = b.inside.filter(p => p.blocks.length).map(p => ({label: p.label, row: size(p.blocks, room - 2 * PAD, folded)}));
            const h = HEAD + parts.reduce((s, p) => s + (p.label ? HEAD - 6 : 0) + p.row.h + PAD, 0) + 4;
            return {b: b, parts: parts, w: Math.max(wide("▾ " + b.text) + 28, ...parts.map(p => p.row.w + 2 * PAD)), h: h};
        });
        const lines = [];
        let line = null;
        items.forEach(i => {
            if (!line || room && line.items.length && line.w + GAP + i.w > room) lines.push(line = {items: [], w: -GAP, h: H});
            line.items.push(i);
            line.w += GAP + i.w;
            line.h = Math.max(line.h, i.h);
        });
        if (!lines.length) lines.push({items: [], w: 0, h: H});
        return {lines: lines, w: Math.max(...lines.map(l => l.w)), h: lines.reduce((s, l) => s + l.h, 0) + LINES * (lines.length - 1)};
    }

    function arrow(svg, x1, y1, x2, y2, label) {
        el(svg, "path", {d: "M" + x1 + " " + y1 + "L" + x2 + " " + y2, stroke: LINE, "stroke-width": 2, fill: "none", "marker-end": "url(#ws-tip)"});
        if (label) el(svg, "text", x1 === x2 ? {x: x1 + 8, y: (y1 + y2) / 2 + 1, class: "ws-f-label"} : {x: (x1 + x2) / 2 - 4, y: y1 - 7, "text-anchor": "middle", class: "ws-f-label"}, label);
    }

    function box(svg, x, y, w, text, colour, id, attrs) {
        const g = el(svg, "g", Object.assign(id ? {"data-block": id} : {}, attrs || {}));
        el(g, "rect", {x: x, y: y, width: w, height: H, rx: 7, fill: colour});
        el(g, "text", {x: x + w / 2, y: y + H / 2 + 5, "text-anchor": "middle", class: "ws-f-text"}, text);
        return g;
    }

    /** Lines run through the middle of each block's first line, so a row reads straight across; a wrapped row turns back like text. */
    function row(svg, r, x0, y) {
        r.lines.forEach((line, n) => {
            let x = x0;
            if (n) {
                // From the end of the line above, round and back to the start of this one
                const prev = r.lines[n - 1], ex = x0 + prev.w, mid = y - LINES / 2;
                el(svg, "path", {d: "M" + ex + " " + (y - LINES - prev.h + H / 2) + "h10V" + mid + "H" + (x0 - 12) + "V" + (y + H / 2) + "h9", stroke: LINE, "stroke-width": 2, fill: "none", "marker-end": "url(#ws-tip)"});
            }
            line.items.forEach((i, k) => {
                if (k) arrow(svg, x - GAP, y + H / 2, x - 3, y + H / 2);
                const colour = C[i.b.group] || C.flow;
                if (i.folded) box(svg, x, y, i.w, i.folded, colour, i.b.id, {"data-fold": i.b.id, "data-inside": i.hidden.join(" "), class: "ws-f-fold"});
                else if (!i.parts) box(svg, x, y, i.w, i.b.text, colour, i.b.id);
                else {
                    const g = el(svg, "g", {"data-block": i.b.id});
                    el(g, "rect", {x: x, y: y, width: i.w, height: i.h, rx: 8, fill: "#fff", stroke: colour, "stroke-width": 2});
                    const head = el(g, "g", {"data-fold": i.b.id, class: "ws-f-fold"});
                    el(head, "path", {d: "M" + x + " " + (y + HEAD) + "v-18a8 8 0 0 1 8 -8h" + (i.w - 16) + "a8 8 0 0 1 8 8v18z", fill: colour});
                    el(head, "text", {x: x + PAD, y: y + 18, class: "ws-f-text"}, "▾ " + i.b.text);
                    let at = y + HEAD + 10;
                    i.parts.forEach(p => {
                        if (p.label) { el(svg, "text", {x: x + PAD, y: at + 8, class: "ws-f-label"}, p.label); at += HEAD - 6; }
                        row(svg, p.row, x + PAD, at);
                        at += p.row.h + PAD;
                    });
                }
                x += i.w + GAP;
            });
            y += line.h + LINES;
        });
    }

    const question = when => { const s = when.replace(/^When /, ""); return s.charAt(0).toUpperCase() + s.slice(1) + "?"; };

    /**
     * Into this element, a drawing of a behaviour as the server words it. Options: wrap, the widest a row of blocks may be (none: one
     * line each); folded, a Set of rule and block ids drawn folded; title, false to leave out the name and the note under it.
     */
    function draw(to, behaviour, o) {
        o = o || {};
        const folded = o.folded || new Set(), title = o.title !== false;
        const left = Math.max(120, ...behaviour.rules.filter(r => r.when !== "Otherwise").map(r => wide("▾ " + question(r.when)) + 28));
        const room = o.wrap ? Math.max(260, o.wrap - 20 - left - 70 - 20) : 0;
        const rules = behaviour.rules.map((r, n) => {
            const ask = r.when !== "Otherwise", fold = folded.has(r.id) && r.blocks.length;
            const blocks = fold ? [{id: "fold:" + r.id, text: "▸ " + r.blocks.length + " block" + (r.blocks.length > 1 ? "s" : "") + " (" + count(r.blocks) + " in all): click to open", group: "flow", hidden: ids(r.blocks)}] : r.blocks;
            return {r: r, n: n, ask: ask, fold: fold, row: size(blocks, room, folded)};
        });
        const top = title ? 56 : 16, NOTE = "The questions are checked from the top all the time, so a higher one interrupts what is below it. Click a heading to fold it.";
        const w = Math.max(20 + left + 70 + Math.max(0, ...rules.map(r => r.row.w)) + 20, title ? wide(NOTE) + 30 : 0), h = top + rules.reduce((s, r) => s + r.row.h + ROW, 0) + (title ? 24 : 0);
        const svg = el(null, "svg", {viewBox: "0 0 " + w + " " + h, width: w, height: h, role: "img", "aria-label": "Flowchart of " + behaviour.name, xmlns: NS, style: "min-width:" + Math.round(w * 0.7) + "px"});
        const defs = el(svg, "defs", {});
        el(el(defs, "marker", {id: "ws-tip", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto"}), "path", {d: "M0 0L10 5L0 10z", fill: LINE});
        el(defs, "style", {}, ".ws-f-text{font:" + FONT + ";fill:#fff}.ws-f-label{font:12px Segoe UI,system-ui,sans-serif;fill:#26333f}.ws-f-title{font:600 16px Segoe UI,system-ui,sans-serif;fill:#17262f}.ws-f-fold{cursor:pointer}.ws-f-rule{font:600 11px Segoe UI,system-ui,sans-serif;fill:#56657f}");
        el(svg, "rect", {width: w, height: h, fill: "#fff"});
        if (title) el(svg, "text", {x: 20, y: 32, class: "ws-f-title"}, behaviour.name);
        let y = top;
        rules.forEach((r, n) => {
            const next = rules[n + 1], mid = 20 + left / 2;
            el(svg, "text", {x: 4, y: y + H / 2 + 4, class: "ws-f-rule"}, String(n + 1));
            const words = (r.r.blocks.length ? (r.fold ? "▸ " : "▾ ") : "") + (r.ask ? question(r.r.when) : "Otherwise");
            box(svg, 20, y, left, words, C.when, r.r.id, r.r.blocks.length ? {"data-fold": r.r.id, class: "ws-f-fold"} : {});
            arrow(svg, 20 + left, y + H / 2, 20 + left + 67, y + H / 2, r.ask ? "yes" : "");
            if (r.fold) {
                const b = r.row.lines[0].items[0].b;
                box(svg, 20 + left + 70, y, r.row.w, b.text, "#8d99a6", null, {"data-fold": r.r.id, "data-inside": b.hidden.join(" "), class: "ws-f-fold"});
            } else row(svg, r.row, 20 + left + 70, y);
            if (next) arrow(svg, mid, y + H, mid, y + r.row.h + ROW - 3, "no");
            y += r.row.h + ROW;
        });
        if (title) el(svg, "text", {x: 20, y: h - 14, class: "ws-f-label"}, NOTE);
        to.textContent = "";
        to.appendChild(svg);
        return svg;
    }

    /** The drawn element for a block: itself, or the folded box it is hidden in. */
    function mark(to, cls, rule, block) {
        const want = block || rule;
        to.querySelectorAll("[data-block], [data-inside]").forEach(g => {
            g.classList.toggle(cls, !!want && (g.dataset.block === want || (g.dataset.inside || "").split(" ").includes(want)));
        });
    }

    /** Marks the rule and block a drone is on; null for none. */
    function live(to, rule, block) {
        mark(to, "ws-f-live", rule, block);
    }

    /** The same for the try in the corner, drawn in another way, so the two are never confused. */
    function tried(to, rule, block) {
        mark(to, "ws-f-try", rule, block);
    }

    /**
     * A flowchart with room to read it: a bar with zoom (also Ctrl and the wheel), fit to the width, fold all or none, and a window of
     * its own; drag to move about. o.window(): opens the window of its own; leave it out for no such button.
     */
    function viewer(to, o) {
        o = o || {};
        to.classList.add("ws-fv");
        to.innerHTML = '<div class="ws-fv-bar" role="toolbar" aria-label="Flowchart view">' +
            '<button type="button" data-z="-1" aria-label="Zoom out" title="Zoom out (Ctrl and the wheel)">−</button>' +
            '<span class="ws-fv-zoom" aria-live="polite">100 %</span>' +
            '<button type="button" data-z="1" aria-label="Zoom in" title="Zoom in (Ctrl and the wheel)">+</button>' +
            '<button type="button" data-fit>Fit width</button><button type="button" data-one>100 %</button>' +
            '<span class="ws-fv-gap"></span>' +
            '<label title="Long rows of blocks go on to the next line"><input type="checkbox" data-wrap checked> Wrap rows</label>' +
            '<button type="button" data-fold-all>Fold all rules</button><button type="button" data-open-all>Open all</button>' +
            (o.window ? '<button type="button" data-window title="Open the flowchart in a window of its own, to put on another screen">Own window ↗</button>' : "") +
            '</div><div class="ws-fv-stage" tabindex="0" aria-label="Flowchart: drag to move about"></div>';
        const bar = to.firstElementChild, stage = to.lastElementChild, q = s => bar.querySelector(s);
        const folds = {};             // by behaviour id
        let b = null, svg = null, zoom = 1, fit = true, liveAt = [null, null], triedAt = [null, null], width = 0;

        const set = () => folds[b.id] || (folds[b.id] = new Set());

        function draw(keep) {
            if (!b) return;
            const x = stage.scrollLeft, y = stage.scrollTop;
            width = stage.clientWidth || 900;
            svg = WitsmithFlow.draw(stage, b, {wrap: q("[data-wrap]").checked ? Math.max(700, width / (fit ? 1 : zoom)) : 0, folded: set()});
            svg.style.minWidth = "0";
            size();
            live(stage, ...liveAt);
            tried(stage, ...triedAt);
            if (keep) { stage.scrollLeft = x; stage.scrollTop = y; }
        }

        function size() {
            const w = Number(svg.viewBox.baseVal.width), h = Number(svg.viewBox.baseVal.height);
            if (fit) zoom = Math.max(0.3, Math.min(1.5, (stage.clientWidth - 8) / w));
            svg.setAttribute("width", Math.round(w * zoom));
            svg.setAttribute("height", Math.round(h * zoom));
            q(".ws-fv-zoom").textContent = Math.round(zoom * 100) + " %";
            q("[data-fit]").setAttribute("aria-pressed", fit);
        }

        function zoomBy(k, cx, cy) {
            if (!svg) return;
            const r = stage.getBoundingClientRect(), px = (cx === undefined ? r.width / 2 : cx - r.left), py = (cy === undefined ? r.height / 2 : cy - r.top);
            const ax = (stage.scrollLeft + px) / zoom, ay = (stage.scrollTop + py) / zoom;
            fit = false;
            zoom = Math.max(0.25, Math.min(3, zoom * k));
            size();
            stage.scrollLeft = ax * zoom - px;
            stage.scrollTop = ay * zoom - py;
        }

        bar.addEventListener("click", e => {
            const t = e.target.closest("button");
            if (!t) return;
            if (t.dataset.z) zoomBy(t.dataset.z > 0 ? 1.25 : 0.8);
            else if (t.hasAttribute("data-fit")) { fit = true; draw(); }
            else if (t.hasAttribute("data-one")) { fit = false; zoom = 1; draw(true); }
            else if (t.hasAttribute("data-fold-all")) { b.rules.forEach(r => { if (r.blocks.length) set().add(r.id); }); draw(); }
            else if (t.hasAttribute("data-open-all")) { set().clear(); draw(); }
            else if (t.hasAttribute("data-window")) o.window();
        });
        q("[data-wrap]").addEventListener("change", () => draw());
        stage.addEventListener("wheel", e => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX, e.clientY);
        }, {passive: false});
        stage.addEventListener("keydown", e => {
            if (e.key === "+" || e.key === "=") zoomBy(1.25);
            else if (e.key === "-") zoomBy(0.8);
        });
        // Drag to move about; a click that didn't move folds or opens what was clicked
        let drag = null;
        stage.addEventListener("pointerdown", e => {
            if (e.button !== 0) return;
            drag = {x: e.clientX, y: e.clientY, l: stage.scrollLeft, t: stage.scrollTop, moved: false};
        });
        stage.addEventListener("pointermove", e => {
            if (!drag) return;
            const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
            if (!drag.moved && Math.hypot(dx, dy) < 5) return;
            if (!drag.moved) { drag.moved = true; stage.setPointerCapture(e.pointerId); stage.classList.add("ws-fv-drag"); }
            stage.scrollLeft = drag.l - dx;
            stage.scrollTop = drag.t - dy;
        });
        const end = e => {
            if (!drag) return;
            const was = drag;
            drag = null;
            stage.classList.remove("ws-fv-drag");
            if (was.moved || e.type !== "pointerup") return;
            const f = e.target.closest && e.target.closest("[data-fold]");
            if (!f || !b) return;
            const id = f.dataset.fold, s = set();
            if (s.has(id)) s.delete(id); else s.add(id);
            draw(true);
        };
        stage.addEventListener("pointerup", end);
        stage.addEventListener("pointercancel", end);
        new ResizeObserver(() => { if (b && Math.abs(stage.clientWidth - width) > 30) draw(true); else if (b && fit) size(); }).observe(stage);

        return {
            /** Draws this behaviour (the server's words for it); null for nothing, with a reason. */
            show(behaviour, why) {
                const again = b && behaviour && b.id === behaviour.id;
                b = behaviour;
                bar.hidden = !b;
                if (!b) { svg = null; stage.textContent = ""; if (why) { const p = document.createElement("p"); p.textContent = why; stage.appendChild(p); } return null; }
                draw(again);
                return svg;
            },
            live(rule, block) { liveAt = [rule, block]; live(stage, rule, block); },
            tried(rule, block) { triedAt = [rule, block]; tried(stage, rule, block); },
            /** The drawing as it is, without zoom: for saving. */
            picture() {
                if (!b) return null;
                const s = WitsmithFlow.draw(document.createElement("div"), b, {wrap: q("[data-wrap]").checked ? Math.max(700, width) : 0, folded: set()});
                s.removeAttribute("style");
                return s;
            },
            stage: stage
        };
    }

    return {draw, live, tried, viewer};
})();
