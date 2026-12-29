/**
 * Draws a behaviour as a flowchart, from the words the server gives for it (GET /witsmith and POST /witsmith/check). The questions are
 * on the left, checked from the top; what is done runs to the right. A block with blocks inside is a frame around them.
 */
window.WitsmithFlow = (function () {
    "use strict";
    const NS = "http://www.w3.org/2000/svg", LINE = "#56657f", H = 40, GAP = 34, ROW = 30, PAD = 14, HEAD = 26;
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

    /** Works out sizes: a list of blocks side by side, frames as large as what is in them. */
    function size(list) {
        const items = list.map(b => {
            if (!b.inside || !b.inside.length) return {b: b, w: wide(b.text) + 28, h: H};
            const parts = b.inside.filter(p => p.blocks.length).map(p => ({label: p.label, row: size(p.blocks)}));
            const h = HEAD + parts.reduce((s, p) => s + (p.label ? HEAD - 6 : 0) + p.row.h + PAD, 0) + 4;
            return {b: b, parts: parts, w: Math.max(wide(b.text) + 28, ...parts.map(p => p.row.w + 2 * PAD)), h: h};
        });
        return {items: items, w: items.reduce((s, i) => s + i.w, 0) + GAP * Math.max(0, items.length - 1), h: Math.max(H, ...items.map(i => i.h))};
    }

    function arrow(svg, x1, y1, x2, y2, label) {
        el(svg, "path", {d: "M" + x1 + " " + y1 + "L" + x2 + " " + y2, stroke: LINE, "stroke-width": 2, fill: "none", "marker-end": "url(#ws-tip)"});
        if (label) el(svg, "text", x1 === x2 ? {x: x1 + 8, y: (y1 + y2) / 2 + 1, class: "ws-f-label"} : {x: (x1 + x2) / 2 - 4, y: y1 - 7, "text-anchor": "middle", class: "ws-f-label"}, label);
    }

    function box(svg, x, y, w, text, colour, id) {
        const g = el(svg, "g", id ? {"data-block": id} : {});
        el(g, "rect", {x: x, y: y, width: w, height: H, rx: 7, fill: colour});
        el(g, "text", {x: x + w / 2, y: y + H / 2 + 5, "text-anchor": "middle", class: "ws-f-text"}, text);
    }

    /** Lines run through the middle of each block's first line, so a row reads straight across. */
    function row(svg, r, x, y) {
        r.items.forEach((i, n) => {
            if (n) arrow(svg, x - GAP, y + H / 2, x - 3, y + H / 2);
            const colour = C[i.b.group] || C.flow;
            if (!i.parts) box(svg, x, y, i.w, i.b.text, colour, i.b.id);
            else {
                const g = el(svg, "g", {"data-block": i.b.id});
                el(g, "rect", {x: x, y: y, width: i.w, height: i.h, rx: 8, fill: "#fff", stroke: colour, "stroke-width": 2});
                el(g, "path", {d: "M" + x + " " + (y + HEAD) + "v-18a8 8 0 0 1 8 -8h" + (i.w - 16) + "a8 8 0 0 1 8 8v18z", fill: colour});
                el(g, "text", {x: x + PAD, y: y + 18, class: "ws-f-text"}, i.b.text);
                let at = y + HEAD + 10;
                i.parts.forEach(p => {
                    if (p.label) { el(svg, "text", {x: x + PAD, y: at + 8, class: "ws-f-label"}, p.label); at += HEAD - 6; }
                    row(svg, p.row, x + PAD, at);
                    at += p.row.h + PAD;
                });
            }
            x += i.w + GAP;
        });
    }

    const question = when => { const s = when.replace(/^When /, ""); return s.charAt(0).toUpperCase() + s.slice(1) + "?"; };

    /** Into this element, a drawing of a behaviour as the server words it. */
    function draw(to, behaviour) {
        const rules = behaviour.rules.map(r => ({r: r, ask: r.when !== "Otherwise", row: size(r.blocks)}));
        const left = Math.max(120, ...rules.filter(r => r.ask).map(r => wide(question(r.r.when)) + 28));
        const w = 20 + left + 70 + Math.max(0, ...rules.map(r => r.row.w)) + 20, h = 56 + rules.reduce((s, r) => s + r.row.h + ROW, 0) + 24;
        const svg = el(null, "svg", {viewBox: "0 0 " + w + " " + h, width: w, height: h, role: "img", "aria-label": "Flowchart of " + behaviour.name, xmlns: NS, style: "min-width:" + Math.round(w * 0.7) + "px"});
        const defs = el(svg, "defs", {});
        el(el(defs, "marker", {id: "ws-tip", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto"}), "path", {d: "M0 0L10 5L0 10z", fill: LINE});
        el(defs, "style", {}, ".ws-f-text{font:" + FONT + ";fill:#fff}.ws-f-label{font:12px Segoe UI,system-ui,sans-serif;fill:#26333f}.ws-f-title{font:600 16px Segoe UI,system-ui,sans-serif;fill:#17262f}");
        el(svg, "rect", {width: w, height: h, fill: "#fff"});
        el(svg, "text", {x: 20, y: 32, class: "ws-f-title"}, behaviour.name);
        let y = 56;
        rules.forEach((r, n) => {
            const next = rules[n + 1], mid = 20 + left / 2;
            if (r.ask) box(svg, 20, y, left, question(r.r.when), C.when, r.r.id);
            else box(svg, 20, y, left, "Otherwise", C.when, r.r.id);
            arrow(svg, 20 + left, y + H / 2, 20 + left + 67, y + H / 2, r.ask ? "yes" : "");
            row(svg, r.row, 20 + left + 70, y);
            if (next) arrow(svg, mid, y + H, mid, y + r.row.h + ROW - 3, "no");
            y += r.row.h + ROW;
        });
        el(svg, "text", {x: 20, y: h - 14, class: "ws-f-label"}, "The questions are checked from the top all the time, so a higher one interrupts what is below it.");
        to.textContent = "";
        to.appendChild(svg);
        return svg;
    }

    /** Marks the rule and block a drone is on; null for none. */
    function live(to, rule, block) {
        to.querySelectorAll("[data-block]").forEach(g => g.classList.toggle("ws-f-live", g.dataset.block === block || !block && g.dataset.block === rule));
    }

    /** The same for the try in the corner, drawn in another way, so the two are never confused. */
    function tried(to, rule, block) {
        to.querySelectorAll("[data-block]").forEach(g => g.classList.toggle("ws-f-try", !!(rule || block) && (g.dataset.block === block || !block && g.dataset.block === rule)));
    }

    return {draw, live, tried};
})();
