/*
 * The lower half of the right-hand side of the mission page: panels that a mission can show under Monitor / Task Edit and the
 * allocation. A scenario names the ones it wants with "panel" (docs/scenarios.md), and the first of those is open. A panel whose
 * shown(state) says the mission has something for it comes too, as a tab. With none there is no lower half, and the page looks as
 * it always did. Each panel is added by its own file:
 *
 *   App.Lower.add({id: "communication", title: "Communication",
 *                  shown: function (state) {...},            // whether this mission has anything for it (optional)
 *                  draw: function (el, state) {...},          // with an empty element when it opens, then with each state update
 *                  inspect: function (el, state, agentId) {...}});   // optional: one drone, in the whole right-hand side
 *
 * App.Lower.open(id) brings a panel forward (and shows it if the scenario didn't name it), App.Lower.inspect(agentId) shows one drone
 * in the whole right-hand side with a way back, and App.Lower.focus(agentId), called when a drone is clicked on the map, sends the
 * event "lower:focus" on document with the id. Focus changes nothing by itself; a panel that wants to come forward calls open().
 */
window.App = window.App || {};
App.Lower = (function () {
    var known = {}, order = [], wanted = [], current = null, els = {}, last = null, focused = null, inspecting = null, warned = {};

    function slot() {
        var el = document.getElementById("lower_panels");
        if (el) return el;
        var east = document.querySelector(".ui-layout-east");
        if (!east) return null;
        el = document.createElement("section");
        el.id = "lower_panels";
        el.className = "mg-lower";
        el.hidden = true;
        el.innerHTML = '<nav class="mg-lower-tabs" role="tablist"></nav><div class="mg-lower-inspect-bar" hidden>' +
            '<button type="button" class="mg-lower-back">← Back</button><span class="mg-lower-inspect-title"></span></div><div class="mg-lower-body"></div>';
        el.querySelector(".mg-lower-back").onclick = function () { App.Lower.back(); };
        east.appendChild(el);
        return el;
    }

    /** The scenario's panels first, then any other whose shown() says this mission has something for it. */
    function showing() {
        var named = wanted.filter(function (id) { return known[id] && (!known[id].shown || !last || known[id].shown(last)); });
        var others = order.filter(function (id) { return named.indexOf(id) < 0 && known[id].shown && last && known[id].shown(last); });
        return named.concat(others);
    }

    function element(id, kind) {
        var key = kind + ":" + id, body = slot().querySelector(".mg-lower-body");
        if (!els[key]) {
            els[key] = document.createElement("div");
            els[key].className = "mg-lower-panel";
            els[key].dataset.panel = id;
            body.appendChild(els[key]);
        }
        return els[key];
    }

    function render() {
        var el = slot();
        if (!el) return;
        var ids = showing();
        var on = ids.length > 0 || !!inspecting;
        document.body.classList.toggle("mg-has-lower", on);
        document.body.classList.toggle("mg-lower-inspecting", !!inspecting);
        el.hidden = !on;
        if (!on) return;
        if (ids.indexOf(current) < 0) current = ids[0] || null;
        var tabs = el.querySelector(".mg-lower-tabs");
        tabs.hidden = ids.length < 2 || !!inspecting;
        // Made again only when they change: this runs with every state update, and a tab replaced under the pointer loses the click
        var tabsKey = JSON.stringify([ids, current]);
        if (tabs.dataset.shown !== tabsKey) {
            tabs.dataset.shown = tabsKey;
            tabs.innerHTML = "";
            ids.forEach(function (id) {
                var b = document.createElement("button");
                b.type = "button";
                b.setAttribute("role", "tab");
                b.setAttribute("aria-selected", id === current ? "true" : "false");
                b.className = "mg-lower-tab" + (id === current ? " is-open" : "");
                b.textContent = known[id].title || id;
                b.onclick = function () { App.Lower.open(id); };
                tabs.appendChild(b);
            });
        }
        var bar = el.querySelector(".mg-lower-inspect-bar");
        bar.hidden = !inspecting;
        for (var k in els) els[k].hidden = true;
        if (inspecting) {
            bar.querySelector(".mg-lower-inspect-title").textContent = inspecting.agentId;
            var ie = element(inspecting.id, "inspect");
            ie.hidden = false;
            if (last) known[inspecting.id].inspect(ie, last, inspecting.agentId);
        } else if (current) {
            var pe = element(current, "panel");
            pe.hidden = false;
            if (last) known[current].draw(pe, last);
        }
    }

    return {
        add: function (panel) {
            if (!known[panel.id]) order.push(panel.id);
            known[panel.id] = panel;
            render();
        },
        /** With each state update: the scenario's panels, and the open one drawn again. */
        update: function (state) {
            last = state;
            var named = state.get ? state.get("lowerPanels") || [] : [];
            named.forEach(function (id) {
                if (wanted.indexOf(id) < 0) wanted.push(id);
                if (!warned[id]) {
                    warned[id] = true;
                    setTimeout(function () { if (!known[id] && window.console) console.warn("panel: no panel called \"" + id + "\""); }, 3000);
                }
            });
            render();
        },
        open: function (id) {
            if (wanted.indexOf(id) < 0) wanted.push(id);
            current = id;
            inspecting = null;
            render();
        },
        /** One drone in the whole right-hand side, by the open panel if it can, else by the first that can. */
        inspect: function (agentId) {
            var ids = [current].concat(showing()).filter(function (id) { return id && known[id] && known[id].inspect; });
            if (!ids.length || !agentId) return false;
            inspecting = {id: ids[0], agentId: agentId};
            render();
            return true;
        },
        back: function () {
            inspecting = null;
            render();
        },
        focus: function (agentId) {
            focused = agentId || null;
            document.dispatchEvent(new CustomEvent("lower:focus", {detail: focused}));
        },
        focused: function () { return focused; },
        isOpen: function (id) { return current === id && !inspecting && showing().indexOf(id) >= 0; }
    };
})();
