"use client";

import "leaflet/dist/leaflet.css";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { useEffect, useRef, useState } from "react";
import type { Point } from "@/lib/deliveries";

export type MapPin = Point & { label: string; title?: string; kind?: "start" | "approximate" | "drop" };

/** Mapa de OpenStreetMap. Con "onPick", tocar el mapa elige un punto; el pin "drop" también se arrastra. */
export default function LocationMap({ pins, line = false, center, zoom = 8, onPick }: { pins: MapPin[]; line?: boolean; center: Point; zoom?: number; onPick?: (point: Point) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const [ready, setReady] = useState(false);
  const pick = useRef(onPick);
  pick.current = onPick;
  const first = useRef({ center, zoom });

  useEffect(() => {
    let active = true;
    void import("leaflet").then(({ default: L }) => {
      if (!active || !box.current) return;
      const { center: middle, zoom: level } = first.current;
      const created = L.map(box.current, { scrollWheelZoom: false }).setView([middle.lat, middle.lng], level);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; <a href=\"https://www.openstreetmap.org/copyright\">OpenStreetMap</a>" }).addTo(created);
      created.on("click", (event) => pick.current?.({ lat: event.latlng.lat, lng: event.latlng.lng }));
      map.current = created;
      layer.current = L.layerGroup().addTo(created);
      setReady(true);
    });
    return () => {
      active = false;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  const key = JSON.stringify([pins, line]);
  useEffect(() => {
    if (!ready) return;
    void import("leaflet").then(({ default: L }) => {
      if (!map.current || !layer.current) return;
      const [shown, joined] = JSON.parse(key) as [MapPin[], boolean];
      layer.current.clearLayers();
      if (joined) L.polyline(shown.map((pin) => [pin.lat, pin.lng] as [number, number]), { color: "#8f0a1c", weight: 3, opacity: .7 }).addTo(layer.current);
      for (const pin of shown) {
        const face = document.createElement("span");
        face.textContent = pin.label;
        const drop = pin.kind === "drop";
        const icon = drop
          ? L.divIcon({ className: "drop-pin", html: face, iconSize: [46, 58], iconAnchor: [23, 56] })
          : L.divIcon({ className: `map-pin${pin.kind ? ` is-${pin.kind}` : ""}`, html: face, iconSize: [30, 30] });
        const marker = L.marker([pin.lat, pin.lng], { icon, alt: pin.title ?? pin.label, draggable: drop, autoPan: drop }).addTo(layer.current);
        if (drop) marker.on("dragend", () => { const { lat, lng } = marker.getLatLng(); pick.current?.({ lat, lng }); });
        if (pin.title && !drop) {
          const title = document.createElement("span");
          title.textContent = pin.title;
          marker.bindTooltip(title);
        }
      }
      if (shown.length === 1) map.current.setView([shown[0].lat, shown[0].lng], Math.max(map.current.getZoom(), 15));
      else if (shown.length > 1) map.current.fitBounds(L.latLngBounds(shown.map((pin) => [pin.lat, pin.lng] as [number, number])), { padding: [34, 34], maxZoom: 16 });
    });
  }, [key, ready]);

  return <div className="location-map" ref={box} role="region" aria-label="Mapa" />;
}
