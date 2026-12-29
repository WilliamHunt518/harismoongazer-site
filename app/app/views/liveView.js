_.provide("App.LiveView");

/**
 * The clicked drone's camera, from the 3D companion (Eardstapa), over the satellite picture in the side panel's corner view.
 * It has a thermal and a full screen button. Without a companion, and for a real drone, the corner view stays as it was.
 */
App.LiveView = {
    id: null,

    /** The drone that was clicked on the map; null when none is chosen. */
    show: function (agent) {
        var id = agent && agent.isSimulated() && !agent.get("hub") ? agent.getId() : null;
        if (id === this.id) return;
        if (this.feeds) this.feeds.drop(this.id);
        this.id = id;
        clearTimeout(this.timer);
        if (!this.$el) this.build();
        this.hide();
        if (id && !this.refused) this.ask();
    },
    build: function () {
        var self = this;
        this.$el = $("<div class='mg-live'></div>").html("<canvas width='16' height='9'></canvas><b></b><span>" +
            "<button type='button' class='mg-live-thermal' aria-pressed='false'>Thermal</button><button type='button' class='mg-live-full'>Full screen</button></span>")
            .appendTo("#camera_canvas_s").hide();
        this.canvas = this.$el.find("canvas")[0];
        this.$el.find(".mg-live-thermal").on("click", function () {
            self.thermal = !self.thermal;
            $(this).toggleClass("is-on", self.thermal).attr("aria-pressed", String(self.thermal));
            self.ask();
        });
        this.$el.find(".mg-live-full").on("click", function () {
            if (document.fullscreenElement) document.exitFullscreen(); else if (self.$el[0].requestFullscreen) self.$el[0].requestFullscreen();
        });
        document.addEventListener("fullscreenchange", function () {
            self.$el.find(".mg-live-full").text(self.full() ? "Leave full screen" : "Full screen");
            if (self.id) self.ask();
        });
        this.feeds = HarisFeeds();
    },
    full: function () { return document.fullscreenElement === this.$el[0]; },
    hide: function () { if (this.full()) document.exitFullscreen(); this.$el.hide(); },

    /** Twice a second while there is a picture, and otherwise a look every three seconds for a companion that has started. */
    ask: function () {
        var self = this, id = this.id, again = function (ms) { clearTimeout(self.timer); if (self.id === id && !self.refused) self.timer = setTimeout(function () { self.ask(); }, ms); };
        // Under the flying view, or with the panel closed, nobody sees it
        if (document.hidden || App.Flight.pilot || !$("#camera_canvas_s").is(":visible") && !this.full()) { this.feeds.drop(id); again(500); return; }
        var call = !this.connected ? $.getJSON("/companion") : $.ajax({url: "/companion/look", type: "POST", contentType: "application/json", dataType: "json",
            data: JSON.stringify({agent: id, view: "nose", mode: this.thermal ? "thermal" : "ordinary", tilt: 25, small: !this.full()})});
        call.then(function (r) {
            if (self.id !== id) return;
            if (!self.connected) {
                self.connected = r.connected;
                again(r.connected ? 0 : 3000);
                return;
            }
            self.feeds.want(id, function (image) { self.draw(id, image); });
            // No picture for two seconds: the companion has gone, or can't draw this one
            if (r.camera) self.last = Date.now();
            else if (Date.now() - (self.last || 0) > 2000) { self.hide(); self.connected = false; }
            again(500);
        }, function (xhr) {
            self.refused = xhr.status === 403;       // the online demo has no 3D companion
            self.connected = false;
            self.hide();
            again(3000);
        });
    },
    draw: function (id, image) {
        if (this.id !== id) return;
        if (this.canvas.width !== image.width || this.canvas.height !== image.height) { this.canvas.width = image.width; this.canvas.height = image.height; }
        this.canvas.getContext("2d").drawImage(image, 0, 0);
        if (this.$el.is(":visible") && this.named === id) return;
        this.named = id;
        this.$el.find("b").text(id);
        this.$el.show();
    }
};
