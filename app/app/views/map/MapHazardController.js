var MapHazardController = {
    heatmap: {},
    emptyHeatmap: null,
    visibleCount: 0,
    /**
     * Binds all the methods to use the given context.
     *  This means the methods can be called just using MapAgentController.method() without
     *  having to worry about calling from the correct context.
     * @param context - Context to bind to.
     */
    bind: function (context) {
        this.bindEvents = _.bind(this.bindEvents, context);
        this.addHeatmap = _.bind(this.addHeatmap, context);
        this.updateHeatmap = _.bind(this.updateHeatmap, context);
        this.setHeatmapVisibility = _.bind(this.setHeatmapVisibility, context)
    },
    bindEvents: function () {
        $('#explored_overlay_toggle').change(function () {
            MapController.toggleUIOption("explored", $(this).is(":checked"))
            //MapHazardController.setHeatmapVisibility(-1, $(this).is(":checked"));
        });
        $('#hazard_overlay_toggle').change(function () {
            MapController.toggleUIOption("hazard", $(this).is(":checked"))
            //MapHazardController.setHeatmapVisibility(0, $(this).is(":checked"));
            //MapHazardController.setHeatmapVisibility(1, $(this).is(":checked"));
        });

        //Add empty heat map - used to give consistent background colour when multiple heatmaps are active.
        MapHazardController.emptyHeatmap = new HeatmapOverlay(this.map,
            {
                // "backgroundColor": '#00000044'
                "backgroundColor": '#00000010'
            }
        );

        //Add heatmaps
        MapHazardController.addHeatmap(this.state.hazards.NONE, 'blue');
        MapHazardController.addHeatmap(this.state.hazards.FIRE, 'red');
        MapHazardController.addHeatmap(this.state.hazards.DEBRIS, 'black');

        //Make sure visible count is zero after maps are added and emtpty heatmap is not visible
        MapHazardController.visibleCount = 0;
        MapHazardController.emptyHeatmap.container.style.display = "none";
    },
    addHeatmap: function (hazardType, colour) {
        if (hazardType in MapHazardController.heatmap)
            console.log("Cannot add heatmap - heatmap already existing for hazard type " + hazardType);
        else {
            // HARIS's own map: drawn by the graphics card, so a big explored area costs no more than a small one
            var gpu = window.HarisMap && HarisMap.heat && HarisMap.heat(this.map, {radiusMetres: 55, colour: colour, opacity: 0.6,
                lat: this.map.getCenter ? this.map.getCenter().lat() : 50, visible: false});
            if (gpu) {
                MapHazardController.heatmap[hazardType] = {gpu: gpu};
                MapHazardController.setHeatmapVisibility(hazardType, false);
                return;
            }
            MapHazardController.heatmap[hazardType] = new HeatmapOverlay(this.map,
                {
                    "radius": 0.0005,
                    // "maxOpacity": 0.4,
                    "maxOpacity": 0.6,
                    "scaleRadius": true,
                    "useLocalExtrema": false,
                    "gradient": {
                        '0': 'black',
                        '1': colour
                    },
                    latField: 'latitude',
                    lngField: 'longitude',
                    valueField: 'weight'
                }
            );
            MapHazardController.setHeatmapVisibility(hazardType, false);
        }
    },
    /**
     * Redraws a hazard heatmap when its hits changed, at most once a second: the explored area grows slowly, and a redraw of
     * the whole canvas was a third of the map page's work in a big swarm. The last change is always drawn.
     */
    updateHeatmap: function (hazardType) {
        var hits = this.state.getHazardHits(hazardType);
        var drawn = MapHazardController.drawnHits || (MapHazardController.drawnHits = {});
        var timers = MapHazardController.redrawTimers || (MapHazardController.redrawTimers = {});
        if (hits === drawn[hazardType] || timers[hazardType]) return;
        var last = (MapHazardController.drawnAt || (MapHazardController.drawnAt = {}))[hazardType] || 0;
        var wait = 1000 - (Date.now() - last);
        if (wait > 0) {
            timers[hazardType] = setTimeout(function () {
                timers[hazardType] = null;
                MapHazardController.updateHeatmap(hazardType);
            }, wait);
            return;
        }
        drawn[hazardType] = hits;
        MapHazardController.drawnAt[hazardType] = Date.now();
        try {
            var gpu = MapHazardController.heatmap[hazardType] && MapHazardController.heatmap[hazardType].gpu;
            if (gpu) {
                gpu.set((hits || []).map(function (hit) {
                    return {lat: hit.location.latitude, lng: hit.location.longitude, w: hit.weight};
                }));
                return;
            }
            var data = (hits || []).map(function (hit) {
                var hitObj = {};
                $.extend(hitObj, hit.location, {'weight': hit.weight});
                return hitObj;
            });
            MapHazardController.heatmap[hazardType].setData({data: data, max: 1, min: 0});
        } catch (e) {
            console.log("Caught hazard heatmap exception");
        }
    },
    setHeatmapVisibility: function (hazardType, visible) {
        var h = MapHazardController.heatmap[hazardType];
        if (h.gpu) h.gpu.show(visible);
        else {
            h.container.style.display = visible ? "block" : "none";
            // A hidden heatmap isn't painted (gmaps-heatmap.js), so paint it as it is shown
            if (visible && h.redraw) h.redraw();
        }

        MapHazardController.visibleCount += visible ? 1 : -1;
        if(visible) {
            MapHazardController.emptyHeatmap.container.style.display = "block";
            if (MapHazardController.emptyHeatmap.redraw) MapHazardController.emptyHeatmap.redraw();
        }
        else if(MapHazardController.visibleCount === 0)
            MapHazardController.emptyHeatmap.container.style.display = "none";
    }
};
