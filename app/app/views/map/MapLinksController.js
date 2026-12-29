/*
 * The links lens: the web of radio links between the drones and the hub, coloured by how many messages each loses, and for each
 * drone the hop its messages take towards the hub, as an arrow. From state.json's "radioLinks" (CommunicationManager.web), which
 * is there in a mission whose links aren't perfect. It is what the radios would do now; a drone that has faded is drawn where it
 * was last heard. CommunicationPanel decides whether it shows.
 */
var MapLinksController = (function () {
    var lines = {};

    function colour(loss) {
        return loss < 0.1 ? "#2e9b4f" : loss < 0.5 ? "#e0a020" : "#d0453a";
    }

    function clear() {
        for (var k in lines) lines[k].setMap(null);
        lines = {};
    }

    function line(key, map, from, to, style) {
        var l = lines[key];
        if (!l) {
            l = lines[key] = new google.maps.Polyline({map: map, clickable: false});
        }
        l.setOptions(style);
        l.setPath([from, to]);
        l.seen = true;
    }

    return {
        colour: colour,
        clear: clear,
        /** For the page checks. */
        _lines: function () { return lines; },
        /** Draws the web for this state on the map view, or takes it away when show is false. */
        draw: function (view, show) {
            var web = view.state.get("radioLinks");
            if (!show || !web || typeof google === "undefined") {
                clear();
                return;
            }
            var map = view.$el.gmap("get", "map"), where = {};
            view.state.agents.each(function (a) {
                if (a.isVisible && !a.isVisible() && a.getId() !== "HUB") return;
                where[a.getId()] = a.getPosition();
            });
            for (var k in lines) lines[k].seen = false;
            var focused = App.Lower ? App.Lower.focused() : null, chain = {};
            for (var at = focused, n = 0; at && web.toHub[at] && n < 50; at = web.toHub[at], n++) chain[at] = true;
            (web.links || []).forEach(function (l) {
                var a = where[l[0]], b = where[l[1]];
                if (!a || !b) return;
                line(l[0] + "|" + l[1], map, a, b, {strokeColor: colour(l[2]), strokeOpacity: 0.45, strokeWeight: 2, zIndex: 1});
            });
            var loss = {};
            (web.links || []).forEach(function (l) { loss[l[0] + "|" + l[1]] = loss[l[1] + "|" + l[0]] = l[2]; });
            Object.keys(web.toHub || {}).forEach(function (id) {
                var next = web.toHub[id], a = where[id], b = where[next];
                if (!a || !b) return;
                var mine = !!chain[id];
                line("hop:" + id, map, a, b, {
                    strokeColor: colour(loss[id + "|" + next] || 0), strokeOpacity: 0.95, strokeWeight: mine ? 7 : 4, zIndex: mine ? 3 : 2,
                    icons: [{icon: {path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW, scale: mine ? 4 : 3, strokeWeight: 1, fillOpacity: 1}, offset: "60%"}]
                });
            });
            for (k in lines) if (!lines[k].seen) { lines[k].setMap(null); delete lines[k]; }
        }
    };
})();
