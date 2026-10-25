"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import dynamic from "next/dynamic";
import type { LocationData } from "@/components/ui/location-picker";

const LocationPicker = dynamic(() => import("@/components/ui/location-picker").then(mod => mod.LocationPicker), {
  ssr: false,
  loading: () => <div className="h-[250px] bg-white/5 animate-pulse rounded-2xl flex items-center justify-center text-xs text-muted-foreground">Loading interactive map...</div>
});

import { createMasterOrganizationAction } from "@/services/developer/platform-service";
import { motion, AnimatePresence } from "framer-motion";
import { MapPin, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function CreateOrganizationForm() {
  const [location, setLocation] = useState<LocationData | null>(null);
  const [showMap, setShowMap] = useState(false);

  async function handleSubmit(formData: FormData) {
    if (location) {
      formData.append("latitude_picker", location.latitude.toString());
      formData.append("longitude_picker", location.longitude.toString());
      if (location.accuracy) formData.append("locationAccuracy", location.accuracy.toString());
      formData.append("locationSource", location.source);
      if (location.verifiedAt) formData.append("locationVerifiedAt", location.verifiedAt.toISOString());
    }
    return createMasterOrganizationAction(formData);
  }

  return (
    <Card className="border-white/[0.06] bg-white/[0.02]">
      <CardHeader>
        <CardTitle className="text-white text-lg">Add Organization</CardTitle>
        <CardDescription className="text-muted-foreground text-xs">
          Create a new physical or virtual print service tenant branch.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-[11px] uppercase tracking-wider font-bold text-accent-cyan block">
              Organization Name
            </label>
            <Input
              name="name"
              placeholder="e.g. Apex Digital, West Branch"
              required
              className="bg-black/40 border-white/[0.06] text-white placeholder-muted-foreground text-xs rounded-xl"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-[11px] uppercase tracking-wider font-bold text-accent-cyan block">
              Custom Tenant Slug (Optional)
            </label>
            <Input
              name="slug"
              placeholder="e.g. apex-digital"
              className="bg-black/40 border-white/[0.06] text-white placeholder-muted-foreground text-xs rounded-xl"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-[11px] uppercase tracking-wider font-bold text-accent-cyan block">
                Latitude
              </label>
              <Input
                name="latitude"
                type="text"
                placeholder="e.g. 19.2272° N"
                className="bg-black/40 border-white/[0.06] text-white placeholder-muted-foreground text-xs rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] uppercase tracking-wider font-bold text-accent-cyan block">
                Longitude
              </label>
              <Input
                name="longitude"
                type="text"
                placeholder="e.g. 72.8624° E"
                className="bg-black/40 border-white/[0.06] text-white placeholder-muted-foreground text-xs rounded-xl"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] uppercase tracking-wider font-bold text-accent-cyan block">
              Map Share Link (Optional)
            </label>
            <Input
              name="mapShareLink"
              placeholder="https://maps.app.goo.gl/..."
              className="bg-black/40 border-white/[0.06] text-white placeholder-muted-foreground text-xs rounded-xl"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] uppercase tracking-wider font-bold text-accent-cyan block">
              Address (Optional)
            </label>
            <Input
              name="address"
              placeholder="e.g. 123 Print Street, New York, NY 10001"
              className="bg-black/40 border-white/[0.06] text-white placeholder-muted-foreground text-xs rounded-xl"
            />
          </div>

          <div className="pt-2">
            <Button 
              type="button" 
              variant="secondary" 
              className="w-full justify-between rounded-xl border-white/[0.04] bg-white/5 px-4"
              onClick={() => setShowMap(!showMap)}
            >
              <div className="flex items-center gap-2">
                <MapPin className={cn("size-4", location ? "text-success" : "text-accent-cyan")} />
                <span className="text-xs">
                  {location ? "Location Confirmed" : "Add Geolocation / Map Pin"}
                </span>
              </div>
              <span className="text-[10px] uppercase font-bold text-muted-foreground">
                {showMap ? "Hide Map" : "Open Picker"}
              </span>
            </Button>
          </div>

          <AnimatePresence>
            {showMap && (
              <motion.div 
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden"
              >
                <div className="pt-2">
                  <LocationPicker 
                    initialLocation={location}
                    onConfirm={(loc) => {
                      setLocation(loc);
                      setShowMap(false);
                    }}
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {location && !showMap && (
            <div className="flex items-center gap-3 rounded-xl border border-success/20 bg-success/5 p-3">
              <CheckCircle2 className="size-4 text-success shrink-0" />
              <div className="text-[10px] text-success/80 font-medium">
                Verified: {location.latitude.toFixed(4)}, {location.longitude.toFixed(4)} 
                <span className="ml-2 text-muted-foreground">({location.source})</span>
              </div>
            </div>
          )}

          <Button type="submit" className="w-full bg-gradient-to-r from-accent-cyan to-accent-magenta text-black font-bold text-xs rounded-full py-2.5 hover:opacity-90 transition-all duration-300">
            CREATE ORGANISATION
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
