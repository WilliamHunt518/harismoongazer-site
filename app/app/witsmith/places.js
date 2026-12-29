/** The plan's places on a plain map of the mission: north is up, distances in metres from the base. docs/witsmith.md */
window.WitsmithPlaces = (function () {
    "use strict";
    const NS = "http://www.w3.org/2000/svg", W = 640, H = 480;
    let map, list, on, view = null, mission = null, places = {}, drag = null;

    function el(to, tag, attrs, text) {
        const e = document.createElementNS(NS, tag);
        for (const k in attrs) e.setAttribute(k, attrs[k]);
        if (text !== undefined) e.textContent = text;
        to.appendChild(e);
        return e;
    }

    const x = east => (east - view.west) / view.m, y = north => (view.north - north) / view.m;

    /** Room for everything there is, and some around it. It only ever grows, so nothing moves under the pointer. */
    function fit() {
        const all = [{north: 0, east: 0}].concat(mission.vehicles, mission.tasks, mission.finds, mission.hazards, Object.values(places).filter(p => p.north !== undefined));
        let n = Math.max(...all.map(a => a.north)), s = Math.min(...all.map(a => a.north)), e = Math.max(...all.map(a => a.east)), w = Math.min(...all.map(a => a.east));
        if (view && n <= view.north && s >= view.north - H * view.m && w >= view.west && e <= view.west + W * view.m) return;
        const m = Math.max((n - s) / (H - 90), (e - w) / (W - 90), 0.4);
        view = {m: m, west: (e + w) / 2 - W / 2 * m, north: (n + s) / 2 + H / 2 * m};
    }

    function draw() {
        if (!mission) return;
        if (!drag) fit();
        map.textContent = "";
        map.setAttribute("viewBox", "0 0 " + W + " " + H);
        const step = [20, 50, 100, 200, 500, 1000, 2000, 5000].find(s => s / view.m >= 45) || 10000;
        for (let v = Math.ceil(view.west / step) * step; x(v) < W; v += step) el(map, "path", {d: "M" + x(v) + " 0V" + H, class: "ws-m-grid"});
        for (let v = Math.floor(view.north / step) * step; y(v) < H; v -= step) el(map, "path", {d: "M0 " + y(v) + "H" + W, class: "ws-m-grid"});
        el(map, "text", {x: 8, y: H - 8, class: "ws-m-small"}, "Squares of " + step + " m · north is up");
        mission.hazards.forEach(h => el(map, "circle", {cx: x(h.east), cy: y(h.north), r: 9, class: "ws-m-hazard"}));
        mission.tasks.forEach(t => el(el(map, "rect", {x: x(t.east) - 5, y: y(t.north) - 5, width: 10, height: 10, class: "ws-m-task"}), "title", {}, t.id));
        mission.finds.forEach(t => el(el(map, "circle", {cx: x(t.east), cy: y(t.north), r: 6, class: "ws-m-find"}), "title", {}, t.id));
        el(map, "path", {d: "M" + (x(0) - 9) + " " + (y(0) + 7) + "v-8l9 -8l9 8v8z", class: "ws-m-base"});
        el(map, "text", {x: x(0) - 12, y: y(0) + 24, class: "ws-m-small"}, mission.hub ? "base" : "middle");
        mission.vehicles.forEach(d => el(el(map, "circle", {cx: x(d.east), cy: y(d.north), r: 5, class: "ws-m-drone"}), "title", {}, d.id));
        for (const [name, p] of Object.entries(places)) {
            if (p.north === undefined) continue;
            const g = el(map, "g", {class: "ws-m-place", "data-place": name});
            el(g, "path", {d: "M" + x(p.east) + " " + y(p.north) + "l-8 -14a9 9 0 1 1 16 0z"});
            el(g, "text", {x: x(p.east) + 13, y: y(p.north) - 12}, name);
        }
    }

    function drawList() {
        list.textContent = "";
        const add = (to, tag, more) => to.appendChild(Object.assign(document.createElement(tag), more));
        for (const [name, p] of Object.entries(places)) {
            const li = add(list, "li");
            const input = add(li, "input", {value: name, maxLength: 40, className: "ws-place-name"});
            input.setAttribute("aria-label", "Name of the place");
            input.addEventListener("change", () => {
                const to = input.value.trim();
                if (!to || to !== name && (places[to] || ["it", "home", "task"].includes(to))) input.value = name;
                else if (to !== name) on.rename(name, to);
            });
            if (p.north === undefined) add(li, "span", {textContent: " at " + p.lat.toFixed(5) + ", " + p.lng.toFixed(5)});
            else ["north", "east"].forEach(k => {
                const label = add(li, "label", {textContent: k + " "}), n = add(label, "input", {type: "number", value: p[k], step: 5});
                n.addEventListener("change", () => { if (n.value !== "" && isFinite(n.value)) on.move(name, Object.assign({}, p, {[k]: Number(n.value)})); });
            });
            const gone = add(li, "button", {type: "button", textContent: "Remove"});
            gone.setAttribute("aria-label", "Remove " + name);
            gone.addEventListener("click", () => on.remove(name));
        }
    }

    function at(e) {
        const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(map.getScreenCTM().inverse());
        return {north: Math.round(view.north - p.y * view.m), east: Math.round(view.west + p.x * view.m)};
    }

    /** @param told is told of what the person does: add(position), move(name, position), rename(name, to), remove(name) */
    function start(svg, ul, told) {
        map = svg; list = ul; on = told;
        map.addEventListener("pointerdown", e => {
            if (!mission || e.button) return;
            const g = e.target.closest("[data-place]");
            drag = g ? {name: g.dataset.place, from: at(e)} : {};
            map.setPointerCapture(e.pointerId);
            e.preventDefault();
        });
        map.addEventListener("pointermove", e => {
            if (!drag || !drag.name) return;
            places[drag.name] = drag.to = at(e);
            draw();
        });
        map.addEventListener("pointerup", e => {
            const d = drag;
            drag = null;
            if (!d) return;
            if (!d.name) on.add(at(e));
            else if (d.to) on.move(d.name, d.to);
        });
        map.addEventListener("pointercancel", () => { drag = null; });
    }

    function show(m, p, again) {
        if (drag) return;
        if (again) view = null;
        mission = m;
        places = Object.assign({}, p);
        draw();
        if (again !== undefined) drawList();
    }

    return {start, show};
})();
