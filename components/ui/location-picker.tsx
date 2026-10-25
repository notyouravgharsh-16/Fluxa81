"use client";

import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Search, MapPin, Navigation, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface LocationData {
  latitude: number;
  longitude: number;
  accuracy?: number;
  source: "DEVICE" | "MANUAL" | "ADDRESS" | "MAP_PIN";
  verifiedAt?: Date;
}

interface LocationPickerProps {
  initialLocation?: LocationData | null;
  onConfirm: (location: LocationData) => void;
  className?: string;
}

export function LocationPicker({ initialLocation, onConfirm, className }: LocationPickerProps) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  
  const [searchQuery, setSearchQuery] = useState("");
  const [isLocating, setIsLocating] = useState(false);
  const [selectedLocation, setSelectedLocation] = useState<LocationData | null>(initialLocation || null);

  const defaultCenter = useMemo<[number, number]>(() => {
    return initialLocation 
      ? [initialLocation.longitude, initialLocation.latitude] 
      : [78.3814, 17.4483]; // Default to Hitech City, Hyderabad
  }, [initialLocation]);

  const updateLocation = useCallback((lng: number, lat: number, source: LocationData["source"], accuracy?: number) => {
    const newLoc: LocationData = {
      latitude: lat,
      longitude: lng,
      accuracy,
      source,
      verifiedAt: new Date(),
    };
    setSelectedLocation(newLoc);

    if (markerRef.current) {
      markerRef.current.setLngLat([lng, lat]);
    }

    if (mapRef.current) {
      mapRef.current.flyTo({ center: [lng, lat], zoom: 16 });
    }
  }, []);

  useEffect(() => {
    if (!mapContainer.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainer.current,
      style: "https://tiles.openfreemap.org/styles/liberty",
      center: defaultCenter,
      zoom: initialLocation ? 16 : 12,
    });

    mapRef.current = map;

    const marker = new maplibregl.Marker({
      draggable: true,
      color: "#06b6d4",
    })
      .setLngLat(defaultCenter)
      .addTo(map);

    markerRef.current = marker;

    marker.on("dragend", () => {
      const lngLat = marker.getLngLat();
      updateLocation(lngLat.lng, lngLat.lat, "MAP_PIN");
    });

    map.on("click", (e) => {
      updateLocation(e.lngLat.lng, e.lngLat.lat, "MAP_PIN");
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [defaultCenter, initialLocation, updateLocation]);

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!searchQuery.trim()) return;

    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(searchQuery)}`
      );
      const data = await response.json();
      if (data && data.length > 0) {
        const { lat, lon } = data[0];
        updateLocation(parseFloat(lon), parseFloat(lat), "ADDRESS");
      }
    } catch (err) {
      console.error("Search error:", err);
    }
  };

  const handleCurrentLocation = () => {
    if (!navigator.geolocation) return;
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocating(false);
        updateLocation(pos.coords.longitude, pos.coords.latitude, "DEVICE", pos.coords.accuracy);
      },
      (err) => {
        setIsLocating(false);
        console.error("Geolocation error:", err);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return (
    <div className={cn("space-y-4", className)}>
      <div className="flex gap-2">
        <form onSubmit={handleSearch} className="flex-1 flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search address or area..."
              className="pl-9 bg-black/40 border-white/10 text-white text-xs h-10 rounded-xl"
            />
          </div>
          <Button type="submit" variant="secondary" className="h-10 px-4 rounded-xl">
            Search
          </Button>
        </form>
        <Button
          type="button"

          variant="outline"
          onClick={handleCurrentLocation}
          disabled={isLocating}
          className="h-10 w-10 p-0 rounded-xl border-accent-cyan/30 text-accent-cyan"
        >
          {isLocating ? <Navigation className="size-4 animate-spin" /> : <Navigation className="size-4" />}
        </Button>
      </div>

      <div className="relative h-[300px] rounded-2xl overflow-hidden border border-white/10 group">
        <div ref={mapContainer} className="absolute inset-0" />
        <div className="absolute bottom-4 left-4 right-4 flex justify-between items-end pointer-events-none">
          <div className="bg-[#0c0c11]/90 backdrop-blur-md border border-white/10 p-2.5 rounded-xl pointer-events-auto">
            <div className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider mb-1">
              Coordinates
            </div>
            <div className="text-[11px] text-white font-mono">
              {selectedLocation ? `${selectedLocation.latitude.toFixed(6)}, ${selectedLocation.longitude.toFixed(6)}` : "None Selected"}
            </div>
            {selectedLocation?.accuracy && (
              <div className="text-[9px] text-accent-cyan font-bold mt-1">
                Accuracy: ±{Math.round(selectedLocation.accuracy)}m
              </div>
            )}
          </div>
          <Button
            onClick={() => selectedLocation && onConfirm(selectedLocation)}
            disabled={!selectedLocation}
            className="bg-accent-cyan text-black font-bold text-xs px-6 h-10 rounded-xl pointer-events-auto shadow-lg active:scale-95 transition-all"
          >
            <Check className="size-4 mr-2" />
            Confirm Location
          </Button>
        </div>
      </div>
    </div>
  );
}
