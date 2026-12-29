/**
 * In a mission with physics (docs/physics.md), a small badge under the time and map keys at the top left: which way the wind blows and how
 * hard, from the state's "wind". Nothing shows in a mission without physics.
 */
(function () {
    "use strict";
    var badge, arrow, words, last = "";

    function make(map) {
        badge = document.createElement("div");
        badge.id = "mg-wind";
        badge.style.cssText = "position:absolute;left:10px;top:60px;z-index:5;display:none;align-items:center;gap:8px;padding:6px 10px 6px 8px;" +
            "background:rgba(255,255,255,.92);border-radius:10px;box-shadow:0 1px 6px rgba(0,0,0,.3);font:600 13px/1.2 var(--mg-font,sans-serif);color:#1d2a33;pointer-events:none";
        badge.innerHTML = "<svg width='34' height='34' viewBox='-17 -17 34 34'><circle r='16' fill='#eef3f6' stroke='#9fb1bd'/>" +
            "<g id='mg-wind-arrow'><path d='M0,-12 L0,9' stroke='#1f6fb2' stroke-width='3' stroke-linecap='round'/>" +
            "<path d='M-6,4 L0,12 L6,4' fill='none' stroke='#1f6fb2' stroke-width='3' stroke-linejoin='round' stroke-linecap='round'/></g></svg><span></span>";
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
        // The arrow points the way the air goes. Drawn pointing down, it is a wind from the north
        arrow.setAttribute("transform", "rotate(" + w.from + ")");
        arrow.style.opacity = w.speed < 0.3 ? 0.25 : 1;
        words.innerHTML = w.speed < 0.3 ? "Calm" : "Wind " + w.speed.toFixed(1) + " m/s<br><span style='font-weight:400;color:#5b6b77'>from the " + compass(w.from) + "</span>";
    }

    setInterval(show, 500);
})();
