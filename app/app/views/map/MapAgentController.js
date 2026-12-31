var MapAgentController = {
    //Is in manual allocation mode
    isManuallyAllocating: false,
    //The task id that will be manually allocated once the user stops dragging the allocation arrow
    taskIdToAllocateManually: null,
    /**
     * Binds all the methods to use the given context.
     *  This means the methods can be called just using MapAgentController.method() without
     *  having to worry about calling from the correct context.
     * @param context - Context to bind to.
     */
    bind: function (context) {
        this.bindEvents = _.bind(this.bindEvents, context);
        this.onAgentAdd = _.bind(this.onAgentAdd, context);
        this.updateLostGhost = _.bind(this.updateLostGhost, context);
        this.onGhostAdd = _.bind(this.onGhostAdd, context);
        this.heatmapAgentUpdateGeneric  = _.bind(this.heatmapAgentUpdateGeneric, context);
        this.onAgentChange = _.bind(this.onAgentChange, context);
        this.onGhostChange = _.bind(this.onGhostChange, context);
        this.onAgentRemove = _.bind(this.onAgentRemove, context);
        this.onAgentTimeOut = _.bind(this.onAgentTimeOut, context);
        this.onAgentReconnect = _.bind(this.onAgentReconnect, context);
        this.onAgentMarkerLeftClick = _.bind(this.onAgentMarkerLeftClick, context);
        this.onAgentMarkerRightClick = _.bind(this.onAgentMarkerRightClick, context);
        this.onAgentMarkerDrag = _.bind(this.onAgentMarkerDrag, context);
        this.onAgentMarkerDragEnd = _.bind(this.onAgentMarkerDragEnd, context);
        this.taskNear = _.bind(this.taskNear, context);
        this.updateAgentMarkerIcon = _.bind(this.updateAgentMarkerIcon, context);
        this.updateAgentContact = _.bind(this.updateAgentContact, context);
        this.updateAgentMarkerVisibility = _.bind(this.updateAgentMarkerVisibility, context);
        this.updateAllAgentMarkerIcons = _.bind(this.updateAllAgentMarkerIcons, context);
        this.drawAgentBattery = _.bind(this.drawAgentBattery, context);
        this.updateAgentVisibility = _.bind(this.updateAgentVisibility, context);
        this.updateBatteryVisibility = _.bind(this.updateBatteryVisibility, context);
        this.forceRedrawMaps = _.bind(this.forceRedrawMaps, context);
    },
    /**
     * Bind listeners for agent state add, change and remove events
     */
    bindEvents: function () {
        this.state.agents.on("add", function (agent) {
            MapAgentController.onAgentAdd(agent);
        });
        this.state.ghosts.on("add", function (agent) {
            MapAgentController.onGhostAdd(agent);
        });
        this.state.agents.on("change", function (agent) {
            MapAgentController.onAgentChange(agent);
        });
        this.state.ghosts.on("change", function (agent) {
            MapAgentController.onGhostChange(agent);
        });
        this.state.agents.on("remove", function (agent) {
            MapAgentController.onAgentRemove(agent);
        });
        // A drone pinned or unpinned: redraw the pins after the drones' names
        var pinState = this.state;
        pinState.on("change:pins", function () {
            pinState.agents.each(function (agent) { MapAgentController.updateAgentMarkerIcon(agent); });
        });
        this.state.agents.on("change:timedOut", function (agent) {
            if (agent.isTimedOut())
                MapAgentController.onAgentTimeOut(agent);
            else
                MapAgentController.onAgentReconnect(agent);
        });

        /*
        $("#lens_agent").on('click', function () {
            MapAgentController.state.agents.each(function (agent) {
                var agentMarker = self.$el.gmap("get", "markers")[agent.getId()];
                agentMarker.setOptions({visible: suppressedLenses.agent});
            });
        });

        $("#lens_target").on('click', function () {
            MapController.toggleTargetLens()
        });
        $("#lens_hazard").on('click', function () {
            MapController.toggleHazardLens()
        });
        $("#lens_allocation").on('click', function () {
            MapController.toggleAllocationLens()
        });
        $("#lens_task").on('click', function () {
            MapController.toggleTaskLens()
        });
        $("#lens_battery").on('click', function () {
            MapController.toggleBatteryLens()
        });

         */

        this.state.agents.on("change:visible", function (agent) {
            MapAgentController.updateAgentMarkerVisibility(agent)
        });
        this.state.ghosts.on("change:visible", function (agent) {
            MapAgentController.updateAgentMarkerVisibility(agent)
        });
        this.state.agents.on("change:agentTeam", function (agent) {
            MapAgentController.updateAllAgentMarkerIcons(false);
        });
    },
    heatmapAgentUpdateGeneric: function (reset) {
        if (!HeatmapUI.isDynamic()) return HeatmapUI.agentsChanged();
        MapAgentHeatmapController.drawAgentMaps(reset);
    },
    forceRedrawMaps: function () {
        if (!HeatmapUI.isDynamic()) return HeatmapUI.agentsChanged();
        this.state.agents.forEach((a) => {
            MapAgentHeatmapController.drawAgentMaps(false);
            MapAgentHeatmapController.adjustHeatmapLocation(a)
        })
    },
    fitRealVehicleArea: function (map) {
        var fallback = function () { map.setZoom(19); };
        $.getJSON("/vehicles").done(function (v) {
            var f = v && v.limits && v.limits.geofence, b = new google.maps.LatLngBounds();
            if (f && f.polygon && f.polygon.length >= 3) {
                f.polygon.forEach(function (p) { b.extend(p); });
            } else if (f && f.centre && f.radius > 0) {
                var dLat = f.radius / 111320, dLng = dLat / Math.cos(f.centre.lat * Math.PI / 180);
                b.extend({lat: f.centre.lat - dLat, lng: f.centre.lng - dLng});
                b.extend({lat: f.centre.lat + dLat, lng: f.centre.lng + dLng});
            } else return fallback();
            //after the marker's own bounds fit has settled
            google.maps.event.addListenerOnce(map, "idle", function () { map.fitBounds(b, 30); });
            map.fitBounds(b, 30);
        }).fail(fallback);
    },
    onAgentAdd: function (agent) {
        console.log("Agent add")
        if (MapController.heatmapModeAtLoad === undefined) MapController.heatmapModeAtLoad = MapController.isHeatmapMode();
        if (MapController.isHeatmapMode()) {
            MapAgentController.heatmapAgentUpdateGeneric(true);
        } else {
            console.log('Agent added ' + agent.getId());
            var id = agent.getId();

            this.$el.gmap("addMarker", {
                bounds: !agent.isSimulated(), //Centre in map if real agent
                marker: MarkerWithLabel,
                draggable: true, //Allows use of drag and dragend events even though the marker shouldn't be moved by dragging.
                labelContent: id,
                labelAnchor: new google.maps.Point(22, -18),
                labelClass: "labels",
                labelStyle: {opacity: 1.0},
                id: id,
                position: agent.getPosition(),
                heading: agent.getHeading(),
                raiseOnDrag: false,
                zIndex: 20000000,
            });

            //If a real agent is added, show the area it may fly in (the scenario's geofence), so a 16 m garden
            //and a 700 m park both fill the map, and several drones starting from one spot still show their area
            if (!agent.isSimulated())
                MapAgentController.fitRealVehicleArea(this.map);

            MapAgentController.updateAgentMarkerIcon(agent);
            var marker = this.$el.gmap("get", "markers")[id];

            $(marker).click(function () {
                MapAgentController.onAgentMarkerLeftClick(marker);
            }).rightclick(function () {
                MapAgentController.onAgentMarkerRightClick(marker);
            }).drag(function () {
                MapAgentController.onAgentMarkerDrag(marker);
            }).dragend(function () {
                MapAgentController.onAgentMarkerDragEnd(marker);
            });
        }

    },
    /**
     * Adds a ghost agent marker to the map
     * @param agent
     */
    onGhostAdd: function (agent) {
        console.log('Ghost added ' + agent.getId());
        var id = agent.getId();

        this.$el.gmap("addMarker", {
            marker: MarkerWithLabel,
            draggable: false, //Allows use of drag and dragend events even though the marker shouldn't be moved by dragging.
            labelContent: id,
            labelAnchor: new google.maps.Point(22, -18),
            labelClass: "labels",
            labelStyle: {opacity: 1.0},
            id: id,
            position: agent.getPosition(),
            heading: agent.getHeading(),
            raiseOnDrag: false,
            zIndex: 2,
        });
        MapAgentController.updateAgentMarkerIcon(agent);
    },
    onAgentChange: function (agent) {
        var marker = this.$el.gmap("get", "markers")[agent.getId()];
        if (marker)
            MapAgentController.updateAgentMarkerIcon(agent);
        var self = this;
        window.mgSoon("table", function () { self.updateTable(); });
        MapTargetController.checkForReveal(agent);
        if (MapController.isHeatmapMode() && HeatmapUI.isDynamic()) {
            MapAgentHeatmapController.updateAllAgentMarkers();
            MapAgentHeatmapController.adjustHeatmapLocation(agent);
        }
    },
    onGhostChange: function (agent) {
        var marker = this.$el.gmap("get", "markers")[agent.getId()];
        if (marker)
            MapAgentController.updateAgentMarkerIcon(agent);
        var self = this;
        window.mgSoon("table", function () { self.updateTable(); });
    },
    onAgentRemove: function (agent) {
        // Degradation study: a vanishing drone must not be announced
        if (!this.state.get("episode")) {
            var content = _.template($("#popup_left_right").html(), {
                left_content: agent.getId() + " has been removed",
                right_content: "View",
                uid: agent.getId() + "_removed"
            });
            spop({
                template: content,
                style: 'default'
            });
        }


        var marker = this.$el.gmap("get", "markers")[agent.getId()];
        if (marker) {
            marker.setMap(null);
            marker = null;
            delete marker;
        }
        agent.destroy();
    },
    onAgentTimeOut: function (agent) {
        var self = this;
        var uid = agent.getId() + "_dropout";
        var content = _.template($("#popup_left_right").html(), {
            left_content: "Lost communication with " + agent.getId(),
            right_content: "View",
            uid: uid
        });

        spop({
            template: content,
            style: 'error'
        });

        $("#" + uid).on('click', function() {
            self.map.panTo(agent.getPosition());
            self.map.setZoom(19);
        });
    },
    onAgentReconnect: function (agent) {
        var self = this;
        var uid = agent.getId() + "_reconnect";
        var content = _.template($("#popup_left_right").html(), {
            left_content: agent.getId() + " reconnected",
            right_content: "View",
            uid: uid
        });

        spop({
            template: content,
            style: 'info'
        });

        $("#" + uid).on('click', function() {
            self.map.panTo(agent.getPosition());
            self.map.setZoom(19);
        });
    },
    onAgentMarkerLeftClick: function (marker) {
         var agent = this.state.agents.get(marker.id);
         if (agent.getId() === this.views.clickedAgent)
             this.updateClickedAgent(null);
         else
             this.updateClickedAgent(agent);
         App.Flight.offer(this.state, this.views.clickedAgent ? agent : null);
         MapAgentController.updateAllAgentMarkerIcons(false);
    },
    onAgentMarkerRightClick: function (marker) {
        var self = this;
        var agent = this.state.agents.get(marker.id);

        this.$el.gmap("openInfoWindow", {minWidth: 300}, marker, function (iw) {
            var property = document.createElement("div");

            // What it is, what it is doing and how it flies (dronePopup.js), then the sandbox's own buttons
            property.appendChild(App.DronePopup.build(agent, self.state));
            var buttons = document.createElement("div");
            buttons.innerHTML = _.template($("#agent_edit").html(), {
                agent_id: agent.getId(),
                simulated: agent.isSimulated()
            });
            $(buttons).find("table").remove();
            property.appendChild(buttons);
            // Real vehicles (vehicle gateway): link and control state, and Hold / Return home / Resume
            if (agent.get("platform")) {
                var v = document.createElement("div");
                v.className = "mg-vehicle-box";
                var row = function (k, val) { return "<div><b>" + _.escape(k) + "</b> " + _.escape(String(val)) + "</div>"; };
                v.innerHTML = "<div class='mg-vehicle-title'>Real vehicle</div>" +
                    row("Model", agent.get("model")) + row("Link", agent.get("link")) +
                    row("Control", agent.get("control") === "pilot" ? "Pilot (HARIS commands paused)" : "HARIS") +
                    row("Flight", agent.get("flightState")) +
                    row("Altitude", Math.round(agent.getAltitude()) + " m") +
                    row("Battery", Math.round(agent.getBattery() * 100) + "%") +
                    (agent.get("vehicleMessage") ? row("Note", agent.get("vehicleMessage")) : "") +
                    "<div class='mg-vehicle-actions'><button type='button' data-cmd='hold'>Hold</button>" +
                    "<button type='button' data-cmd='rth'>Return home</button>" +
                    "<button type='button' data-cmd='resume'>Resume tasks</button></div>" +
                    "<a class='mg-vehicle-open' target='haris-drone-" + _.escape(agent.getId()) + "' href='drone.html?id=" +
                    encodeURIComponent(agent.getId()) + "'>Open drone screen (telemetry, camera, teleop)</a>" +
                    "<a class='mg-vehicle-open' target='haris-monitor' href='monitor.html'>Fleet monitor (all drones, for a tablet)</a>";
                $(v).find("button").on("click", function () {
                    $.ajax({url: "/vehicles/" + encodeURIComponent(agent.getId()) + "/command", type: "POST",
                        contentType: "application/json", data: JSON.stringify({type: $(this).attr("data-cmd")})})
                        .done(function () { iw.close(); })
                        .fail(function (x) { $(v).find(".mg-vehicle-title").text("That didn't get through: " + ((x.responseJSON || {}).error || "HARIS isn't answering") + ". Take over with the remote."); });
                });
                property.appendChild(v);
            }
            // Pinned by the operator (dragged onto a task by hand): auto allocation plans the others around it
            var pinnedTo = (self.state.get("pins") || {})[agent.getId()];
            if (pinnedTo) {
                var pin = document.createElement("div");
                pin.className = "mg-pin-box";
                pin.innerHTML = "<div>\uD83D\uDCCC Pinned to " + _.escape(pinnedTo) +
                    " by you. Run Auto Allocation leaves it there.</div><button type='button'>Unpin</button>";
                $(pin).find("button").on("click", function () {
                    $.post("/allocation/unpin", {agentId: agent.getId()}).done(function () { iw.close(); });
                });
                property.appendChild(pin);
            }
            iw.setContent(property);

            google.maps.event.addListener(iw, 'domready', function(){
                var dropoutButton = $("#agent_edit_dropout");
                var deleteButton = $("#agent_edit_delete");

                if(!agent.isSimulated() || self.state.getGameType() === self.state.GAME_TYPE_SCENARIO) {
                    deleteButton.hide();
                    dropoutButton.hide();
                }
                else if (self.state.getEditMode() === 1)
                    deleteButton.hide();

                if(agent.isTimedOut())
                    dropoutButton.html('Reconnect');
                else
                    dropoutButton.html('Trigger Blackout');

                dropoutButton.on('click', function () {
                    console.log("Drop out clicked");
                    $.post("/agents/time-out/" + agent.getId(), {timedOut: !agent.isTimedOut()});
                    iw.close();
                });
                deleteButton.on('click', function () {
                    if (confirm("Are you sure you want to delete " + agent.getId() + "?")) {
                        $.ajax({
                            url: "/agents/" + agent.getId(),
                            type: 'DELETE'
                        });
                    }
                });
            });
        });
    },
    onAgentMarkerDrag: function (marker) {
        var agent = this.state.agents.get(marker.id);
        if(this.state.getEditMode() === 2 && !agent.isTimedOut() && (!agent.getManuallyControlled() || agent.get("takesTasks"))) {
            //Agent marker dragging is used for manual allocation
            MapAgentController.isManuallyAllocating = true;

            //Grab marker position (under cursor) then reposition marker to agent position so it doesn't actually move.
            var cursorPosition = marker.getPosition();
            marker.setPosition(agent.getPosition());

            //A finger can't hover, so on touch take the task marker under (or right next to) the finger instead
            if (!MapAgentController.taskIdToAllocateManually || (window.MG_TOUCH && window.MG_TOUCH.lastPointer !== "mouse"))
                MapAgentController.taskIdToAllocateManually = MapAgentController.taskNear(cursorPosition);

            //Get path from agent position to cursor or task marker that is hovered over.
            var arrowEnd = MapAgentController.taskIdToAllocateManually ?
                this.$el.gmap("get", "markers")[MapAgentController.taskIdToAllocateManually].getPosition() : cursorPosition;
            var path = [agent.getPosition(), arrowEnd];

            //Draw arrow
            var polyline = this.$el.gmap("get", "overlays > Polyline", [])['manual_allocation'];
            if (polyline) {
                if (!polyline.getMap())
                    polyline.setMap(this.map);
                polyline.setOptions({path: path});
            }
            else {
                this.$el.gmap("addShape", "Polyline", {
                    id: 'manual_allocation',
                    editable: false,
                    path: path,
                    icons: [{
                        icon: {
                            scale: 4,
                            path: google.maps.SymbolPath.FORWARD_OPEN_ARROW
                        },
                        offset: '100%'
                    }],
                    strokeOpacity: 0.8,
                    strokeColor: 'blue',
                    strokeWeight: 5,
                    zIndex: 2
                });
            }
        }
        else {
            //Reposition marker to agent position so it doesn't actually move.
            marker.setPosition(agent.getPosition());
            //Ensure allocation arrow is hidden.
            this.hidePolyline('manual_allocation')
        }
    },
    /**
     * The task whose marker is within about 32 screen pixels of a point, or null. Lets a finger drop a drone on a
     * task for manual allocation, where a mouse relies on hovering over the task marker.
     */
    taskNear: function (latLng) {
        if (!latLng || !this.map || !google.maps.geometry) return null;
        var metresPerPixel = 156543.03392 * Math.cos(latLng.lat() * Math.PI / 180) / Math.pow(2, this.map.getZoom());
        var best = null, bestDistance = 32 * metresPerPixel;
        var markers = this.$el.gmap("get", "markers");
        this.state.tasks.each(function (task) {
            var m = markers[task.getId()];
            if (!m || !m.getPosition || (m.getVisible && m.getVisible() === false)) return;
            var d = google.maps.geometry.spherical.computeDistanceBetween(latLng, m.getPosition());
            if (d < bestDistance) { bestDistance = d; best = task.getId(); }
        });
        return best;
    },
    onAgentMarkerDragEnd: function (marker) {
        var agent = this.state.agents.get(marker.id);

        //No longer manually allocating since drag has ended
        MapAgentController.isManuallyAllocating = false;

        //If a task marker is being hovered over, allocate the agent to it
        if(MapAgentController.taskIdToAllocateManually)
            $.post("/allocation/allocate", {agentId: agent.getId(), taskId: MapAgentController.taskIdToAllocateManually});

        //Reposition marker to agent position so it doesn't actually move.
        marker.setPosition(agent.getPosition());

        MapAgentController.taskIdToAllocateManually = null;
        this.hidePolyline('manual_allocation')
    },
    /**
     * The <img> Google drew for a marker, found by its (unique) icon address. Searching the whole page for it for every
     * drone at every update cost more and more as the swarm grew, so the element is kept on the marker and used again while
     * it is still on the page with the same address; otherwise, or when more than one matches, the page is searched as before.
     */
    markerImage: function (marker) {
        var url = marker.icon && marker.icon.url;
        if (!url) return $();
        var el = marker.__mgImg;
        if (el && el.isConnected && el.getAttribute('src') === url) return $(el);
        var found = $('img[src="' + url + '"]');
        marker.__mgImg = found.length === 1 ? found[0] : null;
        return found;
    },
    updateAgentMarkerIcon: function (agent) {
        var marker = this.$el.gmap("get", "markers")[agent.getId()];
        // Placed by the operator by hand: Run Auto Allocation leaves it there, shown by a pin after its name
        if (marker && marker.set && agent.getType() !== "ghost") {
            var pins = this.state.get("pins") || {};
            var label = agent.getId() + (pins[agent.getId()] ? " \uD83D\uDCCC" : "");
            if (marker.get("labelContent") !== label) marker.set("labelContent", label);
        }
        var icon;
        if (agent.getId() === this.views.clickedAgent && agent.getType() !== "groundAgent")
            // A marker type can have its own selected icon ("<marker>Selected"); otherwise use the UAV one
            icon = this.icons[agent.getMarker() + "Selected"] || this.icons.UAVSelected;
        else {
            icon = this.icons[agent.getMarker()] || this.icons.UAV;

            // This used to be a core part of the visualisation but now we define markers in the backend. Keep it
            //  around in case something doesn't work as expected.
            /*
            if(agent.getType() === "hub") {
                icon = this.icons.FLAG;
                marker.setOptions({clickable: false, draggable: false})
            } else if (agent.getType() === "ghost") {
                icon = this.icons.UAVTimedOut;
                marker.setOptions({clickable: false, draggable: false})
            } else if (agent.getManuallyControlled()) {
                icon = this.icons.UAVSelected;
                marker.setOptions({clickable: false, draggable: false})
            } else if (agent.getType() === "groundAgent") {
                icon = this.icons.TruckMarker;`
            } else if (agent.getType() === "withpack") {
                icon = this.icons.UAVWithPack;
            } else if(agent.isTimedOut()) {
                icon = this.icons.UAVTimedOut;
            } else {
                icon = this.icons.UAV;
            }

             */

        }
        marker.setIcon(icon.Image);
        marker.setPosition(agent.getPosition());
        // HARIS's own map draws a big swarm with the graphics card, turned by this (the trick below needs a page element)
        if (window.HarisMap && HarisMap.engine === "maplibre") marker.set("rotation", agent.getHeading());
        //Rotate agent marker - seems clunky but GoogleMapsAPI doesn't allow for marker rotation...
        // (not for a drone HARIS's own map draws with the graphics card: it has no page element to find, and turns by "rotation")
        if (marker.icon && !marker.__onGpu) {
            //Add agent id to end of marker url, this makes them unique.
            marker.icon.url = marker.icon.url + "#" + agent.getId();
            //Grab actual marker element by the (now unique) image src and rotate it by the agent's heading
            var markerImgEl = MapAgentController.markerImage(marker);
            markerImgEl.css({
                'transform': 'rotate(' + agent.getHeading() + 'deg)'
            });
            MapAgentController.drawAgentBattery(markerImgEl.parent(), agent);
            MapAgentController.drawAgentTrack(markerImgEl, agent);
        }
        MapAgentController.updateAgentContact(agent, marker);
        MapAgentController.updateLostGhost(agent);
    },
    /**
     * A clicked drone that is out of contact gets a ghost where it probably is now: from where it was last heard, along
     * its route, at its speed, for as long as it has been silent. Only for the clicked drone, so the map stays clear.
     */
    updateLostGhost: function (agent) {
        var C = MapAgentController, ghosts = C.lostGhosts = C.lostGhosts || {}, id = agent.getId(), g = ghosts[id];
        var contact = agent.getContact(), want = contact && contact.age >= 3 && this.views && this.views.clickedAgent === id && window.google;
        if (!want) {
            if (g) { g.line.setMap(null); g.dot.setMap(null); delete ghosts[id]; }
            return;
        }
        var from = agent.getPosition(), left = (agent.getSpeed() || 0) * contact.age, path = [from], at = from;
        (agent.getRoute() || []).some(function (c) {
            var next = new google.maps.LatLng(c.latitude, c.longitude), d = google.maps.geometry ? google.maps.geometry.spherical.computeDistanceBetween(at, next) : C.metres(at, next);
            if (d >= left) {
                var f = d > 0 ? left / d : 0;
                at = new google.maps.LatLng(at.lat() + (next.lat() - at.lat()) * f, at.lng() + (next.lng() - at.lng()) * f);
                path.push(at);
                left = 0;
                return true;
            }
            left -= d;
            at = next;
            path.push(at);
            return false;
        });
        if (!g) {
            g = ghosts[id] = {
                line: new google.maps.Polyline({clickable: false, strokeOpacity: 0, zIndex: 3,
                    icons: [{icon: {path: "M 0,-1 0,1", strokeOpacity: 0.8, strokeColor: "#7a3e00", scale: 3}, offset: "0", repeat: "12px"}]}),
                dot: new google.maps.Marker({clickable: false, zIndex: 4, title: "Where it probably is now",
                    icon: {path: google.maps.SymbolPath.CIRCLE, scale: 11, fillColor: "#ffffff", fillOpacity: 0.55, strokeColor: "#7a3e00", strokeWeight: 2},
                    label: {text: "?", color: "#7a3e00", fontWeight: "700"}})
            };
        }
        var map = this.map;
        g.line.setPath(path);
        g.dot.setPosition(at);
        g.dot.setTitle(id + " probably here now: " + Math.round(contact.age) + " s along its route since it was last heard");
        if (g.line.getMap() !== map) { g.line.setMap(map); g.dot.setMap(map); }
    },
    metres: function (a, b) {
        var k = 111320, dy = (b.lat() - a.lat()) * k, dx = (b.lng() - a.lng()) * k * Math.cos(a.lat() * Math.PI / 180);
        return Math.hypot(dx, dy);
    },
    /**
     * The icon points where the nose points. A drone crabbing into a crosswind goes somewhere else, so a dashed arrow
     * shows its track (where it is going over the ground) whenever the two differ by 8 degrees or more.
     */
    drawAgentTrack: function (img, agent) {
        var f = agent.get("flight"), id = "MarkerTrack_" + agent.getId(), el = document.getElementById(id), parent = img.parent()[0];
        var crab = f && f.course !== null && f.course !== undefined ? ((f.course - f.heading) % 360 + 540) % 360 - 180 : 0;
        var show = !!f && f.speed >= 1 && Math.abs(crab) >= 8 && img.length && parent;
        if (!show) { if (el) el.style.display = "none"; return; }
        var i = img[0], r = Math.round(Math.max(i.offsetWidth, i.offsetHeight) / 2), size = 2 * (r + 30);
        if (!el || el.parentNode !== parent || el.dataset.r !== String(r)) {
            if (el) el.remove();
            el = document.createElement("div");
            el.id = id;
            el.dataset.r = r;
            el.title = "Where it is going (dashed) and where its nose points (the icon)";
            el.style.cssText = "position:absolute;width:" + size + "px;height:" + size + "px;pointer-events:none;z-index:1";
            var a = -(r + 2), b = -(r + 24);
            el.innerHTML = "<svg width='" + size + "' height='" + size + "' viewBox='" + (-size / 2) + " " + (-size / 2) + " " + size + " " + size + "'><g>" +
                "<path d='M0," + a + " L0," + b + "' stroke='#fff' stroke-width='5' stroke-linecap='round'/>" +
                "<path d='M0," + a + " L0," + b + "' stroke='#0d47a1' stroke-width='2.4' stroke-dasharray='4 3'/>" +
                "<path d='M-6," + (b + 4) + " L0," + (b - 7) + " L6," + (b + 4) + "Z' fill='#0d47a1' stroke='#fff' stroke-width='1.2'/></g></svg>";
            parent.appendChild(el);
        }
        el.style.left = (i.offsetLeft + i.offsetWidth / 2 - size / 2) + "px";
        el.style.top = (i.offsetTop + i.offsetHeight / 2 - size / 2) + "px";
        el.style.display = "block";
        el.firstChild.firstChild.setAttribute("transform", "rotate(" + f.course + ")");
    },
    /**
     * A drone that nobody has heard from lately is drawn where it was then, and fades; its label says how long ago that
     * was, and whether it still has an order coming. Only with a link model: otherwise a drone has no contact.
     */
    updateAgentContact: function (agent, marker) {
        var contact = agent.getContact(), f = agent.get("flight");
        if (!contact && !f) return;
        var old = !!contact && contact.age >= 1, label = agent.getId();
        // Its height, as an air traffic controller's label carries it, with an arrow while it climbs or descends
        if (f) label += " <b class='labels_alt'>" + Math.round(agent.getAltitude()) + " m" + (f.climb >= 0.5 ? " ▲" : f.climb <= -0.5 ? " ▼" : "") + "</b>";
        if (!contact) contact = {age: 0};
        if (old) label += "<br>heard " + (contact.age < 60 ? Math.floor(contact.age) + " s" : Math.floor(contact.age / 60) + " min") + " ago";
        if (contact.orderWaiting) label += "<br>order waiting";
        if (marker.contactLabel === label) return;
        marker.contactLabel = label;
        marker.setOptions({
            labelContent: label,
            labelClass: old || contact.orderWaiting ? "labels labels_contact" : "labels",
            labelAnchor: new google.maps.Point(f ? 34 : 22, -18),
            opacity: old ? Math.max(0.35, 0.8 - contact.age / 100) : 1
        });
    },
    updateAgentMarkerVisibility: function (agent) {
        var marker = this.$el.gmap("get", "markers")[agent.getId()];
        marker.setMap(self.map)
        marker.setVisible(agent.isVisible());
    },
    updateAllAgentMarkerIcons: function (newChange) {
        var self = this;
        if (newChange) {
            self.state.agents.each(function (agent) {
                var marker = self.$el.gmap("get", "markers")[agent.getId()];
                if (marker) {
                    marker.setMap(null);
                    delete marker;
                }
            });
            MapAgentHeatmapController.clearAll();
            HeatmapUI.clearAll("agents");
            self.clearAllocationRendering()
        }
        if (MapController.isHeatmapMode()) {
            console.log("redrawing agent maps")
            MapAgentController.forceRedrawMaps();
        } else {
            console.log("redrawing agent markers")
            self.state.agents.each(function (agent) {
                MapAgentController.updateAgentMarkerIcon(agent);
                MapAgentController.updateAgentMarkerVisibility(agent);
            });
        }
    },
    drawAgentBattery: function (container, agent, rotation) {
        var id = "MarkerCanvas_" + agent.getId();
        var canvasEl = $('#' + id);
        var canvas;
        if(canvasEl.length) {
            canvas = canvasEl[0];
        } else {
            canvas = document.createElement('canvas');
            canvas.id = id;
            canvas.width = container.width();
            canvas.height = container.height() + 15;
            canvas.style.display="none";  //  start with battery off
            container.append(canvas);
        }

        var batteryLevel = agent.getBattery();
        if (canvas.__mgLevel === batteryLevel) return;   // drawn already: this runs for every drone on every poll
        canvas.__mgLevel = batteryLevel;
        var maxBatteryWidth = 50;
        var batteryWidth = maxBatteryWidth*batteryLevel;

        var ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.filter = 'hue-rotate(' + (10 + batteryLevel*100) + 'deg) brightness(1.5)';
        ctx.fillStyle = "red";
        ctx.fillRect(5, 71, batteryWidth, 4);


        container.css({
            'overflow': 'visible'
        });
    },
    updateAgentVisibility: function (vis) {
        // TODO Check this
        this.agents.forEach((a) => {
            a.setVisible(vis)
        })
    },
    updateBatteryVisibility: function (vis) {
        // TODO Make this work properly
        this.agents.forEach((a) => {
            a.drawAgentBattery(vis)
        })
    }
};
