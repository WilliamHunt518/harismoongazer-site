/* Keeps the phone page (phone.html) on the phone, so that it opens in a field with no signal. It only looks after that page.
 * The newest version is used if it arrives within two seconds, and the kept copy if not. */
"use strict";
var KEPT = "haris-phone", FILES = ["phone.html", "phone.webmanifest", "theme/hare.svg", "theme/tokens.css", "theme/range.css", "theme/phone.css", "app/voice.js", "app/phone/mavlink.js", "app/phone/reader.js", "app/phone/lowenergy.js", "app/phone/phone.js"];

self.addEventListener("install", function (e) {
    e.waitUntil(caches.open(KEPT).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", function (e) {
    var file = new URL(e.request.url).href.replace(self.registration.scope.replace(/phone\.html$/, ""), "").split(/[?#]/)[0];
    if (e.request.method !== "GET" || FILES.indexOf(file) < 0) return;
    e.respondWith(caches.open(KEPT).then(function (c) {
        return c.match(file).then(function (kept) {
            var fresh = fetch(file, {cache: "no-cache"}).then(function (r) { if (r.ok && !r.redirected) c.put(file, r.clone()); return r; });
            if (!kept) return fresh;
            var use = fresh.then(function (r) { return r.ok ? r : kept; }, function () { return kept; });     // no signal
            e.waitUntil(use);
            return Promise.race([use, new Promise(function (late) { setTimeout(late, 2000, kept); })]);
        });
    }));
});
