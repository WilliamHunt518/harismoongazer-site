/** The library of vehicle types (vehicle-types.html), from GET /vehicletypes. docs/vehicle-types.md */
(function () {
    "use strict";
    var ROWS = {
        cruiseSpeed: ["Usual speed", "m/s"], topSpeed: ["Top speed", "m/s"], stallSpeed: ["Slowest it can fly", "m/s"], acceleration: ["Speeds up and brakes", "m/s²"],
        climbSpeed: ["Climbs", "m/s"], descentSpeed: ["Descends", "m/s"], turnRate: ["Turns", "°/s"], maxTilt: ["Leans at most", "°"], maxBank: ["Banks at most", "°"],
        glideRatio: ["Glides", "m per m down"], height: ["Usual height", "m"], mass: ["Weight", "kg"], size: ["Size", "m"], batteryWh: ["Battery", "Wh"],
        flightMinutes: ["Flies for", "min"], flightMinutesAt: ["… at", "m/s"], hoverMinutes: ["Hovers for", "min"], windLimit: ["Wind limit", "m/s"]
    };
    var main = document.getElementById("vt-main");

    function add(to, tag, text, cls) {
        var e = document.createElement(tag);
        if (text !== undefined) e.textContent = text;
        if (cls) e.className = cls;
        to.appendChild(e);
        return e;
    }

    function rows(table, values, t) {
        Object.keys(values).forEach(function (k) {
            var v = values[k], row = add(table, "tr"), label = ROWS[k] || [k, ""];
            add(row, "td", label[0]);
            add(row, "td", v.value + " " + label[1]);
            var from = add(row, "td", undefined, v.guess ? "vt-guess" : ""), s = t.sources[v.source];
            if (v.guess) from.textContent = v.from === t.id ? "guess" : v.from === "override" ? "changed" : "guess, as any " + v.from;
            else if (s && /^https:\/\//.test(s.url || "")) {
                var a = add(from, "a", "published");
                a.href = s.url;
                a.target = "_blank";
                a.rel = "noopener";
                a.title = s.title + ", read " + s.read;
            } else from.textContent = s ? s.title : v.source || "";
            if (v.note) add(from, "div", v.note);
        });
    }

    function card(to, t) {
        var c = add(to, "article", undefined, "vt-card");
        add(c, "h3", t.name);
        add(add(c, "p", 'type: '), "code", t.id);
        if (t.about) add(c, "p", t.about);
        rows(add(c, "table"), t.values, t);
        if (Object.keys(t.radio).length) {
            add(c, "p", "Radio");
            var radio = {};
            Object.keys(t.radio).forEach(function (k) { var v = t.radio[k]; radio[k] = v && typeof v === "object" ? Object.assign({from: t.id}, v) : {value: v, guess: true, from: t.id}; });
            rows(add(c, "table"), radio, t);
        }
    }

    fetch("/vehicletypes").then(function (r) { return r.json(); }).then(function (lib) {
        main.textContent = "";
        var first = ["quadcopter", "fixed-wing", "helicopter", "ground", "boat"], place = function (c) { return (first.indexOf(c.id) + 1) || 99; };
        lib.categories.sort(function (a, b) { return place(a) - place(b); }).forEach(function (cat) {
            add(main, "h2", cat.name);
            var box = add(main, "div", undefined, "vt-cards");
            lib.types.filter(function (t) { return t.category === cat.id; }).forEach(function (t) { card(box, t); });
            card(box, Object.assign({}, cat, {name: "Any other " + cat.name.toLowerCase(), about: "What a type of this sort is given where its own card says nothing."}));
        });
    }).catch(function () { main.textContent = "The list couldn't be loaded. Is HARIS running?"; });
})();
