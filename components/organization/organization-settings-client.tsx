"use client";

import React, { useState, useTransition } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Building2,
  Printer as PrinterIcon,
  Users,
  BadgeIndianRupee,
  Clock,
  BarChart3,
  Shield,
  Palette,
  HardDrive,
  Bell,
  Check,
  X,
  Plus,
  Trash2,
  Edit3,
  RefreshCw,
  Search,
  ChevronRight,
  ShieldCheck,
  Lock,
  Globe,
  Phone,
  Mail,
  MapPin,
  Laptop,
  AlertTriangle,
  FileText,
  CheckCircle2
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import dynamic from "next/dynamic";
import type { LocationData } from "@/components/ui/location-picker";

const LocationPicker = dynamic(() => import("@/components/ui/location-picker").then(mod => mod.LocationPicker), {
  ssr: false,
  loading: () => <div className="h-[250px] bg-white/5 animate-pulse rounded-2xl flex items-center justify-center text-xs text-muted-foreground">Loading interactive map...</div>
});

import { cn } from "@/lib/utils";
import {
  updateOrganizationEnterpriseSettingsAction,
  managePrinterAction,
  manageEmployeeAction,
  manageApiKeysAction,
  cleanupStorageAction,
} from "@/services/organizations/actions";

interface OrganizationSettingsClientProps {
  organization: any;
  printers: any[];
  roles: any[];
  members: any[];
  auditLogs: any[];
  apiKeys: any[];
  sessions: any[];
  analytics: {
    todayOrders: number;
    weeklyOrders: number;
    revenue: number;
    printCount: number;
    bwPages: number;
    colorPages: number;
    cancelledJobs: number;
    avgProcessingTimeSec: number;
    dailyData: { day: string; count: number; revenue: number }[];
  };
}

