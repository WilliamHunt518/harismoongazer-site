// Loads the page's map engine: HARIS's own WebGL map (MapLibre, no Google, no key; the default) or Google's Maps JavaScript
// API, then theme/basemap.js. See theme/maplayer/README.md for how the engine is chosen.
// Include it where the Maps <script> tag used to be, straight after setting window.HARIS_MAPS_KEY = "%HARIS_MAPS_KEY%",
// with the API parameters (everything but the key) in data-params, then theme/basemap.js:
//   <script src="theme/mapsapi.js" data-params="v=3.64&libraries=drawing,geometry,visualization"></script>
// Google: a refused key (wrong referrer, API not enabled, billing, quota) makes Google replace the map with "Sorry! Something
// went wrong". When that happens, on the computer that runs HARIS and only if HARIS_MAPS_KEY_OVERFLOW is set there, this
// reloads the page once with that overflow key (asked for from the server only now, never written into a page). Otherwise,
// or if Google refuses the overflow key too, it reloads once without a key and basemap.js then draws the plain grid.
// The tab remembers it (sessionStorage), so later pages in the same visit go straight to the overflow key or the grid.
// When Google's script can't be reached at all (no internet), the page switches to HARIS's own map instead of staying blank.
(function () {
    var FLAG = "mg-maps-key-refused";      // "1": every key refused, use the grid; "overflow": main key refused, use the overflow key
    var state = "";
    try { state = window.sessionStorage.getItem(FLAG) || ""; } catch (e) { /* storage blocked */ }
    var key = window.HARIS_MAPS_KEY;
    if (!key || key.indexOf("%") === 0) key = "";
    function overflowKey() {
        try {
            var x = new XMLHttpRequest();
            x.open("GET", "/maps-key/overflow", false);   // synchronous, as the Maps <script> below must be written now
            x.send();
            return x.status === 200 ? x.responseText.trim() : "";
        } catch (e) { return ""; }
    }
    var usingOverflow = false;
    if (key && state === "overflow") {
        key = overflowKey();
        usingOverflow = !!key;
        if (!key) state = "1";
    }
    var refused = state === "1";
    if (refused) key = "";
    window.HARIS_MAPS_KEY = key;
    window.HARIS_MAPS_KEY_REFUSED = refused;
    window.HARIS_MAPS_KEY_OVERFLOW_IN_USE = usingOverflow;
    window.gm_authFailure = function () {
        if (!key) return;
        // Ask now whether there is an overflow key, so a computer without one goes straight to the grid, as before
        var next = usingOverflow || !overflowKey() ? "1" : "overflow";
        try {
            var now = window.sessionStorage.getItem(FLAG) || "";
            if (now === "1" || now === next) return;    // already reloaded for this once
            window.sessionStorage.setItem(FLAG, next);
        } catch (e) { return; }   // cannot remember it, so a reload would only fail again
        if (window.console) console.warn(next === "overflow"
            ? "Google refused the Maps key; reloading to try the overflow key, if this computer has one."
            : usingOverflow ? "Google refused the overflow Maps key too; reloading with a plain grid map."
            : "Google refused the Maps key; reloading with a plain grid map.");
        window.location.reload();
    };
    var me = document.currentScript;
    var params = (me && me.getAttribute("data-params")) || "v=3.64";
    var base = me && me.src ? me.src.replace(/theme\/mapsapi\.js.*$/, "") : "";

    // ----- Which engine: Google, or HARIS's own map -----
    // 1. ?map=maplibre (or ?map=google) on the page's address, then remembered as 3.
    // 2. the mission's own "map": {"engine": ...} (from the server)
    // 3. this browser's choice, made with the switch on the map (localStorage mg-map-engine)
    // 4. the computer's setting HARIS_MAP_ENGINE (from the server)
    // 5. HARIS's own map (Will, 31 Dec: the default; Google is one click away)
    var config = null, configOk = false;
    try {
        var x = new XMLHttpRequest();
        x.open("GET", base + "maps/config?page=" + encodeURIComponent(location.pathname), false);   // synchronous, as the map script must be written now
        x.send();
        if (x.status === 200) config = JSON.parse(x.responseText);
        configOk = !!config;
    } catch (e) { /* an older HARIS, or a page opened from files: Google, as before */ }
    config = config || {basemaps: [], overlays: []};
    function pick() {
        var q = /[?&]map=(google|maplibre|haris|own)\b/.exec(location.search);
        if (q) {
            var e = q[1] === "google" ? "google" : "maplibre";
            try { window.localStorage.setItem("mg-map-engine", e); } catch (err) { /* storage blocked */ }   // kept for the next pages
            return e;
        }
        if (config.engine && config.from === "scenario") return config.engine;
        var mine = "";
        try { mine = window.localStorage.getItem("mg-map-engine") || ""; } catch (e) { /* storage blocked */ }
        if (mine === "google" || mine === "maplibre") return mine;
        if (config.engine === "maplibre" || config.engine === "google") return config.engine;
        // No HARIS answering (the website's recorded replays are plain files): Google's map, as before, since the
        // street map of HARIS's own comes through HARIS
        return configOk ? "maplibre" : "google";
    }
    var engine = pick();
    window.HarisMap = window.HarisMap || {};
    window.HarisMap.engine = engine;
    window.HarisMap.config = config;
    function attr(u) { return u.replace(/&/g, "&amp;").replace(/"/g, "&quot;"); }
    var own = '<link rel="stylesheet" href="' + attr(base + "lib/maplibre/maplibre-gl.css") + '">' +
        ["lib/maplibre/maplibre-gl.js", "lib/maplibre/pmtiles.js", "lib/maplibre/protomaps-basemaps.js", "theme/maplayer/harismap.js", "theme/maplayer/gcompat.js"]
            .map(function (f) { return '<script src="' + attr(base + f) + '"><\/script>'; }).join("");
    window.__harisOwnMap = own;
    if (engine === "maplibre") {
        document.write(own);
        return;
    }
    var src = "https://maps.googleapis.com/maps/api/js?" + (key ? "key=" + encodeURIComponent(key) + "&" : "") + params;
    // Written synchronously, as the <script> tag it replaces was, so the pages' own scripts still find google.maps.
    // If Google's script never arrives (no internet), HARIS's own map takes its place rather than leaving the page blank.
    document.write('<script src="' + attr(src) + '"><\/script>' +
        '<script>if(!(window.google&&window.google.maps)){window.HarisMap.engine="maplibre";window.HarisMap.fallback=true;' +
        'if(window.console)console.warn("Google Maps could not be reached; using HARIS\'s own map.");document.write(window.__harisOwnMap);}<\/script>');
})();

// Google Maps lays a see-through picture from maps.gstatic.com over each marker, which is what takes the clicks and
// drags. Where that address can't be reached (a network that blocks it, as in the cloud test computers) the browser
// draws its broken-picture sign in the marker's corner instead. Put the same see-through picture in its place, from
// here, so the marker looks as it should and still takes clicks and drags.
(function () {
    var CLEAR = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    document.addEventListener("error", function (e) {
        var img = e.target;
        if (img && img.tagName === "IMG" && /^https?:\/\/maps\.(gstatic|googleapis)\.com\//.test(img.src)) img.src = CLEAR;
    }, true);
})();
