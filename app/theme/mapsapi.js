// Loads the Google Maps JavaScript API with the page's key, and recovers when Google refuses that key.
// Include it where the Maps <script> tag used to be, straight after setting window.HARIS_MAPS_KEY = "%HARIS_MAPS_KEY%",
// with the API parameters (everything but the key) in data-params, then theme/basemap.js:
//   <script src="theme/mapsapi.js" data-params="v=3.64&libraries=drawing,geometry,visualization"></script>
// A refused key (wrong referrer, API not enabled, billing) makes Google replace the map with "Sorry! Something went
// wrong". When that happens this reloads the page once without the key, and basemap.js then draws the plain grid.
// The tab remembers it (sessionStorage), so later pages in the same visit go straight to the grid.
(function () {
    var FLAG = "mg-maps-key-refused";
    var refused = false;
    try { refused = window.sessionStorage.getItem(FLAG) === "1"; } catch (e) { /* storage blocked */ }
    var key = window.HARIS_MAPS_KEY;
    if (!key || key.indexOf("%") === 0 || refused) {
        key = "";
        window.HARIS_MAPS_KEY = "";
    }
    window.HARIS_MAPS_KEY_REFUSED = refused;
    window.gm_authFailure = function () {
        if (!key) return;
        try {
            if (window.sessionStorage.getItem(FLAG) === "1") return;
            window.sessionStorage.setItem(FLAG, "1");
        } catch (e) { return; }   // cannot remember it, so a reload would only fail again
        if (window.console) console.warn("Google refused the Maps key; reloading with a plain grid map.");
        window.location.reload();
    };
    var me = document.currentScript;
    var params = (me && me.getAttribute("data-params")) || "v=3.64";
    var src = "https://maps.googleapis.com/maps/api/js?" + (key ? "key=" + encodeURIComponent(key) + "&" : "") + params;
    // Written synchronously, as the <script> tag it replaces was, so the pages' own scripts still find google.maps
    document.write('<script src="' + src.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '"><\/script>');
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
