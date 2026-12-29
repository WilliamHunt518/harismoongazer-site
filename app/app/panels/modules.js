/*
 * The modules panel in the lower half of the mission page: Portreeve's diagram of what is plugged into HARIS and where
 * (app/portreeve/diagram.js), for as long as a module is in the mission. The Portreeve page has it too, with the reasons.
 */
(function () {
    var el = null, view = null, asked = 0;

    function fresh() {
        if (Date.now() - asked < 1000) return;
        asked = Date.now();
        $.getJSON("/portreeve").done(function (v) {
            view = v;
            if (el) PortreeveDiagram.draw(el, v);
        });
    }

    App.Lower.add({
        id: "modules", title: "Modules",
        // A module that is the mission (portreeve.sidebar) has the right-hand side for itself
        shown: function (state) { var m = state.get("modules") || []; return m.length > 0 && !_.some(m, function (x) { return x.sidebar; }); },
        draw: function (into) {
            if (!el || !into.contains(el)) {
                el = into.appendChild(document.createElement("div"));
                var more = into.appendChild(document.createElement("a"));
                more.href = "portreeve.html";
                more.target = "haris-portreeve";
                more.textContent = "Open the Portreeve page";
                more.className = "pd-more";
                if (view) PortreeveDiagram.draw(el, view);
            }
            fresh();
        }
    });
})();
