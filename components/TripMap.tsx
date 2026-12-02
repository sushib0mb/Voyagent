"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { LngLatBounds, Map as MapLibre, Marker, NavigationControl, Popup, setWorkerUrl, type ExpressionSpecification, type GeoJSONSource, type MapLayerMouseEvent } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { dayColor } from "@/lib/colors";
import { ARROW_SIZE, buildMapData, daySteps, declutter, LABEL_SIZE, stepCoords, WALK_GRAY, type Collection, type MarkerSpec } from "@/lib/mapData";
import type { Evaluation, Place, Registry } from "@/lib/types";

// the bundler breaks maplibre's own worker path, postinstall copies the worker into public
setWorkerUrl("/maplibre-gl-worker.mjs");

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";

type Base = "light" | "streets" | "satellite";
type Style = NonNullable<Parameters<MapLibre["setStyle"]>[0]>;

// a quiet light map by default so the routes carry the color; openfreemap is free vector tiles with no key,
// satellite is esri imagery with a label layer
const STYLES: Record<Base, Style> = {
    light: "https://tiles.openfreemap.org/styles/positron",
    streets: "https://tiles.openfreemap.org/styles/liberty",
    satellite: {
        version: 8,
        glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
        sources: {
            imagery: {
                type: "raster",
                tiles: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`],
                tileSize: 256,
                maxzoom: 19,
                attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics",
            },
            labels: { type: "raster", tiles: [`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`], tileSize: 256, maxzoom: 19 },
        },
        layers: [
            { id: "imagery", type: "raster", source: "imagery" },
            { id: "labels", type: "raster", source: "labels" },
        ],
    },
};

// what the map and the itinerary point at together: one step (a move and the stop it reaches) of one day.
// `from` says who set it; the camera only moves for focus that came from outside the map
export interface Focus {
    day: number;
    step: number;
    from: "map" | "list" | "stepper";
}

interface Props {
    evaluation: Evaluation;
    registry: Registry;
    hotelId: string;
    // places to stay offered by the "Choose your base" card, numbered in its order
    candidates?: { place: Place }[];
    // the traveler on the Today tab, [lat, lon]: a moving dot, live or in the "Play the trip" simulation
    traveler?: [number, number] | null;
    // the day shown alone, null for every day
    day: number | null;
    onDay: (day: number | null) => void;
    focus: Focus | null;
    onFocus: (focus: Focus | null) => void;
    // the day buttons over the map; the Today tab shows one day only and leaves them out
    pickDay?: boolean;
    // frame the whole day again when the focus is cleared (the Today tab's "Whole day")
    fitWhenClear?: boolean;
}

const LINE_LAYERS = ["leg-ride", "leg-car", "leg-walk"];

// how strongly each line shows: other days fade while one day is focused or hovered, other legs fade while
// stepping through a day. the inputs live in the map's global state, so a focus change never rebuilds data
const gs = (k: string) => ["global-state", k] as unknown as ExpressionSpecification;
const OPACITY: ExpressionSpecification = [
    "case",
    ["all", [">=", gs("focusDay"), 0], ["!=", ["get", "day"], gs("focusDay")]],
    0.15,
    ["all", [">=", gs("step"), 0], ["!=", ["get", "leg"], gs("step")]],
    0.3,
    ["all", ["<", gs("focusDay"), 0], [">=", gs("hoverDay"), 0], ["!=", ["get", "day"], gs("hoverDay")]],
    0.2,
    1,
];
const IS_STEP: ExpressionSpecification = ["all", [">=", gs("step"), 0], ["==", ["get", "day"], gs("focusDay")], ["==", ["get", "leg"], gs("step")]];
const width = (base: number): ExpressionSpecification => ["case", IS_STEP, base + 2.5, base];

// walks are dots: a white dot under each coloured one, so they read on the satellite photo as well as on the
// light map. dash lengths count in line widths, so both layers keep one width and share one spacing in pixels
const WALK_WIDTH = 4;
const WALK_CASING = 7;
const WALK_SPACING_PX = 7.5;

// two numbered markers closer than this on screen are spread apart (a marker is 24px wide)
const MARKER_GAP = 26;

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// a white chevron with a dark edge, drawn once, so direction reads on any route color
function addArrow(map: MapLibre) {
    if (map.hasImage("chevron")) return;
    const size = 48;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const draw = () => {
        ctx.beginPath();
        ctx.moveTo(18, 13);
        ctx.lineTo(31, 24);
        ctx.lineTo(18, 35);
        ctx.stroke();
    };
    ctx.strokeStyle = "rgba(0,0,0,0.55)";
    ctx.lineWidth = 9;
    draw();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 5;
    draw();
    map.addImage("chevron", ctx.getImageData(0, 0, size, size), { pixelRatio: 2 });
}

// the streets style raises buildings in 3d from zoom 14 and stops its flat ones there; keep them flat all the way in
function flattenBuildings(map: MapLibre) {
    if (!map.getLayer("building-3d")) return;
    map.removeLayer("building-3d");
    if (map.getLayer("building")) map.setLayerZoomRange("building", 13, 24);
}

// adds the route layers, or just swaps their data if they already exist
function drawOverlay(map: MapLibre, data: Collection) {
    const source = map.getSource("trip") as GeoJSONSource | undefined;
    if (source) {
        source.setData(data);
        return;
    }
    addArrow(map);
    map.addSource("trip", { type: "geojson", data });
    const round = { "line-join": "round", "line-cap": "round" } as const;
    const isLine: ExpressionSpecification = ["==", ["geometry-type"], "LineString"];
    map.addLayer({
        id: "leg-casing",
        type: "line",
        source: "trip",
        filter: ["all", isLine, ["!=", ["get", "kind"], "walk"]],
        layout: round,
        paint: { "line-color": "#ffffff", "line-width": width(9), "line-opacity": OPACITY, "line-offset": ["get", "offset"] },
    });
    map.addLayer({
        id: "walk-casing",
        type: "line",
        source: "trip",
        filter: ["all", isLine, ["==", ["get", "kind"], "walk"]],
        layout: round,
        paint: { "line-color": "#ffffff", "line-width": WALK_CASING, "line-opacity": OPACITY, "line-offset": ["get", "offset"], "line-dasharray": [0, WALK_SPACING_PX / WALK_CASING] },
    });
    map.addLayer({
        id: "leg-car",
        type: "line",
        source: "trip",
        filter: ["all", isLine, ["==", ["get", "kind"], "car"]],
        layout: { "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": width(4), "line-opacity": OPACITY, "line-offset": ["get", "offset"], "line-dasharray": [2, 1.2] },
    });
    map.addLayer({
        id: "leg-ride",
        type: "line",
        source: "trip",
        filter: ["all", isLine, ["==", ["get", "kind"], "ride"]],
        layout: round,
        paint: { "line-color": ["get", "color"], "line-width": width(5), "line-opacity": OPACITY, "line-offset": ["get", "offset"] },
    });
    // zero length dashes with round caps draw as dots
    map.addLayer({
        id: "leg-walk",
        type: "line",
        source: "trip",
        filter: ["all", isLine, ["==", ["get", "kind"], "walk"]],
        layout: round,
        paint: { "line-color": ["get", "color"], "line-width": WALK_WIDTH, "line-opacity": OPACITY, "line-offset": ["get", "offset"], "line-dasharray": [0, WALK_SPACING_PX / WALK_WIDTH] },
    });
    map.addLayer({
        id: "leg-arrows",
        type: "symbol",
        source: "trip",
        filter: ["all", isLine, ["!=", ["get", "kind"], "walk"]],
        layout: {
            "symbol-placement": "line",
            "symbol-spacing": 90,
            "icon-image": "chevron",
            "icon-size": ARROW_SIZE,
            "icon-offset": ["array", "number", 2, ["get", "arrowOffset"]],
            "icon-rotation-alignment": "map",
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
        },
        paint: { "icon-opacity": OPACITY },
    });
    // line code along each ride in the operator's own colors, e.g. JY or E, a thick halo reads as a badge
    map.addLayer({
        id: "ride-labels",
        type: "symbol",
        source: "trip",
        filter: ["all", isLine, ["==", ["get", "kind"], "ride"], ["!=", ["get", "label"], ""]],
        layout: { "symbol-placement": "line", "symbol-spacing": 240, "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": LABEL_SIZE, "text-offset": ["array", "number", 2, ["get", "labelOffset"]] },
        paint: { "text-color": ["get", "labelText"], "text-halo-color": ["get", "labelColor"], "text-halo-width": 3, "text-opacity": OPACITY },
    });
    map.addLayer({
        id: "stations",
        type: "circle",
        source: "trip",
        filter: ["==", ["get", "kind"], "station"],
        paint: { "circle-radius": 4, "circle-color": "#ffffff", "circle-stroke-color": ["get", "color"], "circle-stroke-width": 2.5, "circle-opacity": OPACITY, "circle-stroke-opacity": OPACITY },
    });
}

function fit(map: MapLibre, coords: [number, number][], maxZoom = 15) {
    if (!coords.length) return;
    const bounds = coords.reduce((b, c) => b.extend(c), new LngLatBounds(coords[0], coords[0]));
    // a short map (a phone, a small window) gets less padding, or the trip would shrink to a dot
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    const pad = (n: number, side: number) => Math.round(Math.min(n, side * 0.15));
    // the buttons over the map's top edge: frame the trip below them, not under them
    const bar = map.getContainer().parentElement?.querySelector<HTMLElement>(".trip-map-bar");
    const top = Math.round(Math.min(Math.max(pad(70, h), (bar?.offsetHeight ?? 0) + 24), h * 0.35));
    map.fitBounds(bounds, { padding: { top, bottom: pad(90, h), left: pad(50, w), right: pad(50, w) }, maxZoom, duration: reducedMotion() ? 0 : 600 });
}

export default function TripMap({ evaluation, registry, hotelId, candidates, traveler, day, onDay, focus, onFocus, pickDay = true, fitWhenClear = false }: Props) {
    const container = useRef<HTMLDivElement>(null);
    const mapRef = useRef<MapLibre | null>(null);
    const linesRef = useRef<Collection>({ type: "FeatureCollection", features: [] });
    const markersRef = useRef<{ spec: MarkerSpec; marker: Marker; el: HTMLElement }[]>([]);
    const baseRef = useRef<Base>("light");
    const [base, setBase] = useState<Base>("light");
    const selected = day !== null && day < evaluation.days.length ? day : null;
    const data = useMemo(() => buildMapData(evaluation, registry, hotelId, selected), [evaluation, registry, hotelId, selected]);
    const stepsByDay = useMemo(() => evaluation.days.map((d) => daySteps(d)), [evaluation]);

    // the latest values for map and marker event handlers, which are attached once
    const live = useRef({ onFocus, focus, day: selected, stepsByDay, hoverDay: -1, evaluation, registry });
    useEffect(() => {
        Object.assign(live.current, { onFocus, focus, day: selected, stepsByDay, evaluation, registry });
    });

    // dims and highlights lines (through global state) and markers (through classes) for focus and hover
    const paint = () => {
        const map = mapRef.current;
        const { focus: f, hoverDay, stepsByDay: steps } = live.current;
        const focusDay = f ? f.day : -1;
        const step = f ? f.step : -1;
        try {
            map?.setGlobalStateProperty("focusDay", focusDay);
            map?.setGlobalStateProperty("step", step);
            map?.setGlobalStateProperty("hoverDay", hoverDay);
        } catch {
            // no style yet; style.load paints again once it is there
        }
        // a step leaves from the stop the step before it reached; the first step leaves the hotel, which never dims
        const origin = f && f.step > 0 ? (steps[f.day]?.[f.step - 1]?.stop ?? null) : null;
        for (const { spec, el } of markersRef.current) {
            const markerStep = spec.day >= 0 ? (steps[spec.day]?.find((s) => s.stop === spec.stop)?.leg ?? -1) : -1;
            const current = f !== null && spec.day === f.day && markerStep === f.step;
            const from = f !== null && spec.day === f.day && origin !== null && spec.stop === origin;
            const otherDay = spec.day >= 0 && ((focusDay >= 0 && spec.day !== focusDay) || (focusDay < 0 && hoverDay >= 0 && spec.day !== hoverDay));
            const otherStep = step >= 0 && spec.day === focusDay && !current && !from;
            el.classList.toggle("is-dim", otherDay || otherStep);
            el.classList.toggle("is-current", current);
            el.classList.toggle("is-origin", from);
        }
    };
    const paintRef = useRef(paint);
    useEffect(() => {
        paintRef.current = paint;
    });
    // numbered markers that touch at this zoom are spread so every number can be read; zooming in brings them
    // back to their places. the all-days pins are left as they are: they are small and carry no number
    const spread = () => {
        const map = mapRef.current;
        if (!map) return;
        const shown = markersRef.current.filter((m) => !m.spec.pin);
        const at = shown.map(({ spec }) => {
            const p = map.project([spec.lon, spec.lat]);
            return [p.x + spec.offset[0], p.y + spec.offset[1]] as [number, number];
        });
        const moves = declutter(at, MARKER_GAP);
        shown.forEach(({ spec, marker }, i) => marker.setOffset([spec.offset[0] + moves[i][0], spec.offset[1] + moves[i][1]]));
    };
    const spreadRef = useRef(spread);
    useEffect(() => {
        spreadRef.current = spread;
    });
    const hover = (d: number) => {
        if (live.current.hoverDay === d) return;
        live.current.hoverDay = d;
        paintRef.current();
    };
    const hoverRef = useRef(hover);
    useEffect(() => {
        hoverRef.current = hover;
    });

    // create the map once
    useEffect(() => {
        const map = new MapLibre({
            container: container.current!,
            style: STYLES.light,
            center: [0, 20],
            zoom: 1,
            globalState: { focusDay: -1, step: -1, hoverDay: -1 },
            attributionControl: { compact: true, customAttribution: 'transit by <a href="https://transitous.org/sources/">Transitous</a>' },
        });
        map.addControl(new NavigationControl({ showCompass: false }), "bottom-right");
        // the credits start folded behind their (i) button; open, they cover a phone-sized map's bottom third
        map.once("idle", () => map.getContainer().querySelector(".maplibregl-compact-show")?.classList.remove("maplibregl-compact-show"));
        let frame = 0;
        map.on("zoom", () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => spreadRef.current());
        });
        // a new background wipes custom layers and global state, so redraw them each time
        map.on("style.load", () => {
            flattenBuildings(map);
            drawOverlay(map, linesRef.current);
            paintRef.current();
        });

        const popup = new Popup({ closeButton: false, closeOnClick: false, offset: 12, maxWidth: "320px" });
        const show = (e: MapLayerMouseEvent) => {
            const f = e.features?.[0];
            if (!f) return;
            map.getCanvas().style.cursor = "pointer";
            popup.setLngLat(e.lngLat).setText(String(f.properties.title)).addTo(map);
            // in the all-days view, pointing at a route brings its whole day forward
            if (live.current.day === null) hoverRef.current(Number(f.properties.day));
        };
        const hide = () => {
            map.getCanvas().style.cursor = "";
            popup.remove();
            hoverRef.current(-1);
        };
        const click = (e: MapLayerMouseEvent) => {
            const f = e.features?.[0];
            if (f) live.current.onFocus({ day: Number(f.properties.day), step: Number(f.properties.leg), from: "map" });
        };
        for (const id of LINE_LAYERS) {
            map.on("mousemove", id, show);
            map.on("mouseleave", id, hide);
            map.on("click", id, click);
        }

        mapRef.current = map;
        return () => {
            for (const m of markersRef.current) m.marker.remove();
            markersRef.current = [];
            popup.remove();
            map.remove();
            mapRef.current = null;
        };
    }, []);

    // redraw lines and markers and refit when the plan or the shown day changes
    useEffect(() => {
        linesRef.current = data.lines;
        const map = mapRef.current;
        if (!map) return;
        // before the style has loaded there is no source yet, the style.load handler draws from linesRef
        (map.getSource("trip") as GeoJSONSource | undefined)?.setData(data.lines);

        for (const m of markersRef.current) m.marker.remove();
        markersRef.current = data.markers.map((spec) => {
            // maplibre positions the outer element with a transform, so the visible dot is an inner button
            // that can scale freely
            const el = document.createElement("div");
            const dot = document.createElement("button");
            dot.type = "button";
            dot.className = `trip-marker trip-marker--${spec.kind}${spec.pin ? " trip-marker--pin" : ""}`;
            if (!spec.pin) dot.textContent = spec.label;
            dot.title = spec.title;
            dot.setAttribute("aria-label", spec.title);
            dot.style.setProperty("--c", spec.color);
            el.appendChild(dot);
            if (spec.day >= 0) {
                dot.addEventListener("click", (e) => {
                    e.stopPropagation();
                    const step = live.current.stepsByDay[spec.day]?.find((s) => s.stop === spec.stop)?.leg ?? -1;
                    if (step >= 0) live.current.onFocus({ day: spec.day, step, from: "map" });
                });
                dot.addEventListener("mouseenter", () => {
                    if (live.current.day === null) hoverRef.current(spec.day);
                });
                dot.addEventListener("mouseleave", () => hoverRef.current(-1));
            }
            const marker = new Marker({ element: el, offset: spec.offset }).setLngLat([spec.lon, spec.lat]).addTo(map);
            return { spec, marker, el: dot };
        });
        paintRef.current();
        spreadRef.current();
        fit(map, data.coords);
    }, [data]);

    // the map's box changes size with the window and as the page settles: redraw and frame the trip again, so it
    // never stays framed for a box it no longer has
    const coordsRef = useRef(data.coords);
    useEffect(() => {
        coordsRef.current = data.coords;
    });

    // hotels offered as a base: numbered rings, framed together with the trip while they are offered
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !candidates?.length) return;
        const markers = candidates.map(({ place: p }, i) => {
            const el = document.createElement("div");
            const dot = document.createElement("span");
            dot.className = "trip-marker trip-marker--candidate";
            dot.textContent = String(i + 1);
            dot.title = `hotel option ${i + 1}: ${p.name}`;
            el.appendChild(dot);
            return new Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map);
        });
        fit(map, [...coordsRef.current, ...candidates.map(({ place: p }) => [p.lon, p.lat] as [number, number])]);
        return () => {
            for (const m of markers) m.remove();
        };
    }, [candidates]);
    // the traveler's dot, moved in place as the clock runs (no new marker per tick)
    const travelerRef = useRef<Marker | null>(null);
    const [lat, lon] = traveler ?? [NaN, NaN];
    useEffect(() => {
        const map = mapRef.current;
        if (!map || Number.isNaN(lat)) {
            travelerRef.current?.remove();
            travelerRef.current = null;
            return;
        }
        if (!travelerRef.current) {
            const el = document.createElement("div");
            el.className = "live-traveler";
            el.title = "you, now";
            travelerRef.current = new Marker({ element: el }).setLngLat([lon, lat]).addTo(map);
        } else travelerRef.current.setLngLat([lon, lat]);
    }, [lat, lon]);
    useEffect(
        () => () => {
            travelerRef.current?.remove();
            travelerRef.current = null;
        },
        [],
    );

    useEffect(() => {
        const el = container.current;
        if (!el) return;
        let last = "";
        let timer: ReturnType<typeof setTimeout> | undefined;
        const watch = new ResizeObserver(() => {
            const size = `${el.clientWidth}x${el.clientHeight}`;
            if (size === last) return;
            last = size;
            clearTimeout(timer);
            timer = setTimeout(() => {
                const map = mapRef.current;
                if (!map) return;
                map.resize();
                // a step being looked at stays framed, else the whole trip or day
                const { focus: f, evaluation: ev, registry: reg } = live.current;
                const d = f && f.from !== "map" ? ev.days[f.day] : undefined;
                if (f && d) fit(map, stepCoords(d, f.step, reg), 16);
                else fit(map, coordsRef.current);
            }, 150);
        });
        watch.observe(el);
        return () => {
            clearTimeout(timer);
            watch.disconnect();
        };
    }, []);

    // focus: highlight, and bring the step into view unless the click came from the map itself. keyed on the
    // focus's values, not the object, so a parent that rebuilds it on every tick (the Today tab's clock) does
    // not move the camera each time
    const focusDay = focus?.day ?? -1;
    const focusStep = focus?.step ?? -1;
    const focusFrom = focus?.from ?? null;
    useEffect(() => {
        paintRef.current();
        const map = mapRef.current;
        if (!map) return;
        if (focusFrom === null) {
            if (fitWhenClear) fit(map, coordsRef.current);
            return;
        }
        if (focusFrom === "map") return;
        const d = evaluation.days[focusDay];
        if (d) fit(map, stepCoords(d, focusStep, registry), 16);
    }, [focusDay, focusStep, focusFrom, evaluation, registry, fitWhenClear]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || baseRef.current === base) return;
        baseRef.current = base;
        // a full reload always fires style.load, a diffed swap may not
        map.setStyle(STYLES[base], { diff: false });
    }, [base]);

    return (
        <div
            className="trip-map-frame"
            tabIndex={-1}
            onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                onFocus(null);
                e.preventDefault();
            }}
        >
            <div className="trip-map-stage" style={{ position: "relative" }}>
                <div ref={container} className="map-canvas" />
                {/* one bar so the two groups wrap instead of overlapping on narrow screens */}
                <div className="trip-map-bar">
                    <div className="trip-map-panel trip-map-panel--style" style={panel} role="group" aria-label="map style">
                        {(["light", "streets", "satellite"] as const).map((b, bi) => (
                            <button key={b} type="button" style={pill(base === b, bi === 0)} aria-pressed={base === b} onClick={() => setBase(b)}>
                                {b}
                            </button>
                        ))}
                    </div>
                    {pickDay && (
                    <div className="trip-map-panel trip-map-panel--days" style={panel} role="group" aria-label="days">
                        <button type="button" style={pill(selected === null, true)} aria-pressed={selected === null} onClick={() => onDay(null)}>
                            all days
                        </button>
                        {evaluation.days.map((d, di) => (
                            <button
                                key={d.date}
                                type="button"
                                style={pill(selected === di)}
                                aria-pressed={selected === di}
                                onClick={() => onDay(di)}
                                onMouseEnter={() => selected === null && hover(di)}
                                onMouseLeave={() => hover(-1)}
                            >
                                <span style={{ ...dot, background: dayColor(di) }} />
                                <span aria-hidden>{di + 1}</span>
                                <span className="visually-hidden">day {di + 1}</span>
                            </button>
                        ))}
                    </div>
                    )}
                </div>

            </div>

            {/* under the map, so it never covers a route */}
            <div className="trip-map-legend" style={legendRow} aria-label="legend">
                <span style={legendItem}>
                    <svg width="30" height="10" aria-hidden>
                        <line x1="2" y1="5" x2="28" y2="5" stroke={dayColor(0)} strokeWidth="4" strokeLinecap="round" />
                    </svg>
                    transit
                </span>
                <span style={legendItem}>
                    <svg width="30" height="10" aria-hidden>
                        <line x1="3" y1="5" x2="28" y2="5" stroke={WALK_GRAY} strokeWidth="4" strokeLinecap="round" strokeDasharray="0 7" />
                    </svg>
                    walk
                </span>
                <span style={legendItem}>
                    <svg width="30" height="10" aria-hidden>
                        <line x1="2" y1="5" x2="28" y2="5" stroke={dayColor(0)} strokeWidth="4" strokeDasharray="7 4" />
                    </svg>
                    taxi or car
                </span>
                <span style={legendItem}>
                    <span className="trip-marker trip-marker--stop trip-marker--legend" style={{ ["--c" as string]: dayColor(0) }}>
                        1
                    </span>
                    sight, in visiting order
                </span>
                <span style={legendItem}>
                    <span className="trip-marker trip-marker--meal trip-marker--legend" style={{ ["--c" as string]: dayColor(0) }}>
                        2
                    </span>
                    meal
                </span>
                {selected === null && pickDay && (
                    <span style={legendItem}>
                        <span className="trip-marker trip-marker--stop trip-marker--pin trip-marker--legend" style={{ ["--c" as string]: dayColor(0) }} />
                        stop (pick a day to number them)
                    </span>
                )}
                <span style={legendItem}>
                    <span className="trip-marker trip-marker--hotel trip-marker--legend">H</span>
                    hotel
                </span>
            </div>
        </div>
    );
}


// boxed like the timetable's day index: ruled cells, the chosen one inked
const panel: CSSProperties = {
    display: "flex",
    flexWrap: "wrap",
    pointerEvents: "auto",
    background: "var(--paper)",
    border: "1px solid var(--ink)",
};



const legendRow: CSSProperties = { display: "flex", flexWrap: "wrap", gap: "4px 16px", alignItems: "center", margin: "8px 0", fontSize: 13 };
const legendItem: CSSProperties = { display: "inline-flex", alignItems: "center", gap: 6 };



// the day's colour, drawn as the same short bar as the timetable's swatch
const dot: CSSProperties = { width: 14, height: 5, display: "inline-block" };

// one weight for every option, the same as the page's other boxed tabs: the chosen one is told apart by its
// inked cell alone. cells share their
// dividing rule, so the first has none on its left and the panel's border closes the right
function pill(active: boolean, first = false): CSSProperties {
    return {
        display: "flex",
        alignItems: "center",
        gap: 6,
        border: "none",
        borderLeft: first ? "none" : "1px solid var(--ink)",
        borderRadius: 0,
        padding: "4px 7px",
        font: "inherit",
        fontSize: 12,
        fontWeight: 700,
        cursor: "pointer",
        background: active ? "var(--ink)" : "var(--paper)",
        color: active ? "var(--paper)" : "var(--ink)",
    };
}
