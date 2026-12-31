/**
 * The behaviour panel on the Mission page, in the slot under the allocation (App.Lower). A row for each
 * drone that runs a Witsmith behaviour: where it is in its rules, and what it does. A click on a row, or on the drone on the map,
 * shows its whole flowchart with the block it is on lit, and why it is doing that. docs/witsmith.md
 */
(function () {
    "use strict";
    const NAME = "behaviour", OPEN_EVERY = 500, IDLE_EVERY = 3000;
    let box = null, view = null, chosen = null, drawnFor = null, timer = 0, asked = false;

    const add = (to, tag, text, cls) => {
        const e = document.createElement(tag);
        if (text !== undefined && text !== null) e.textContent = text;
        if (cls) e.className = cls;
        to.appendChild(e);
        return e;
    };
    const clock = s => Math.floor(s / 60) + ":" + ("0" + Math.floor(s % 60)).slice(-2);
    const shown = () => box && box.isConnected && box.offsetParent !== null;
    const state = d => d.lost ? "Out of contact" : d.byHand ? "Flown by hand" : d.heldBy ? "Held by the module " + d.heldBy : !view.running ? "Ready" : d.doing;

    async function fetchView() {
        if (asked) return;
        asked = true;
        try {
            const r = await fetch("witsmith");
            if (r.ok) view = await r.json();
        } catch (e) { /* tried again soon */ }
        asked = false;
        if (shown()) draw();
    }

    function loop() {
        clearTimeout(timer);
        fetchView();
        timer = setTimeout(loop, shown() ? OPEN_EVERY : IDLE_EVERY);
    }

    function ruleOf(d) {
        const b = view.behaviours.find(x => x.id === d.behaviour);
        if (!b || !d.rule) return null;
        const n = Number(d.rule.slice(1)), r = b.rules[n - 1];
        return r ? {n: n, of: b.rules.length, text: r.when === "Otherwise" ? "Otherwise" : r.when} : null;
    }

    function draw() {
        if (!box || !view) return;
        if (chosen && !view.drones.some(d => d.id === chosen)) chosen = null;
        box.dataset.mode = chosen ? "one" : "all";
        if (chosen) return drawOne(view.drones.find(d => d.id === chosen));
        drawnFor = null;
        // The list is built again only when its drones change, and a row's words only when they change: a button
        // replaced between the press and the release of the mouse loses the click (it took two clicks to open a drone)
        const ids = view.drones.map(d => d.id).join(",");
        if (box.dataset.list !== ids || !box.querySelector(".wb-list") && view.drones.length) {
            box.dataset.list = ids;
            box.textContent = "";
            if (!view.drones.length) {
                add(box, "p", "No drone runs a Witsmith behaviour in this mission.", "wb-empty");
                const a = add(box, "a", "Give them one in Witsmith");
                a.href = "witsmith.html";
                a.target = "_blank";
                return;
            }
            const list = add(box, "ul", undefined, "wb-list");
            view.drones.forEach(d => {
                const li = add(list, "li"), b = add(li, "button", undefined, "wb-row");
                b.type = "button";
                b.dataset.id = d.id;
                b.title = "Show " + d.id + "'s flowchart";
                b.addEventListener("click", () => { chosen = d.id; draw(); });
            });
            add(box, "p", "Click a drone, here or on the map, to see its flowchart.", "wb-hint");
        }
        if (!view.drones.length) return;
        box.querySelectorAll(".wb-row").forEach(b => {
            const d = view.drones.find(x => x.id === b.dataset.id), r = d && ruleOf(d);
            if (!d) return;
            const key = JSON.stringify([d.battery, d.behaviour, r, view.running, state(d)]);
            if (b.dataset.key === key) return;
            b.dataset.key = key;
            b.textContent = "";
            const top = add(b, "span", undefined, "wb-top");
            add(top, "b", d.id);
            const bat = add(top, "span", undefined, "wb-battery");
            const fill = add(bat, "i");
            fill.style.width = d.battery + "%";
            fill.style.background = d.battery < 25 ? "#d23a3a" : d.battery < 50 ? "#f0a030" : "#2e7d32";
            bat.title = "Battery " + d.battery + " %";
            const beh = view.behaviours.find(x => x.id === d.behaviour);
            add(top, "span", beh ? beh.name : d.behaviour, "wb-beh");
            if (r && view.running) {
                const steps = add(b, "span", undefined, "wb-steps");
                for (let i = 1; i <= r.of; i++) add(steps, "i", undefined, i === r.n ? "on" : "");
                add(b, "span", "Rule " + r.n + ": " + r.text, "wb-rule");
            }
            add(b, "span", state(d), "wb-doing");
        });
    }

    function drawOne(d) {
        const b = view.behaviours.find(x => x.id === d.behaviour);
        if (drawnFor !== d.id + "/" + JSON.stringify(b && b.rules)) {
            drawnFor = d.id + "/" + JSON.stringify(b && b.rules);
            box.textContent = "";
            const head = add(box, "div", undefined, "wb-head");
            const back = add(head, "button", "← All drones", "wb-back");
            back.type = "button";
            back.addEventListener("click", () => { if (box.classList.contains("wb-inspect") && window.App && App.Lower.back) App.Lower.back(); else { chosen = null; draw(); } });
            add(head, "b", d.id);
            add(head, "span", b ? b.name : d.behaviour, "wb-beh");
            add(box, "p", "", "wb-now");
            add(box, "div", undefined, "wb-flow");
            add(box, "h3", "Why is it doing this?");
            add(box, "ol", undefined, "wb-why");
            if (b && window.WitsmithFlow) {
                const room = box.clientWidth - 4, svg = WitsmithFlow.draw(box.querySelector(".wb-flow"), b, {wrap: Math.max(520, room / 0.8)}), w = Number(svg.getAttribute("width"));
                // As wide as the panel, but never so small that it can't be read
                const k = Math.max(box.classList.contains("wb-inspect") ? 0.8 : 0.55, Math.min(1, room / w));
                svg.style.minWidth = "0";
                svg.setAttribute("width", Math.round(w * k));
                svg.setAttribute("height", Math.round(Number(svg.getAttribute("height")) * k));
            }
        }
        const live = view.running && !d.lost && !d.byHand && !d.heldBy;
        box.querySelector(".wb-now").textContent = state(d) + " · battery " + d.battery + " %";
        if (window.WitsmithFlow) WitsmithFlow.live(box.querySelector(".wb-flow"), live ? d.rule : null, live ? d.block : null);
        const lit = box.querySelector(".wb-flow .ws-f-live");
        if (lit && lit.dataset.block !== box.dataset.lit) {
            box.dataset.lit = lit.dataset.block;
            const flow = box.querySelector(".wb-flow"), r = lit.getBoundingClientRect(), f = flow.getBoundingClientRect();
            if (r.left < f.left || r.right > f.right || r.top < f.top || r.bottom > f.bottom)
                flow.scrollTo({left: flow.scrollLeft + r.left - f.left - f.width / 3, top: flow.scrollTop + r.top - f.top - f.height / 3, behavior: "smooth"});
        }
        const ol = box.querySelector(".wb-why"), text = d.why.slice(0, 6).map(w => w.time + w.text).join("|");
        if (ol.dataset.text !== text) {
            ol.dataset.text = text;
            ol.textContent = "";
            if (!d.why.length) add(ol, "li", "Nothing to say yet: it is on its first rule that applies.", "wb-quiet");
            d.why.slice(0, 6).forEach(w => { const li = add(ol, "li", w.text); const t = document.createElement("time"); t.textContent = clock(w.time); li.prepend(t); });
        }
    }

    /** A drone was clicked on the map: its flowchart, if it runs a behaviour. */
    function focus(id) {
        if (!view || !view.drones.some(d => d.id === id)) return;
        chosen = id;
        if (window.App && App.Lower && App.Lower.inspect) return App.Lower.inspect(id);
        draw();
    }

    /** The Mission page's lower slot. */
    function register() {
        if (window.App && App.Lower && App.Lower.add) {
            App.Lower.add({
                id: NAME, title: "Behaviour",
                shown: () => !!(view && view.drones.length),
                draw(el) { if (box !== el) { box = el; box.classList.add("wb"); chosen = null; drawnFor = null; } if (view) draw(); },
                inspect(el, state, id) {
                    if (box !== el || chosen !== id) { box = el; box.classList.add("wb", "wb-inspect"); chosen = id; drawnFor = null; }
                    if (view) draw();
                }
            });
            return true;
        }
        return false;
    }

    document.addEventListener("lower:focus", e => focus(e.detail && e.detail.id !== undefined ? e.detail.id : e.detail));
    // The slot's own script may come after this one
    if (!register()) {
        let tries = 0;
        const again = setInterval(() => { if (register() || ++tries > 40) clearInterval(again); }, 250);
    }
    loop();
    window.WitsmithPanel = {focus};
})();
