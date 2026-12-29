"use client";
import { useEffect, useRef, useState } from "react";
import type { Map as MapView, Marker, StyleSpecification } from "maplibre-gl";
import { cx } from "./ui";

export interface Pin { id: string; lat: number; lng: number; label: string; title: string }
const OSM: StyleSpecification = {
  version: 8,
  sources: { osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, maxzoom: 19, attribution: "© OpenStreetMap contributors" } },
  layers: [{ id: "osm", type: "raster", source: "osm", paint: { "raster-saturation": -0.6, "raster-opacity": 0.9 } }],
};
// In AWS this is the style address of Amazon Location Service.
const STYLE = process.env.NEXT_PUBLIC_MAP_STYLE || OSM;

/** The library runs its heavy work in a second file, and the bundler must be told where that file is. */
async function loadLibrary() {
  const lib = await import("maplibre-gl");
  lib.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());
  return lib;
}

export function FlatMap({ pins, selected, onSelect, className }: { pins: Pin[]; selected?: string | null; onSelect?: (id: string) => void; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapView | null>(null);
  const markers = useRef<Marker[]>([]);
  const select = useRef(onSelect);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => { select.current = onSelect; }, [onSelect]);

  useEffect(() => {
    let gone = false;
    void loadLibrary().then((lib) => {
      if (gone || !box.current) return;
      const m = new lib.Map({ container: box.current, style: STYLE, center: [85.82, 20.29], zoom: 11, cooperativeGestures: true, attributionControl: { compact: true } });
      m.addControl(new lib.NavigationControl({ showCompass: false }), "top-right");
      map.current = m;
      setReady(true);
    }).catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; map.current?.remove(); map.current = null; };
  }, []);

  // A new pin list redraws the pins and moves the map so that all of them fit.
  const key = pins.map((p) => `${p.id}${p.label}`).join();
  useEffect(() => {
    if (!ready) return;
    let gone = false;
    void loadLibrary().then((lib) => {
      const m = map.current;
      if (gone || !m) return;
      markers.current.forEach((x) => x.remove());
      // Flats in one building share a point, so they fan out in a small circle.
      const at = new Map<string, number>();
      markers.current = pins.map((p) => {
        const spot = `${p.lat},${p.lng}`;
        const n = at.get(spot) ?? 0;
        at.set(spot, n + 1);
        const el = document.createElement(select.current ? "button" : "div");
        el.textContent = p.label;
        el.title = p.title;
        el.dataset.id = p.id;
        el.className = "hf-pin";
        if (select.current) { el.setAttribute("aria-label", `${p.title}, ${p.label}`); el.addEventListener("click", () => select.current?.(p.id)); }
        return new lib.Marker({ element: el, anchor: "bottom", offset: [0, -n * 26] }).setLngLat([p.lng, p.lat]).addTo(m);
      });
      if (pins.length) {
        const b = new lib.LngLatBounds();
        pins.forEach((p) => b.extend([p.lng, p.lat]));
        m.fitBounds(b, { padding: 60, maxZoom: 14, duration: 0 });
      }
    });
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, key]);
  useEffect(() => { for (const m of markers.current) m.getElement().toggleAttribute("data-on", m.getElement().dataset.id === selected); }, [selected, key, ready]);

  return failed ? <div className={cx("grid place-items-center rounded-card border border-line bg-card p-6 text-muted", className)}>The map could not load.</div>
    : <div ref={box} role="region" aria-label="Map of flats" className={cx("overflow-hidden rounded-card border border-line bg-buyer-soft", className)} />;
}
