/**
 * The spectator: a little figure at the bottom right of the Mission map, there while Eardstapa (the 3D companion) is
 * connected. Drag it onto the map, as with Google's Street View figure, and Eardstapa's window goes to its free view
 * there, 40 m above the ground. Then move the mouse to choose which way it looks and click (Esc keeps north). From there
 * it flies freely in Eardstapa's window: W A S D, Space and Ctrl up and down, = and - for the pace (unreal/README.md).
 *
 * POST /companion/spectator {lat, lng, heading}. The figure stays on the map where it was dropped, with the way it looks.
 */
(function () {
    "use strict";
    var button, ghost, marker, cone, map, overlay, aiming = null, dragging = false, connected = false;

    var FIGURE = "<svg width='26' height='34' viewBox='0 0 26 34'><circle cx='13' cy='6' r='5' fill='#f2b632' stroke='#8a5a00' stroke-width='1.2'/>" +
        "<path d='M6 14 Q13 10 20 14 L19 24 L16 24 L15 33 L11 33 L10 24 L7 24 Z' fill='#f2b632' stroke='#8a5a00' stroke-width='1.2'/></svg>";

    function post(at, heading) {
        $.ajax({url: "/companion/spectator", type: "POST", contentType: "application/json", dataType: "json",
            data: JSON.stringify({lat: at.lat(), lng: at.lng(), heading: heading})}).fail(function (x) {
            toast(x && x.status === 404 ? "This HARIS can't send the spectator to Eardstapa" : "Eardstapa didn't get the spectator");
        });
    }

    function toast(text) {
        var t = document.getElementById("mg-spectator-note");
        if (!t) return;
        t.textContent = text;
        t.style.display = text ? "block" : "none";
    }

    function make() {
        map = simulator.views.map.map;
        var box = document.createElement("div");
        box.style.cssText = "margin:0 10px 10px 0;display:none;flex-direction:column;align-items:flex-end;gap:6px";
        box.innerHTML = "<div id='mg-spectator-note' style='display:none;max-width:220px;padding:6px 9px;background:rgba(255,255,255,.95);border-radius:8px;" +
            "box-shadow:0 1px 6px rgba(0,0,0,.3);font:13px/1.3 var(--mg-font,sans-serif);color:#1d2a33'></div>" +
            "<button type='button' title='Drag onto the map to look from there in Eardstapa' style='width:40px;height:46px;border:0;border-radius:8px;background:#fff;" +
            "box-shadow:0 1px 4px rgba(0,0,0,.3);cursor:grab;padding:0;touch-action:none'>" + FIGURE + "</button>";
        button = box.querySelector("button");
        map.controls[google.maps.ControlPosition.RIGHT_BOTTOM].push(box);
        overlay = new google.maps.OverlayView();
        overlay.onAdd = overlay.draw = overlay.onRemove = function () { };
        overlay.setMap(map);
        ghost = document.createElement("div");
        ghost.innerHTML = FIGURE;
        ghost.style.cssText = "position:fixed;z-index:9999;pointer-events:none;display:none;transform:translate(-13px,-30px)";
        document.body.appendChild(ghost);
        button.addEventListener("pointerdown", start);
        button.addEventListener("mouseenter", function () { if (!aiming) toast("Drag me onto the map to look from there in Eardstapa"); });
        button.addEventListener("mouseleave", function () { if (!aiming && !dragging) toast(""); });
        return box;
    }

    function pointAt(e) {
        var div = map.getDiv(), r = div.getBoundingClientRect(), proj = overlay.getProjection();
        if (!proj || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return null;
        return proj.fromContainerPixelToLatLng(new google.maps.Point(e.clientX - r.left, e.clientY - r.top));
    }

    function start(e) {
        e.preventDefault();
        dragging = true;
        ghost.style.display = "block";
        move(e);
        document.addEventListener("pointermove", move);
        document.addEventListener("pointerup", drop, {once: true});
        toast("Let go where Eardstapa should look from");
    }

    function move(e) {
        ghost.style.left = e.clientX + "px";
        ghost.style.top = e.clientY + "px";
    }

    function drop(e) {
        dragging = false;
        ghost.style.display = "none";
        document.removeEventListener("pointermove", move);
        var at = pointAt(e);
        if (!at) { toast(""); return; }
        place(at, 0);
        post(at, 0);
        aiming = at;
        toast("Move the mouse to choose which way it looks, and click. Esc keeps north.");
        map.setOptions({draggableCursor: "crosshair"});
        document.addEventListener("pointermove", aim);
        document.addEventListener("keydown", key);
        setTimeout(function () { document.addEventListener("click", fix, true); }, 0);
    }

    function heading(e) {
        var proj = overlay.getProjection(), r = map.getDiv().getBoundingClientRect();
        if (!proj || !aiming) return 0;
        var p = proj.fromLatLngToContainerPixel(aiming), dx = e.clientX - r.left - p.x, dy = e.clientY - r.top - p.y;
        if (Math.hypot(dx, dy) < 6) return 0;
        return ((Math.atan2(dx, -dy) * 180 / Math.PI) + (map.getHeading ? map.getHeading() || 0 : 0) + 360) % 360;
    }

    function aim(e) { if (aiming) place(aiming, heading(e)); }

    function fix(e) {
        e.stopPropagation();
        e.preventDefault();
        var h = heading(e);
        post(aiming, h);
        place(aiming, h);
        end("Eardstapa looks from here. Fly on in its window: W A S D, Space and Ctrl, = and - for the pace.");
    }

    function key(e) { if (e.key === "Escape") end("Eardstapa looks north from here."); }

    function end(text) {
        aiming = null;
        document.removeEventListener("pointermove", aim);
        document.removeEventListener("keydown", key);
        document.removeEventListener("click", fix, true);
        map.setOptions({draggableCursor: null});
        toast(text);
        setTimeout(function () { if (!aiming && !dragging) toast(""); }, 6000);
    }

    /** The figure where it was dropped, and a cone the way it looks. */
    function place(at, h) {
        if (!marker) {
            marker = new google.maps.Marker({map: map, clickable: false, zIndex: 900,
                icon: {url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg'" + FIGURE.slice(4)), anchor: new google.maps.Point(13, 32)}});
            cone = new google.maps.Polygon({map: map, clickable: false, strokeColor: "#c98a00", strokeWeight: 1, fillColor: "#f2b632", fillOpacity: 0.35, zIndex: 899});
        }
        marker.setPosition(at);
        // About 70 pixels long, whatever the zoom
        var g = google.maps.geometry && google.maps.geometry.spherical, far = 70 * 156543.03 * Math.cos(at.lat() * Math.PI / 180) / Math.pow(2, map.getZoom() || 15);
        if (g) cone.setPath([at, g.computeOffset(at, far, h - 30), g.computeOffset(at, far, h + 30)]);
    }

    function poll() {
        if (!window.simulator || !simulator.views || !simulator.views.map || !simulator.views.map.map || !window.google) return;
        if (!button) make();
        $.getJSON("/companion").done(function (r) {
            connected = !!(r && r.connected);
            button.parentNode.style.display = connected ? "flex" : "none";
            if (!connected && marker) { marker.setMap(null); cone.setMap(null); marker = null; }
        }).fail(function () { button.parentNode.style.display = "none"; });
    }

    setInterval(poll, 3000);
})();
