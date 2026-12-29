/*
 * The communication panel ("panel": "communication", app/views/lower.js): how many messages get through, each drone's contact with the hub and the
 * way its messages take there, and the switch for the links lens on the map. From state.json's "communication", each drone's "contact"
 * and "radioLinks" (docs/architecture.md, "Communication").
 */
var CommunicationPanel = (function () {
    var showLinks = null, el = null;

    function esc(s) {
        return String(s).replace(/[&<>"]/g, function (c) { return {"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;"}[c]; });
    }

    function linksWanted(state) {
        if (showLinks === null) {
            var o = state.getUiOptions ? state.getUiOptions() : {};
            showLinks = o.links ? !!o.links[0] : true;
        }
        return showLinks;
    }

    function mapView() {
        return window.simulator && simulator.views ? simulator.views.map : null;
    }

    function route(web, id) {
        var hops = [], at = id;
        for (var n = 0; at && web.toHub && web.toHub[at] && n < 50; n++) {
            at = web.toHub[at];
            hops.push(at === "HUB" ? "hub" : at);
        }
        return at === "HUB" ? hops : null;
    }

    function create(element) {
        el = element;
        el.innerHTML =
            '<div class="mg-comm-head"><span class="mg-comm-model"></span>' +
            '<label class="mg-comm-toggle"><input type="checkbox" class="mg-comm-links"> Show the links on the map</label></div>' +
            '<div class="mg-comm-stats"></div>' +
            '<div class="mg-comm-legend"><span><i style="background:#2e9b4f"></i>loses under 10%</span><span><i style="background:#e0a020"></i>under 50%</span>' +
            '<span><i style="background:#d0453a"></i>more</span><span class="mg-comm-arrow">→ the way to the hub</span></div>' +
            '<table class="mg-comm-table"><thead><tr><th>Drone</th><th>Contact</th><th>Its messages go</th></tr></thead><tbody></tbody></table>';
        el.querySelector(".mg-comm-links").addEventListener("change", function () {
            showLinks = this.checked;
            if (window.simulator && simulator.state && simulator.state.getUiOptions && simulator.state.getUiOptions().links && window.MapController)
                MapController.toggleUIOption("links", showLinks);
            var map = mapView();
            if (map) MapLinksController.draw(map, showLinks);
        });
        el.querySelector("tbody").addEventListener("click", function (e) {
            var row = e.target.closest("tr[data-id]");
            if (row) App.Lower.focus(row.dataset.id === App.Lower.focused() ? null : row.dataset.id);
        });
        document.addEventListener("lower:focus", function () {
            var map = mapView();
            if (map && map.state) {
                CommunicationPanel.update(map.state, el);
                MapLinksController.draw(map, CommunicationPanel.showsLinks(map.state));
            }
        });
    }

    function update(state, element) {
        if (element && element !== el) create(element);
        if (!el) return;
        var totals = state.get("communication"), web = state.get("radioLinks") || {links: [], toHub: {}};
        var modules = state.get("modules") || [], by = modules.filter(function (m) { return m.radio; })[0];
        var models = {hub: "Central hub", range: "Fixed range", radio: "Radio", direct: "Direct"};
        el.querySelector(".mg-comm-model").textContent = !totals ? "Messages arrive at once" :
            (models[totals.model] || totals.model) + (by ? " · links from " + (by.title || by.name) : "");
        el.querySelector(".mg-comm-links").checked = linksWanted(state);
        el.querySelector(".mg-comm-toggle").hidden = !state.get("radioLinks");
        var stats = el.querySelector(".mg-comm-stats");
        if (totals) {
            var settled = totals.delivered + totals.lost, lostShare = settled ? Math.round(100 * totals.lost / settled) : 0;
            stats.innerHTML = [["Delivered", totals.delivered], ["Lost", totals.lost + " (" + lostShare + "%)"], ["Waiting", totals.waiting], ["Sent again", totals.sentAgain]]
                .map(function (s) { return '<div><b>' + esc(s[1]) + '</b><span>' + s[0] + '</span></div>'; }).join("");
        } else {
            stats.innerHTML = "";
        }
        var loss = {};
        (web.links || []).forEach(function (l) { loss[l[0] + "|" + l[1]] = loss[l[1] + "|" + l[0]] = l[2]; });
        var focused = App.Lower.focused(), rows = [];
        state.agents.each(function (a) {
            var c = a.getContact ? a.getContact() : null, id = a.getId();
            if (!c || id === "HUB") return;
            var hops = route(web, id), first = hops ? (hops[0] === "hub" ? "HUB" : hops[0]) : null;
            var dot = !c.up ? "lost" : c.age > 1.5 ? "late" : "ok";
            var heard = !c.up ? "heard " + Math.round(c.age) + " s ago" : c.age > 1.5 ? Math.round(c.age) + " s late" : "in contact";
            var way = hops ? hops.map(esc).join(" → ") : "no way to the hub";
            rows.push('<tr data-id="' + esc(id) + '" class="' + (id === focused ? "is-focused" : "") + '">' +
                '<td>' + esc(id) + '</td>' +
                '<td><i class="mg-comm-dot mg-comm-' + dot + '"></i>' + heard + (c.orderWaiting ? ' <span class="mg-comm-badge">order waiting</span>' : "") + '</td>' +
                '<td>' + (first ? '<i class="mg-comm-bar" style="background:' + MapLinksController.colour(loss[id + "|" + first] || 0) + '"></i>' : "") + way + '</td></tr>');
        });
        // Only when something changed: rows replaced between a press and its release would lose the click.
        var body = el.querySelector("tbody"), html = rows.join("") || '<tr><td colspan="3">No drone whose messages can be late or lost.</td></tr>';
        if (body._drawn !== html) { body.innerHTML = html; body._drawn = html; }
    }

    App.Lower.add({
        id: "communication", title: "Communication",
        shown: function (state) { return !!state.get("communication"); },
        draw: function (element, state) { update(state, element); }
    });

    return {
        update: update,
        /** Whether the links lens should be on the map now: as set in the panel, or by the scenario's "links" UI option without it. */
        showsLinks: function (state) {
            if (el) return !!showLinks;
            return !!(window.MapController && MapController.isEnabledUIOption && MapController.isEnabledUIOption("links"));
        }
    };
})();
