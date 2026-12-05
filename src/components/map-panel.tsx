import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";
import type { GeoPoint, Place } from "@/lib/discovery/types";

type Props = {
  center: GeoPoint;
  places: Place[];
  selectedId?: string;
  onSelect: (id: string) => void;
};

export function MapPanel({ center, places, selectedId, onSelect }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let map: { remove: () => void; invalidateSize: () => void } | null = null;
    let cancelled = false;

    (async () => {
      const L = await import("leaflet");
      if (cancelled || !host.current) return;
      const instance = L.map(host.current, { zoomControl: true }).setView([center.lat, center.lng], 13);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap",
        maxZoom: 19,
      }).addTo(instance);
      const bounds: [number, number][] = [[center.lat, center.lng]];
      L.circleMarker([center.lat, center.lng], {
        radius: 7,
        color: "#b4532a",
        fillColor: "#b4532a",
        fillOpacity: 0.9,
        weight: 2,
      }).addTo(instance);
      for (const p of places) {
        if (p.lat == null || p.lng == null) continue;
        bounds.push([p.lat, p.lng]);
        const active = p.sourceId === selectedId;
        const marker = L.circleMarker([p.lat, p.lng], {
          radius: active ? 9 : 6,
          color: "#0c5c56",
          fillColor: active ? "#0c5c56" : "#f4faf8",
          fillOpacity: 1,
          weight: 2,
        }).addTo(instance);
        marker.bindTooltip(p.name, { direction: "top" });
        marker.on("click", () => onSelectRef.current(p.sourceId));
      }
      if (bounds.length > 1) instance.fitBounds(bounds, { padding: [28, 28], maxZoom: 15 });
      map = instance;
      setTimeout(() => instance.invalidateSize(), 80);
    })();

    return () => {
      cancelled = true;
      map?.remove();
    };
  }, [center.lat, center.lng, places, selectedId]);

  return <div ref={host} className="h-full min-h-64 w-full" role="application" aria-label="Result map" />;
}
