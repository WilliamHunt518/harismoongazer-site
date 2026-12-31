// A loading bar while the Mission page opens: HARIS's scripts, then the map, then its first tiles. The page itself stays
// hidden until its scripts have run (loadMain.js), so without this the window is blank for that time.
// Include it in <head> before loadMain.js. It counts the scripts loadMain.js asks LABjs for and the ones that have come.
(function () {
    "use strict";
    if (window.__mgOpening) return;
    window.__mgOpening = true;
    var total = 0, done = 0, phase = "Loading HARIS", shown = 0, bar, fill, text, start = Date.now(), finished = false;

    // Count the scripts asked for: wrap LABjs's chain
    function wrap(ch) {
        if (!ch || ch.__mgWrapped) return ch;
        return {
            __mgWrapped: true,
            script: function (s) { total += Array.isArray(s) ? s.length : 1; return wrap(ch.script.apply(ch, arguments)); },
            wait: function (f) { return wrap(ch.wait.apply(ch, arguments)); }
        };
    }
    function hookLab() {
        var L = window.$LAB;
        if (!L || L.__mgHooked) return;
        var set = L.setOptions, script = L.script;
        L.setOptions = function () { return wrap(set.apply(L, arguments)); };
        L.script = function (s) { total += Array.isArray(s) ? s.length : 1; return wrap(script.apply(L, arguments)); };
        L.__mgHooked = true;
    }
    // LABjs is a plain script just before loadMain.js, so it is there by the time this runs, or straight after
    hookLab();
    if (!window.$LAB) {
        var t = setInterval(function () { hookLab(); if (window.$LAB || finished) clearInterval(t); }, 5);
    }

    // The scripts that have come, from the browser's own list of what it fetched
    var seen = {};
    function countScripts() {
        if (!window.performance || !performance.getEntriesByType) return;
        performance.getEntriesByType("resource").forEach(function (e) {
            if (e.initiatorType === "script" && !seen[e.name] && /[?&]_\d+=/.test(e.name)) { seen[e.name] = 1; done++; }
        });
    }

    function make() {
        if (bar || !document.body) return;
        bar = document.createElement("div");
        bar.id = "mg-opening";
        bar.setAttribute("role", "progressbar");
        bar.setAttribute("aria-label", "Opening the mission");
        bar.innerHTML = '<div class="mg-opening-box"><div class="mg-opening-title">Opening the mission</div>' +
            '<div class="mg-opening-track"><div class="mg-opening-fill"></div></div><div class="mg-opening-text"></div></div>';
        var css = document.createElement("style");
        css.textContent =
            "#mg-opening{position:fixed;inset:0;z-index:100000;visibility:visible;display:flex;align-items:center;justify-content:center;" +
            "background:rgba(236,241,245,.92);font:14px/1.4 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#133d5b;transition:opacity .25s}" +
            "#mg-opening.mg-gone{opacity:0;pointer-events:none}" +
            // Once the page is up, only a small bar at the top that clicks go through
            "#mg-opening.mg-slim{inset:auto;top:8px;left:50%;transform:translateX(-50%);background:rgba(255,255,255,.92);pointer-events:none;" +
            "padding:8px 14px;border-radius:10px;box-shadow:0 2px 8px rgba(0,0,0,.15)}" +
            "#mg-opening.mg-slim .mg-opening-title{display:none}#mg-opening.mg-slim .mg-opening-box{width:260px}" +
            "#mg-opening.mg-slim .mg-opening-text{margin-top:6px}" +
            ".mg-opening-box{width:min(420px,80vw);text-align:center}" +
            ".mg-opening-title{font-size:17px;font-weight:600;margin-bottom:12px}" +
            ".mg-opening-track{height:8px;border-radius:99px;background:#d5e0e8;overflow:hidden}" +
            ".mg-opening-fill{height:100%;width:0;border-radius:99px;background:#f5a83a;transition:width .2s}" +
            ".mg-opening-text{margin-top:10px;color:#4b6b82;font-size:13px}";
        document.head.appendChild(css);
        document.body.appendChild(bar);
        fill = bar.querySelector(".mg-opening-fill");
        text = bar.querySelector(".mg-opening-text");
    }

    function mapState() {
        var maps = window.__mgMaps || [];
        if (window.HarisMap && HarisMap.engine === "google") {
            return document.querySelector(".gm-style") ? "loaded" : "none";
        }
        if (!maps.length) return "none";
        var m = maps[0].__ml;
        if (!m || !maps[0].__ready) return "style";
        try { return m.areTilesLoaded() ? "loaded" : "tiles"; } catch (e) { return "loaded"; }
    }

    function finish() {
        if (finished) return;
        finished = true;
        if (fill) fill.style.width = "100%";
        if (bar) {
            bar.classList.add("mg-gone");
            setTimeout(function () { if (bar && bar.parentNode) bar.parentNode.removeChild(bar); }, 300);
        }
    }

    function tick() {
        if (finished) return;
        make();
        countScripts();
        var ready = document.body && document.body.classList.contains("ready");
        var p, m = mapState();
        if (ready && bar) bar.classList.add("mg-slim");
        if (!ready) {
            var share = total ? Math.min(1, done / total) : 0;
            p = 5 + share * 60;
            phase = total ? "Loading HARIS (" + Math.min(done, total) + " of " + total + " parts)" : "Loading HARIS";
        } else if (m === "none" || m === "style") {
            p = 70; phase = "Drawing the map";
        } else if (m === "tiles") {
            p = 85; phase = "Fetching the map";
        } else {
            p = 100;
        }
        // Never go back, and creep while waiting so it doesn't look stuck
        shown = Math.max(shown, Math.min(p, shown + 8));
        if (p < 100) shown = Math.max(shown, Math.min(p + 4, shown + 0.15));
        if (fill) fill.style.width = shown.toFixed(1) + "%";
        if (text) text.textContent = phase;
        // Done when the map has its first tiles, or after 12 s with the page up (no internet: the grid shows through)
        if (p >= 100 || (ready && Date.now() - start > 12000) || Date.now() - start > 45000) return finish();
        setTimeout(tick, 100);
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", tick); else tick();
    window.MGOpening = {finish: finish, progress: function () { return {total: total, done: done, shown: shown, phase: phase}; }};
})();
