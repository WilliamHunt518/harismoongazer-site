// HARIS's own map: the part of the google.maps API that HARIS's pages use, drawn by MapLibre GL (WebGL) instead of Google.
//
// HARIS has about 45 files that talk to google.maps directly (markers, lines, shapes, overlays, events). Rather than change
// each, this file provides window.google.maps itself when HARIS draws its own map (theme/mapsapi.js decides, see
// theme/maplayer/README.md), so the same calls work with no Google script, no key and no internet. It is not a full copy
// of Google's API: what HARIS uses is here, what it doesn't is a harmless stand-in (Places, Directions, Street View...).
//
// How things are drawn:
//   - Map: a MapLibre map inside the page's map element, its tiles from HarisMap (theme/maplayer/harismap.js).
//   - Polyline, Polygon, Circle, Rectangle: one shared GeoJSON source per map, drawn by the graphics card in a few layers.
//   - visualization.HeatmapLayer and GroundOverlay: MapLibre's own heatmap and image layers.
//   - Marker, InfoWindow, OverlayView: page elements in "panes" over the map, laid out the way Google lays them out, so
//     code that reaches into a marker's <img> (HARIS rotates drone icons that way) or into getPanes() still works.
// Google's zoom levels are one more than MapLibre's (Google's tiles are 256 pixels across, MapLibre's world is 512), so every
// zoom that crosses this file is converted.
(function () {
    "use strict";
    if (window.google && window.google.maps && !window.google.maps.__haris) return;   // Google's own API is here: leave it
    var ml = window.maplibregl;
    if (!ml) { if (window.console) console.error("HARIS map: MapLibre did not load"); return; }

    var G = {__haris: true, version: "haris-maplibre"};
    window.google = window.google || {};
    window.google.maps = G;

    var nextId = 1;
    var raf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : function (f) { return setTimeout(f, 16); };
    function inherits(Child, Parent) { Child.prototype = Object.create(Parent.prototype); Child.prototype.constructor = Child; }
    function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
    function num(v, d) { v = typeof v === "function" ? v() : v; return typeof v === "number" && isFinite(v) ? v : d; }

    // ----- Events -----

    function listeners(obj, name, make) {
        var all = obj.__gcE || (make ? Object.defineProperty(obj, "__gcE", {value: {}, writable: true, enumerable: false}).__gcE : null);
        if (!all) return null;
        return all[name] || (make ? (all[name] = []) : null);
    }
    function MapsEventListener(obj, name, entry) { this.obj = obj; this.name = name; this.entry = entry; }
    MapsEventListener.prototype.remove = function () {
        var list = listeners(this.obj, this.name, false);
        if (list) { var i = list.indexOf(this.entry); if (i >= 0) list.splice(i, 1); }
        if (this.dom) this.dom();
    };
    var event = G.event = {
        addListener: function (obj, name, fn) {
            var entry = {fn: fn};
            listeners(obj, name, true).push(entry);
            if (obj && obj.__gcListening) obj.__gcListening(name);
            return new MapsEventListener(obj, name, entry);
        },
        addListenerOnce: function (obj, name, fn) {
            var l = event.addListener(obj, name, function () { l.remove(); return fn.apply(this, arguments); });
            return l;
        },
        addDomListener: function (el, name, fn, capture) {
            var l = new MapsEventListener({}, name, null);
            if (!el || !el.addEventListener) return l;
            var h = function (e) { return fn.call(el, e); };
            el.addEventListener(name, h, !!capture);
            l.dom = function () { el.removeEventListener(name, h, !!capture); };
            return l;
        },
        addDomListenerOnce: function (el, name, fn, capture) {
            var l = event.addDomListener(el, name, function (e) { l.remove(); return fn.call(el, e); }, capture);
            return l;
        },
        removeListener: function (l) { if (l && l.remove) l.remove(); },
        clearListeners: function (obj, name) { var list = listeners(obj, name, false); if (list) list.length = 0; },
        clearInstanceListeners: function (obj) { if (obj && obj.__gcE) obj.__gcE = {}; },
        hasListeners: function (obj, name) { var list = listeners(obj, name, false); return !!(list && list.length); },
        trigger: function (obj, name) {
            if (!obj) return;
            var args = Array.prototype.slice.call(arguments, 2);
            if (obj.__gcTrigger && obj.__gcTrigger(name, args) === false) return;
            var list = listeners(obj, name, false);
            if (!list || !list.length) return;
            list.slice().forEach(function (entry) {
                try { entry.fn.apply(obj, args); } catch (e) { if (window.console) console.error(e); }
            });
        }
    };
    function has(obj, name) { return event.hasListeners(obj, name); }

    // ----- MVCObject and MVCArray -----

    function MVCObject() {}
    G.MVCObject = MVCObject;
    MVCObject.prototype.get = function (k) {
        var b = this.__gcB && this.__gcB[k];
        return b ? b.t.get(b.k) : this[k];
    };
    MVCObject.prototype.set = function (k, v) {
        var b = this.__gcB && this.__gcB[k];
        if (b) { b.t.set(b.k, v); return; }
        this[k] = v;
        this.notify(k);
    };
    MVCObject.prototype.notify = function (k) {
        // As Google: a method named key_changed (or all lower case) is called, and the event is all lower case ("zindex_changed")
        var own = this[k + "_changed"] || this[k.toLowerCase() + "_changed"];
        if (typeof own === "function") own.call(this);
        if (this.changed !== MVCObject.prototype.changed) this.changed(k);
        event.trigger(this, k.toLowerCase() + "_changed");
        var bound = this.__gcBy && this.__gcBy[k];
        if (bound) bound.slice().forEach(function (x) { x.o.notify(x.k); });
    };
    MVCObject.prototype.changed = function () {};
    MVCObject.prototype.setValues = function (values) {
        if (!values) return;
        for (var k in values) {
            if (!Object.prototype.hasOwnProperty.call(values, k)) continue;
            var setter = this["set" + cap(k)];
            if (typeof setter === "function" && k !== "values" && k !== "options") setter.call(this, values[k]);
            else this.set(k, values[k]);
        }
    };
    MVCObject.prototype.bindTo = function (k, target, tk, noNotify) {
        tk = tk || k;
        this.unbind(k);
        if (!this.__gcB) Object.defineProperty(this, "__gcB", {value: {}, enumerable: false});
        this.__gcB[k] = {t: target, k: tk};
        if (!target.__gcBy) Object.defineProperty(target, "__gcBy", {value: {}, enumerable: false});
        (target.__gcBy[tk] = target.__gcBy[tk] || []).push({o: this, k: k});
        if (!noNotify) this.notify(k);
    };
    MVCObject.prototype.unbind = function (k) {
        var b = this.__gcB && this.__gcB[k];
        if (!b) return;
        var v = b.t.get(b.k), list = b.t.__gcBy && b.t.__gcBy[b.k];
        if (list) for (var i = list.length - 1; i >= 0; i--) if (list[i].o === this && list[i].k === k) list.splice(i, 1);
        delete this.__gcB[k];
        this[k] = v;
    };
    MVCObject.prototype.unbindAll = function () { if (this.__gcB) for (var k in this.__gcB) this.unbind(k); };
    MVCObject.prototype.addListener = function (name, fn) { return event.addListener(this, name, fn); };

    function accessors(proto, keys, convert) {
        keys.forEach(function (k) {
            var C = cap(k);
            if (!proto["get" + C]) proto["get" + C] = function () { return this.get(k); };
            if (!proto["set" + C]) proto["set" + C] = function (v) { this.set(k, convert && convert[k] ? convert[k](v) : v); };
        });
    }

    function MVCArray(array) {
        this.__a = array ? array.slice ? array.slice() : Array.prototype.slice.call(array) : [];
        this.set("length", this.__a.length);
    }
    inherits(MVCArray, MVCObject);
    G.MVCArray = MVCArray;
    MVCArray.prototype.getArray = function () { return this.__a; };
    MVCArray.prototype.getAt = function (i) { return this.__a[i]; };
    MVCArray.prototype.getLength = function () { return this.__a.length; };
    MVCArray.prototype.forEach = function (fn) { for (var i = 0; i < this.__a.length; i++) fn(this.__a[i], i); };
    MVCArray.prototype.setAt = function (i, v) {
        if (i >= this.__a.length) return this.insertAt(i, v);
        var old = this.__a[i]; this.__a[i] = v; event.trigger(this, "set_at", i, old);
    };
    MVCArray.prototype.insertAt = function (i, v) {
        this.__a.splice(i, 0, v); this.set("length", this.__a.length); event.trigger(this, "insert_at", i);
    };
    MVCArray.prototype.removeAt = function (i) {
        var old = this.__a.splice(i, 1)[0]; this.set("length", this.__a.length); event.trigger(this, "remove_at", i, old); return old;
    };
    MVCArray.prototype.push = function (v) { this.insertAt(this.__a.length, v); return this.__a.length; };
    MVCArray.prototype.pop = function () { return this.__a.length ? this.removeAt(this.__a.length - 1) : undefined; };
    MVCArray.prototype.clear = function () { while (this.__a.length) this.pop(); };

    // ----- Geometry values -----

    function LatLng(lat, lng, noWrap) {
        if (lat && typeof lat === "object") {
            var o = lat; noWrap = lng;
            lat = num(o.lat, NaN); lng = num(o.lng, NaN);
        }
        lat = Number(lat); lng = Number(lng);
        if (!noWrap) {
            lat = Math.max(-90, Math.min(90, lat));
            if (lng < -180 || lng >= 180) lng = ((lng + 180) % 360 + 360) % 360 - 180;
        }
        this.__lat = lat; this.__lng = lng;
    }
    G.LatLng = LatLng;
    LatLng.prototype.lat = function () { return this.__lat; };
    LatLng.prototype.lng = function () { return this.__lng; };
    LatLng.prototype.equals = function (o) { o = toLL(o); return !!o && Math.abs(o.lat() - this.__lat) < 1e-9 && Math.abs(o.lng() - this.__lng) < 1e-9; };
    LatLng.prototype.toString = function () { return "(" + this.__lat + ", " + this.__lng + ")"; };
    LatLng.prototype.toUrlValue = function (p) { p = p === undefined ? 6 : p; return +this.__lat.toFixed(p) + "," + +this.__lng.toFixed(p); };
    LatLng.prototype.toJSON = function () { return {lat: this.__lat, lng: this.__lng}; };
    function toLL(x) {
        if (!x) return null;
        if (x instanceof LatLng) return x;
        if (typeof x.lat === "function") return new LatLng(x.lat(), x.lng(), true);
        if (typeof x.lat === "number" || typeof x.lat === "string") return new LatLng(x.lat, x.lng, true);
        if (typeof x.latitude === "number") return new LatLng(x.latitude, x.longitude, true);
        return null;
    }
    G.__toLL = toLL;

    function LatLngBounds(sw, ne) {
        this.__s = 90; this.__n = -90; this.__w = 180; this.__e = -180;
        if (sw && !ne && typeof sw.north === "number") {
            this.__s = sw.south; this.__n = sw.north; this.__w = sw.west; this.__e = sw.east; return;
        }
        if (sw) this.extend(sw);
        if (ne) this.extend(ne);
    }
    G.LatLngBounds = LatLngBounds;
    LatLngBounds.prototype.extend = function (p) {
        p = toLL(p); if (!p) return this;
        this.__s = Math.min(this.__s, p.lat()); this.__n = Math.max(this.__n, p.lat());
        this.__w = Math.min(this.__w, p.lng()); this.__e = Math.max(this.__e, p.lng());
        return this;
    };
    LatLngBounds.prototype.isEmpty = function () { return this.__s > this.__n; };
    LatLngBounds.prototype.getSouthWest = function () { return new LatLng(this.__s, this.__w, true); };
    LatLngBounds.prototype.getNorthEast = function () { return new LatLng(this.__n, this.__e, true); };
    LatLngBounds.prototype.getCenter = function () { return new LatLng((this.__s + this.__n) / 2, (this.__w + this.__e) / 2, true); };
    LatLngBounds.prototype.contains = function (p) {
        p = toLL(p); return !!p && p.lat() >= this.__s && p.lat() <= this.__n && p.lng() >= this.__w && p.lng() <= this.__e;
    };
    LatLngBounds.prototype.intersects = function (o) {
        o = toBounds(o); return !this.isEmpty() && !o.isEmpty() && o.__s <= this.__n && o.__n >= this.__s && o.__w <= this.__e && o.__e >= this.__w;
    };
    LatLngBounds.prototype.union = function (o) {
        o = toBounds(o); if (o.isEmpty()) return this;
        this.extend(o.getSouthWest()); this.extend(o.getNorthEast()); return this;
    };
    LatLngBounds.prototype.equals = function (o) {
        o = toBounds(o); return o.__s === this.__s && o.__n === this.__n && o.__w === this.__w && o.__e === this.__e;
    };
    LatLngBounds.prototype.toSpan = function () { return new LatLng(this.__n - this.__s, this.__e - this.__w, true); };
    LatLngBounds.prototype.toJSON = function () { return {south: this.__s, west: this.__w, north: this.__n, east: this.__e}; };
    LatLngBounds.prototype.toString = function () { return "(" + this.getSouthWest() + ", " + this.getNorthEast() + ")"; };
    LatLngBounds.prototype.toUrlValue = function (p) { return this.getSouthWest().toUrlValue(p) + "," + this.getNorthEast().toUrlValue(p); };
    function toBounds(b) { return b instanceof LatLngBounds ? b : new LatLngBounds(b); }

    function Point(x, y) { this.x = x; this.y = y; }
    G.Point = Point;
    Point.prototype.equals = function (o) { return !!o && o.x === this.x && o.y === this.y; };
    Point.prototype.toString = function () { return "(" + this.x + ", " + this.y + ")"; };
    function Size(w, h, wu, hu) { this.width = w; this.height = h; this.widthUnit = wu; this.heightUnit = hu; }
    G.Size = Size;
    Size.prototype.equals = function (o) { return !!o && o.width === this.width && o.height === this.height; };
    Size.prototype.toString = function () { return "(" + this.width + ", " + this.height + ")"; };

    G.MarkerImage = function (url, size, origin, anchor, scaledSize) {
        return {url: url, size: size || undefined, origin: origin || undefined, anchor: anchor || undefined, scaledSize: scaledSize || undefined};
    };

    // ----- Constants -----

    G.MapTypeId = {ROADMAP: "roadmap", SATELLITE: "satellite", HYBRID: "hybrid", TERRAIN: "terrain"};
    G.ControlPosition = {TOP_LEFT: 1, TOP_CENTER: 2, TOP: 2, TOP_RIGHT: 3, LEFT_CENTER: 4, LEFT_TOP: 5, LEFT: 5, LEFT_BOTTOM: 6,
        RIGHT_TOP: 7, RIGHT: 7, RIGHT_CENTER: 8, RIGHT_BOTTOM: 9, BOTTOM_LEFT: 10, BOTTOM_CENTER: 11, BOTTOM: 11, BOTTOM_RIGHT: 12,
        CENTER: 13, BLOCK_START_INLINE_START: 14, BLOCK_START_INLINE_CENTER: 15, BLOCK_START_INLINE_END: 16,
        INLINE_START_BLOCK_CENTER: 17, INLINE_START_BLOCK_START: 18, INLINE_START_BLOCK_END: 19, INLINE_END_BLOCK_START: 20,
        INLINE_END_BLOCK_CENTER: 21, INLINE_END_BLOCK_END: 22, BLOCK_END_INLINE_START: 23, BLOCK_END_INLINE_CENTER: 24,
        BLOCK_END_INLINE_END: 25};
    G.SymbolPath = {CIRCLE: 0, FORWARD_CLOSED_ARROW: 1, FORWARD_OPEN_ARROW: 2, BACKWARD_CLOSED_ARROW: 3, BACKWARD_OPEN_ARROW: 4};
    var SYMBOL_PATHS = {
        0: "M -1,0 A 1,1 0 1 0 1,0 A 1,1 0 1 0 -1,0 Z",
        1: "M 0,-2 L 1.5,1 L -1.5,1 Z",
        2: "M -1.5,1 L 0,-2 L 1.5,1",
        3: "M 0,2 L 1.5,-1 L -1.5,-1 Z",
        4: "M -1.5,-1 L 0,2 L 1.5,-1"
    };
    G.Animation = {BOUNCE: 1, DROP: 2};
    G.StrokePosition = {CENTER: 0, INSIDE: 1, OUTSIDE: 2};
    G.MapTypeControlStyle = {DEFAULT: 0, HORIZONTAL_BAR: 1, DROPDOWN_MENU: 2};
    G.ZoomControlStyle = {DEFAULT: 0, SMALL: 1, LARGE: 2};
    G.GestureHandling = {AUTO: "auto", COOPERATIVE: "cooperative", GREEDY: "greedy", NONE: "none"};
    G.RenderingType = {RASTER: "RASTER", VECTOR: "VECTOR", UNINITIALIZED: "UNINITIALIZED"};
    G.CollisionBehavior = {REQUIRED: "REQUIRED", OPTIONAL_AND_HIDES_LOWER_PRIORITY: "OPTIONAL_AND_HIDES_LOWER_PRIORITY"};

    // ----- Spherical geometry (Google's radius) -----

    var R = 6378137, rad = Math.PI / 180;
    var spherical = {
        computeDistanceBetween: function (a, b, r) {
            a = toLL(a); b = toLL(b); r = r || R;
            var p1 = a.lat() * rad, p2 = b.lat() * rad, dp = p2 - p1, dl = (b.lng() - a.lng()) * rad;
            var h = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
            return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
        },
        computeHeading: function (a, b) {
            a = toLL(a); b = toLL(b);
            var p1 = a.lat() * rad, p2 = b.lat() * rad, dl = (b.lng() - a.lng()) * rad;
            var h = Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / rad;
            return h >= 180 ? h - 360 : h < -180 ? h + 360 : h;
        },
        computeOffset: function (from, distance, heading, r) {
            from = toLL(from); r = r || R;
            var d = distance / r, h = heading * rad, p1 = from.lat() * rad, l1 = from.lng() * rad;
            var p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(h));
            var l2 = l1 + Math.atan2(Math.sin(h) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
            return new LatLng(p2 / rad, l2 / rad);
        },
        computeOffsetOrigin: function (to, distance, heading, r) {
            return spherical.computeOffset(to, distance, heading + 180, r);
        },
        interpolate: function (a, b, f) {
            a = toLL(a); b = toLL(b);
            return new LatLng(a.lat() + (b.lat() - a.lat()) * f, a.lng() + (b.lng() - a.lng()) * f);
        },
        computeLength: function (path, r) {
            var p = pathArray(path), s = 0;
            for (var i = 1; i < p.length; i++) s += spherical.computeDistanceBetween(p[i - 1], p[i], r);
            return s;
        },
        computeSignedArea: function (path, r) {
            var p = pathArray(path), s = 0; r = r || R;
            for (var i = 0; i < p.length; i++) {
                var a = p[i], b = p[(i + 1) % p.length];
                s += (b.lng() - a.lng()) * rad * (2 + Math.sin(a.lat() * rad) + Math.sin(b.lat() * rad));
            }
            return -s * r * r / 2;
        },
        computeArea: function (path, r) {
            if (path instanceof Circle) { var c = path.getRadius(); return Math.PI * c * c; }
            if (path instanceof LatLngBounds || (path && typeof path.north === "number")) {
                var b = toBounds(path);
                path = [b.getSouthWest(), new LatLng(b.__s, b.__e), b.getNorthEast(), new LatLng(b.__n, b.__w)];
            }
            return Math.abs(spherical.computeSignedArea(path, r));
        }
    };
    function pathArray(path) {
        if (!path) return [];
        var a = path.getArray ? path.getArray() : path;
        return a.map(toLL).filter(Boolean);
    }
    var poly = {
        containsLocation: function (p, polygon) {
            p = toLL(p);
            var ring = pathArray(polygon.getPath ? polygon.getPath() : polygon), x = p.lng(), y = p.lat(), inside = false;
            for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                var xi = ring[i].lng(), yi = ring[i].lat(), xj = ring[j].lng(), yj = ring[j].lat();
                if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
            }
            return inside;
        },
        isLocationOnEdge: function (p, polyline, tol) {
            p = toLL(p); tol = tol || 1e-9;
            var a = pathArray(polyline.getPath ? polyline.getPath() : polyline);
            for (var i = 1; i < a.length; i++) {
                var ax = a[i - 1].lng(), ay = a[i - 1].lat(), bx = a[i].lng(), by = a[i].lat();
                var dx = bx - ax, dy = by - ay, t = dx || dy ? ((p.lng() - ax) * dx + (p.lat() - ay) * dy) / (dx * dx + dy * dy) : 0;
                t = Math.max(0, Math.min(1, t));
                if (Math.hypot(ax + t * dx - p.lng(), ay + t * dy - p.lat()) <= tol) return true;
            }
            return false;
        }
    };
    var encoding = {
        decodePath: function (s) {
            var out = [], i = 0, lat = 0, lng = 0;
            while (i < s.length) {
                var v = [0, 0];
                for (var k = 0; k < 2; k++) {
                    var shift = 0, result = 0, b;
                    do { b = s.charCodeAt(i++) - 63; result |= (b & 31) << shift; shift += 5; } while (b >= 32);
                    v[k] = result & 1 ? ~(result >> 1) : result >> 1;
                }
                lat += v[0]; lng += v[1];
                out.push(new LatLng(lat / 1e5, lng / 1e5));
            }
            return out;
        },
        encodePath: function (path) {
            var p = pathArray(path), out = "", pl = 0, pg = 0;
            function enc(v) { v = v < 0 ? ~(v << 1) : v << 1; var s = ""; while (v >= 32) { s += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); }
            p.forEach(function (q) { var la = Math.round(q.lat() * 1e5), lo = Math.round(q.lng() * 1e5); out += enc(la - pl) + enc(lo - pg); pl = la; pg = lo; });
            return out;
        }
    };
    G.geometry = {spherical: spherical, poly: poly, encoding: encoding};

    // ----- Projection helpers -----

    function mercY(lat) {
        var s = Math.sin(Math.max(-85.0511, Math.min(85.0511, lat)) * rad);
        return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    }
    function unmercY(y) { return 360 / Math.PI * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - 90; }
    // Google's world coordinates: 0..256 at zoom 0
    var worldProjection = {
        fromLatLngToPoint: function (ll, p) {
            ll = toLL(ll); p = p || new Point(0, 0);
            p.x = (ll.lng() + 180) / 360 * 256; p.y = mercY(ll.lat()) * 256; return p;
        },
        fromPointToLatLng: function (p, noWrap) { return new LatLng(unmercY(p.y / 256), p.x / 256 * 360 - 180, noWrap); },
        getWorldWidth: function () { return 256; }
    };

    // ----- Map -----

    var panesOrder = ["mapPane", "overlayLayer", "overlayShadow", "markerLayer", "overlayImage", "floatShadow", "overlayMouseTarget", "floatPane"];

    function Map(div, opts) {
        opts = opts || {};
        var self = this;
        this.__id = nextId++;
        this.__div = div;
        this.__ready = false;
        this.__queue = [];
        this.__vectors = {};
        this.__markers = {};
        this.__overlays = {};
        this.__vecDirty = false;
        if (div && window.getComputedStyle && getComputedStyle(div).position === "static") div.style.position = "relative";
        var inner = document.createElement("div");
        inner.className = "gc-map";
        inner.style.cssText = "position:absolute;left:0;top:0;right:0;bottom:0;overflow:hidden";
        div.appendChild(inner);
        this.__inner = inner;
        var center = toLL(opts.center) || new LatLng(0, 0);
        this.center = center;
        this.zoom = num(opts.zoom, 2);
        this.mapTypeId = opts.mapTypeId || "roadmap";
        var HM = window.HarisMap;
        this.__ml = new ml.Map({
            container: inner,
            style: HM ? HM.style(this.mapTypeId) : {version: 8, sources: {}, layers: [{id: "bg", type: "background", paint: {"background-color": "#e6ecf0"}}]},
            center: [center.lng(), center.lat()],
            zoom: Math.max(0, this.zoom - 1),
            minZoom: opts.minZoom != null ? Math.max(0, opts.minZoom - 1) : 0,
            maxZoom: opts.maxZoom != null ? opts.maxZoom - 1 : 22,
            maxPitch: 70,
            dragRotate: false,
            pitchWithRotate: false,
            touchPitch: false,
            boxZoom: false,
            fadeDuration: 0,
            attributionControl: {compact: true},
            doubleClickZoom: !opts.disableDoubleClickZoom,
            scrollZoom: opts.scrollwheel !== false && opts.gestureHandling !== "none",
            dragPan: opts.draggable !== false && opts.gestureHandling !== "none",
            keyboard: opts.keyboardShortcuts !== false,
            canvasContextAttributes: {preserveDrawingBuffer: !!(HM && HM.keepPictures)},
            transformRequest: HM && HM.transformRequest
        });
        var m = this.__ml;
        if (m.touchZoomRotate) m.touchZoomRotate.disableRotation();
        m.__gc = this;
        (window.__mgMaps = window.__mgMaps || []).push(this);
        if (HM) this.__base = HM.current;

        // Panes, laid over the map the way Google lays them, inside MapLibre's canvas container so drags start the map
        var root = this.__root = document.createElement("div");
        root.className = "gc-panes";
        root.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2;will-change:transform";
        var panes = this.__panes = {};
        panesOrder.forEach(function (name, i) {
            var p = document.createElement("div");
            p.className = "gc-pane gc-" + name;
            p.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;z-index:" + (100 + i);
            root.appendChild(p);
            panes[name] = p;
        });
        m.getCanvasContainer().appendChild(root);
        this.__anchor = null;

        // Controls in the corners and along the edges, as Google's map.controls[position]
        this.controls = [];
        var holder = this.__controls = document.createElement("div");
        holder.className = "gc-controls";
        inner.appendChild(holder);
        Object.keys(G.ControlPosition).forEach(function (name) {
            var pos = G.ControlPosition[name];
            if (self.controls[pos]) return;
            var arr = self.controls[pos] = new MVCArray();
            var box = document.createElement("div");
            box.className = "gc-ctl gc-ctl-" + pos;
            holder.appendChild(box);
            var sync = function () {
                while (box.firstChild) box.removeChild(box.firstChild);
                arr.forEach(function (el) { if (el && el.nodeType) box.appendChild(el); });
            };
            event.addListener(arr, "insert_at", sync);
            event.addListener(arr, "remove_at", sync);
            event.addListener(arr, "set_at", sync);
        });
        this.overlayMapTypes = new MVCArray();
        ["insert_at", "remove_at", "set_at"].forEach(function (n) { event.addListener(self.overlayMapTypes, n, function () { self.__syncOverlayTypes(); }); });
        this.mapTypes = new MVCObject();
        this.data = new DataStub();
        this.__streetView = new StreetViewStub();

        var ui = function (name) { return opts[name] === true || (!opts.disableDefaultUI && opts[name] !== false); };
        var corner = function (o, d) {
            var p = o && o.position, P = G.ControlPosition;
            if (p == null) return d;
            if ([P.TOP_LEFT, P.LEFT_TOP, P.TOP_CENTER, P.LEFT_CENTER].indexOf(p) >= 0) return "top-left";
            if ([P.TOP_RIGHT, P.RIGHT_TOP, P.RIGHT_CENTER].indexOf(p) >= 0) return "top-right";
            if ([P.BOTTOM_LEFT, P.LEFT_BOTTOM, P.BOTTOM_CENTER].indexOf(p) >= 0) return "bottom-left";
            return "bottom-right";
        };
        if (ui("zoomControl")) m.addControl(new ml.NavigationControl({showCompass: false}), corner(opts.zoomControlOptions, "bottom-right"));
        if (opts.fullscreenControl === true && ml.FullscreenControl) m.addControl(new ml.FullscreenControl({container: div}), corner(opts.fullscreenControlOptions, "top-right"));
        if (HM && HM.addControls) HM.addControls(this, opts);
        // The map's credits start folded to the small (i), which opens them (Will, 31 Dec: the open box covered the
        // corner view). MapLibre unfolds them whenever the map first gets narrow or wide; folded again until the (i) is
        // pressed. They stay one press away, as OpenStreetMap's and Esri's terms ask.
        (function foldCredits() {
            var box = div.querySelector(".maplibregl-ctrl-attrib");
            if (!box || !window.MutationObserver) return;
            var opened = false;
            box.addEventListener("click", function (e) { if (e.target.closest && e.target.closest(".maplibregl-ctrl-attrib-button")) opened = !box.classList.contains("maplibregl-compact-show"); }, true);
            var fold = function () {
                if (opened || !box.classList.contains("maplibregl-compact-show")) return;
                box.classList.remove("maplibregl-compact-show");
                box.removeAttribute("open");
            };
            new MutationObserver(fold).observe(box, {attributes: true, attributeFilter: ["class", "open"]});
            fold();
        })();
        if (opts.scaleControl && ml.ScaleControl) m.addControl(new ml.ScaleControl(), "bottom-left");

        // Ready as soon as the style is read, not when every first tile has come (with no internet that can take a while)
        m.once("style.load", function () {
            self.__ready = true;
            self.__setupLayers();
            var q = self.__queue; self.__queue = [];
            q.forEach(function (f) { try { f(); } catch (e) { if (window.console) console.error(e); } });
            self.__reanchor();
            event.trigger(self, "projection_changed");
            event.trigger(self, "tilesloaded");
            event.trigger(self, "idle");
        });
        m.on("style.load", function () { if (self.__ready && !m.getLayer("gc-fill")) self.__restyle(); });
        var lastZoom = m.getZoom(), moved = false;
        m.on("move", function () {
            moved = true;
            var z = m.getZoom();
            self.__position();
            self.center = self.getCenter();
            event.trigger(self, "center_changed");
            event.trigger(self, "bounds_changed");
            if (z !== lastZoom) { lastZoom = z; self.zoom = z + 1; }
        });
        m.on("zoomend", function () { event.trigger(self, "zoom_changed"); });
        m.on("rotate", function () { event.trigger(self, "heading_changed"); });
        m.on("pitch", function () { event.trigger(self, "tilt_changed"); });
        // Once the view settles, fetch the background just around it too, so a drag shows the next area at once
        m.on("idle", function () { clearTimeout(self.__prefetchT); self.__prefetchT = setTimeout(function () { self.__prefetch(); }, 400); });
        m.on("moveend", function () {
            if (!moved) return;
            moved = false;
            event.trigger(self, "idle");
        });
        m.on("resize", function () { self.__reanchor(); event.trigger(self, "bounds_changed"); });
        m.on("dragstart", function () { event.trigger(self, "dragstart"); });
        m.on("drag", function () { event.trigger(self, "drag"); });
        m.on("dragend", function () { event.trigger(self, "dragend"); });
        this.__bindMouse();
        if (window.ResizeObserver) new ResizeObserver(function () { self.__resizeSoon(); }).observe(inner);
        this.setValues(filterOpts(opts));
        this.__applyOptions(opts);
    }
    inherits(Map, MVCObject);
    G.Map = Map;
    G.Map.DEMO_MAP_ID = "DEMO_MAP_ID";

    function filterOpts(opts) {
        var o = {};
        for (var k in opts) if (["center", "zoom", "mapTypeId"].indexOf(k) < 0) o[k] = opts[k];
        return o;
    }
    Map.prototype.__when = function (f) { if (this.__ready) f(); else this.__queue.push(f); };
    Map.prototype.__gcTrigger = function (name) {
        if (name === "resize") this.__resizeSoon();
    };
    // One resize a frame however many ask (the page's layout, the panel, the dock and the size watcher all do at once):
    // each redraws every marker and repaints the heat maps
    Map.prototype.__resizeSoon = function () {
        if (this.__resizing) return;
        var self = this;
        this.__resizing = true;
        // (no frames come while the window is hidden or minimised: a timer then, or the map keeps a wrong size till shown)
        var later = !document.hidden && window.requestAnimationFrame ? window.requestAnimationFrame : function (f) { setTimeout(f, 16); };
        later(function () { self.__resizing = false; self.__ml.resize(); });
    };
    Map.prototype.getDiv = function () { return this.__div; };
    Map.prototype.getCenter = function () { var c = this.__ml.getCenter(); return new LatLng(c.lat, c.lng); };
    Map.prototype.setCenter = function (c) {
        c = toLL(c); if (!c) return;
        // The same place again (the page does that after every resize): a jump there still redrew every marker
        var now = this.__ml.getCenter();
        if (Math.abs(now.lng - c.lng()) < 1e-10 && Math.abs(now.lat - c.lat()) < 1e-10) { this.center = c; return; }
        this.__ml.jumpTo({center: [c.lng(), c.lat()]}); this.center = c;
    };
    Map.prototype.panTo = function (c) {
        c = toLL(c); if (!c) return;
        var m = this.__ml, p = m.project([c.lng(), c.lat()]), sz = this.__size();
        var far = Math.abs(p.x - sz.w / 2) > sz.w * 1.5 || Math.abs(p.y - sz.h / 2) > sz.h * 1.5;
        if (far) m.jumpTo({center: [c.lng(), c.lat()]}); else m.easeTo({center: [c.lng(), c.lat()], duration: 300});
    };
    Map.prototype.panBy = function (x, y) { this.__ml.panBy([x, y], {duration: 200}); };
    Map.prototype.getZoom = function () { return this.__ml.getZoom() + 1; };
    Map.prototype.setZoom = function (z) {
        z = Number(z); if (!isFinite(z)) return;
        this.__ml.jumpTo({zoom: Math.max(0, z - 1)});
        this.zoom = z;
    };
    Map.prototype.getBounds = function () {
        var b = this.__ml.getBounds();
        return new LatLngBounds(new LatLng(b.getSouth(), b.getWest(), true), new LatLng(b.getNorth(), b.getEast(), true));
    };
    Map.prototype.fitBounds = function (bounds, padding) {
        var b = toBounds(bounds); if (b.isEmpty()) return;
        var pad = typeof padding === "number" ? padding : padding && typeof padding === "object" ? padding : 20;
        var m = this.__ml, cv = m.getCanvas();
        if (!cv.clientWidth || !cv.clientHeight) {
            m.jumpTo({center: [(b.__w + b.__e) / 2, (b.__s + b.__n) / 2]});
            return;
        }
        if (typeof pad === "number") pad = Math.min(pad, cv.clientWidth / 3, cv.clientHeight / 3);
        try { m.fitBounds([[b.__w, b.__s], [b.__e, b.__n]], {padding: pad, duration: 0, maxZoom: 21}); }
        catch (e) { m.jumpTo({center: [(b.__w + b.__e) / 2, (b.__s + b.__n) / 2]}); }
    };
    Map.prototype.panToBounds = function (b) { var c = toBounds(b).getCenter(); this.panTo(c); };
    Map.prototype.getHeading = function () { return (this.__ml.getBearing() + 360) % 360; };
    Map.prototype.setHeading = function (h) { this.__ml.setBearing(Number(h) || 0); };
    Map.prototype.getTilt = function () { return this.__ml.getPitch(); };
    Map.prototype.setTilt = function (t) { this.__ml.setPitch(Math.max(0, Math.min(67.5, Number(t) || 0))); };
    Map.prototype.moveCamera = function (c) {
        var o = {};
        if (c.center) { var ll = toLL(c.center); o.center = [ll.lng(), ll.lat()]; }
        if (c.zoom != null) o.zoom = Math.max(0, c.zoom - 1);
        if (c.heading != null) o.bearing = c.heading;
        if (c.tilt != null) o.pitch = Math.min(67.5, c.tilt);
        this.__ml.jumpTo(o);
    };
    Map.prototype.getMapTypeId = function () { return this.mapTypeId; };
    Map.prototype.setMapTypeId = function (id) {
        if (!id || id === this.mapTypeId) return;
        this.mapTypeId = id;
        if (window.HarisMap) window.HarisMap.useBasemap(this, id);
        event.trigger(this, "maptypeid_changed");
    };
    Map.prototype.getProjection = function () { return worldProjection; };
    Map.prototype.getStreetView = function () { return this.__streetView; };
    Map.prototype.setStreetView = function () {};
    Map.prototype.setClickableIcons = function () {};
    Map.prototype.getClickableIcons = function () { return false; };
    Map.prototype.getRenderingType = function () { return "VECTOR"; };
    Map.prototype.getMapCapabilities = function () { return {isAdvancedMarkersAvailable: false, isDataDrivenStylingAvailable: false}; };
    Map.prototype.setOptions = function (opts) {
        if (!opts) return;
        if (opts.center) this.setCenter(opts.center);
        if (opts.zoom != null) this.setZoom(opts.zoom);
        if (opts.mapTypeId) this.setMapTypeId(opts.mapTypeId);
        if (opts.heading != null) this.setHeading(opts.heading);
        if (opts.tilt != null) this.setTilt(opts.tilt);
        this.setValues(filterOpts(opts));
        this.__applyOptions(opts);
    };
    Map.prototype.__applyOptions = function (o) {
        var m = this.__ml;
        function toggle(h, on) { if (!h) return; if (on) h.enable(); else h.disable(); }
        if ("draggable" in o) toggle(m.dragPan, o.draggable !== false);
        if ("scrollwheel" in o) toggle(m.scrollZoom, o.scrollwheel !== false);
        if ("disableDoubleClickZoom" in o) toggle(m.doubleClickZoom, !o.disableDoubleClickZoom);
        if ("keyboardShortcuts" in o) toggle(m.keyboard, o.keyboardShortcuts !== false);
        if ("gestureHandling" in o) {
            var on = o.gestureHandling !== "none";
            toggle(m.dragPan, on); toggle(m.scrollZoom, on); toggle(m.touchZoomRotate, on);
        }
        if ("minZoom" in o && o.minZoom != null) m.setMinZoom(Math.max(0, o.minZoom - 1));
        if ("maxZoom" in o && o.maxZoom != null) m.setMaxZoom(o.maxZoom - 1);
        if ("draggableCursor" in o) m.getCanvas().style.cursor = o.draggableCursor || "";
        if ("backgroundColor" in o && o.backgroundColor) this.__inner.style.background = o.backgroundColor;
    };

    // Div pixels, as Google's OverlayView sees them: fixed to the map while it pans (the panes move instead), reset when
    // the zoom, size or tilt changes.
    Map.prototype.__world = function (lng, lat, z) {
        var s = 512 * Math.pow(2, z);
        return {x: (lng + 180) / 360 * s, y: mercY(lat) * s};
    };
    // The map's size in CSS pixels, from MapLibre's own record of it: reading the canvas's clientWidth makes the browser
    // lay the page out again whenever anything changed since, which during a resize, after every marker moved, took seconds
    Map.prototype.__size = function () {
        var t = this.__ml.transform;
        if (t && t.width > 0 && t.height > 0) return {w: t.width, h: t.height};
        var cv = this.__ml.getCanvas();
        return {w: cv.clientWidth, h: cv.clientHeight};
    };
    // The basemap's tiles for one screen's width all round the view, at the zoom shown, fetched quietly (at most 4 at a
    // time, 160 a settle, nearest first): they land in the browser's cache (HARIS's tiles may be kept a day) and in HARIS's own copy of
    // OpenStreetMap's, so the map finds them when it pans there. Not for map files, which are on this computer anyway.
    var prefetched = {}, prefetchQueue = [], prefetching = 0;
    function prefetchNext() {
        while (prefetching < 4 && prefetchQueue.length) {
            var u = prefetchQueue.shift();
            prefetching++;
            fetch(u, {credentials: "same-origin"}).catch(function () {}).then(function () { prefetching--; prefetchNext(); });
        }
    }
    Map.prototype.__prefetch = function () {
        var m = this.__ml;
        // The big map only: the corner views are small and follow a drone
        if (document.hidden || !m.isStyleLoaded() || m.getPitch() || m.getBearing() || this.__size().w < 600) return;
        var src = m.getStyle().sources.base;
        if (!src || src.type !== "raster" || !src.tiles || !src.tiles.length || /^pmtiles:/.test(src.tiles[0])) return;
        var tpl = src.tiles[0], ts = src.tileSize || 512, max = src.maxzoom != null ? src.maxzoom : 19;
        var z = Math.max(0, Math.min(max, Math.round(m.getZoom() + Math.log2(512 / ts))));
        var n = Math.pow(2, z), sz = this.__size(), tl = this.__topLeftWorld();
        // world pixels at the map's zoom -> tile numbers at z
        var px = 512 * Math.pow(2, tl.z) / n;
        var x0 = Math.floor((tl.x - sz.w) / px), x1 = Math.floor((tl.x + 2 * sz.w) / px);
        var y0 = Math.max(0, Math.floor((tl.y - sz.h) / px)), y1 = Math.min(n - 1, Math.floor((tl.y + 2 * sz.h) / px));
        var vx0 = Math.floor(tl.x / px), vx1 = Math.floor((tl.x + sz.w) / px), vy0 = Math.floor(tl.y / px), vy1 = Math.floor((tl.y + sz.h) / px);
        var cx = (vx0 + vx1) / 2, cy = (vy0 + vy1) / 2, list = [];
        for (var x = x0; x <= x1; x++) for (var y = y0; y <= y1; y++) {
            if (x >= vx0 && x <= vx1 && y >= vy0 && y <= vy1) continue;      // on the screen: the map has fetched those
            var wx = ((x % n) + n) % n;
            var u = tpl.replace("{z}", z).replace("{x}", wx).replace("{y}", y);
            if (prefetched[u]) continue;
            list.push({u: u, d: Math.abs(x - cx) + Math.abs(y - cy)});
        }
        list.sort(function (a, b) { return a.d - b.d; });
        list.slice(0, 160).forEach(function (t) { prefetched[t.u] = 1; prefetchQueue.push(t.u); });
        prefetchNext();
    };
    Map.prototype.__topLeftWorld = function () {
        var m = this.__ml, c = m.getCenter(), z = m.getZoom(), w = this.__world(c.lng, c.lat, z), sz = this.__size();
        return {x: w.x - sz.w / 2, y: w.y - sz.h / 2, z: z};
    };
    Map.prototype.__flat = function () { var m = this.__ml; return !m.getPitch() && !m.getBearing(); };
    Map.prototype.__reanchor = function () {
        this.__anchor = this.__flat() ? this.__topLeftWorld() : null;
        this.__root.style.transform = "";
        this.__drawAll();
    };
    Map.prototype.__position = function () {
        var a = this.__anchor;
        if (!a || !this.__flat()) { this.__reanchor(); return; }
        var now = this.__topLeftWorld();
        if (Math.abs(now.z - a.z) > 1e-9) { this.__reanchor(); return; }
        this.__root.style.transform = "translate(" + Math.round(a.x - now.x) + "px," + Math.round(a.y - now.y) + "px)";
        if (this.__tileLayers && this.__tileLayers.length) this.__drawTiles();
    };
    Map.prototype.__divPixel = function (ll) {
        var a = this.__anchor, m = this.__ml;
        if (!a) { var p = m.project([ll.lng(), ll.lat()]); return new Point(p.x, p.y); }
        var w = this.__world(ll.lng(), ll.lat(), a.z);
        return new Point(w.x - a.x, w.y - a.y);
    };
    Map.prototype.__fromDivPixel = function (p) {
        var a = this.__anchor;
        if (!a) { var q = this.__ml.unproject([p.x, p.y]); return new LatLng(q.lat, q.lng); }
        var s = 512 * Math.pow(2, a.z), x = (p.x + a.x) / s, y = (p.y + a.y) / s;
        return new LatLng(unmercY(y), x * 360 - 180);
    };
    Map.prototype.__overlayProjection = function () {
        var self = this, m = this.__ml;
        return this.__proj || (this.__proj = {
            fromLatLngToDivPixel: function (ll) { ll = toLL(ll); return ll ? self.__divPixel(ll) : null; },
            fromDivPixelToLatLng: function (p, noWrap) { return self.__fromDivPixel(p); },
            fromLatLngToContainerPixel: function (ll) { ll = toLL(ll); if (!ll) return null; var p = m.project([ll.lng(), ll.lat()]); return new Point(p.x, p.y); },
            fromContainerPixelToLatLng: function (p) { var q = m.unproject([p.x, p.y]); return new LatLng(q.lat, q.lng); },
            getWorldWidth: function () { return 512 * Math.pow(2, m.getZoom()); },
            getVisibleRegion: function () {
                var b = self.getBounds();
                return {latLngBounds: b, nearLeft: new LatLng(b.__s, b.__w), nearRight: new LatLng(b.__s, b.__e), farLeft: new LatLng(b.__n, b.__w), farRight: new LatLng(b.__n, b.__e)};
            }
        });
    };
    Map.prototype.__drawAll = function () {
        var k;
        this.__drawTiles();
        for (k in this.__markers) this.__markers[k].__place();
        for (k in this.__overlays) this.__overlays[k].__drawNow();
        // With many lines open for editing their handles show only close in: when that changes, make or take them away
        this.__syncHandles();
        for (k in this.__vectors) if (this.__vectors[k].__handles && this.__vectors[k].__handles.length) this.__vectors[k].__moveHandles();
    };
    // Whether editing handles are drawn: always with a few editable shapes; with more than 30 (a big swarm's allocation
    // lines in Task Edit) only from zoom 18 (Google's), since hundreds of handles crowd the map and slow the page
    Map.prototype.__syncHandles = function () {
        var ok = this.__handlesShown();
        if (ok === this.__handlesWereShown) return;
        this.__handlesWereShown = ok;
        for (var k in this.__vectors) if (this.__vectors[k].get("editable")) this.__vectors[k].__editHandles(true);
    };
    Map.prototype.__handlesShown = function () {
        var now = Date.now();
        if (this.__editCountAt == null || now - this.__editCountAt > 250) {
            var n = 0;
            for (var k in this.__vectors) if (this.__vectors[k].get("editable") && this.__vectors[k].get("visible") !== false) n++;
            this.__editCount = n;
            this.__editCountAt = now;
        }
        return this.__editCount <= 30 || this.getZoom() >= 18;
    };

    // Mouse: overlays drawn by the graphics card (shapes, ground overlays) take their own clicks first, as on Google
    Map.prototype.__bindMouse = function () {
        var self = this, m = this.__ml, hover = null;
        function llOf(e) { return new LatLng(e.lngLat.lat, e.lngLat.lng); }
        function mev(e) {
            var ll = llOf(e);
            return {latLng: ll, pixel: new Point(e.point.x, e.point.y), domEvent: e.originalEvent,
                stop: function () { if (e.originalEvent) e.originalEvent.stopPropagation(); }};
        }
        function hit(e) {
            if (!self.__ready) return null;
            var layers = ["gc-fill", "gc-line", "gc-line-dash", "gc-hit"].filter(function (l) { return m.getLayer(l); });
            if (!layers.length) return null;
            var b = [[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]];
            var fs = m.queryRenderedFeatures(b, {layers: layers}), best = null, bz = -Infinity;
            for (var i = 0; i < fs.length; i++) {
                var o = self.__vectors[fs[i].properties.oid];
                if (!o || !o.__clickable()) continue;
                if (fs[i].layer.id === "gc-fill" && !o.__containsPoint(e)) continue;
                var z = o.__z();
                if (z >= bz) { bz = z; best = o; }
            }
            return best;
        }
        // Markers drawn by the graphics card (many markers on the map, see Map.__gpuMarkers) take clicks before shapes
        function markerHit(e) {
            if (!self.__gpuOn || !m.getLayer("gc-marks")) return null;
            var b = [[e.point.x - 2, e.point.y - 2], [e.point.x + 2, e.point.y + 2]];
            var fs = m.queryRenderedFeatures(b, {layers: ["gc-marks"]}), best = null, bz = -Infinity;
            for (var i = 0; i < fs.length; i++) {
                var mk = self.__markers[fs[i].properties.mid];
                if (!mk || mk.get("clickable") === false && !mk.get("draggable")) continue;
                if (fs[i].properties.z >= bz) { bz = fs[i].properties.z; best = mk; }
            }
            return best;
        }
        function send(name, e) {
            var mk = markerHit(e);
            if (mk) { if (!e.originalEvent || e.originalEvent.type !== "contextmenu" || name === "rightclick") mk.__dom(name === "rightclick" ? "contextmenu" : name, e.originalEvent || {stopPropagation: function () {}, preventDefault: function () {}}); return; }
            var o = hit(e), ev = mev(e);
            if (o) {
                if (o.__vertexEvent) ev = o.__vertexEvent(ev);
                event.trigger(o, name, ev);
                return;
            }
            event.trigger(self, name, ev);
        }
        m.on("click", function (e) { if (!self.__suppressClick) send("click", e); self.__suppressClick = false; });
        m.on("dblclick", function (e) { send("dblclick", e); });
        m.on("contextmenu", function (e) { if (markerHit(e)) { send("rightclick", e); return; } send("rightclick", e); send("contextmenu", e); });
        m.on("mousedown", function (e) {
            var mk = markerHit(e);
            if (mk) {
                if (mk.get("draggable") && e.originalEvent && e.originalEvent.button === 0) { e.preventDefault(); mk.__drag(e.originalEvent); }
                event.trigger(mk, "mousedown", {latLng: mk.getPosition(), domEvent: e.originalEvent});
                return;
            }
            var o = hit(e);
            if (o && o.__startDrag && o.get("draggable")) { o.__startDrag(e, mev(e)); return; }
            if (o) event.trigger(o, "mousedown", mev(e)); else event.trigger(self, "mousedown", mev(e));
        });
        m.on("mouseup", function (e) { var o = hit(e); event.trigger(o || self, "mouseup", mev(e)); });
        m.on("mousemove", function (e) {
            event.trigger(self, "mousemove", mev(e));
            var o = markerHit(e) || hit(e);
            if (o !== hover) {
                if (hover) event.trigger(hover, "mouseout", mev(e));
                if (o) event.trigger(o, "mouseover", mev(e));
                hover = o;
                m.getCanvas().style.cursor = o ? (o.get("draggable") ? "move" : "pointer") : (self.get("draggableCursor") || "");
                if (o instanceof Marker && o.get("title")) m.getCanvas().title = o.get("title"); else m.getCanvas().removeAttribute("title");
            }
            if (o && !(o instanceof Marker)) event.trigger(o, "mousemove", mev(e));
        });
        m.on("mouseout", function (e) { event.trigger(self, "mouseout", mev(e)); if (hover) { event.trigger(hover, "mouseout", mev(e)); hover = null; } });
        m.on("mouseover", function (e) { event.trigger(self, "mouseover", mev(e)); });
    };

    // One GeoJSON source holds every shape on the map; a few layers draw them all
    Map.prototype.__setupLayers = function () {
        var m = this.__ml;
        if (!m.getSource("gc-shapes")) m.addSource("gc-shapes", {type: "geojson", data: {type: "FeatureCollection", features: []}, tolerance: 0.1});
        if (!m.getSource("gc-icons")) m.addSource("gc-icons", {type: "geojson", data: {type: "FeatureCollection", features: []}});
        var before = undefined;
        if (!m.getLayer("gc-fill")) m.addLayer({id: "gc-fill", type: "fill", source: "gc-shapes", filter: ["==", ["get", "k"], "fill"],
            layout: {"fill-sort-key": ["get", "z"]},
            paint: {"fill-color": ["get", "color"], "fill-opacity": ["get", "opacity"]}}, before);
        if (!m.getLayer("gc-line")) m.addLayer({id: "gc-line", type: "line", source: "gc-shapes", filter: ["all", ["==", ["get", "k"], "line"], ["!", ["get", "dash"]]],
            layout: {"line-sort-key": ["get", "z"], "line-join": "round", "line-cap": "round"},
            paint: {"line-color": ["get", "color"], "line-opacity": ["get", "opacity"], "line-width": ["get", "width"]}}, before);
        if (!m.getLayer("gc-line-dash")) m.addLayer({id: "gc-line-dash", type: "line", source: "gc-shapes", filter: ["all", ["==", ["get", "k"], "line"], ["get", "dash"]],
            layout: {"line-sort-key": ["get", "z"], "line-join": "round"},
            paint: {"line-color": ["get", "color"], "line-opacity": ["get", "opacity"], "line-width": ["get", "width"], "line-dasharray": [1.5, 2]}}, before);
        if (!m.getLayer("gc-hit")) m.addLayer({id: "gc-hit", type: "line", source: "gc-shapes", filter: ["==", ["get", "k"], "hit"],
            paint: {"line-color": "#000", "line-opacity": 0.001, "line-width": 12}}, before);
        if (!m.getSource("gc-marks")) m.addSource("gc-marks", {type: "geojson", data: {type: "FeatureCollection", features: []}});
        if (!m.getLayer("gc-marks")) m.addLayer({id: "gc-marks", type: "symbol", source: "gc-marks",
            layout: {"icon-image": ["get", "img"], "icon-rotate": ["get", "rot"], "icon-rotation-alignment": "map", "icon-allow-overlap": true,
                "icon-ignore-placement": true, "symbol-sort-key": ["get", "z"], "icon-anchor": "top-left", "icon-offset": ["get", "off"]},
            paint: {"icon-opacity": ["get", "op"]}});
        // Their labels (MarkerWithLabel's) drawn by the graphics card too: labels that would overlap are left out, so a
        // crowded swarm stays readable, and zooming in shows them all
        if (!m.getLayer("gc-mark-labels")) m.addLayer({id: "gc-mark-labels", type: "symbol", source: "gc-marks", filter: ["!=", ["get", "t"], ""],
            layout: {"text-field": ["get", "t"], "text-font": ["Noto Sans Medium"], "text-size": 11, "text-anchor": "top", "text-offset": [0, 0.9],
                "text-allow-overlap": false, "text-optional": true, "text-padding": 1, "symbol-sort-key": ["-", 0, ["get", "z"]]},
            paint: {"text-color": "#0d2a40", "text-halo-color": "rgba(255,255,255,0.92)", "text-halo-width": 1.6, "text-opacity": ["get", "op"]}});
        this.__gpuImages = {};
        this.__markGpu();
        if (!m.getLayer("gc-icons")) m.addLayer({id: "gc-icons", type: "symbol", source: "gc-icons",
            layout: {"icon-image": ["get", "img"], "icon-rotate": ["get", "rot"], "icon-rotation-alignment": "map", "icon-allow-overlap": true,
                "icon-ignore-placement": true, "symbol-sort-key": ["get", "z"], "icon-size": ["get", "size"]}}, before);
        this.__vecDirty = true;
        this.__iconCount = -1;   // a new style starts with empty sources: send the icons too
        this.__flushVectors();
        this.__syncOverlayTypes();
        if (window.HarisMap && window.HarisMap.layersReady) window.HarisMap.layersReady(this);
    };
    Map.prototype.__restyle = function () {
        // A new basemap style drops every layer: put ours back, and the ones other parts of HARIS added
        this.__setupLayers();
        for (var k in this.__overlays) if (this.__overlays[k].__restyle) this.__overlays[k].__restyle();
        event.trigger(this, "haris_restyle");
    };
    // With hundreds of shapes or markers, sending them all to the graphics card is the costly part: at most every 150 ms
    // then, so the changes of one poll (drones, then lines, then circles) go in one send instead of several
    function soon(map, key, count, fn) {
        var wait = count > 300 ? 150 - (Date.now() - (map[key] || 0)) : 0;
        var go = function () { raf(function () { map[key] = Date.now(); fn(); }); };
        if (wait > 0) setTimeout(go, wait); else go();
    }
    Map.prototype.__markVectors = function () {
        if (this.__vecDirty) return;
        this.__vecDirty = true;
        var self = this;
        soon(this, "__vecAt", this.__vecCount || 0, function () { self.__flushVectors(); });
    };
    Map.prototype.__flushVectors = function () {
        if (!this.__ready) return;
        this.__vecDirty = false;
        this.__syncHandles();
        var shapes = [], icons = [], m = this.__ml, iconsChanged = false;
        for (var k in this.__vectors) {
            var o = this.__vectors[k];
            if (o.get("visible") === false) continue;
            if (!o.__feat || o.__featZoom !== (o.get("icons") ? Math.round(m.getZoom()) : 0)) {
                var fs = [], is = [];
                o.__features(fs, is);
                if (is.length || (o.__feat && o.__feat.i.length)) iconsChanged = true;
                o.__feat = {s: fs, i: is};
                o.__featZoom = o.get("icons") ? Math.round(m.getZoom()) : 0;
            }
            for (var a = 0; a < o.__feat.s.length; a++) shapes.push(o.__feat.s[a]);
            for (var b = 0; b < o.__feat.i.length; b++) icons.push(o.__feat.i[b]);
        }
        var s = m.getSource("gc-shapes"), i = m.getSource("gc-icons");
        this.__vecCount = shapes.length;
        if (s) s.setData({type: "FeatureCollection", features: shapes});
        // Arrow heads and other icons on lines change far less often than the lines: send them only when they did
        if (icons.length !== this.__iconCount) iconsChanged = true;
        this.__iconCount = icons.length;
        if (i && iconsChanged) i.setData({type: "FeatureCollection", features: icons});
    };
    // Tiles a page makes itself (overlayMapTypes, each with getTile(point, zoom, document)): laid out as page elements in the
    // map pane, as Google does, so tiles drawn later (a canvas filled when its picture arrives) still show
    Map.prototype.__syncOverlayTypes = function () {
        var self = this, want = this.overlayMapTypes.getArray().filter(Boolean);
        this.__tileLayers = (this.__tileLayers || []).filter(function (t) {
            if (want.indexOf(t.type) >= 0) return true;
            t.clear();
            return false;
        });
        want.forEach(function (type, i) {
            var t = self.__tileLayers.filter(function (x) { return x.type === type; })[0];
            if (!t) { t = new DomTiles(self, type); self.__tileLayers.push(t); }
            t.box.style.zIndex = i;
        });
        this.__drawTiles();
    };
    Map.prototype.__drawTiles = function () { (this.__tileLayers || []).forEach(function (t) { t.draw(); }); };
    function DomTiles(map, type) {
        this.map = map; this.type = type; this.tiles = {};
        this.box = document.createElement("div");
        this.box.style.cssText = "position:absolute;left:0;top:0";
        map.__panes.mapPane.appendChild(this.box);
    }
    DomTiles.prototype.clear = function () {
        for (var k in this.tiles) this.release(k);
        if (this.box.parentNode) this.box.parentNode.removeChild(this.box);
    };
    DomTiles.prototype.release = function (k) {
        var t = this.tiles[k]; delete this.tiles[k];
        if (t.el.parentNode) t.el.parentNode.removeChild(t.el);
        if (this.type.releaseTile) try { this.type.releaseTile(t.el); } catch (e) { /* the page's own */ }
    };
    DomTiles.prototype.draw = function () {
        var map = this.map, m = map.__ml, type = this.type;
        if (!map.__anchor) return;
        var zg = m.getZoom() + 1, z = Math.max(0, Math.min(num(type.maxZoom, 22), Math.round(zg)));
        var size = (type.tileSize && type.tileSize.width) || 256, px = size * Math.pow(2, zg - z), n = Math.pow(2, z);
        var sz = map.__size(), tl = map.__topLeftWorld();
        var x0 = Math.floor(tl.x / px), y0 = Math.max(0, Math.floor(tl.y / px));
        var x1 = Math.floor((tl.x + sz.w) / px), y1 = Math.min(n - 1, Math.floor((tl.y + sz.h) / px));
        var keep = {}, self = this, a = map.__anchor;
        for (var x = x0; x <= x1; x++) for (var y = y0; y <= y1; y++) {
            var k = z + "/" + x + "/" + y; keep[k] = true;
            var t = this.tiles[k];
            if (!t) {
                var el = null;
                try { el = type.getTile ? type.getTile(new Point(x, y), z, document) : null; } catch (e) { if (window.console) console.error(e); }
                if (!el && type.getTileUrl) { el = document.createElement("img"); var u = type.getTileUrl(new Point((x % n + n) % n, y), z); if (u) el.src = u; }
                if (!el) continue;
                el.style.position = "absolute";
                if (type.get && type.get("opacity") != null) el.style.opacity = type.get("opacity");
                this.box.appendChild(el);
                t = this.tiles[k] = {el: el};
            }
            t.el.style.left = (x * px - a.x) + "px";
            t.el.style.top = (y * px - a.y) + "px";
            t.el.style.width = px + "px"; t.el.style.height = px + "px";
        }
        for (var k2 in this.tiles) if (!keep[k2]) this.release(k2);
    };

    // ----- Many markers: drawn by the graphics card -----
    // A marker is a page element, as on Google, while the map holds fewer than HarisMap.gpuMarkers of them (default 150).
    // Past that, every marker with a picture for its icon is drawn by the graphics card in one layer instead (a swarm of
    // a thousand drones costs about what ten do), and takes its clicks and drags there. Markers with Google's own text
    // label, or a drawn symbol for an icon, stay page elements. A page can set a marker's "rotation" (degrees) for the layer;
    // what a page drew into a marker's element itself (HARIS's battery rings) doesn't show in this mode.
    Map.prototype.__countMarkers = function () {
        var n = 0, k;
        for (k in this.__markers) n++;
        var limit = window.HarisMap && window.HarisMap.gpuMarkers != null ? window.HarisMap.gpuMarkers : 150;
        var want = n >= limit || (this.__gpuOn && n >= limit * 0.8);
        if (want !== !!this.__gpuOn) {
            this.__gpuOn = want;
            for (k in this.__markers) this.__markers[k].__dirty();
            this.__markGpu();
        }
    };
    Map.prototype.__markGpu = function () {
        if (this.__gpuDirty) return;
        this.__gpuDirty = true;
        var self = this;
        soon(this, "__gpuAt", this.__gpuCount || 0, function () { self.__flushGpu(); });
    };
    Map.prototype.__gpuImage = function (spec) {
        var m = this.__ml, url = String(spec.url || "").replace(/#.*$/, ""), w = spec.w, h = spec.h;
        var key = "mk:" + url + "|" + (w || "") + "x" + (h || "");
        var known = this.__gpuImages[key];
        if (known) return known.ready ? known : null;
        var self = this, rec = this.__gpuImages[key] = {id: key, ready: false};
        var img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = function () {
            var W = w || img.naturalWidth || 24, H = h || img.naturalHeight || 24, ratio = 2;
            var cv = document.createElement("canvas"); cv.width = Math.round(W * ratio); cv.height = Math.round(H * ratio);
            var cx = cv.getContext("2d");
            cx.drawImage(img, 0, 0, cv.width, cv.height);
            try { if (!m.hasImage(key)) m.addImage(key, cx.getImageData(0, 0, cv.width, cv.height), {pixelRatio: ratio}); } catch (e) { return; }
            rec.w = W; rec.h = H; rec.ready = true;
            self.__markGpu();
        };
        img.src = url;
        return null;
    };
    Map.prototype.__flushGpu = function () {
        this.__gpuDirty = false;
        if (!this.__ready) return;
        var src = this.__ml.getSource("gc-marks");
        if (!src) return;
        var feats = [];
        if (this.__gpuOn) for (var k in this.__markers) {
            var mk = this.__markers[k];
            if (!mk.__onGpu) continue;
            var pos = mk.getPosition();
            if (!pos || mk.get("visible") === false) continue;
            var spec = mk.__iconSpec(), im = this.__gpuImage(spec);
            if (!im) continue;
            var ax = spec.ax != null ? spec.ax : im.w / 2, ay = spec.ay != null ? spec.ay : im.h;
            feats.push({type: "Feature", properties: {mid: mk.__id, img: im.id, rot: num(mk.get("rotation"), 0), z: num(mk.get("zIndex"), 0), t: mk.__labelText(),
                op: mk.get("opacity") != null ? num(mk.get("opacity"), 1) : 1, off: [-ax, -ay]},
                geometry: {type: "Point", coordinates: [pos.lng(), pos.lat()]}});
        }
        this.__gpuCount = feats.length;
        src.setData({type: "FeatureCollection", features: feats});
    };

    // ----- Shapes drawn by the graphics card -----

    function colour(c, d) { return typeof c === "string" && c ? c : d; }
    function VectorOverlay(opts) {
        this.__id = nextId++;
        this.set("visible", true);
        this.set("clickable", true);
        if (opts) this.setValues(opts);
    }
    inherits(VectorOverlay, MVCObject);
    VectorOverlay.prototype.__clickable = function () { return this.get("clickable") !== false && this.get("visible") !== false; };
    VectorOverlay.prototype.__z = function () { return num(this.get("zIndex"), 0); };
    VectorOverlay.prototype.__containsPoint = function () { return true; };
    VectorOverlay.prototype.getMap = function () { return this.get("map"); };
    VectorOverlay.prototype.setMap = function (map) { this.set("map", map || null); };
    VectorOverlay.prototype.map_changed = function () {
        var map = this.get("map");
        if (this.__on && this.__on !== map) { delete this.__on.__vectors[this.__id]; this.__on.__markVectors(); this.__editHandles(false); }
        this.__on = map || null;
        if (map instanceof Map) { map.__vectors[this.__id] = this; map.__markVectors(); this.__editHandles(this.get("editable")); }
    };
    VectorOverlay.prototype.__redraw = function () {
        this.__feat = null;
        if (this.__on) { this.__on.__markVectors(); if (this.get("editable")) this.__moveHandles(); }
    };
    VectorOverlay.prototype.changed = function (k) {
        if (k === "map") return;
        if (k === "editable") this.__editHandles(this.get("editable"));
        this.__redraw();
    };
    VectorOverlay.prototype.getVisible = function () { return this.get("visible") !== false; };
    VectorOverlay.prototype.setVisible = function (v) { this.set("visible", !!v); };
    VectorOverlay.prototype.getDraggable = function () { return !!this.get("draggable"); };
    VectorOverlay.prototype.setDraggable = function (v) { this.set("draggable", !!v); };
    VectorOverlay.prototype.getEditable = function () { return !!this.get("editable"); };
    VectorOverlay.prototype.setEditable = function (v) { this.set("editable", !!v); };
    VectorOverlay.prototype.setOptions = function (o) { this.setValues(o); };
    VectorOverlay.prototype.__strokeProps = function (k) {
        return {oid: this.__id, k: "line", z: this.__z(), dash: false,
            color: colour(this.get("strokeColor"), "#000000"), opacity: num(this.get("strokeOpacity"), 1),
            width: Math.max(0, num(this.get("strokeWeight"), 3))};
    };
    VectorOverlay.prototype.__fillProps = function () {
        return {oid: this.__id, k: "fill", z: this.__z(), color: colour(this.get("fillColor"), "#000000"), opacity: num(this.get("fillOpacity"), 0.3)};
    };
    VectorOverlay.prototype.__ringFeatures = function (rings, out) {
        var ok = rings.filter(function (r) { return r.length >= 3; });
        if (!ok.length) return;
        var coords = ok.map(function (r) { var c = r.map(function (p) { return [p.lng(), p.lat()]; }); c.push(c[0]); return c; });
        out.push({type: "Feature", properties: this.__fillProps(), geometry: {type: "Polygon", coordinates: coords}});
        var s = this.__strokeProps();
        if (s.width > 0 && s.opacity > 0)
            out.push({type: "Feature", properties: s, geometry: {type: "MultiLineString", coordinates: coords}});
        else
            out.push({type: "Feature", properties: {oid: this.__id, k: "hit"}, geometry: {type: "MultiLineString", coordinates: coords}});
    };
    // Dragging a whole shape (draggable: true)
    VectorOverlay.prototype.__startDrag = function (e, ev) {
        var self = this, map = this.__on, m = map.__ml, start = e.lngLat, last = start;
        m.dragPan.disable();
        event.trigger(this, "dragstart", ev);
        function move(me) {
            var ll = m.unproject([me.clientX - m.getCanvas().getBoundingClientRect().left, me.clientY - m.getCanvas().getBoundingClientRect().top]);
            self.__shift(ll.lat - last.lat, ll.lng - last.lng);
            last = ll;
            event.trigger(self, "drag", {latLng: new LatLng(ll.lat, ll.lng)});
        }
        function up() {
            document.removeEventListener("mousemove", move);
            document.removeEventListener("mouseup", up);
            if (map.get("draggable") !== false) m.dragPan.enable();
            map.__suppressClick = true;
            setTimeout(function () { map.__suppressClick = false; }, 0);
            event.trigger(self, "dragend", {latLng: new LatLng(last.lat, last.lng)});
        }
        document.addEventListener("mousemove", move);
        document.addEventListener("mouseup", up);
    };
    // Editing (editable: true): a white square on each corner to drag, and a faint one half way along each side to add one
    VectorOverlay.prototype.__editHandles = function (on) {
        var self = this, map = this.__on;
        (this.__handles || []).forEach(function (h) { h.remove(); });
        this.__handles = [];
        this.__handlesHeld = false;
        if (!on || !(map instanceof Map) || !this.__handlePoints) return;
        if (map.__ready && !map.__handlesShown()) { this.__handlesHeld = true; return; }
        map.__when(function () {
            self.__handlePoints().forEach(function (hp) {
                var el = document.createElement("div");
                el.className = "gc-handle" + (hp.mid ? " gc-handle-mid" : "");
                map.__panes.floatPane.appendChild(el);
                el.__hp = hp;
                var p0 = map.__divPixel(hp.at);
                el.style.left = (p0.x - 5) + "px"; el.style.top = (p0.y - 5) + "px";
                el.addEventListener("mousedown", function (de) {
                    de.stopPropagation(); de.preventDefault();
                    var m = map.__ml, r = m.getCanvas().getBoundingClientRect(), hp = el.__hp;
                    self.__dragging = true;
                    if (hp.mid && self.__insertVertex) self.__insertVertex(hp);
                    function move(me) {
                        var ll = m.unproject([me.clientX - r.left, me.clientY - r.top]);
                        hp.move(new LatLng(ll.lat, ll.lng));
                    }
                    function up() {
                        document.removeEventListener("mousemove", move);
                        document.removeEventListener("mouseup", up);
                        self.__dragging = false;
                        self.__editHandles(true);
                        event.trigger(self, "mouseup", {});
                    }
                    document.addEventListener("mousemove", move);
                    document.addEventListener("mouseup", up);
                });
                self.__handles.push(el);
            });
        });
    };
    VectorOverlay.prototype.__moveHandles = function () {
        if (this.__handlesHeld) return;
        var map = this.__on, hs = this.__handles || [], pts = this.__handlePoints ? this.__handlePoints() : [];
        if (!(map instanceof Map) || hs.length !== pts.length || this.__dragging) { if (!this.__dragging) this.__editHandles(true); else this.__repoint(pts); return; }
        this.__repoint(pts);
    };
    VectorOverlay.prototype.__repoint = function (pts) {
        var map = this.__on, hs = this.__handles || [];
        for (var i = 0; i < hs.length && i < pts.length; i++) {
            var p = map.__divPixel(pts[i].at);
            hs[i].style.left = (p.x - 5) + "px"; hs[i].style.top = (p.y - 5) + "px";
            hs[i].__hp = pts[i];
        }
    };

    function Polyline(opts) {
        this.set("path", new MVCArray());
        VectorOverlay.call(this, opts);
    }
    inherits(Polyline, VectorOverlay);
    G.Polyline = Polyline;
    Polyline.prototype.getPath = function () { return this.get("path"); };
    Polyline.prototype.setPath = function (p) { this.set("path", p); };
    Polyline.prototype.path_changed = function () {
        var p = this.get("path");
        if (!(p instanceof MVCArray)) { this.set("path", toPath(p)); return; }
        watchPath(this, p);
    };
    Polyline.prototype.__handlePoints = function () { return pathHandles(this, this.getPath(), false); };
    Polyline.prototype.__insertVertex = function (hp) { this.getPath().insertAt(hp.index, hp.at); hp.index; };
    Polyline.prototype.__shift = function (dlat, dlng) { shiftPath(this.getPath(), dlat, dlng); };
    Polyline.prototype.__features = function (shapes, icons) {
        var pts = this.getPath().getArray().map(toLL).filter(Boolean);
        if (pts.length < 2) return;
        var coords = pts.map(function (p) { return [p.lng(), p.lat()]; }), s = this.__strokeProps(), list = this.get("icons") || [];
        var dashed = list.some(function (ic) { return ic && ic.repeat && ic.icon && ic.icon.path && /^M\s*0\s*,\s*-?\d/.test(String(ic.icon.path)); });
        if (dashed) {
            var d = list.filter(function (ic) { return ic && ic.repeat; })[0].icon;
            s.dash = true;
            s.color = colour(d.strokeColor, s.color);
            s.opacity = num(d.strokeOpacity, 1);
            s.width = Math.max(1.5, num(d.strokeWeight, num(d.scale, 2)));
        }
        if (s.opacity > 0 && s.width > 0) shapes.push({type: "Feature", properties: s, geometry: {type: "LineString", coordinates: coords}});
        else shapes.push({type: "Feature", properties: {oid: this.__id, k: "hit"}, geometry: {type: "LineString", coordinates: coords}});
        var self = this;
        list.forEach(function (ic) {
            if (!ic || !ic.icon || dashed && ic.repeat) return;
            var img = window.HarisMap && window.HarisMap.symbolImage(self.__on, ic.icon, s.color);
            if (!img) return;
            var placeAt = function (f) {
                var at = alongPath(pts, f);
                icons.push({type: "Feature", properties: {img: img.id, rot: at.heading + num(ic.icon.rotation, 0), z: s.z + 1, size: 1},
                    geometry: {type: "Point", coordinates: [at.p.lng(), at.p.lat()]}});
            };
            if (ic.repeat && ic.repeat !== "0") {
                var total = spherical.computeLength(pts), step = parseLength(ic.repeat, total, self.__on);
                if (step > 0) for (var dist = parseLength(ic.offset || "0", total, self.__on), n = 0; dist <= total && n < 200; dist += step, n++) placeAt(total ? dist / total : 0);
            } else placeAt(ic.offset ? parseLength(ic.offset, 1, null) : 1);
        });
    };
    function parseLength(v, total, map) {
        v = String(v);
        if (/%$/.test(v)) return parseFloat(v) / 100 * total;
        var px = parseFloat(v) || 0;
        if (!map) return px;
        // pixels to metres at the map's current zoom
        var m = map.__ml, lat = m.getCenter().lat, mpp = 156543.03392 * Math.cos(lat * rad) / Math.pow(2, m.getZoom() + 1);
        return px * mpp;
    }
    function alongPath(pts, f) {
        var total = spherical.computeLength(pts), want = Math.max(0, Math.min(1, f)) * total, done = 0;
        for (var i = 1; i < pts.length; i++) {
            var d = spherical.computeDistanceBetween(pts[i - 1], pts[i]);
            if (done + d >= want || i === pts.length - 1) {
                var t = d ? Math.min(1, (want - done) / d) : 0;
                return {p: spherical.interpolate(pts[i - 1], pts[i], t), heading: spherical.computeHeading(pts[i - 1], pts[i])};
            }
            done += d;
        }
        return {p: pts[0], heading: 0};
    }
    function toPath(p) {
        if (p instanceof MVCArray) return p;
        return new MVCArray((p || []).map(toLL).filter(Boolean));
    }
    function watchPath(owner, path) {
        if (owner.__watched === path) { owner.__redraw(); return; }
        (owner.__pathListeners || []).forEach(function (l) { l.remove(); });
        owner.__watched = path;
        var redraw = function () { owner.__redraw(); };
        owner.__pathListeners = ["set_at", "insert_at", "remove_at"].map(function (n) { return event.addListener(path, n, redraw); });
        owner.__redraw();
    }
    function shiftPath(path, dlat, dlng) {
        path.getArray().forEach(function (p, i) { p = toLL(p); path.setAt(i, new LatLng(p.lat() + dlat, p.lng() + dlng)); });
    }
    function pathHandles(owner, path, closed) {
        var a = path.getArray().map(toLL), out = [];
        a.forEach(function (p, i) { out.push({at: p, index: i, move: function (ll) { path.setAt(i, ll); }}); });
        var n = closed ? a.length : a.length - 1;
        for (var i = 0; i < n; i++) {
            var b = a[(i + 1) % a.length], mid = new LatLng((a[i].lat() + b.lat()) / 2, (a[i].lng() + b.lng()) / 2);
            (function (idx, at) {
                out.push({at: at, index: idx, mid: true, move: function (ll) { path.setAt(idx, ll); }});
            })(i + 1, mid);
        }
        return out;
    }

    function Polygon(opts) {
        this.set("paths", new MVCArray([new MVCArray()]));
        VectorOverlay.call(this, opts);
    }
    inherits(Polygon, VectorOverlay);
    G.Polygon = Polygon;
    Polygon.prototype.getPaths = function () { return this.get("paths"); };
    Polygon.prototype.setPaths = function (p) { this.set("paths", p); };
    Polygon.prototype.getPath = function () { return this.getPaths().getAt(0); };
    Polygon.prototype.setPath = function (p) { this.set("paths", new MVCArray([toPath(p)])); };
    Polygon.prototype.paths_changed = function () {
        var p = this.get("paths");
        if (!(p instanceof MVCArray) || (p.getLength() && !(p.getAt(0) instanceof MVCArray))) {
            var arr = p instanceof MVCArray ? p.getArray() : (p || []);
            var nested = arr.length && (Array.isArray(arr[0]) || arr[0] instanceof MVCArray);
            this.set("paths", new MVCArray((nested ? arr : [arr]).map(toPath)));
            return;
        }
        var self = this;
        (this.__ringListeners || []).forEach(function (l) { l.remove(); });
        this.__ringListeners = [];
        p.forEach(function (ring) {
            ["set_at", "insert_at", "remove_at"].forEach(function (n) { self.__ringListeners.push(event.addListener(ring, n, function () { self.__redraw(); })); });
        });
        ["set_at", "insert_at", "remove_at"].forEach(function (n) { self.__ringListeners.push(event.addListener(p, n, function () { self.paths_changed(); })); });
        this.__redraw();
    };
    Polygon.prototype.__rings = function () { return this.getPaths().getArray().map(function (r) { return r.getArray().map(toLL).filter(Boolean); }); };
    Polygon.prototype.__features = function (shapes) { this.__ringFeatures(this.__rings(), shapes); };
    Polygon.prototype.__containsPoint = function (e) {
        var rings = this.__rings(); if (!rings.length) return false;
        return poly.containsLocation({lat: e.lngLat.lat, lng: e.lngLat.lng}, rings[0]);
    };
    Polygon.prototype.__handlePoints = function () { return pathHandles(this, this.getPath(), true); };
    Polygon.prototype.__insertVertex = function (hp) { this.getPath().insertAt(hp.index, hp.at); };
    Polygon.prototype.__shift = function (dlat, dlng) { this.getPaths().forEach(function (r) { shiftPath(r, dlat, dlng); }); };
    Polygon.prototype.__vertexEvent = function (ev) { return ev; };

    function Circle(opts) {
        VectorOverlay.call(this, opts);
        if (opts && opts.center) this.set("center", toLL(opts.center));
    }
    inherits(Circle, VectorOverlay);
    G.Circle = Circle;
    accessors(Circle.prototype, ["center", "radius"], {center: toLL});
    Circle.prototype.getBounds = function () {
        var c = this.getCenter(), r = num(this.getRadius(), 0); if (!c) return null;
        return new LatLngBounds(spherical.computeOffset(c, r * Math.SQRT2, 225), spherical.computeOffset(c, r * Math.SQRT2, 45));
    };
    Circle.prototype.__ring = function () {
        var c = toLL(this.get("center")), r = num(this.get("radius"), 0), out = [];
        if (!c || !(r > 0)) return out;
        for (var i = 0; i < 72; i++) out.push(spherical.computeOffset(c, r, i * 5));
        return out;
    };
    Circle.prototype.__features = function (shapes) { this.__ringFeatures([this.__ring()], shapes); };
    Circle.prototype.__containsPoint = function (e) {
        var c = toLL(this.get("center"));
        return !!c && spherical.computeDistanceBetween(c, {lat: e.lngLat.lat, lng: e.lngLat.lng}) <= num(this.get("radius"), 0);
    };
    Circle.prototype.__shift = function (dlat, dlng) { var c = toLL(this.get("center")); this.set("center", new LatLng(c.lat() + dlat, c.lng() + dlng)); };
    Circle.prototype.__handlePoints = function () {
        var self = this, c = toLL(this.get("center")), r = num(this.get("radius"), 0);
        if (!c) return [];
        return [
            {at: c, move: function (ll) { self.set("center", ll); }},
            {at: spherical.computeOffset(c, r, 90), move: function (ll) { self.set("radius", spherical.computeDistanceBetween(toLL(self.get("center")), ll)); }}
        ];
    };

    function Rectangle(opts) { VectorOverlay.call(this, opts); }
    inherits(Rectangle, VectorOverlay);
    G.Rectangle = Rectangle;
    Rectangle.prototype.getBounds = function () { var b = this.get("bounds"); return b ? toBounds(b) : null; };
    Rectangle.prototype.setBounds = function (b) { this.set("bounds", b ? toBounds(b) : null); };
    Rectangle.prototype.__ring = function () {
        var b = this.getBounds(); if (!b || b.isEmpty()) return [];
        return [new LatLng(b.__s, b.__w, true), new LatLng(b.__s, b.__e, true), new LatLng(b.__n, b.__e, true), new LatLng(b.__n, b.__w, true)];
    };
    Rectangle.prototype.__features = function (shapes) { this.__ringFeatures([this.__ring()], shapes); };
    Rectangle.prototype.__containsPoint = function (e) { var b = this.getBounds(); return !!b && b.contains({lat: e.lngLat.lat, lng: e.lngLat.lng}); };
    Rectangle.prototype.__shift = function (dlat, dlng) {
        var b = this.getBounds();
        this.set("bounds", new LatLngBounds({south: b.__s + dlat, north: b.__n + dlat, west: b.__w + dlng, east: b.__e + dlng}));
    };
    Rectangle.prototype.__handlePoints = function () {
        var self = this, b = this.getBounds(); if (!b) return [];
        function corner(ns, ew) {
            return {at: new LatLng(b["__" + ns], b["__" + ew], true), move: function (ll) {
                var c = self.getBounds().toJSON(), k1 = ns === "s" ? "south" : "north", k2 = ew === "w" ? "west" : "east";
                c[k1] = ll.lat(); c[k2] = ll.lng();
                self.set("bounds", new LatLngBounds({south: Math.min(c.south, c.north), north: Math.max(c.south, c.north), west: Math.min(c.west, c.east), east: Math.max(c.west, c.east)}));
            }};
        }
        return [corner("s", "w"), corner("s", "e"), corner("n", "e"), corner("n", "w")];
    };

    // ----- OverlayView: page elements in the panes, placed by the page's own draw() -----

    function OverlayView() {}
    inherits(OverlayView, MVCObject);
    G.OverlayView = OverlayView;
    OverlayView.preventMapHitsAndGesturesFrom = function (el) {
        ["click", "dblclick", "contextmenu", "mousedown", "pointerdown", "touchstart", "wheel"].forEach(function (n) {
            el.addEventListener(n, function (e) { e.stopPropagation(); });
        });
    };
    OverlayView.preventMapHitsFrom = function (el) {
        ["click", "dblclick", "contextmenu"].forEach(function (n) { el.addEventListener(n, function (e) { e.stopPropagation(); }); });
    };
    OverlayView.prototype.setOptions = function (o) { this.setValues(o); };
    OverlayView.prototype.getMap = function () { return this.get("map") || null; };
    OverlayView.prototype.setMap = function (map) { this.set("map", map || null); };
    OverlayView.prototype.map_changed = function () {
        var self = this, map = this.get("map");
        if (this.__ovMap && this.__ovMap !== map) {
            var old = this.__ovMap;
            if (!this.__ovId) this.__ovId = nextId++;
            delete old.__overlays[this.__ovId];
            this.__ovMap = null;
            if (this.__added) { this.__added = false; if (this.onRemove) try { this.onRemove(); } catch (e) { if (window.console) console.error(e); } }
        }
        if (map instanceof Map && this.__ovMap !== map) {
            if (!this.__ovId) this.__ovId = nextId++;
            this.__ovMap = map;
            map.__when(function () {
                if (self.__ovMap !== map || self.__added) return;
                self.__added = true;
                map.__overlays[self.__ovId] = self;
                if (self.onAdd) try { self.onAdd(); } catch (e) { if (window.console) console.error(e); }
                self.__drawNow();
            });
        }
    };
    OverlayView.prototype.__drawNow = function () {
        if (!this.__added || !this.draw) return;
        try { this.draw(); } catch (e) { if (window.console) console.error(e); }
    };
    OverlayView.prototype.getPanes = function () { var m = this.__ovMap; return m ? m.__panes : null; };
    OverlayView.prototype.getProjection = function () { var m = this.__ovMap; return m && this.__added ? m.__overlayProjection() : null; };
    OverlayView.prototype.onAdd = function () {};
    OverlayView.prototype.onRemove = function () {};
    OverlayView.prototype.draw = function () {};

    // ----- Marker: a page element in the marker pane -----

    function Marker(opts) {
        this.__id = nextId++;
        this.set("visible", true);
        this.set("clickable", true);
        if (opts) this.setValues(opts);
    }
    inherits(Marker, MVCObject);
    G.Marker = Marker;
    Marker.MAX_ZINDEX = 1000000;
    accessors(Marker.prototype, ["title", "zIndex", "draggable", "clickable", "cursor", "animation", "shape", "label", "opacity", "anchorPoint"]);
    Marker.prototype.getMap = function () { return this.get("map") || null; };
    Marker.prototype.setMap = function (map) { this.set("map", map || null); };
    Marker.prototype.getPosition = function () { var p = this.get("position"); return p ? toLL(p) : p; };
    Marker.prototype.setPosition = function (p) { this.set("position", p ? toLL(p) : p); };
    Marker.prototype.getIcon = function () { return this.get("icon"); };
    Marker.prototype.setIcon = function (icon) {
        // Each marker keeps its own copy of an icon object, so a page that changes marker.icon.url changes this marker only
        this.set("icon", icon && typeof icon === "object" ? Object.assign({}, icon) : icon);
    };
    Marker.prototype.getVisible = function () { return this.get("visible") !== false; };
    Marker.prototype.setVisible = function (v) { this.set("visible", v !== false); };
    Marker.prototype.setOptions = function (o) { this.setValues(o); };
    // Long gone from Google's API too (shadows, flat markers), but older HARIS code still calls them
    ["Shadow", "Flat", "RaiseOnDrag", "Optimized"].forEach(function (k) {
        Marker.prototype["set" + k] = function (v) { this[k.charAt(0).toLowerCase() + k.slice(1)] = v; };
        Marker.prototype["get" + k] = function () { return this[k.charAt(0).toLowerCase() + k.slice(1)]; };
    });
    Marker.prototype.map_changed = function () {
        var map = this.get("map"), old = this.__on;
        if (this.__on && this.__on !== map) {
            delete this.__on.__markers[this.__id];
            if (this.__el && this.__el.parentNode) this.__el.parentNode.removeChild(this.__el);
            this.__on = null;
        }
        if (map instanceof Map) {
            this.__on = map;
            map.__markers[this.__id] = this;
            this.__dirty();
        }
        if (old && old !== map) { old.__countMarkers(); if (this.__onGpu) old.__markGpu(); this.__onGpu = false; }
        if (map instanceof Map) map.__countMarkers();
    };
    Marker.prototype.position_changed = function () { if (this.__on) this.__place(); };
    Marker.prototype.changed = function (k) {
        if (k === "map" || k === "position") return;
        if (this.__on) this.__dirty();
    };
    var markerQueue = [], markerQueued = false;
    Marker.prototype.__dirty = function () {
        if (this.__isDirty) return;
        this.__isDirty = true;
        markerQueue.push(this);
        if (!markerQueued) {
            markerQueued = true;
            raf(function () {
                markerQueued = false;
                var q = markerQueue; markerQueue = [];
                q.forEach(function (mk) { mk.__isDirty = false; if (mk.__on) mk.__render(); });
            });
        }
    };
    // Google's own text label; MarkerWithLabel keeps its label overlay under the same name, which isn't one
    Marker.prototype.__textLabel = function () {
        var lab = this.get("label");
        if (typeof lab === "string") return lab || null;
        return lab && typeof lab === "object" && lab.text != null && !(lab instanceof OverlayView) ? lab : null;
    };
    // The text of a MarkerWithLabel label, for drawing it with the graphics card ("" when it has none or it is hidden)
    var labelTexts = {};
    Marker.prototype.__labelText = function () {
        var L = this.label;
        if (!L || !L.labelDiv_ || this.get("labelVisible") === false) return "";
        var c = this.get("labelContent");
        if (c == null) return "";
        if (typeof c !== "string") return String(c.textContent || "").trim();
        if (c.indexOf("<") < 0 && c.indexOf("&") < 0) return c;
        if (!(c in labelTexts)) { var d = document.createElement("div"); d.innerHTML = c; labelTexts[c] = (d.textContent || "").trim(); }
        return labelTexts[c];
    };
    // While a marker is drawn by the graphics card its MarkerWithLabel label is too: the page element of the label is
    // hidden and no longer moved with the marker (moving hundreds of them was much of a big swarm's cost)
    Marker.prototype.__gpuLabel = function (gpu) {
        var L = this.label, mk = this;
        if (!L || !L.labelDiv_) return;
        if (!L.__mgWrapped) {
            L.__mgWrapped = true;
            var setPosition = L.setPosition, draw = L.__mgDraw = L.draw;
            L.setPosition = function () { if (mk.__onGpu) return; return setPosition.apply(this, arguments); };
            L.draw = function () { if (mk.__onGpu) { mk.__gpuLabel(true); return; } return draw.apply(this, arguments); };
        }
        var hide = function (el) { if (el) el.style.display = "none"; };
        if (gpu) { hide(L.labelDiv_); hide(L.eventDiv_); hide(L.crossDiv_); L.__mgHidden = true; }
        else if (L.__mgHidden) {
            L.__mgHidden = false;
            try { if (L.getProjection && L.getProjection()) { L.__mgDraw.call(L); L.setVisible(); L.setPosition(); } } catch (e) { /* drawn next time */ }
        }
    };
    Marker.prototype.__iconSpec = function () {
        var icon = this.get("icon");
        if (!icon) return {url: window.HarisMap ? window.HarisMap.defaultMarker : "", w: 27, h: 43, ax: 13.5, ay: 43};
        if (typeof icon === "string") return {url: icon, w: null, h: null, ax: null, ay: null};
        if (icon.path !== undefined) return {symbol: icon};
        var sz = icon.scaledSize || icon.size;
        return {url: icon.url, w: sz ? sz.width : null, h: sz ? sz.height : null,
            ax: icon.anchor ? icon.anchor.x : null, ay: icon.anchor ? icon.anchor.y : null,
            sprite: icon.origin && icon.size && !icon.scaledSize ? {x: icon.origin.x, y: icon.origin.y, w: icon.size.width, h: icon.size.height} : null,
            labelOrigin: icon.labelOrigin};
    };
    Marker.prototype.__render = function () {
        var self = this, map = this.__on;
        if (!map) return;
        var gpu = !!map.__gpuOn && !this.__textLabel() && (function (sp) { return !sp.symbol && !sp.sprite && !!sp.url; })(this.__iconSpec());
        if (gpu || this.__onGpu) map.__markGpu();
        var was = this.__onGpu;
        this.__onGpu = gpu;
        if (gpu || was) this.__gpuLabel(gpu);
        if (gpu) { if (this.__el) this.__el.style.display = "none"; return; }
        var el = this.__el;
        if (!el) {
            el = this.__el = document.createElement("div");
            el.className = "gc-marker";
            el.style.cssText = "position:absolute;left:0;top:0;";
            ["click", "dblclick", "contextmenu", "mouseover", "mouseout", "mousedown", "mouseup"].forEach(function (n) {
                el.addEventListener(n, function (e) { self.__dom(n, e); });
            });
            el.addEventListener("touchstart", function (e) { e.stopPropagation(); }, {passive: true});
        }
        if (el.parentNode !== map.__panes.markerLayer) map.__panes.markerLayer.appendChild(el);
        var spec = this.__iconSpec(), key;
        if (spec.symbol) {
            key = "s:" + JSON.stringify(spec.symbol);
            if (key !== this.__iconKey) {
                this.__iconKey = key;
                var svg = symbolSvg(spec.symbol);
                el.innerHTML = svg.html;
                el.style.width = svg.w + "px"; el.style.height = svg.h + "px";
                this.__anchor = {x: svg.ax, y: svg.ay};
                this.__labelAt = {x: svg.ax, y: svg.ay};
            }
        } else {
            key = "u:" + spec.url + "|" + spec.w + "|" + spec.h + "|" + JSON.stringify(spec.sprite);
            if (key !== this.__iconKey) {
                this.__iconKey = key;
                var img = el.querySelector("img.gc-icon");
                if (!img) {
                    el.innerHTML = "";
                    img = document.createElement("img");
                    img.className = "gc-icon";
                    img.draggable = false;
                    img.alt = "";
                    img.style.cssText = "position:absolute;left:0;top:0;user-select:none;-webkit-user-drag:none;max-width:none";
                    el.appendChild(img);
                }
                var setSize = function (w, h) {
                    el.style.width = w + "px"; el.style.height = h + "px";
                    if (spec.sprite) {
                        img.style.left = -spec.sprite.x + "px"; img.style.top = -spec.sprite.y + "px";
                        img.style.width = ""; img.style.height = "";
                        el.style.overflow = "hidden";
                    } else { img.style.width = w + "px"; img.style.height = h + "px"; }
                    self.__anchor = {x: spec.ax != null ? spec.ax : w / 2, y: spec.ay != null ? spec.ay : h};
                    var lo = spec.labelOrigin;
                    self.__labelAt = lo ? {x: lo.x, y: lo.y} : {x: w / 2, y: h / 2};
                    self.__place();
                };
                if (spec.url !== img.getAttribute("src")) img.setAttribute("src", spec.url);
                if (spec.sprite) setSize(spec.sprite.w, spec.sprite.h);
                else if (spec.w && spec.h) setSize(spec.w, spec.h);
                else {
                    var probe = function () { setSize(img.naturalWidth || 24, img.naturalHeight || 24); };
                    if (img.complete && img.naturalWidth) probe(); else { img.onload = probe; setSize(img.naturalWidth || 24, img.naturalHeight || 24); }
                }
            }
        }
        // Google's own text label (label: "A" or {text, color, fontSize, fontWeight, className})
        var lab = this.__textLabel(), labEl = el.querySelector(".gc-label");
        if (lab) {
            if (!labEl) { labEl = document.createElement("div"); labEl.className = "gc-label"; el.appendChild(labEl); }
            var o = typeof lab === "string" ? {text: lab} : lab;
            labEl.textContent = o.text || "";
            labEl.className = "gc-label" + (o.className ? " " + o.className : "");
            labEl.style.cssText = "position:absolute;transform:translate(-50%,-50%);white-space:nowrap;pointer-events:none;text-align:center;" +
                "font-family:" + (o.fontFamily || "Roboto,Arial,sans-serif") + ";font-size:" + (o.fontSize || "14px") + ";font-weight:" + (o.fontWeight || "normal") + ";color:" + (o.color || "#000");
            var at = this.__labelAt || {x: 0, y: 0};
            labEl.style.left = at.x + "px"; labEl.style.top = at.y + "px";
        } else if (labEl) labEl.remove();
        el.title = this.get("title") || "";
        el.style.opacity = this.get("opacity") != null ? this.get("opacity") : "";
        el.style.cursor = this.get("cursor") || (this.get("draggable") ? "move" : this.get("clickable") !== false ? "pointer" : "");
        el.style.pointerEvents = this.get("clickable") === false && !this.get("draggable") ? "none" : "auto";
        this.__place();
    };
    Marker.prototype.__place = function () {
        var el = this.__el, map = this.__on;
        if (this.__onGpu && map) { map.__markGpu(); return; }
        if (!el || !map) return;
        var pos = this.getPosition();
        var show = !!pos && this.get("visible") !== false;
        el.style.display = show ? "" : "none";
        if (!show) return;
        var p = map.__divPixel(pos), a = this.__anchor || {x: 0, y: 0};
        el.style.transform = "translate(" + (p.x - a.x) + "px," + (p.y - a.y) + "px)";
        var z = this.get("zIndex");
        el.style.zIndex = z != null ? z : Math.round(p.y);
    };
    Marker.prototype.__dom = function (name, e) {
        var self = this, map = this.__on;
        if (!map) return;
        if ((name === "mousedown" || name === "click" || name === "dblclick" || name === "contextmenu" || name === "mouseup") && e.stopPropagation) e.stopPropagation();
        var ev = {latLng: this.getPosition(), domEvent: e, stop: function () { e.stopPropagation(); }};
        if (name === "mousedown" && this.get("draggable") && e.button === 0 && !this.__onGpu) { e.preventDefault(); this.__drag(e); }
        if (name === "click" && this.__justDragged) { this.__justDragged = false; return; }
        if (name === "contextmenu") { if (e.preventDefault) e.preventDefault(); event.trigger(this, "rightclick", ev); return; }
        event.trigger(this, name, ev);
    };
    Marker.prototype.__drag = function (e0) {
        var self = this, map = this.__on, m = map.__ml, r = m.getCanvas().getBoundingClientRect(), started = false;
        var start = m.project([this.getPosition().lng(), this.getPosition().lat()]), x0 = e0.clientX, y0 = e0.clientY;
        function move(e) {
            var dx = e.clientX - x0, dy = e.clientY - y0;
            if (!started) {
                if (Math.abs(dx) + Math.abs(dy) < 3) return;
                started = true;
                event.trigger(self, "dragstart", {latLng: self.getPosition(), domEvent: e});
            }
            var ll = m.unproject([start.x + dx, start.y + dy]);
            self.setPosition(new LatLng(ll.lat, ll.lng));
            event.trigger(self, "drag", {latLng: self.getPosition(), domEvent: e});
        }
        function up(e) {
            document.removeEventListener("mousemove", move);
            document.removeEventListener("mouseup", up);
            if (started) {
                self.__justDragged = true;
                setTimeout(function () { self.__justDragged = false; }, 0);
                event.trigger(self, "dragend", {latLng: self.getPosition(), domEvent: e});
            }
        }
        document.addEventListener("mousemove", move);
        document.addEventListener("mouseup", up);
    };

    function symbolSvg(s) {
        var path = typeof s.path === "number" ? SYMBOL_PATHS[s.path] || SYMBOL_PATHS[0] : String(s.path);
        var scale = num(s.scale, typeof s.path === "number" && s.path === 0 ? 1 : 1), sw = num(s.strokeWeight, typeof s.path === "number" ? Math.max(1, scale / 3) : 1);
        var b = pathBox(path), rot = num(s.rotation, 0);
        var pad = sw + 1, ext = Math.max(Math.abs(b.x0), Math.abs(b.x1), Math.abs(b.y0), Math.abs(b.y1)) * scale + pad;
        var anchor = s.anchor ? {x: s.anchor.x * scale, y: s.anchor.y * scale} : {x: 0, y: 0};
        var reach = ext + Math.max(Math.abs(anchor.x), Math.abs(anchor.y)), size = Math.ceil(reach * 2);
        var cx = size / 2, cy = size / 2;
        var html = "<svg xmlns='http://www.w3.org/2000/svg' width='" + size + "' height='" + size + "' style='position:absolute;left:0;top:0;overflow:visible'>" +
            "<g transform='translate(" + cx + "," + cy + ") rotate(" + rot + ") translate(" + (-anchor.x) + "," + (-anchor.y) + ") scale(" + scale + ")'>" +
            "<path d='" + path.replace(/'/g, "") + "' fill='" + (s.fillColor || "none") + "' fill-opacity='" + num(s.fillOpacity, 0) + "' stroke='" +
            (s.strokeColor || s.fillColor || "#000") + "' stroke-opacity='" + num(s.strokeOpacity, 1) + "' stroke-width='" + (sw / scale) + "' vector-effect='none'/></g></svg>";
        return {html: html, w: size, h: size, ax: cx, ay: cy};
    }
    G.__symbolSvg = symbolSvg;
    function pathBox(d) {
        var n = String(d).match(/-?\d*\.?\d+(?:e-?\d+)?/gi) || ["0"], b = {x0: 0, x1: 0, y0: 0, y1: 0};
        for (var i = 0; i + 1 < n.length; i += 2) {
            var x = parseFloat(n[i]), y = parseFloat(n[i + 1]);
            b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
        }
        return b;
    }

    // ----- InfoWindow -----

    function InfoWindow(opts) {
        this.__id = nextId++;
        if (opts) this.setValues(opts);
    }
    inherits(InfoWindow, MVCObject);
    G.InfoWindow = InfoWindow;
    accessors(InfoWindow.prototype, ["content", "zIndex", "headerContent", "headerDisabled"]);
    InfoWindow.prototype.getPosition = function () { var p = this.get("position"); return p ? toLL(p) : null; };
    InfoWindow.prototype.setPosition = function (p) { this.set("position", toLL(p)); };
    InfoWindow.prototype.setOptions = function (o) { this.setValues(o); };
    InfoWindow.prototype.getMap = function () { return this.__map || null; };
    InfoWindow.prototype.isOpen = function () { return !!this.__map; };
    InfoWindow.prototype.open = function (a, b) {
        var map = a, anchor = b;
        if (a && !(a instanceof Map) && (a.map || a.anchor)) { map = a.map; anchor = a.anchor; }
        if (!map && anchor && anchor.getMap) map = anchor.getMap();
        if (!(map instanceof Map)) return;
        this.close(true);
        this.__map = map; this.__anchorObj = anchor || null;
        var self = this;
        map.__overlays["iw" + this.__id] = this;
        if (anchor && anchor.getPosition) {
            this.__anchorL = event.addListener(anchor, "position_changed", function () { self.__drawNow(); });
        }
        map.__when(function () {
            if (self.__map !== map) return;
            self.__build();
            self.__drawNow();
            if (!self.get("disableAutoPan")) self.__autoPan();
            // Later, as Google does: pages open the window first and add their domready listener after (jquery.ui.map's
            // openInfoWindow), so a domready sent at once was never heard and the window's buttons did nothing
            setTimeout(function () { if (self.__map === map) event.trigger(self, "domready"); }, 0);
        });
    };
    InfoWindow.prototype.close = function (quiet) {
        if (this.__anchorL) { this.__anchorL.remove(); this.__anchorL = null; }
        if (this.__box && this.__box.parentNode) this.__box.parentNode.removeChild(this.__box);
        if (this.__map) { delete this.__map.__overlays["iw" + this.__id]; this.__map = null; if (quiet !== true) event.trigger(this, "close"); }
    };
    InfoWindow.prototype.content_changed = function () { if (this.__box) this.__fill(); };
    InfoWindow.prototype.position_changed = function () { this.__drawNow(); };
    InfoWindow.prototype.__build = function () {
        var self = this;
        if (!this.__box) {
            var box = this.__box = document.createElement("div");
            box.className = "gc-iw";
            box.innerHTML = "<div class='gc-iw-body'></div><button class='gc-iw-close' type='button' aria-label='Close'>×</button><div class='gc-iw-tail'></div>";
            OverlayView.preventMapHitsAndGesturesFrom(box);
            box.querySelector(".gc-iw-close").addEventListener("click", function () { self.close(true); event.trigger(self, "closeclick"); event.trigger(self, "close"); });
        }
        this.__map.__panes.floatPane.appendChild(this.__box);
        this.__fill();
    };
    InfoWindow.prototype.__fill = function () {
        var body = this.__box.querySelector(".gc-iw-body"), c = this.get("content");
        var max = this.get("maxWidth");
        body.style.maxWidth = max ? max + "px" : "";
        if (c && c.nodeType) { if (c.parentNode !== body) { body.innerHTML = ""; body.appendChild(c); } }
        else body.innerHTML = c == null ? "" : String(c);
        if (this.get("headerDisabled")) this.__box.classList.add("gc-iw-noheader");
    };
    InfoWindow.prototype.__where = function () {
        var a = this.__anchorObj;
        if (a && a.getPosition) return {ll: a.getPosition(), up: a.__anchor ? a.__anchor.y : (a.get && a.get("anchorPoint") ? -a.get("anchorPoint").y : 0)};
        return {ll: this.getPosition(), up: 0};
    };
    InfoWindow.prototype.__drawNow = function () {
        if (!this.__map || !this.__box) return;
        var w = this.__where();
        if (!w.ll) { this.__box.style.display = "none"; return; }
        var p = this.__map.__divPixel(w.ll), off = this.get("pixelOffset");
        this.__box.style.display = "";
        this.__box.style.left = (p.x + (off ? off.width : 0)) + "px";
        this.__box.style.top = (p.y - w.up + (off ? off.height : 0)) + "px";
        var z = this.get("zIndex"); if (z != null) this.__box.style.zIndex = z;
    };
    InfoWindow.prototype.__autoPan = function () {
        var map = this.__map, box = this.__box;
        if (!map || !box) return;
        var r = box.getBoundingClientRect(), c = map.__ml.getContainer().getBoundingClientRect(), dx = 0, dy = 0;
        if (r.top < c.top + 10) dy = r.top - c.top - 10;
        if (r.left < c.left + 10) dx = r.left - c.left - 10;
        else if (r.right > c.right - 10) dx = r.right - c.right + 10;
        if (dx || dy) map.__ml.panBy([dx, dy], {duration: 250});
    };

    // ----- GroundOverlay and HeatmapLayer: MapLibre's own layers -----

    function GroundOverlay(url, bounds, opts) {
        this.__id = nextId++;
        this.__url = url; this.__bounds = toBounds(bounds);
        this.set("opacity", opts && opts.opacity != null ? opts.opacity : 1);
        this.set("clickable", !opts || opts.clickable !== false);
        if (opts && opts.map) this.setMap(opts.map);
    }
    inherits(GroundOverlay, MVCObject);
    G.GroundOverlay = GroundOverlay;
    GroundOverlay.prototype.getUrl = function () { return this.__url; };
    GroundOverlay.prototype.getBounds = function () { return this.__bounds; };
    GroundOverlay.prototype.getOpacity = function () { return this.get("opacity"); };
    GroundOverlay.prototype.setOpacity = function (o) { this.set("opacity", o); };
    GroundOverlay.prototype.getMap = function () { return this.get("map") || null; };
    GroundOverlay.prototype.setMap = function (map) { this.set("map", map || null); };
    GroundOverlay.prototype.map_changed = function () {
        var self = this, map = this.get("map");
        if (this.__on && this.__on !== map) { this.__remove(); }
        if (map instanceof Map) {
            this.__on = map;
            map.__overlays["go" + this.__id] = this;
            map.__when(function () { self.__restyle(); });
        }
    };
    GroundOverlay.prototype.opacity_changed = function () {
        var m = this.__on && this.__on.__ml, id = "gc-go-" + this.__id;
        if (m && m.getLayer(id)) m.setPaintProperty(id, "raster-opacity", num(this.get("opacity"), 1));
    };
    GroundOverlay.prototype.__restyle = function () {
        var map = this.__on; if (!map || !map.__ready) return;
        var m = map.__ml, id = "gc-go-" + this.__id, b = this.__bounds;
        var url = new URL(this.__url, document.baseURI).href;
        if (!m.getSource(id)) m.addSource(id, {type: "image", url: url, coordinates: [[b.__w, b.__n], [b.__e, b.__n], [b.__e, b.__s], [b.__w, b.__s]]});
        if (!m.getLayer(id)) m.addLayer({id: id, type: "raster", source: id, paint: {"raster-opacity": num(this.get("opacity"), 1), "raster-fade-duration": 0}}, "gc-fill");
    };
    GroundOverlay.prototype.__remove = function () {
        var map = this.__on; this.__on = null;
        if (!map) return;
        delete map.__overlays["go" + this.__id];
        var m = map.__ml, id = "gc-go-" + this.__id;
        if (m.getLayer(id)) m.removeLayer(id);
        if (m.getSource(id)) m.removeSource(id);
    };
    GroundOverlay.prototype.__drawNow = function () {};

    function HeatmapLayer(opts) {
        this.__id = nextId++;
        this.set("data", new MVCArray());
        if (opts) this.setValues(opts);
    }
    inherits(HeatmapLayer, MVCObject);
    accessors(HeatmapLayer.prototype, []);
    HeatmapLayer.prototype.getData = function () { return this.get("data"); };
    HeatmapLayer.prototype.setData = function (d) { this.set("data", d instanceof MVCArray ? d : new MVCArray(d || [])); };
    HeatmapLayer.prototype.getMap = function () { return this.get("map") || null; };
    HeatmapLayer.prototype.setMap = function (map) { this.set("map", map || null); };
    HeatmapLayer.prototype.setOptions = function (o) { this.setValues(o); };
    HeatmapLayer.prototype.changed = function (k) {
        var self = this;
        if (k === "map") {
            var map = this.get("map");
            if (this.__on && this.__on !== map) this.__remove();
            if (map instanceof Map) { this.__on = map; map.__overlays["hm" + this.__id] = this; map.__when(function () { self.__restyle(); }); }
            return;
        }
        if (k === "data") {
            (this.__dl || []).forEach(function (l) { l.remove(); });
            var d = this.get("data");
            if (d instanceof MVCArray) this.__dl = ["set_at", "insert_at", "remove_at"].map(function (n) { return event.addListener(d, n, function () { self.__update(); }); });
        }
        this.__restyle();
    };
    HeatmapLayer.prototype.__geojson = function () {
        var d = this.get("data"), a = d && d.getArray ? d.getArray() : d || [];
        return {type: "FeatureCollection", features: a.map(function (x) {
            var ll = toLL(x && x.location ? x.location : x), w = x && x.location ? num(x.weight, 1) : 1;
            return ll ? {type: "Feature", properties: {w: w}, geometry: {type: "Point", coordinates: [ll.lng(), ll.lat()]}} : null;
        }).filter(Boolean)};
    };
    HeatmapLayer.prototype.__update = function () {
        var self = this;
        if (this.__pending) return;
        this.__pending = true;
        raf(function () {
            self.__pending = false;
            var m = self.__on && self.__on.__ml, s = m && m.getSource("gc-hm-" + self.__id);
            if (s) s.setData(self.__geojson());
        });
    };
    HeatmapLayer.prototype.__restyle = function () {
        var map = this.__on; if (!map || !map.__ready) return;
        var m = map.__ml, id = "gc-hm-" + this.__id;
        if (!m.getSource(id)) m.addSource(id, {type: "geojson", data: this.__geojson()});
        else m.getSource(id).setData(this.__geojson());
        var grad = this.get("gradient"), stops = ["interpolate", ["linear"], ["heatmap-density"]];
        if (grad && grad.length > 1) grad.forEach(function (c, i) { stops.push(i / (grad.length - 1), c); });
        else stops.push(0, "rgba(102,255,0,0)", 0.2, "rgb(102,255,0)", 0.4, "rgb(147,255,0)", 0.6, "rgb(238,255,0)", 0.8, "rgb(255,170,0)", 1, "rgb(255,0,0)");
        var radius = num(this.get("radius"), 15), max = num(this.get("maxIntensity"), 0);
        var paint = {"heatmap-color": stops, "heatmap-opacity": num(this.get("opacity"), 0.6),
            "heatmap-radius": this.get("dissipating") === false ? ["interpolate", ["exponential", 2], ["zoom"], 0, radius / 65536, 22, radius * 64] : radius,
            "heatmap-weight": max > 0 ? ["/", ["get", "w"], max] : ["get", "w"], "heatmap-intensity": 1};
        if (!m.getLayer(id)) m.addLayer({id: id, type: "heatmap", source: id, paint: paint}, "gc-fill");
        else for (var p in paint) m.setPaintProperty(id, p, paint[p]);
    };
    HeatmapLayer.prototype.__remove = function () {
        var map = this.__on; this.__on = null; if (!map) return;
        delete map.__overlays["hm" + this.__id];
        var m = map.__ml, id = "gc-hm-" + this.__id;
        if (m.getLayer(id)) m.removeLayer(id);
        if (m.getSource(id)) m.removeSource(id);
    };
    HeatmapLayer.prototype.__drawNow = function () {};
    G.visualization = {HeatmapLayer: HeatmapLayer};

    // ----- Drawing tools: click corners on the map; double click, or click the first corner, to finish -----

    function DrawingManager(opts) {
        this.__id = nextId++;
        this.set("drawingMode", null);
        if (opts) this.setValues(opts);
    }
    inherits(DrawingManager, MVCObject);
    G.drawing = {DrawingManager: DrawingManager, OverlayType: {MARKER: "marker", POLYGON: "polygon", POLYLINE: "polyline", RECTANGLE: "rectangle", CIRCLE: "circle"}};
    DrawingManager.prototype.getMap = function () { return this.get("map") || null; };
    DrawingManager.prototype.setMap = function (m) { this.set("map", m || null); };
    DrawingManager.prototype.getDrawingMode = function () { return this.get("drawingMode"); };
    var drawingCssDone = false;
    function drawingCss() {
        if (drawingCssDone) return;
        drawingCssDone = true;
        var st = document.createElement("style");
        st.textContent = ".gc-drawing .gc-marker, .gc-drawing .gc-marker * { pointer-events: none !important; }";
        document.head.appendChild(st);
    }
    DrawingManager.prototype.setDrawingMode = function (m) { this.set("drawingMode", m || null); };
    DrawingManager.prototype.setOptions = function (o) { this.setValues(o); };
    DrawingManager.prototype.changed = function (k) { if (k === "drawingMode" || k === "map") this.__arm(); };
    DrawingManager.prototype.__arm = function () {
        var self = this, map = this.get("map"), mode = this.get("drawingMode");
        (this.__ls || []).forEach(function (l) { l.remove(); });
        this.__ls = [];
        this.__cancelSketch();
        // While drawing, the drawing gets the mouse even over a marker (as on Google's map): a box started on a drone
        // went to the drone's marker and drew nothing
        if (this.__drawMap) { this.__drawMap.__div.classList.remove("gc-drawing"); this.__drawMap = null; }
        if (map instanceof Map && mode) { drawingCss(); map.__div.classList.add("gc-drawing"); this.__drawMap = map; }
        if (!(map instanceof Map) || !mode) { if (map instanceof Map && this.__dragOff) { map.__ml.dragPan.enable(); this.__dragOff = false; } if (map instanceof Map) map.__ml.getCanvas().style.cursor = ""; return; }
        map.__ml.getCanvas().style.cursor = "crosshair";
        var opts = function (n) { return Object.assign({}, self.get(n + "Options") || {}); };
        if (mode === "marker") {
            this.__ls.push(event.addListener(map, "click", function (e) {
                var mk = new Marker(Object.assign(opts("marker"), {position: e.latLng, map: map}));
                event.trigger(self, "markercomplete", mk);
                event.trigger(self, "overlaycomplete", {type: "marker", overlay: mk});
            }));
            return;
        }
        if (mode === "polygon" || mode === "polyline") {
            var pts = [];
            var finish = function () {
                self.__cancelSketch();
                if (pts.length < 2) { pts = []; return; }
                var o = mode === "polygon" ? new Polygon(Object.assign(opts("polygon"), {paths: pts.slice(), map: map}))
                    : new Polyline(Object.assign(opts("polyline"), {path: pts.slice(), map: map}));
                pts = [];
                event.trigger(self, mode + "complete", o);
                event.trigger(self, "overlaycomplete", {type: mode, overlay: o});
            };
            var draw = function (hover) {
                var line = pts.concat(hover ? [hover] : []);
                if (!self.__sketch) self.__sketch = new Polyline({map: map, clickable: false, strokeColor: (opts(mode).strokeColor || "#000"), strokeOpacity: 0.8, strokeWeight: 2, zIndex: 1e6});
                self.__sketch.setPath(mode === "polygon" && line.length > 2 ? line.concat([line[0]]) : line);
            };
            this.__ls.push(event.addListener(map, "click", function (e) {
                if (pts.length >= 3 && mode === "polygon") {
                    var a = map.__ml.project([pts[0].lng(), pts[0].lat()]), b = e.pixel;
                    if (Math.hypot(a.x - b.x, a.y - b.y) < 10) { finish(); return; }
                }
                pts.push(e.latLng); draw();
            }));
            this.__ls.push(event.addListener(map, "mousemove", function (e) { if (pts.length) draw(e.latLng); }));
            this.__ls.push(event.addListener(map, "dblclick", function (e) { if (e.domEvent) e.domEvent.preventDefault(); finish(); }));
            var dbl = map.__ml.doubleClickZoom, wasOn = dbl && dbl.isEnabled();
            if (wasOn) { dbl.disable(); this.__ls.push({remove: function () { dbl.enable(); }}); }
            return;
        }
        if (mode === "rectangle" || mode === "circle") {
            var m = map.__ml, start = null, shape = null;
            m.dragPan.disable(); this.__dragOff = true;
            var startPx = null;
            var onDown = function (e) {
                // The left button only: a right click (the page's own menu) started a shape with no size
                if (e.originalEvent && e.originalEvent.button !== 0) return;
                start = e.lngLat; startPx = e.point;
                shape = mode === "rectangle" ? new Rectangle(Object.assign(opts("rectangle"), {map: map, bounds: {south: start.lat, north: start.lat, west: start.lng, east: start.lng}}))
                    : new Circle(Object.assign(opts("circle"), {map: map, center: {lat: start.lat, lng: start.lng}, radius: 0}));
            };
            var onMove = function (e) {
                if (!start || !shape) return;
                if (mode === "rectangle") shape.setBounds({south: Math.min(start.lat, e.lngLat.lat), north: Math.max(start.lat, e.lngLat.lat), west: Math.min(start.lng, e.lngLat.lng), east: Math.max(start.lng, e.lngLat.lng)});
                else shape.setRadius(spherical.computeDistanceBetween({lat: start.lat, lng: start.lng}, {lat: e.lngLat.lat, lng: e.lngLat.lng}));
            };
            var onUp = function (e) {
                if (!shape) return;
                var o = shape; start = null; shape = null;
                // A click without a drag draws nothing, as on Google's map (the server refuses an area with no size)
                if (!e || !e.point || !startPx || Math.hypot(e.point.x - startPx.x, e.point.y - startPx.y) < 4) { o.setMap(null); return; }
                event.trigger(self, mode + "complete", o);
                event.trigger(self, "overlaycomplete", {type: mode, overlay: o});
            };
            m.on("mousedown", onDown); m.on("mousemove", onMove); m.on("mouseup", onUp);
            this.__ls.push({remove: function () { m.off("mousedown", onDown); m.off("mousemove", onMove); m.off("mouseup", onUp); if (self.__dragOff) { m.dragPan.enable(); self.__dragOff = false; } }});
        }
    };
    DrawingManager.prototype.__cancelSketch = function () { if (this.__sketch) { this.__sketch.setMap(null); this.__sketch = null; } };

    // ----- Stand-ins for Google services HARIS's own map doesn't have -----

    function Unavailable(status) { return function () {}; }
    function serviceStub(okName) {
        function S() {}
        S.prototype.__fail = function (cb, status) { if (typeof cb === "function") setTimeout(function () { cb(null, status); }, 0); };
        return S;
    }
    var Elevation = serviceStub();
    Elevation.prototype.getElevationAlongPath = function (r, cb) { this.__fail(cb, "UNKNOWN_ERROR"); return Promise.reject(new Error("No elevation service on HARIS's own map")); };
    Elevation.prototype.getElevationForLocations = Elevation.prototype.getElevationAlongPath;
    G.ElevationService = Elevation;
    G.ElevationStatus = {OK: "OK", UNKNOWN_ERROR: "UNKNOWN_ERROR", INVALID_REQUEST: "INVALID_REQUEST", OVER_QUERY_LIMIT: "OVER_QUERY_LIMIT", REQUEST_DENIED: "REQUEST_DENIED"};
    var Geocoder = serviceStub();
    Geocoder.prototype.geocode = function (r, cb) { this.__fail(cb, "ERROR"); return Promise.reject(new Error("No geocoder on HARIS's own map")); };
    G.Geocoder = Geocoder;
    G.GeocoderStatus = {OK: "OK", ERROR: "ERROR", ZERO_RESULTS: "ZERO_RESULTS", OVER_QUERY_LIMIT: "OVER_QUERY_LIMIT", REQUEST_DENIED: "REQUEST_DENIED"};
    var Directions = serviceStub();
    Directions.prototype.route = function (r, cb) { this.__fail(cb, "UNKNOWN_ERROR"); return Promise.reject(new Error("No directions on HARIS's own map")); };
    G.DirectionsService = Directions;
    G.DirectionsStatus = {OK: "OK", UNKNOWN_ERROR: "UNKNOWN_ERROR", ZERO_RESULTS: "ZERO_RESULTS"};
    G.DirectionsRenderer = function () {}; G.DirectionsRenderer.prototype = Object.create(MVCObject.prototype);
    G.DirectionsRenderer.prototype.setMap = function () {}; G.DirectionsRenderer.prototype.setDirections = function () {};
    G.DirectionsRenderer.prototype.setPanel = function () {};
    G.TravelMode = {DRIVING: "DRIVING", WALKING: "WALKING", BICYCLING: "BICYCLING", TRANSIT: "TRANSIT"};
    G.DistanceMatrixService = serviceStub();
    G.DistanceMatrixService.prototype.getDistanceMatrix = function (r, cb) { this.__fail(cb, "UNKNOWN_ERROR"); };
    G.DistanceMatrixStatus = {OK: "OK", UNKNOWN_ERROR: "UNKNOWN_ERROR"};
    var Places = serviceStub();
    ["nearbySearch", "textSearch", "getDetails", "findPlaceFromQuery", "radarSearch"].forEach(function (n) { Places.prototype[n] = function (r, cb) { this.__fail(cb, "UNKNOWN_ERROR"); }; });
    function PlacesWidget(input) { this.__input = input; }
    PlacesWidget.prototype = Object.create(MVCObject.prototype);
    PlacesWidget.prototype.getPlace = function () { return undefined; };
    PlacesWidget.prototype.getPlaces = function () { return []; };
    PlacesWidget.prototype.setBounds = function () {};
    PlacesWidget.prototype.bindTo = function () {};
    G.places = {PlacesService: Places, Autocomplete: PlacesWidget, SearchBox: PlacesWidget,
        PlacesServiceStatus: {OK: "OK", UNKNOWN_ERROR: "UNKNOWN_ERROR", ZERO_RESULTS: "ZERO_RESULTS", REQUEST_DENIED: "REQUEST_DENIED", INVALID_REQUEST: "INVALID_REQUEST", OVER_QUERY_LIMIT: "OVER_QUERY_LIMIT", NOT_FOUND: "NOT_FOUND"}};
    function LayerStub() {}
    LayerStub.prototype = Object.create(MVCObject.prototype);
    LayerStub.prototype.setMap = function () {}; LayerStub.prototype.getMap = function () { return null; };
    G.KmlLayer = LayerStub; G.FusionTablesLayer = LayerStub; G.TrafficLayer = LayerStub; G.TransitLayer = LayerStub; G.BicyclingLayer = LayerStub;
    G.panoramio = {PanoramioLayer: LayerStub};
    function StreetViewStub() {}
    StreetViewStub.prototype = Object.create(MVCObject.prototype);
    StreetViewStub.prototype.getVisible = function () { return false; };
    StreetViewStub.prototype.setVisible = function () {};
    StreetViewStub.prototype.setPosition = function () {};
    StreetViewStub.prototype.setPov = function () {};
    G.StreetViewPanorama = StreetViewStub;
    G.StreetViewService = serviceStub();
    function DataStub() {}
    DataStub.prototype = Object.create(MVCObject.prototype);
    ["add", "addGeoJson", "loadGeoJson", "setStyle", "overrideStyle", "revertStyle", "remove", "forEach", "setMap"].forEach(function (n) { DataStub.prototype[n] = function () { return []; }; });
    G.Data = DataStub;

    // Tiles a page makes itself (Google's ImageMapType and map types with getTile), for the overlayMapTypes list
    function ImageMapType(opts) { MVCObject.call(this); this.setValues(opts || {}); this.tileSize = (opts && opts.tileSize) || new Size(256, 256); }
    inherits(ImageMapType, MVCObject);
    ImageMapType.prototype.getOpacity = function () { return num(this.get("opacity"), 1); };
    ImageMapType.prototype.setOpacity = function (o) { this.set("opacity", o); };
    G.ImageMapType = ImageMapType;
    G.StyledMapType = function () {};
    G.MaxZoomService = serviceStub();
    G.MaxZoomService.prototype.getMaxZoomAtLatLng = function (ll, cb) { if (cb) setTimeout(function () { cb({status: "OK", zoom: 22}); }, 0); };

    // importLibrary, as the newer Google loader has it
    G.importLibrary = function (name) {
        var libs = {maps: G, marker: {Marker: Marker}, geometry: G.geometry, visualization: G.visualization, drawing: G.drawing, places: G.places, core: G, elevation: {ElevationService: Elevation}};
        return Promise.resolve(libs[name] || G);
    };
})();
