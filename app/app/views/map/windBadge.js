/**
 * In a mission with physics (docs/physics.md), a small badge under the time and map keys at the top left: which way the wind blows and how
 * hard, from the state's "wind". Nothing shows in a mission without physics.
 *
 * The symbol is the forecasters' wind barb: a staff of fixed length pointing to where the wind comes from, with a half
 * barb for 5 knots, a full barb for 10 and a pennant for 50 at its far end. Calm is a circle in a circle.
 */
(function () {
    "use strict";
    var badge, arrow, words, last = "";

    function make(map) {
        badge = document.createElement("div");
        badge.id = "mg-wind";
        badge.style.cssText = "position:absolute;left:10px;top:60px;z-index:5;display:none;align-items:center;gap:8px;padding:6px 10px 6px 8px;" +
            "background:rgba(255,255,255,.92);border-radius:10px;box-shadow:0 1px 6px rgba(0,0,0,.3);font:600 13px/1.2 var(--mg-font,sans-serif);color:#1d2a33;pointer-events:none";
        badge.innerHTML = "<svg width='40' height='40' viewBox='-20 -20 40 40'><circle r='19' fill='#eef3f6' stroke='#c3d0d8'/>" +
            "<text y='-12.5' text-anchor='middle' font-size='6' fill='#7a8b96'>N</text><g id='mg-wind-arrow'></g></svg><span></span>";
        // In the stack of boxes at the top left (times, map keys), below them; else over the map's corner
        var stack = document.getElementById("game_info");
        if (stack) {
            badge.style.position = "static";
            badge.style.alignSelf = "flex-start";
            stack.appendChild(badge);
        } else {
            map.parentNode.appendChild(badge);
        }
        arrow = badge.querySelector("#mg-wind-arrow");
        words = badge.querySelector("span");
    }

    function compass(d) {
        return ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][Math.round(((d % 360) + 360) % 360 / 45) % 8];
    }

    /** The barb for a wind of so many knots, drawn as from the north (the staff runs up from the middle). */
    function barb(knots) {
        var k = Math.round(knots / 5) * 5, line = "stroke='#1d4f7a' stroke-width='1.8' stroke-linecap='round' fill='none'";
        if (k < 5) return "<circle r='3' " + line + "/><circle r='6' " + line + "/>";
        var out = "<circle r='2' fill='#1d4f7a'/><path d='M0,0 L0,-16' " + line + "/>", y = -16;
        for (; k >= 50; k -= 50, y += 4) out += "<path d='M0," + y + " L8," + (y - 2) + " L0," + (y + 3.5) + "Z' fill='#1d4f7a'/>";
        for (; k >= 10; k -= 10, y += 3.2) out += "<path d='M0," + y + " L9," + (y - 4) + "' " + line + "/>";
        // A half barb alone stands a little in from the end, so it can't be read as a full one
        if (k >= 5) out += "<path d='M0," + (y === -16 ? y + 3.2 : y) + " L4.5," + ((y === -16 ? y + 3.2 : y) - 2) + "' " + line + "/>";
        return out;
    }

    function show() {
        var state = window.simulator && simulator.state, map = document.getElementById("map_canvas");
        if (!state || !map) return;
        if (!badge) make(map);
        var w = state.get("wind");
        var now = w ? w.speed + "/" + w.from : "";
        if (now === last) return;
        last = now;
        if (!w) {
            badge.style.display = "none";
            return;
        }
        badge.style.display = "flex";
        // The staff points to where the wind comes from. Drawn pointing up, it is a wind from the north
        var knots = w.speed * 1.94384;
        arrow.innerHTML = barb(knots);
        arrow.setAttribute("transform", "rotate(" + w.from + ")");
        words.innerHTML = knots < 2.5 ? "Wind: calm" : "Wind " + w.speed.toFixed(1) + " m/s (" + Math.round(knots) + " kn)<br><span style='font-weight:400;color:#5b6b77'>from the " + compass(w.from) + "</span>";
    }

    setInterval(show, 500);
})();
