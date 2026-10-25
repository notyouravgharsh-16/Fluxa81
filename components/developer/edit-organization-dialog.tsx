"use client";

import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Edit2, MapPin, X } from "lucide-react";
import dynamic from "next/dynamic";
import type { LocationData } from "@/components/ui/location-picker";
import { updateMasterOrganizationAction } from "@/services/developer/platform-service";
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";

const LocationPicker = dynamic(() => import("@/components/ui/location-picker").then(mod => mod.LocationPicker), {
  ssr: false,
  loading: () => <div className="h-[200px] bg-white/[0.03] animate-pulse rounded-2xl flex items-center justify-center text-xs text-muted-foreground">Loading interactive map...</div>
});

interface EditOrganizationDialogProps {
  organization: any;
}

export function EditOrganizationDialog({ organization }: EditOrganizationDialogProps) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [location, setLocation] = useState<LocationData | null>(
    organization.OrganizationSettings?.latitude ? {
      latitude: Number(organization.OrganizationSettings.latitude),
      longitude: Number(organization.OrganizationSettings.longitude),
      accuracy: organization.OrganizationSettings.locationAccuracy ? Number(organization.OrganizationSettings.locationAccuracy) : undefined,
      source: (organization.OrganizationSettings.locationSource as any) || "MANUAL",
      verifiedAt: new Date(),
    } : null
  );
  const [showMap, setShowMap] = useState(false);

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  const meta = (organization.OrganizationSettings?.metadata as Record<string, any>) || {};
  const initialAddress = meta.address || "";
  const initialMapShare = meta.googleMapsLocation || "";

  async function handleSubmit(formData: FormData) {
    if (location) {
      formData.append("latitude_picker", location.latitude.toString());
      formData.append("longitude_picker", location.longitude.toString());
      if (location.accuracy) formData.append("locationAccuracy", location.accuracy.toString());
      formData.append("locationSource", location.source);
    }
    await updateMasterOrganizationAction(formData);
    setOpen(false);
  }

  const modalContent = (
    <AnimatePresence>
      {open && (
        <div 
          className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 md:p-8"
          role="dialog"
          aria-modal="true"
          aria-label="Edit organization settings"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-black/80 backdrop-blur-md"
          />
          
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            transition={{ type: "spring", damping: 25, stiffness: 300 }}
            className="relative w-full max-w-2xl bg-[#080b12] border border-white/[0.08] rounded-2xl md:rounded-3xl p-5 sm:p-7 md:p-8 shadow-2xl shadow-black/80 overflow-y-auto max-h-[90dvh] custom-scrollbar"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-6 pb-4 border-b border-white/[0.06]">
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight">Edit Organization</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Updating details for <span className="text-accent-cyan font-semibold">{organization.name}</span>
                </p>
              </div>
              <Button 
                variant="ghost" 
                size="icon" 
                onClick={() => setOpen(false)}
                className="rounded-full hover:bg-white/10 size-9 text-muted-foreground hover:text-foreground transition-colors"
                aria-label="Close dialog"
              >
                <X className="size-5" />
              </Button>
            </div>

            <form action={handleSubmit} className="space-y-5">
              <input type="hidden" name="organizationId" value={organization.id} />
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase tracking-[0.2em] font-bold text-accent-cyan block">
                    Organization Name
                  </label>
                  <Input
                    name="name"
                    defaultValue={organization.name}
                    required
                    className="bg-black/40 border-white/[0.08] text-foreground placeholder:text-muted-foreground text-sm h-11 rounded-xl focus:ring-accent-cyan/20 focus:border-accent-cyan/40 transition-all"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase tracking-[0.2em] font-bold text-accent-cyan block">
                    Tenant Slug
                  </label>
                  <Input
                    name="slug"
                    defaultValue={organization.slug}
                    required
                    className="bg-black/40 border-white/[0.08] text-foreground placeholder:text-muted-foreground text-sm h-11 rounded-xl focus:ring-accent-cyan/20 focus:border-accent-cyan/40 transition-all"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 sm:p-5 bg-white/[0.02] rounded-2xl border border-white/[0.06]">
                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase tracking-[0.2em] font-bold text-accent-cyan block">
                    Latitude
                  </label>
                  <Input
                    name="latitude"
                    type="text"
                    defaultValue={organization.OrganizationSettings?.latitude?.toString() || ""}
                    placeholder="e.g. 19.2272° N"
                    className="bg-black/40 border-white/[0.08] text-foreground placeholder:text-muted-foreground text-sm h-11 rounded-xl"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase tracking-[0.2em] font-bold text-accent-cyan block">
                    Longitude
                  </label>
                  <Input
                    name="longitude"
                    type="text"
                    defaultValue={organization.OrganizationSettings?.longitude?.toString() || ""}
                    placeholder="e.g. 72.8624° E"
                    className="bg-black/40 border-white/[0.08] text-foreground placeholder:text-muted-foreground text-sm h-11 rounded-xl"
                  />
                </div>
                
                <div className="col-span-full pt-1">
                  <Button 
                    type="button" 
                    variant="secondary" 
                    className={cn(
                      "w-full justify-between rounded-xl border transition-all h-11 px-4",
                      location 
                        ? "bg-success/10 border-success/20 text-success hover:bg-success/20" 
                        : "bg-white/[0.03] border-white/[0.06] text-muted-foreground hover:bg-white/[0.06] hover:text-foreground"
                    )}
                    onClick={() => setShowMap(!showMap)}
                  >
                    <div className="flex items-center gap-2.5">
                      <MapPin className="size-4" />
                      <span className="text-xs font-medium">
                        {location ? "Precision Location Saved" : "Open Precision Map Picker"}
                      </span>
                    </div>
                    <span className="text-[9px] uppercase font-bold opacity-60 tracking-wider">
                      {showMap ? "Close" : "Open"}
                    </span>
                  </Button>
                </div>

                <AnimatePresence>
                  {showMap && (
                    <motion.div 
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="col-span-full overflow-hidden"
                    >
                      <div className="pt-3">
                        <div className="rounded-xl overflow-hidden border border-white/[0.08] shadow-2xl">
                          <LocationPicker 
                            initialLocation={location}
                            onConfirm={(loc) => {
                              setLocation(loc);
                              setShowMap(false);
                            }}
                          />
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase tracking-[0.2em] font-bold text-accent-cyan block">
                    Map Share Link
                  </label>
                  <Input
                    name="mapShareLink"
                    defaultValue={initialMapShare}
                    placeholder="https://maps.app.goo.gl/..."
                    className="bg-black/40 border-white/[0.08] text-foreground placeholder:text-muted-foreground text-sm h-11 rounded-xl"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase tracking-[0.2em] font-bold text-accent-cyan block">
                    Address
                  </label>
                  <Input
                    name="address"
                    defaultValue={initialAddress}
                    placeholder="e.g. 123 Print Street, New York, NY 10001"
                    className="bg-black/40 border-white/[0.08] text-foreground placeholder:text-muted-foreground text-sm h-11 rounded-xl"
                  />
                </div>
              </div>

              <div className="pt-4 flex flex-col-reverse sm:flex-row gap-3 border-t border-white/[0.06]">
                <Button 
                  type="button" 
                  variant="ghost" 
                  onClick={() => setOpen(false)}
                  className="w-full sm:flex-1 h-11 rounded-xl text-muted-foreground hover:text-foreground hover:bg-white/[0.05] font-bold tracking-wider text-xs"
                >
                  DISCARD
                </Button>
                <Button 
                  type="submit" 
                  className="w-full sm:flex-[2] h-11 bg-accent-cyan text-black font-bold tracking-wider text-xs rounded-xl hover:opacity-90 active:scale-[0.99] transition-all shadow-cyan"
                >
                  UPDATE SETTINGS
                </Button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  return (
    <>
      <Button 
        variant="ghost" 
        size="sm" 
        className="h-8 w-8 p-0 text-muted-foreground hover:text-accent-cyan hover:bg-white/[0.05]"
        onClick={() => setOpen(true)}
        aria-label={`Edit ${organization.name}`}
      >
        <Edit2 className="h-4 w-4" />
      </Button>

      {mounted && createPortal(modalContent, document.body)}
    </>
  );
}