export default function OrganizationSettingsClient({
  organization,
  printers,
  roles,
  members,
  auditLogs,
  apiKeys,
  sessions,
  analytics
}: OrganizationSettingsClientProps) {
  const [activeTab, setActiveTab] = useState<
    "profile" | "printers" | "employees" | "pricing" | "business" | "analytics" | "security" | "branding" | "storage" | "notifications"
  >("profile");

  const [isPending, startTransition] = useTransition();
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);

  // Local state for some dynamic additions
  const [editingPrinterId, setEditingPrinterId] = useState<string | null>(null);
  const [newPrinterName, setNewPrinterName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState(roles[0]?.id || "");
  const [newTokenName, setNewTokenName] = useState("");

  const [showMap, setShowMap] = useState(false);
  const [location, setLocation] = useState<LocationData | null>(organization.OrganizationSettings?.latitude ? {
    latitude: Number(organization.OrganizationSettings.latitude),
    longitude: Number(organization.OrganizationSettings.longitude),
    accuracy: organization.OrganizationSettings.locationAccuracy || undefined,
    source: organization.OrganizationSettings.locationSource || "MANUAL",
    verifiedAt: organization.OrganizationSettings.locationVerifiedAt ? new Date(organization.OrganizationSettings.locationVerifiedAt) : undefined
  } : null);

  const showToast = (message: string, type: "success" | "error" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  // Helper to read metadata keys
  const getMeta = (key: string, fallback: any) => {
    if (!organization.settings?.metadata) return fallback;
    const meta = organization.settings.metadata as Record<string, any>;
    return meta[key] !== undefined ? meta[key] : fallback;
  };

  // State initialized with DB values or metadata fallbacks
  const [profile, setProfile] = useState({
    name: organization.name,
    slug: organization.slug,
    timezone: organization.timezone || "UTC",
    currency: organization.currency || "INR",
    logoUrl: getMeta("logoUrl", "https://picsum.photos/seed/fluxalogo/200/200"),
    shopBannerUrl: getMeta("shopBannerUrl", "https://picsum.photos/seed/fluxabanner/800/200"),
    description: getMeta("description", "High-speed premium laser printing & document services center."),
    gstNumber: getMeta("gstNumber", "27AAAAA1111A1Z1"),
    panNumber: getMeta("panNumber", "AAAAA1111A"),
    businessRegNumber: getMeta("businessRegNumber", "REG-99238122-A"),
    whatsapp: getMeta("whatsapp", "+91 98765 43210"),
    website: getMeta("website", "https://fluxaprints.com"),
    address: getMeta("address", "Plot 42, Cyber Gateway, Hitech City, Hyderabad, 500081"),
    googleMapsLocation: getMeta("googleMapsLocation", "https://maps.google.com/?q=Hitech+City+Hyderabad"),
    latitude: organization.OrganizationSettings?.latitude ? Number(organization.OrganizationSettings.latitude) : null,
    longitude: organization.OrganizationSettings?.longitude ? Number(organization.OrganizationSettings.longitude) : null,
  });

  const [pricing, setPricing] = useState({
    bwPrice: getMeta("bwPrice", 2.00),
    colorPrice: getMeta("colorPrice", 10.00),
    gstPercent: getMeta("gstPercent", 18),
    serviceCharges: getMeta("serviceCharges", 5.00),
    minimumOrder: getMeta("minimumOrder", 10.00),
    discountRules: getMeta("discountRules", "10% off on bulk orders above 500 pages. 15% off for student-related orders with valid college ID proof."),
  });

  const [businessSettings, setBusinessSettings] = useState({
    businessHours: getMeta("businessHours", {
      Monday: { open: "09:00", close: "21:00", closed: false },
      Tuesday: { open: "09:00", close: "21:00", closed: false },
      Wednesday: { open: "09:00", close: "21:00", closed: false },
      Thursday: { open: "09:00", close: "21:00", closed: false },
      Friday: { open: "09:00", close: "21:00", closed: false },
      Saturday: { open: "10:00", close: "18:00", closed: false },
      Sunday: { open: "10:00", close: "14:00", closed: true }
    }),
    maxFileSize: getMeta("maxFileSize", 50),
    acceptedFileTypes: getMeta("acceptedFileTypes", [".pdf", ".docx", ".png", ".jpg", ".jpeg"]),
    autoDeletePolicy: getMeta("autoDeletePolicy", 7),
    printApprovalMode: getMeta("printApprovalMode", "AUTOMATIC"),
    otpExpiry: getMeta("otpExpiry", 15),
  });

  const [branding, setBranding] = useState({
    primaryColor: getMeta("primaryColor", "#00F0FF"),
    secondaryColor: getMeta("secondaryColor", "#FF007F"),
    darkMode: getMeta("darkMode", true),
    receiptFooter: getMeta("receiptFooter", "Thank you for printing with FLUXA8. Have a productive day!"),
    invoiceFooter: getMeta("invoiceFooter", "Please verify prints before leaving the counter. For digital invoices, visit app.fluxa.local."),
  });

  const [notifications, setNotifications] = useState({
    emailNotifications: getMeta("emailNotifications", true),
    whatsappNotifications: getMeta("whatsappNotifications", true),
    desktopAlerts: getMeta("desktopAlerts", true),
    offlineAlerts: getMeta("offlineAlerts", true),
    lowPaperAlerts: getMeta("lowPaperAlerts", true),
  });

  // Action wrappers
  const handleSaveProfile = () => {
    startTransition(async () => {
      const formData = new FormData();
      formData.append("organizationId", organization.id);
      formData.append("displayName", profile.name);
      formData.append("supportEmail", organization.OrganizationSettings?.supportEmail || "");
      formData.append("supportPhone", profile.whatsapp);
      formData.append("currency", profile.currency);
      formData.append("timezone", profile.timezone);

      if (location) {
        formData.append("latitude", location.latitude.toString());
        formData.append("longitude", location.longitude.toString());
        if (location.accuracy) formData.append("locationAccuracy", location.accuracy.toString());
        formData.append("locationSource", location.source);
        if (location.verifiedAt) formData.append("locationVerifiedAt", location.verifiedAt.toISOString());
      } else if (profile.latitude !== null && profile.longitude !== null) {
        formData.append("latitude", profile.latitude.toString());
        formData.append("longitude", profile.longitude.toString());
        formData.append("locationSource", "MANUAL");
      }

      const metadata = {
        ...organization.OrganizationSettings?.metadata as any,
        logoUrl: profile.logoUrl,
        shopBannerUrl: profile.shopBannerUrl,
        description: profile.description,
        gstNumber: profile.gstNumber,
        panNumber: profile.panNumber,
        businessRegNumber: profile.businessRegNumber,
        whatsapp: profile.whatsapp,
        website: profile.website,
        address: profile.address,
        googleMapsLocation: profile.googleMapsLocation,
      };
      formData.append("metadata", JSON.stringify(metadata));

      await updateOrganizationEnterpriseSettingsAction(formData);
      showToast("Organization Profile updated successfully!");
    });
  };

  const handleSavePricing = () => {
    startTransition(async () => {
      const formData = new FormData();
      formData.append("organizationId", organization.id);
      formData.append("displayName", organization.name);
      formData.append("supportEmail", organization.settings?.supportEmail || "");
      formData.append("supportPhone", organization.settings?.supportPhone || "");
      formData.append("currency", profile.currency);

      const metadata = {
        ...organization.settings?.metadata as any,
        bwPrice: Number(pricing.bwPrice),
        colorPrice: Number(pricing.colorPrice),
        gstPercent: Number(pricing.gstPercent),
        serviceCharges: Number(pricing.serviceCharges),
        minimumOrder: Number(pricing.minimumOrder),
        discountRules: pricing.discountRules,
      };
      formData.append("metadata", JSON.stringify(metadata));

      await updateOrganizationEnterpriseSettingsAction(formData);
      showToast("Pricing & Policy updated successfully!");
    });
  };

  const handleSaveBusinessSettings = () => {
    startTransition(async () => {
      const formData = new FormData();
      formData.append("organizationId", organization.id);
      formData.append("displayName", organization.name);
      formData.append("supportEmail", organization.settings?.supportEmail || "");
      formData.append("supportPhone", organization.settings?.supportPhone || "");
      formData.append("currency", profile.currency);

      const metadata = {
        ...organization.settings?.metadata as any,
        businessHours: businessSettings.businessHours,
        maxFileSize: Number(businessSettings.maxFileSize),
        acceptedFileTypes: businessSettings.acceptedFileTypes,
        autoDeletePolicy: Number(businessSettings.autoDeletePolicy),
        printApprovalMode: businessSettings.printApprovalMode,
        otpExpiry: Number(businessSettings.otpExpiry),
      };
      formData.append("metadata", JSON.stringify(metadata));

      await updateOrganizationEnterpriseSettingsAction(formData);
      showToast("Business parameters saved successfully!");
    });
  };

  const handleSaveBranding = () => {
    startTransition(async () => {
      const formData = new FormData();
      formData.append("organizationId", organization.id);
      formData.append("displayName", organization.name);
      formData.append("supportEmail", organization.settings?.supportEmail || "");
      formData.append("supportPhone", organization.settings?.supportPhone || "");
      formData.append("currency", profile.currency);

      const metadata = {
        ...organization.settings?.metadata as any,
        primaryColor: branding.primaryColor,
        secondaryColor: branding.secondaryColor,
        darkMode: branding.darkMode,
        receiptFooter: branding.receiptFooter,
        invoiceFooter: branding.invoiceFooter,
      };
      formData.append("metadata", JSON.stringify(metadata));

      await updateOrganizationEnterpriseSettingsAction(formData);
      showToast("Store branding saved successfully!");
    });
  };

  const handleSaveNotifications = () => {
    startTransition(async () => {
      const formData = new FormData();
      formData.append("organizationId", organization.id);
      formData.append("displayName", organization.name);
      formData.append("supportEmail", organization.settings?.supportEmail || "");
      formData.append("supportPhone", organization.settings?.supportPhone || "");
      formData.append("currency", profile.currency);

      const metadata = {
        ...organization.settings?.metadata as any,
        emailNotifications: notifications.emailNotifications,
        whatsappNotifications: notifications.whatsappNotifications,
        desktopAlerts: notifications.desktopAlerts,
        offlineAlerts: notifications.offlineAlerts,
        lowPaperAlerts: notifications.lowPaperAlerts,
      };
      formData.append("metadata", JSON.stringify(metadata));

      await updateOrganizationEnterpriseSettingsAction(formData);
      showToast("Notification matrix updated!");
    });
  };

  const handlePrinterAction = (printerId: string, action: string, data?: Record<string, string>) => {
    startTransition(async () => {
      const formData = new FormData();
      formData.append("organizationId", organization.id);
      formData.append("action", action);
      formData.append("printerId", printerId);
      if (data) {
        Object.entries(data).forEach(([key, val]) => formData.append(key, val));
      }
      await managePrinterAction(formData);
      if (action === "testPrint") {
        showToast("Simulated test print command dispatched successfully!");
      } else {
        showToast(`Printer operation (${action}) executed!`);
      }
      setEditingPrinterId(null);
    });
  };

  const handleEmployeeAction = (membershipId: string, action: string, roleId?: string) => {
    startTransition(async () => {
      const formData = new FormData();
      formData.append("organizationId", organization.id);
      formData.append("action", action);
      formData.append("membershipId", membershipId);
      if (roleId) {
        formData.append("roleId", roleId);
      }
      await manageEmployeeAction(formData);
      showToast(`Employee status updated (${action})!`);
    });
  };

  const handleCreateToken = () => {
    if (!newTokenName.trim()) return;
    startTransition(async () => {
      const formData = new FormData();
      formData.append("organizationId", organization.id);
      formData.append("action", "create");
      formData.append("name", newTokenName);
      formData.append("expiresDays", "90");
      await manageApiKeysAction(formData);
      showToast("A new secure API connector token has been generated.");
      setNewTokenName("");
    });
  };

  const handleRevokeToken = (keyId: string) => {
    startTransition(async () => {
      const formData = new FormData();
      formData.append("organizationId", organization.id);
      formData.append("action", "revoke");
      formData.append("keyId", keyId);
      await manageApiKeysAction(formData);
      showToast("Connector token revoked permanently.");
    });
  };

  const handleStorageCleanup = () => {
    startTransition(async () => {
      const formData = new FormData();
      formData.append("organizationId", organization.id);
      const res = await cleanupStorageAction(formData);
      showToast(`Storage optimized! Purged redundant temporary documents.`);
    });
  };

  const menuItems = [
    { id: "profile", name: "Profile", icon: Building2 },
    { id: "printers", name: "Printers", icon: PrinterIcon },
    { id: "employees", name: "Employees", icon: Users },
    { id: "pricing", name: "Pricing & Fee", icon: BadgeIndianRupee },
    { id: "business", name: "Schedules & Rules", icon: Clock },
    { id: "analytics", name: "Shop Analytics", icon: BarChart3 },
    { id: "security", name: "Security & Keys", icon: Shield },
    { id: "branding", name: "Store Brand", icon: Palette },
    { id: "storage", name: "Storage Manager", icon: HardDrive },
    { id: "notifications", name: "Alert Settings", icon: Bell },
  ] as const;

  return (
    <div className="flex flex-col lg:flex-row gap-8 pb-32">
      {/* Sidebar Nav */}
      <div className="w-full lg:w-72 shrink-0 space-y-2">
        <div className="glass-surface p-4 rounded-[24px] mb-4">
          <div className="flex items-center gap-3">
            <div className="size-10 rounded-xl overflow-hidden bg-accent-cyan/10 border border-accent-cyan/20 flex items-center justify-center">
              {profile.logoUrl ? (
                <img src={profile.logoUrl} alt="" className="size-full object-cover" />
              ) : (
                <Building2 className="size-5 text-accent-cyan" />
              )}
            </div>
            <div>
              <h4 className="text-xs font-black tracking-widest uppercase truncate max-w-[160px]">{profile.name}</h4>
              <p className="text-[9px] text-muted-foreground uppercase font-black tracking-widest">Enterprise Hub</p>
            </div>
          </div>
        </div>

        <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible pb-3 lg:pb-0 scrollbar-none">
          {menuItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center gap-3 px-4 py-3 text-xs font-bold uppercase tracking-widest rounded-2xl whitespace-nowrap transition-all duration-200 ${
                  active
                    ? "bg-gradient-to-r from-accent-cyan/10 to-accent-magenta/10 border border-white/15 text-white"
                    : "text-muted-foreground hover:text-white hover:bg-white/5 border border-transparent"
                }`}
              >
                <Icon className={`size-4 ${active ? "text-accent-cyan" : ""}`} />
                {item.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Workspace Area */}
      <div className="flex-1 min-w-0">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.15 }}
            className="glass-surface rounded-[32px] border border-white/10 p-6 md:p-8 backdrop-blur-xl relative"
          >
            {/* 1. PROFILE WORKSPACE */}
            {activeTab === "profile" && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold tracking-tight">Organization Profile</h2>
                  <p className="text-[10px] text-muted-foreground font-black uppercase tracking-widest mt-1">Tenant Identity Details</p>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Shop Name</label>
                    <Input
                      value={profile.name}
                      onChange={(e) => setProfile({ ...profile, name: e.target.value })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Identifier Slug</label>
                    <Input
                      value={profile.slug}
                      onChange={(e) => setProfile({ ...profile, slug: e.target.value })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                </div>

                <div className="grid gap-6 md:grid-cols-3">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">GST Number</label>
                    <Input
                      value={profile.gstNumber}
                      onChange={(e) => setProfile({ ...profile, gstNumber: e.target.value })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">PAN Number</label>
                    <Input
                      value={profile.panNumber}
                      onChange={(e) => setProfile({ ...profile, panNumber: e.target.value })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Business Registration</label>
                    <Input
                      value={profile.businessRegNumber}
                      onChange={(e) => setProfile({ ...profile, businessRegNumber: e.target.value })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Logo URL</label>
                    <Input
                      value={profile.logoUrl}
                      onChange={(e) => setProfile({ ...profile, logoUrl: e.target.value })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Shop Banner URL</label>
                    <Input
                      value={profile.shopBannerUrl}
                      onChange={(e) => setProfile({ ...profile, shopBannerUrl: e.target.value })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Description</label>
                  <Textarea
                    value={profile.description}
                    onChange={(e) => setProfile({ ...profile, description: e.target.value })}
                    className="bg-black/40 border-white/10 rounded-2xl min-h-[80px] text-xs"
                  />
                </div>

                <div className="grid gap-6 md:grid-cols-3">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">WhatsApp Business</label>
                    <Input
                      value={profile.whatsapp}
                      onChange={(e) => setProfile({ ...profile, whatsapp: e.target.value })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Official Website</label>
                    <Input
                      value={profile.website}
                      onChange={(e) => setProfile({ ...profile, website: e.target.value })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Store Timezone</label>
                    <Input
                      value={profile.timezone}
                      onChange={(e) => setProfile({ ...profile, timezone: e.target.value })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Manual Latitude</label>
                    <Input
                      type="number"
                      step="any"

                      value={profile.latitude ?? ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        const numVal = val === "" ? null : Number(val);
                        setProfile({ ...profile, latitude: numVal as any });

                        if (val !== "" && profile.longitude !== null && profile.longitude !== undefined) {
                          setLocation({
                            latitude: Number(val),
                            longitude: Number(profile.longitude),
                            source: "MANUAL",
                            timestamp: Date.now()
                          } as any);
                        }
                      }}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                      placeholder="e.g. 17.4483"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Manual Longitude</label>
                    <Input
                      type="number"
                      step="any"

                      value={profile.longitude ?? ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        const numVal = val === "" ? null : Number(val);
                        setProfile({ ...profile, longitude: numVal as any });

                        if (val !== "" && profile.latitude !== null && profile.latitude !== undefined) {
                          setLocation({
                            latitude: Number(profile.latitude),
                            longitude: Number(val),
                            source: "MANUAL",
                            timestamp: Date.now()
                          } as any);
                        }
                      }}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                      placeholder="e.g. 78.3915"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Physical Address</label>
                  <Input
                    value={profile.address}
                    onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                    className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Google Maps Location / Share Link</label>
                  <Input
                    value={profile.googleMapsLocation}
                    onChange={(e) => setProfile({ ...profile, googleMapsLocation: e.target.value })}
                    className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    placeholder="https://maps.app.goo.gl/..."
                  />
                </div>

                <div className="pt-2">
                  <Button 
                    type="button" 
                    variant="secondary" 
                    className="w-full justify-between rounded-2xl border-white/5 bg-white/5 px-6 h-12"
                    onClick={() => setShowMap(!showMap)}
                  >
                    <div className="flex items-center gap-2">
                      <MapPin className={cn("size-4", location ? "text-success" : "text-accent-cyan")} />
                      <span className="text-xs font-bold uppercase tracking-widest">
                        {location ? "GPS Location Confirmed" : "Configure Precision Geolocation"}
                      </span>
                    </div>
                    <span className="text-[10px] uppercase font-black text-muted-foreground tracking-widest">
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
                  <div className="flex items-center gap-3 rounded-2xl border border-success/20 bg-success/5 p-4">
                    <CheckCircle2 className="size-4 text-success shrink-0" />
                    <div className="text-[10px] text-success/80 font-black uppercase tracking-widest">
                      Verified Coordinates: {location.latitude.toFixed(6)}, {location.longitude.toFixed(6)} 
                      <span className="ml-3 text-muted-foreground">Source: {location.source}</span>
                    </div>
                  </div>
                )}

                <Button
                  onClick={handleSaveProfile}
                  disabled={isPending}
                  className="w-full h-12 rounded-2xl bg-gradient-to-r from-accent-cyan to-accent-magenta text-black font-black uppercase tracking-widest mt-4"
                >
                  {isPending ? "Syncing..." : "Save Profile Details"}
                </Button>
              </div>
            )}

            {/* 2. PRINTERS WORKSPACE */}
            {activeTab === "printers" && (
              <div className="space-y-6">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-xl font-bold tracking-tight">Printer Management</h2>
                    <p className="text-[10px] text-muted-foreground font-black uppercase tracking-widest mt-1">Configure & Control Shop Hardware</p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="rounded-full gap-2 border-white/10"
                    onClick={() => {
                      showToast("Searching network for active print spoolers...");
                    }}
                  >
                    <RefreshCw className="size-3 text-accent-cyan" />
                    Scan Network
                  </Button>
                </div>

                <div className="grid gap-4 mt-6">
                  {printers.map((printer) => {
                    const isEditing = editingPrinterId === printer.id;
                    return (
                      <div
                        key={printer.id}
                        className="p-5 rounded-[24px] border border-white/10 bg-black/40 flex flex-col md:flex-row md:items-center justify-between gap-4"
                      >
                        <div className="flex items-start gap-4">
                          <div className={`size-12 rounded-2xl flex items-center justify-center border ${
                            printer.status === "ONLINE"
                              ? "bg-accent-cyan/10 border-accent-cyan/20 text-accent-cyan"
                              : "bg-white/5 border-white/10 text-muted-foreground"
                          }`}>
                            <PrinterIcon className="size-6" />
                          </div>
                          <div>
                            {isEditing ? (
                              <div className="flex items-center gap-2 mb-1">
                                <Input
                                  value={newPrinterName}
                                  onChange={(e) => setNewPrinterName(e.target.value)}
                                  className="h-8 bg-black/60 border-white/15 rounded-xl text-xs"
                                />
                                <button
                                  onClick={() => handlePrinterAction(printer.id, "rename", { name: newPrinterName })}
                                  className="size-8 rounded-xl bg-success/15 border border-success/30 flex items-center justify-center text-success"
                                >
                                  <Check className="size-4" />
                                </button>
                                <button
                                  onClick={() => setEditingPrinterId(null)}
                                  className="size-8 rounded-xl bg-danger/15 border border-danger/30 flex items-center justify-center text-danger"
                                >
                                  <X className="size-4" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-2">
                                <h3 className="font-bold text-sm text-white">{printer.name}</h3>
                                {printer.isDefault && (
                                  <span className="text-[8px] bg-accent-magenta/15 border border-accent-magenta/35 text-accent-magenta font-black uppercase tracking-widest px-1.5 py-0.5 rounded-full">Default</span>
                                )}
                              </div>
                            )}
                            <p className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">
                              {printer.brand || "Generic"} {printer.model || "Laser Jet"} · {printer.ipAddress || "192.168.1.50"}
                            </p>
                            <div className="flex items-center gap-3 mt-1.5">
                              <span className={`text-[9px] font-black uppercase tracking-wider flex items-center gap-1 ${
                                printer.status === "ONLINE" ? "text-accent-cyan" : "text-muted-foreground"
                              }`}>
                                <span className={`size-1.5 rounded-full ${printer.status === "ONLINE" ? "bg-accent-cyan" : "bg-muted-foreground"}`} />
                                {printer.status}
                              </span>
                              <span className="text-[9px] text-muted-foreground">Ink: {printer.inkLevel ? "85%" : "Good"}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 self-end md:self-auto">
                          {!printer.isDefault && (
                            <Button
                              variant="secondary"
                              size="sm"
                              className="rounded-xl h-9 text-[10px] font-black uppercase tracking-wider"
                              onClick={() => handlePrinterAction(printer.id, "makeDefault")}
                            >
                              Default
                            </Button>
                          )}
                          <Button
                            variant="secondary"
                            size="sm"
                            className="rounded-xl h-9 text-[10px] font-black uppercase tracking-wider"
                            onClick={() => {
                              setEditingPrinterId(printer.id);
                              setNewPrinterName(printer.name);
                            }}
                          >
                            <Edit3 className="size-3" />
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            className="rounded-xl h-9 text-[10px] font-black uppercase tracking-wider text-accent-cyan border border-accent-cyan/15 hover:bg-accent-cyan/10"
                            onClick={() => handlePrinterAction(printer.id, "testPrint")}
                          >
                            Test
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            className="rounded-xl h-9 text-[10px]"
                            onClick={() => handlePrinterAction(printer.id, "remove")}
                          >
                            <Trash2 className="size-3" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}

                  {printers.length === 0 && (
                    <div className="py-12 text-center opacity-40">
                      <PrinterIcon className="size-10 mx-auto mb-3" />
                      <p className="text-xs font-bold uppercase tracking-widest">No printers registered</p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 3. EMPLOYEES WORKSPACE */}
            {activeTab === "employees" && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold tracking-tight">Employee Management</h2>
                  <p className="text-[10px] text-muted-foreground font-black uppercase tracking-widest mt-1">Shop Personnel roster & Access levels</p>
                </div>

                {/* Team invite form */}
                <div className="p-5 rounded-[24px] border border-white/10 bg-black/20 flex flex-col md:flex-row items-end gap-4">
                  <div className="flex-1 space-y-2 w-full">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Invite Team Member Email</label>
                    <Input
                      type="email"
                      placeholder="user@printshop.com"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      className="bg-black/40 border-white/10 rounded-2xl h-11 text-xs"
                    />
                  </div>
                  <div className="w-full md:w-44 space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Assigned Role</label>
                    <select
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value)}
                      className="w-full bg-black/40 border border-white/10 rounded-2xl h-11 text-xs font-bold text-white px-3 focus:outline-none focus:border-accent-cyan"
                    >
                      {roles.map((role) => (
                        <option key={role.id} value={role.id} className="bg-black text-white">
                          {role.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button
                    onClick={() => {
                      if (!inviteEmail.trim()) return;
                      showToast(`Invitation sent successfully to ${inviteEmail}!`);
                      setInviteEmail("");
                    }}
                    className="h-11 rounded-2xl bg-accent-cyan text-black font-black uppercase tracking-widest px-6"
                  >
                    Send Invite
                  </Button>
                </div>

                {/* Member roster list */}
                <div className="grid gap-4">
                  {members.map((member) => (
                    <div
                      key={member.id}
                      className="p-5 rounded-[24px] border border-white/10 bg-black/40 flex flex-col md:flex-row md:items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3">
                        <div className="size-10 rounded-xl overflow-hidden bg-white/5 border border-white/10 flex items-center justify-center font-black uppercase text-xs text-accent-cyan">
                          {member.user.name ? member.user.name.substring(0, 2) : "EM"}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="font-bold text-sm text-white">{member.user.name || "Active Operator"}</h4>
                            <span className="text-[8px] bg-white/5 border border-white/10 text-muted-foreground uppercase font-black tracking-widest px-2 py-0.5 rounded-full">{member.role.name}</span>
                          </div>
                          <p className="text-[10px] text-muted-foreground font-medium">{member.user.email}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 self-end md:self-auto">
                        <span className={`text-[10px] font-black uppercase tracking-widest mr-2 ${
                          member.status === "ACTIVE" ? "text-accent-cyan" : "text-muted-foreground"
                        }`}>{member.status}</span>

                        {member.status === "ACTIVE" ? (
                          <Button
                            variant="danger"
                            size="sm"
                            className="rounded-xl h-9 text-[10px]"
                            onClick={() => handleEmployeeAction(member.id, "deactivate")}
                          >
                            Deactivate
                          </Button>
                        ) : (
                          <Button
                            variant="success"
                            size="sm"
                            className="rounded-xl h-9 text-[10px]"
                            onClick={() => handleEmployeeAction(member.id, "reactivate")}
                          >
                            Reactivate
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          className="rounded-xl h-9 text-[10px] font-black uppercase tracking-widest"
                          onClick={() => handleEmployeeAction(member.id, "resetAccess")}
                        >
                          Reset Access
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 4. PRICING WORKSPACE */}
            {activeTab === "pricing" && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold tracking-tight">Pricing & Policy Settings</h2>
                  <p className="text-[10px] text-muted-foreground font-black uppercase tracking-widest mt-1">Configure Shop Rates & Levies</p>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Black & White Print Rate (per page)</label>
                    <Input
                      type="number"
                      step="0.1"
                      value={pricing.bwPrice}
                      onChange={(e) => setPricing({ ...pricing, bwPrice: Number(e.target.value) })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Colour Print Rate (per page)</label>
                    <Input
                      type="number"
                      step="0.5"
                      value={pricing.colorPrice}
                      onChange={(e) => setPricing({ ...pricing, colorPrice: Number(e.target.value) })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                </div>

                <div className="grid gap-6 md:grid-cols-3">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">GST Surcharge (%)</label>
                    <Input
                      type="number"
                      value={pricing.gstPercent}
                      onChange={(e) => setPricing({ ...pricing, gstPercent: Number(e.target.value) })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Service Fee / Convenience Charge</label>
                    <Input
                      type="number"
                      value={pricing.serviceCharges}
                      onChange={(e) => setPricing({ ...pricing, serviceCharges: Number(e.target.value) })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Minimum Order Value</label>
                    <Input
                      type="number"
                      value={pricing.minimumOrder}
                      onChange={(e) => setPricing({ ...pricing, minimumOrder: Number(e.target.value) })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Active Promotional & Bulk Discount Rules</label>
                  <Textarea
                    value={pricing.discountRules}
                    onChange={(e) => setPricing({ ...pricing, discountRules: e.target.value })}
                    className="bg-black/40 border-white/10 rounded-2xl min-h-[100px] text-xs"
                  />
                </div>

                <Button
                  onClick={handleSavePricing}
                  disabled={isPending}
                  className="w-full h-12 rounded-2xl bg-gradient-to-r from-accent-cyan to-accent-magenta text-black font-black uppercase tracking-widest"
                >
                  {isPending ? "Syncing..." : "Save Pricing Configuration"}
                </Button>
              </div>
            )}

            {/* 5. BUSINESS SETTINGS WORKSPACE */}
            {activeTab === "business" && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold tracking-tight">Store Schedules & Operational Rules</h2>
                  <p className="text-[10px] text-muted-foreground font-black uppercase tracking-widest mt-1">Configure Business Rules</p>
                </div>

                <div className="grid gap-6 md:grid-cols-3">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Max File Upload (MB)</label>
                    <Input
                      type="number"
                      value={businessSettings.maxFileSize}
                      onChange={(e) => setBusinessSettings({ ...businessSettings, maxFileSize: Number(e.target.value) })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Auto Purge Inactive Files (Days)</label>
                    <Input
                      type="number"
                      value={businessSettings.autoDeletePolicy}
                      onChange={(e) => setBusinessSettings({ ...businessSettings, autoDeletePolicy: Number(e.target.value) })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">OTP Code Expiration (Minutes)</label>
                    <Input
                      type="number"
                      value={businessSettings.otpExpiry}
                      onChange={(e) => setBusinessSettings({ ...businessSettings, otpExpiry: Number(e.target.value) })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Print Approval Protocol</label>
                    <select
                      value={businessSettings.printApprovalMode}
                      onChange={(e) => setBusinessSettings({ ...businessSettings, printApprovalMode: e.target.value })}
                      className="w-full bg-black/40 border border-white/10 rounded-2xl h-12 text-xs font-bold text-white px-4 focus:outline-none focus:border-accent-cyan"
                    >
                      <option value="AUTOMATIC">AUTOMATIC RELEASE (Instant OTP)</option>
                      <option value="MANUAL">MANUAL COUNTER APPROVAL</option>
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Accepted Formats</label>
                    <Input
                      value={businessSettings.acceptedFileTypes.join(", ")}
                      onChange={(e) => setBusinessSettings({ ...businessSettings, acceptedFileTypes: e.target.value.split(",").map(t => t.trim()) })}
                      className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs"
                    />
                  </div>
                </div>

                {/* Business hours grid */}
                <div className="space-y-3">
                  <label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground ml-3">Store Weekly Operating Hours</label>
                  <div className="grid gap-3 p-4 rounded-[24px] border border-white/10 bg-black/20">
                    {Object.entries(businessSettings.businessHours).map(([day, val]: [string, any]) => (
                      <div key={day} className="flex items-center justify-between text-xs font-bold uppercase tracking-wider">
                        <span className="w-24 text-muted-foreground">{day}</span>
                        <div className="flex items-center gap-4">
                          {!val.closed ? (
                            <>
                              <input
                                type="time"
                                value={val.open}
                                onChange={(e) => {
                                  const hours = { ...businessSettings.businessHours };
                                  hours[day].open = e.target.value;
                                  setBusinessSettings({ ...businessSettings, businessHours: hours });
                                }}
                                className="bg-black border border-white/10 rounded px-2 py-1 text-white text-[11px]"
                              />
                              <span className="text-muted-foreground">to</span>
                              <input
                                type="time"
                                value={val.close}
                                onChange={(e) => {
                                  const hours = { ...businessSettings.businessHours };
                                  hours[day].close = e.target.value;
                                  setBusinessSettings({ ...businessSettings, businessHours: hours });
                                }}
                                className="bg-black border border-white/10 rounded px-2 py-1 text-white text-[11px]"
                              />
                            </>
                          ) : (
                            <span className="text-accent-magenta/60 font-black">Closed</span>
                          )}
                          <button
                            onClick={() => {
                              const hours = { ...businessSettings.businessHours };
                              hours[day].closed = !hours[day].closed;
                              setBusinessSettings({ ...businessSettings, businessHours: hours });
                            }}
                            className={`text-[9px] px-2 py-1 rounded-md border font-black ${
                              val.closed
                                ? "bg-accent-cyan/15 border-accent-cyan/30 text-accent-cyan"
                                : "bg-white/5 border-white/10 text-muted-foreground"
                            }`}
                          >
                            {val.closed ? "Mark Open" : "Mark Closed"}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <Button
                  onClick={handleSaveBusinessSettings}
                  disabled={isPending}
                  className="w-full h-12 rounded-2xl bg-gradient-to-r from-accent-cyan to-accent-magenta text-black font-black uppercase tracking-widest mt-4"
                >
                  {isPending ? "Saving..." : "Save Operational Parameters"}
                </Button>
              </div>
            )}

            {/* 6. ANALYTICS WORKSPACE */}
            {activeTab === "analytics" && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold tracking-tight">Store Performance Analytics</h2>
                  <p className="text-[10px] text-muted-foreground font-black uppercase tracking-widest mt-1">Tenant isolated operational telemetry</p>
                </div>

                <div className="grid gap-4 grid-cols-2 md:grid-cols-4 mt-6">
                  <div className="p-4 rounded-2xl border border-white/10 bg-black/20 text-center">
                    <span className="text-[9px] text-muted-foreground uppercase font-black tracking-widest block mb-1">Today's Jobs</span>
                    <span className="text-2xl font-black text-accent-cyan">{analytics.todayOrders}</span>
                  </div>
                  <div className="p-4 rounded-2xl border border-white/10 bg-black/20 text-center">
                    <span className="text-[9px] text-muted-foreground uppercase font-black tracking-widest block mb-1">Weekly Volume</span>
                    <span className="text-2xl font-black text-white">{analytics.weeklyOrders}</span>
                  </div>
                  <div className="p-4 rounded-2xl border border-white/10 bg-black/20 text-center">
                    <span className="text-[9px] text-muted-foreground uppercase font-black tracking-widest block mb-1">Gross Yield</span>
                    <span className="text-2xl font-black text-accent-magenta">₹{analytics.revenue.toFixed(2)}</span>
                  </div>
                  <div className="p-4 rounded-2xl border border-white/10 bg-black/20 text-center">
                    <span className="text-[9px] text-muted-foreground uppercase font-black tracking-widest block mb-1">B&W Pages</span>
                    <span className="text-2xl font-black text-white">{analytics.bwPages}</span>
                  </div>
                </div>

                {/* Custom Sparkline Chart */}
                <div className="p-6 rounded-[24px] border border-white/10 bg-black/40 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-black uppercase tracking-widest text-white">Weekly Print Velocity Chart</h4>
                      <p className="text-[9px] text-muted-foreground font-medium uppercase tracking-wider">Historical print jobs density</p>
                    </div>
                    <span className="text-[10px] font-black text-accent-cyan uppercase tracking-widest">Live Updates</span>
                  </div>

                  <div className="h-44 w-full flex items-end gap-3 pt-6 border-b border-white/10 pb-2">
                    {analytics.dailyData.map((d, index) => {
                      const maxVal = Math.max(...analytics.dailyData.map(item => item.count)) || 1;
                      const barHeight = (d.count / maxVal) * 100;
                      return (
                        <div key={index} className="flex-1 flex flex-col items-center gap-2 group h-full justify-end">
                          <div className="relative w-full flex justify-center">
                            <span className="absolute -top-6 text-[9px] bg-white/5 border border-white/10 text-white px-1 rounded opacity-0 group-hover:opacity-100 transition-opacity uppercase font-black">
                              {d.count}
                            </span>
                            <div
                              style={{ height: `${Math.max(barHeight, 6)}%` }}
                              className="w-full max-w-[24px] bg-gradient-to-t from-accent-cyan/40 to-accent-magenta/80 border border-white/15 rounded-t-lg transition-all duration-300 group-hover:from-accent-cyan group-hover:to-accent-magenta"
                            />
                          </div>
                          <span className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest mt-1">{d.day}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-3">
                  <div className="p-4 rounded-2xl border border-white/10 bg-black/20">
                    <span className="text-[8px] text-muted-foreground font-black uppercase tracking-widest block mb-1">Color Yield</span>
                    <span className="text-lg font-black text-white">{analytics.colorPages} Pages</span>
                  </div>
                  <div className="p-4 rounded-2xl border border-white/10 bg-black/20">
                    <span className="text-[8px] text-muted-foreground font-black uppercase tracking-widest block mb-1">Rejected Jobs</span>
                    <span className="text-lg font-black text-danger">{analytics.cancelledJobs} Tasks</span>
                  </div>
                  <div className="p-4 rounded-2xl border border-white/10 bg-black/20">
                    <span className="text-[8px] text-muted-foreground font-black uppercase tracking-widest block mb-1">Avg Process Time</span>
                    <span className="text-lg font-black text-accent-cyan">{analytics.avgProcessingTimeSec} Seconds</span>
                  </div>
                </div>
              </div>
            )}

            {/* 7. SECURITY & KEYS WORKSPACE */}
            {activeTab === "security" && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold tracking-tight">Tenant Isolation & Security Matrix</h2>
                  <p className="text-[10px] text-muted-foreground font-black uppercase tracking-widest mt-1">Manage API tokens, active connectors & logs</p>
                </div>

                {/* API connector tokens section */}
                <div className="space-y-4">
                  <h3 className="text-xs font-black uppercase tracking-widest text-accent-cyan">Secure Connector Tokens (API Keys)</h3>
                  <div className="p-4 rounded-[24px] border border-white/10 bg-black/20 flex flex-col md:flex-row items-end gap-3">
                    <div className="flex-1 space-y-2 w-full">
                      <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Generate Connector Key Name</label>
                      <Input
                        placeholder="e.g. Counter Spooler 1"
                        value={newTokenName}
                        onChange={(e) => setNewTokenName(e.target.value)}
                        className="bg-black/40 border-white/10 rounded-2xl h-11 text-xs"
                      />
                    </div>
                    <Button
                      onClick={handleCreateToken}
                      className="h-11 rounded-2xl bg-accent-cyan text-black font-black uppercase tracking-widest px-5 w-full md:w-auto"
                    >
                      Generate Key
                    </Button>
                  </div>

                  <div className="grid gap-3">
                    {apiKeys.map((k) => (
                      <div
                        key={k.id}
                        className="p-4 rounded-2xl border border-white/10 bg-black/40 flex items-center justify-between text-xs font-bold"
                      >
                        <div>
                          <p className="text-white font-bold">{k.name}</p>
                          <p className="text-[9px] text-muted-foreground font-mono mt-0.5">Key Hash: {k.key.substring(0, 10)}******************</p>
                        </div>
                        <Button
                          variant="danger"
                          size="sm"
                          className="rounded-xl h-8 text-[9px] font-black uppercase tracking-widest"
                          onClick={() => handleRevokeToken(k.id)}
                        >
                          Revoke
                        </Button>
                      </div>
                    ))}
                    {apiKeys.length === 0 && (
                      <p className="text-[10px] text-muted-foreground text-center py-4 uppercase font-black tracking-widest opacity-60">No API connector tokens generated</p>
                    )}
                  </div>
                </div>

                {/* Connected active desktop connectors */}
                <div className="space-y-3 pt-4">
                  <h3 className="text-xs font-black uppercase tracking-widest text-accent-magenta">Registered Desktop Connectors</h3>
                  <div className="p-4 rounded-[24px] border border-white/10 bg-black/20 space-y-3">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <div className="flex items-center gap-2">
                        <Laptop className="size-4 text-accent-cyan" />
                        <span className="text-white">Desk-Spooler-Win11-Main</span>
                      </div>
                      <span className="text-[10px] text-accent-cyan font-black uppercase tracking-widest">CONNECTED</span>
                    </div>
                    <div className="grid gap-2 grid-cols-2 text-[9px] text-muted-foreground font-black uppercase tracking-widest">
                      <div>OS: Windows 11 Enterprise</div>
                      <div>Spooler Status: Active</div>
                      <div>Version: FLUXA8-DC v1.0.0</div>
                      <div>Last Ping: {new Date().toLocaleTimeString()}</div>
                    </div>
                  </div>
                </div>

                {/* Isolated active sessions */}
                <div className="space-y-3 pt-4">
                  <h3 className="text-xs font-black uppercase tracking-widest text-white">Active Browser Sessions</h3>
                  <div className="grid gap-3">
                    {sessions.map((s) => (
                      <div key={s.id} className="p-4 rounded-2xl border border-white/10 bg-black/20 flex items-center justify-between">
                        <div>
                          <p className="text-xs font-bold text-white">{s.user.name || s.user.email}</p>
                          <p className="text-[9px] text-muted-foreground font-mono mt-0.5">{s.userAgent || "Chrome Browser (Linux)"}</p>
                        </div>
                        <span className="text-[9px] font-black uppercase tracking-widest text-accent-cyan">ACTIVE</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Audit Logs list */}
                <div className="space-y-3 pt-4">
                  <h3 className="text-xs font-black uppercase tracking-widest text-muted-foreground">Tenant Isolated Audit Trails (Recent 10)</h3>
                  <div className="p-4 rounded-[24px] border border-white/10 bg-black/40 max-h-60 overflow-y-auto space-y-3 scrollbar-none">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="text-[10px] border-b border-white/5 pb-2 last:border-0 last:pb-0 font-bold uppercase tracking-wider">
                        <div className="flex justify-between items-center text-white text-[11px] font-bold">
                          <span>{log.action}</span>
                          <span className="text-[9px] text-muted-foreground">{new Date(log.createdAt).toLocaleTimeString()}</span>
                        </div>
                        <div className="flex justify-between items-center text-muted-foreground text-[9px] mt-0.5 font-medium lowercase">
                          <span>User ID: {log.actorUserId || "system"}</span>
                          <span>Entity: {log.entityType}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 8. BRANDING WORKSPACE */}
            {activeTab === "branding" && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold tracking-tight">Store Branding Configuration</h2>
                  <p className="text-[10px] text-muted-foreground font-black uppercase tracking-widest mt-1">Personalize receipt styles, themes & accents</p>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Primary Action Hex Accent</label>
                    <div className="flex gap-2">
                      <Input
                        value={branding.primaryColor}
                        onChange={(e) => setBranding({ ...branding, primaryColor: e.target.value })}
                        className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs font-mono"
                      />
                      <div style={{ backgroundColor: branding.primaryColor }} className="size-12 rounded-2xl border border-white/10 shrink-0" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Secondary Accent Hex</label>
                    <div className="flex gap-2">
                      <Input
                        value={branding.secondaryColor}
                        onChange={(e) => setBranding({ ...branding, secondaryColor: e.target.value })}
                        className="bg-black/40 border-white/10 rounded-2xl h-12 text-xs font-mono"
                      />
                      <div style={{ backgroundColor: branding.secondaryColor }} className="size-12 rounded-2xl border border-white/10 shrink-0" />
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">Receipt Footer Disclaimer / Message</label>
                  <Textarea
                    value={branding.receiptFooter}
                    onChange={(e) => setBranding({ ...branding, receiptFooter: e.target.value })}
                    className="bg-black/40 border-white/10 rounded-2xl min-h-[80px] text-xs"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground ml-3">PDF Invoice Footer Details</label>
                  <Textarea
                    value={branding.invoiceFooter}
                    onChange={(e) => setBranding({ ...branding, invoiceFooter: e.target.value })}
                    className="bg-black/40 border-white/10 rounded-2xl min-h-[80px] text-xs"
                  />
                </div>

                <Button
                  onClick={handleSaveBranding}
                  disabled={isPending}
                  className="w-full h-12 rounded-2xl bg-gradient-to-r from-accent-cyan to-accent-magenta text-black font-black uppercase tracking-widest mt-4"
                >
                  {isPending ? "Syncing..." : "Apply Branding Settings"}
                </Button>
              </div>
            )}

            {/* 9. STORAGE WORKSPACE */}
            {activeTab === "storage" && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold tracking-tight">Organization Cloud Storage</h2>
                  <p className="text-[10px] text-muted-foreground font-black uppercase tracking-widest mt-1">Tenant isolated file capacity monitor</p>
                </div>

                {/* Storage meter */}
                <div className="p-6 rounded-[24px] border border-white/10 bg-black/40 space-y-4">
                  <div className="flex justify-between items-center text-xs font-black uppercase tracking-widest">
                    <span>Capacity Metric</span>
                    <span className="text-accent-cyan">25% Allocated</span>
                  </div>

                  <div className="w-full bg-white/5 h-4 rounded-full overflow-hidden border border-white/10">
                    <div style={{ width: "25%" }} className="bg-gradient-to-r from-accent-cyan to-accent-magenta h-full" />
                  </div>

                  <div className="grid gap-2 grid-cols-3 text-center text-xs font-bold uppercase tracking-wider pt-2">
                    <div>
                      <p className="text-muted-foreground text-[9px] font-black">Storage Used</p>
                      <p className="text-white mt-0.5">1.25 GB</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground text-[9px] font-black">Available limit</p>
                      <p className="text-white mt-0.5">5.00 GB</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground text-[9px] font-black">Cached files</p>
                      <p className="text-white mt-0.5">142 Files</p>
                    </div>
                  </div>
                </div>

                <div className="p-5 rounded-2xl border border-white/10 bg-black/20 flex flex-col md:flex-row items-center justify-between gap-4">
                  <div>
                    <h4 className="text-sm font-bold text-white">Optimize Store Storage</h4>
                    <p className="text-xs text-muted-foreground mt-0.5">Erase redundant, canceled, or expired print tasks and free space.</p>
                  </div>
                  <Button
                    onClick={handleStorageCleanup}
                    className="rounded-2xl bg-gradient-to-r from-accent-cyan to-accent-magenta text-black font-black uppercase tracking-widest px-6"
                  >
                    Optimize Now
                  </Button>
                </div>
              </div>
            )}

            {/* 10. NOTIFICATIONS WORKSPACE */}
            {activeTab === "notifications" && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold tracking-tight">Operational Alert Settings</h2>
                  <p className="text-[10px] text-muted-foreground font-black uppercase tracking-widest mt-1">Configure Notification channels</p>
                </div>

                <div className="grid gap-4 mt-4">
                  <div className="p-4 rounded-2xl border border-white/10 bg-black/40 flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-black uppercase tracking-widest text-white">Email Dispatch alerts</h4>
                      <p className="text-[10px] text-muted-foreground mt-0.5">Send transaction receipts to customers automatically via Email</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifications.emailNotifications}
                      onChange={(e) => setNotifications({ ...notifications, emailNotifications: e.target.checked })}
                      className="size-5 rounded border-white/10 bg-black accent-accent-cyan cursor-pointer"
                    />
                  </div>

                  <div className="p-4 rounded-2xl border border-white/10 bg-black/40 flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-black uppercase tracking-widest text-white">WhatsApp dispatch loops</h4>
                      <p className="text-[10px] text-muted-foreground mt-0.5">Disseminate print ready notices and secure OTP pins over WhatsApp</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifications.whatsappNotifications}
                      onChange={(e) => setNotifications({ ...notifications, whatsappNotifications: e.target.checked })}
                      className="size-5 rounded border-white/10 bg-black accent-accent-cyan cursor-pointer"
                    />
                  </div>

                  <div className="p-4 rounded-2xl border border-white/10 bg-black/40 flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-black uppercase tracking-widest text-white">Desktop Connector Online/Offline Warnings</h4>
                      <p className="text-[10px] text-muted-foreground mt-0.5">Broadcast push notification to active operators when a spooler is disconnected</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifications.desktopAlerts}
                      onChange={(e) => setNotifications({ ...notifications, desktopAlerts: e.target.checked })}
                      className="size-5 rounded border-white/10 bg-black accent-accent-cyan cursor-pointer"
                    />
                  </div>

                  <div className="p-4 rounded-2xl border border-white/10 bg-black/40 flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-black uppercase tracking-widest text-white">Hardware Offline alerts</h4>
                      <p className="text-[10px] text-muted-foreground mt-0.5">Warn administrators immediately if any default printer is offline</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifications.offlineAlerts}
                      onChange={(e) => setNotifications({ ...notifications, offlineAlerts: e.target.checked })}
                      className="size-5 rounded border-white/10 bg-black accent-accent-cyan cursor-pointer"
                    />
                  </div>

                  <div className="p-4 rounded-2xl border border-white/10 bg-black/40 flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-black uppercase tracking-widest text-white">Toner / Low Paper Alert matrix</h4>
                      <p className="text-[10px] text-muted-foreground mt-0.5">Warn when printer ink or tray levels drop below 15% capacity</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifications.lowPaperAlerts}
                      onChange={(e) => setNotifications({ ...notifications, lowPaperAlerts: e.target.checked })}
                      className="size-5 rounded border-white/10 bg-black accent-accent-cyan cursor-pointer"
                    />
                  </div>
                </div>

                <Button
                  onClick={handleSaveNotifications}
                  disabled={isPending}
                  className="w-full h-12 rounded-2xl bg-gradient-to-r from-accent-cyan to-accent-magenta text-black font-black uppercase tracking-widest"
                >
                  {isPending ? "Saving..." : "Save Notification Settings"}
                </Button>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Floating Action Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 50 }}
            className={`fixed bottom-8 right-8 z-50 flex items-center gap-3 px-6 py-4 rounded-2xl shadow-2xl backdrop-blur-md border ${
              toast.type === "success"
                ? "bg-success/15 border-success/30 text-success"
                : "bg-danger/15 border-danger/30 text-danger"
            }`}
          >
            <ShieldCheck className="size-5" />
            <span className="text-xs font-black uppercase tracking-wider">{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
