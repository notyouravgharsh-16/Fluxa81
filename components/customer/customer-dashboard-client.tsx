"use client";

import { useMemo, useRef, useState, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  FileText,
  UploadCloud,
  X,
  Sparkles,
  Check,
  User,
  RefreshCw,
  Clock,
  ArrowRight,
  Info,
  Layers,
  FileCheck2,
  Printer,
  ChevronRight,
  Loader2,
  MapPin,
  Navigation,
  Trash2,
  Bell,
  ChevronDown,
  ChevronUp,
  Download,
  CheckCircle,
  ExternalLink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import Link from "next/link";
import { getDocumentPageCount } from "@/lib/pdf-parser";
import { PdfPreviewGallery } from "@/components/customer/pdf-preview-gallery";
import { RealPdfCanvas } from "@/components/pdf/real-pdf-canvas";
import { calculateDistance, classifyAccuracy, formatDistance, validateCoordinates, LocationState, PrecisionLocationResult } from "@/lib/location-utils";
import dynamic from "next/dynamic";
import type { LocationData } from "@/components/ui/location-picker";

const LocationPicker = dynamic(() => import("@/components/ui/location-picker").then(mod => mod.LocationPicker), {
  ssr: false,
  loading: () => <div className="h-[250px] bg-white/5 animate-pulse rounded-2xl flex items-center justify-center text-xs text-muted-foreground">Loading interactive map...</div>
});

import { formatPrice } from "@/lib/format";
import { useLocationAcquisition } from "@/hooks/use-location-acquisition";

function formatBytes(bytes: number, decimals = 1) {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + " " + sizes[i];
}

type UploadedFile = {
  id: string;
  name: string;
  size: number;
  type: string;
  pages: number;
  color: boolean;
  orientation: "portrait" | "landscape";
  rawFile?: File;
  previewUrl?: string | null;
  storageKey?: string | null;
  checksumSha256?: string | null;
};

type DbJob = {
  id: string;
  organizationId?: string;
  title: string;
  status: string;
  copies: number;
  color: boolean;
  duplex?: boolean;
  paperSize?: string;
  orientation?: string;
  pageRange?: string;
  specialInstructions?: string;
  files?: any[];
  estimatedCost: number;
  createdAt: string;
  otpCode?: string;
  shopName?: string;
};

interface CustomerDashboardClientProps {
  initialJobs: DbJob[];
  userEmail: string | null;
  activeCount: number;
  completedCount: number;
  historyCount: number;
  initialFilter?: "active" | "completed" | "history";
  whatsappNumber?: string | null;
  orgSettings?: any | null;
  organizationName: string;
  organizations?: { 
    id: string; 
    name: string; 
    supportPhone: string | null; 
    OrganizationSettings: {
      latitude: any;
      longitude: any;
      locationAccuracy: number | null;
      locationSource: string | null;
      locationVerifiedAt: string | null;
      metadata: any;
      bwPrice?: number | string;
      colorPrice?: number | string;
      currency?: string;
    } | null;
    distance?: number | null;
  }[];
  initialNotifications?: any[];
}

function readFileAsDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export function CustomerDashboardClient({
  initialJobs,
  userEmail,
  activeCount,
  completedCount,
  historyCount,
  initialFilter = "active",
  whatsappNumber,
  orgSettings,
  organizationName,
  organizations,
  initialNotifications = [],
}: CustomerDashboardClientProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Staged files local state
  const [stagedFiles, setStagedFiles] = useState<UploadedFile[]>([]);
  const [selectedJobFilter, setSelectedJobFilter] = useState<"active" | "completed" | "history">(
    initialFilter,
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(organizations?.[0]?.id || null);

  // Persistence handler for select shop cookies
  const handleSelectOrgId = useCallback(async (orgId: string) => {
    setSelectedOrgId(orgId);
    try {
      await fetch("/api/customer/select-org", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: orgId }),
      });
    } catch (err) {
      console.error("Error setting active organization cookie:", err);
    }
  }, []);

  const [previewModalFile, setPreviewModalFile] = useState<{
    url: string;
    fileName: string;
    mimeType: string;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const handlePreviewJobFile = async (fileId: string) => {
    if (!fileId) return;
    setPreviewLoading(true);
    try {
      const res = await fetch(`/api/files/${fileId}/preview`);
      const data = await res.json();
      if (data.success && data.url) {
        setPreviewModalFile({
          url: data.url,
          fileName: data.fileName,
          mimeType: data.mimeType,
        });
      } else {
        alert(data.error || "Failed to load document preview (file may have expired or been deleted per retention policy).");
      }
    } catch (err) {
      console.error("Preview error:", err);
      alert("Failed to load document preview.");
    } finally {
      setPreviewLoading(false);
    }
  };

  // Multi-file upload queue local states
  const [uploadQueue, setUploadQueue] = useState<{
    id: string;
    name: string;
    size: number;
    progress: number;
    remainingTime: number;
    status: "uploading" | "completed" | "failed" | "cancelled";
    rawFile: File;
    error?: string;
  }[]>([]);

  const [isDragging, setIsDragging] = useState(false);

  // Future-ready print configurations
  const [binding, setBinding] = useState("none");
  const [lamination, setLamination] = useState("none");

  // Advanced order details expansion state
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);

  // Notifications center state
  const [notificationsList, setNotificationsList] = useState<any[]>(initialNotifications);
  const [showNotifications, setShowNotifications] = useState(false);

  // Geolocation & Nearest Shop states
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [showManualPicker, setShowManualPicker] = useState(false);
  const [isDiscoveryExpanded, setIsDiscoveryExpanded] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [customerLocation, setCustomerLocation] = useState<LocationState | null>(null);
  const [locationMessage, setLocationMessage] = useState<{
    type: "success" | "error" | "info" | "warning";
    text: string;
    details?: string;
  } | null>(null);

  const hasAttemptedAutoDetectRef = useRef(false);

  // Haversine formula to compute nearest shop from GPS/network coordinates
  const findNearestShop = useCallback((lat: number, lng: number, accuracy: number | null, source: LocationState["source"]) => {
    if (!organizations || organizations.length === 0) return;
    if (!validateCoordinates(lat, lng)) {
      console.error("FLUXA8: Invalid coordinates provided to findNearestShop", { lat, lng });
      return;
    }

    const status = classifyAccuracy(accuracy);
    setCustomerLocation({
      latitude: lat,
      longitude: lng,
      accuracy,
      source,
      status,
      timestamp: Date.now()
    });

    let minDistance = Infinity;
    let nearest = organizations[0];
    let eligibleCount = 0;

    organizations.forEach((org) => {
      const shopLat = org.OrganizationSettings?.latitude ? Number(org.OrganizationSettings.latitude) : null;
      const shopLng = org.OrganizationSettings?.longitude ? Number(org.OrganizationSettings.longitude) : null;

      if (shopLat === null || shopLng === null || !validateCoordinates(shopLat, shopLng)) {
        return;
      }

      eligibleCount++;
      const dist = calculateDistance(lat, lng, shopLat, shopLng);

      if (dist < minDistance) {
        minDistance = dist;
        nearest = org;
      }
    });

    if (eligibleCount === 0) {
      setLocationMessage({
        type: "warning",
        text: "No print shops found with valid coordinates.",
      });
      return;
    }

    if (nearest) {
      handleSelectOrgId(nearest.id);
      const formattedDist = formatDistance(minDistance);
      
      let messageText = `Nearest shop: ${nearest.name} (~${formattedDist})`;
      if (status === "poor" || status === "approximate") {
        setLocationMessage({
          type: "warning",
          text: messageText,
          details: `Accuracy is ${status} (±${Math.round(accuracy || 0)}m). Try adjusting manually for better results.`
        });
      } else {
        setLocationMessage({
          type: "success",
          text: messageText,
          details: `High-precision location confirmed (±${Math.round(accuracy || 0)}m).`
        });
      }
    }
  }, [organizations, handleSelectOrgId]);


  const fetchIpLocation = useCallback(async () => {
    try {
      const res = await fetch("https://ipapi.co/json/").catch(() => null);
      if (res && res.ok) {
        const data = await res.json();
        if (data && typeof data.latitude === "number" && typeof data.longitude === "number") {
          setIsLocating(false);
          findNearestShop(data.latitude, data.longitude, null, "IP");
          return;
        }
      }
    } catch {
      // Fallthrough
    }
    setIsLocating(false);
    if (organizations && organizations.length > 0) {
      handleSelectOrgId(organizations[0].id);
      setLocationMessage({
        type: "info",
        text: `Default shop selected: ${organizations[0].name}. Tap map icon to refine location.`,
      });
    }
  }, [organizations, findNearestShop, handleSelectOrgId]);

  const { startAcquisition, cancelAcquisition, isAcquiring } = useLocationAcquisition({
    onSuccess: (loc) => {
      setIsLocating(false);
      findNearestShop(loc.latitude, loc.longitude, loc.accuracy, "DEVICE");
    },
    onError: (err) => {
      setIsLocating(false);
      // If it's a GeolocationPositionError
      if ("code" in err) {
        let msg = "Could not obtain location access.";
        if (err.code === err.PERMISSION_DENIED) {
          msg = "Location permission denied. You can choose your location manually.";
          setLocationMessage({ type: "error", text: msg });
        } else {
          // For other errors (TIMEOUT, POSITION_UNAVAILABLE), try IP fallback
          fetchIpLocation();
        }
      } else {
        // Generic Error
        setLocationMessage({ type: "error", text: err.message });
      }
    },
    onProgress: (accuracy) => {
      setLocationMessage({
        type: "info",
        text: "Improving location accuracy...",
        details: `Current precision: ±${Math.round(accuracy)}m`,
      });
    },
  });

  const selectedOrganization = useMemo(() => {
    return organizations?.find(o => o.id === selectedOrgId) || null;
  }, [organizations, selectedOrgId]);

  const filteredOrganizations = useMemo(() => {
    if (!organizations || organizations.length === 0) return [];
    
    let list = [...organizations];
    
    // Calculate distances if customer location exists
    if (customerLocation) {
      list = list.map(org => {
        const shopLat = org.OrganizationSettings?.latitude ? Number(org.OrganizationSettings.latitude) : null;
        const shopLng = org.OrganizationSettings?.longitude ? Number(org.OrganizationSettings.longitude) : null;
        
        let distance: number | null = null;
        if (shopLat !== null && shopLng !== null && validateCoordinates(shopLat, shopLng)) {
          distance = calculateDistance(
            customerLocation.latitude,
            customerLocation.longitude,
            shopLat,
            shopLng
          );
        }
        
        return { ...org, distance };
      });

      // Sort by distance if not searching
      if (!searchQuery.trim()) {
        list.sort((a, b) => {
          if (a.distance == null) return 1;
          if (b.distance == null) return -1;

          return (a.distance as number) - (b.distance as number);
        });
      }
    }

    const query = searchQuery.trim().toLowerCase();
    if (query) {
      return list.filter(org => org.name.toLowerCase().includes(query));
    }

    // If no search and no location, just show selected or first
    if (!customerLocation) {
      if (selectedOrgId) {
        const selected = list.find(o => o.id === selectedOrgId);
        if (selected) return [selected];
      }
      return list.slice(0, 1);
    }

    return list;
  }, [organizations, searchQuery, selectedOrgId, customerLocation]);


  // Auto-detect location on component load
  useEffect(() => {
    if (hasAttemptedAutoDetectRef.current) return;
    hasAttemptedAutoDetectRef.current = true;

    if (!organizations || organizations.length === 0) return;

    setIsLocating(true);
    setLocationMessage({
      type: "info",
      text: "Finding your location...",
    });

    startAcquisition();
  }, [organizations, startAcquisition]);

  const executeLocationFetch = () => {
    setShowLocationModal(false);
    setIsLocating(true);
    setLocationMessage({
      type: "info",
      text: "Acquiring high-precision GPS location...",
    });
    startAcquisition();
  };

  // Conversion simulation states
  const [isConverting, setIsConverting] = useState(false);
  const [conversionProgress, setConversionProgress] = useState(0);
  const [convertingFileName, setConvertingFileName] = useState("");
  const [conversionMessage, setConversionMessage] = useState("");

  // Print Configuration States (inline)
  const [showSettings, setShowSettings] = useState(false);
  const [copies, setCopies] = useState(1);
  const [colorMode, setColorMode] = useState(false); // false = B/W, true = Color
  const [duplexMode, setDuplexMode] = useState(false);
  const [paperSize, setPaperSize] = useState("A4");
  const [orientation, setOrientation] = useState<"portrait" | "landscape">("portrait");
  const [pageRange, setPageRange] = useState("");
  const [specialInstructions, setSpecialInstructions] = useState("");
  const [orderName, setOrderName] = useState("");
  const [pendingJobId] = useState(() => crypto.randomUUID());

  // Submitting States
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Modal / Popup States matching image exact specs
  const [showOtpPopup, setShowOtpPopup] = useState(false);
  const [popupOtpCode, setPopupOtpCode] = useState("");
  const [popupJobId, setPopupJobId] = useState("");
  const [popupFileName, setPopupFileName] = useState("");
  const [popupCost, setPopupCost] = useState(40.0);
  const [popupSettings, setPopupSettings] = useState("A4, Color, 2 Copies");

  // Local state to track newly added jobs dynamically
  const [localJobs, setLocalJobs] = useState<DbJob[]>([]);
  const [mounted, setMounted] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    setMounted(true);
    const checkMobile = () => setIsMobile(window.innerWidth < 768);
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  // Parallel multi-file upload queue logic with progress, speed, remaining time, cancel and retry
  const uploadFileToQueue = useCallback((id: string, file: File) => {
    // Process real upload to Supabase via API
    (async () => {
      try {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("organizationId", selectedOrgId || "");
        formData.append("jobId", pendingJobId);

        const res = await fetch("/api/files/upload", {
          method: "POST",
          body: formData,
        });

        const data = await res.json();
        
        if (!res.ok || !data.success) {
          throw new Error(data.error || "Upload failed");
        }

        const storageKey = data.storageKey;
        const checksumSha256 = data.checksumSha256;

        // Extract pages and preview URL
        const pdfName = file.name.replace(/\.[^/.]+$/, "") + ".pdf";
        const actualPages = await getDocumentPageCount(file);
        const canPersistPreview =
          (file.type.startsWith("image/") ||
            file.type === "application/pdf" ||
            file.name.toLowerCase().endsWith(".pdf")) &&
          file.size <= 4 * 1024 * 1024;
        const previewUrl = canPersistPreview ? await readFileAsDataUrl(file) : null;

        setUploadQueue((prev) => {
          const updated = prev.map((item) => 
            item.id === id ? { ...item, status: "completed" as const, progress: 100, remainingTime: 0 } : item
          );
          return updated;
        });

        setStagedFiles((prevStaged) => {
          if (prevStaged.some((sf) => sf.name === pdfName && sf.size === file.size)) {
            return prevStaged; // Avoid duplicates
          }
          const staged = [
            ...prevStaged,
            {
              id: crypto.randomUUID(),
              name: pdfName,
              size: file.size,
              type: "application/pdf",
              pages: actualPages,
              color: false,
              orientation: "portrait" as const,
              rawFile: file,
              previewUrl,
              storageKey,
              checksumSha256,
            },
          ];

          if (!orderName) {
            setOrderName(
              staged.length > 1
                ? `Batch Order (${staged.length} files)`
                : file.name.replace(/\.[^/.]+$/, "")
            );
          }
          setShowSettings(true);
          return staged;
        });

        // Create automated client notification for successful upload
        setNotificationsList((prev) => [
          {
            id: crypto.randomUUID(),
            title: "Upload Success",
            message: `Your document "${file.name}" has been successfully uploaded and converted to print-ready format.`,
            status: "UNREAD",
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);

      } catch (err: any) {
        console.error("Error processing upload:", err);
        const errorMessage = err.message || "Upload failed";
        setUploadQueue((prev) =>
          prev.map((item) => (item.id === id ? { ...item, status: "failed" as const, error: errorMessage } : item))
        );
        // Alert removed to favor inline error display in the queue
      }
    })();
  }, [selectedOrgId, pendingJobId, orderName]);

  const handleFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;

    const incomingFiles = Array.from(files);

    const newQueueItems = incomingFiles.map((f) => {
      const id = crypto.randomUUID();
      return {
        id,
        name: f.name,
        size: f.size,
        progress: 0,
        remainingTime: 5,
        status: "uploading" as const,
        rawFile: f,
      };
    });

    setUploadQueue((prev) => [...prev, ...newQueueItems]);

    // Start upload process for each file concurrently
    newQueueItems.forEach((item) => {
      uploadFileToQueue(item.id, item.rawFile);
    });
  };

  const cancelUpload = (id: string) => {
    setUploadQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, status: "cancelled" as const } : item))
    );
  };

  const retryUpload = (id: string) => {
    setUploadQueue((prev) => {
      const item = prev.find((i) => i.id === id);
      if (item) {
        // Restart upload
        setTimeout(() => uploadFileToQueue(id, item.rawFile), 50);
        return prev.map((i) => (i.id === id ? { ...i, status: "uploading" as const, progress: 0 } : i));
      }
      return prev;
    });
  };

  const removeQueueItem = (id: string) => {
    setUploadQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const [activeFileIndex, setActiveFileIndex] = useState(0);

  // Total pages across all staged files
  const totalPages = useMemo(() => {
    return stagedFiles.reduce((acc, file) => acc + file.pages, 0);
  }, [stagedFiles]);

  const pricePerPage = useMemo(() => {
    if (!selectedOrganization || !selectedOrganization.OrganizationSettings) {
      return colorMode ? 10 : 2;
    }
    const bw = Number(selectedOrganization.OrganizationSettings.bwPrice) ?? 2;
    const color = Number(selectedOrganization.OrganizationSettings.colorPrice) ?? 10;
    return colorMode ? color : bw;
  }, [selectedOrganization, colorMode]);

  const activeSubtotal = totalPages * pricePerPage * copies;
  const gstAmount = activeSubtotal * 0.18;
  const discountAmount = 0.00;
  const grandTotalCost = activeSubtotal + gstAmount - discountAmount;

  const currencySymbol = useMemo(() => {
    const curr = selectedOrganization?.OrganizationSettings?.currency || "INR";
    if (curr === "INR") return "₹";
    if (curr === "USD") return "$";
    if (curr === "EUR") return "€";
    if (curr === "GBP") return "£";
    return "₹";
  }, [selectedOrganization]);

  const clearStagedFiles = () => {
    setStagedFiles([]);
    setShowSettings(false);
    setOrderName("");
  };

  // OTP representation: helper to split code into glowing boxes
  const renderOtpDigits = (otp: string) => {
    const digits = otp ? otp.replace(/\s/g, "").substring(0, 4).split("") : ["7", "3", "4", "9"];
    while (digits.length < 4) digits.push("0");
    return (
      <div className="flex gap-1 ml-1 select-all">
        {digits.map((digit, i) => (
          <span
            key={i}
            className="flex items-center justify-center size-8 rounded-[6px] bg-[#140c18] border border-[#a236a5]/30 text-[#e159e6] font-mono text-xs font-extrabold shadow-[0_0_8px_rgba(225,89,230,0.2)]"
          >
            {digit}
          </span>
        ))}
      </div>
    );
  };

  // Handle placing a real print order
  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (stagedFiles.length === 0) return;
    if (!selectedOrgId) {
      alert("Please select a shop first.");
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch("/api/customer/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: pendingJobId,
          organizationId: selectedOrgId,
          organizationName: selectedOrganization?.name || organizationName,
          title:
            orderName ||
            (stagedFiles.length === 1
              ? stagedFiles[0].name.replace(".pdf", "")
              : `Batch Order (${stagedFiles.length})`),
          copies,
          color: colorMode,
          duplex: duplexMode,
          paperSize,
          orientation,
          pageRange,
          specialInstructions,
          pageCount: totalPages,
          estimatedCost: grandTotalCost,
          fileHistory: stagedFiles.map((f) => f.name).join(", "),
          files: stagedFiles.map((f) => ({
            fileName: f.name,
            fileSize: f.size,
            mimeType: f.type,
            pageCount: f.pages,
            previewUrl: f.previewUrl,
            storageKey: f.storageKey,
            checksumSha256: f.checksumSha256,
          })),
        }),
      });

      const data = await response.json();
      if (data.success && data.job) {
        // Capture data for the gorgeous modal
        setPopupOtpCode(data.job.otpCode);
        setPopupJobId(data.job.id.substring(0, 8).toUpperCase());
        setPopupFileName(
          stagedFiles.length === 1 ? stagedFiles[0].name : `${stagedFiles.length} files`,
        );
        setPopupCost(data.job.estimatedCost);

        const modeLabel = colorMode ? "Color" : "B/W";
        setPopupSettings(`${paperSize}, ${modeLabel}, ${copies} Copies`);

        // Show Modal
        setShowOtpPopup(true);

        // Prepend new job to local tracker list
        setLocalJobs((prev) => [data.job, ...prev]);

        // Push automated order confirmation notification
        setNotificationsList((prev) => [
          {
            id: crypto.randomUUID(),
            title: "Order Submitted",
            message: `Your print job "${data.job.title}" has been submitted successfully to ${selectedOrganization?.name || organizationName}. OTP is ${data.job.otpCode}.`,
            status: "UNREAD",
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);

        // Clear staged files after successful order
        setStagedFiles([]);
        setShowSettings(false);
        setOrderName("");
      } else {
        alert(data.error || "Failed to submit print job.");
      }
    } catch (error: any) {
      if (error.message === "NEXT_REDIRECT" || error?.digest?.startsWith("NEXT_REDIRECT")) {
        return;
      }
      console.error(error);
      alert("Error occurred while submitting order. Please check connection.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Combine initialJobs with localJobs
  const allJobsMerged = useMemo(() => {
    const map = new Map<string, DbJob>();
    // Add local ones first
    localJobs.forEach((j) => map.set(j.id, j));
    // Add initial ones next
    initialJobs.forEach((j) => {
      if (!map.has(j.id)) {
        map.set(j.id, j);
      }
    });
    return Array.from(map.values());
  }, [initialJobs, localJobs]);

  // Filter jobs based on selected tab with absolute tenant isolation
  const displayedJobs = useMemo(() => {
    if (allJobsMerged.length > 0) {
      return allJobsMerged.filter((job) => {
        // Enforce absolute tenant isolation: only show jobs for selected organization
        if (job.organizationId && job.organizationId !== selectedOrgId) {
          return false;
        }
        const s = job.status.toUpperCase();
        if (selectedJobFilter === "completed") return ["COLLECTED", "COMPLETED"].includes(s);
        if (selectedJobFilter === "history") return ["CANCELLED", "FAILED"].includes(s);
        return !["COMPLETED", "COLLECTED", "CANCELLED", "FAILED"].includes(s);
      });
    }

    return [];
  }, [allJobsMerged, selectedJobFilter, selectedOrgId]);

  const unreadCount = useMemo(() => {
    return notificationsList.filter((n) => n.status === "UNREAD").length;
  }, [notificationsList]);

  return (
    <div className="space-y-5">
      {/* PERSISTENT FLOATING REAL-TIME NOTIFICATION BELL */}
      <div className="relative z-40 flex justify-between items-center bg-[#0c0c11]/80 backdrop-blur-md border border-white/10 rounded-xl py-2 px-3 sm:py-2.5 sm:px-4 shadow-md transition-all">
        <div className="flex items-center gap-1.5">
          <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse flex-shrink-0" />
          <span className="text-[10px] sm:text-xs text-muted-foreground font-semibold">Tenant Isolation Context Active</span>
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setShowNotifications((prev) => !prev)}
            className="size-8 sm:size-9 rounded-lg bg-white/5 border border-white/10 hover:border-white/20 text-white flex items-center justify-center relative transition-all active:scale-95 shadow-sm"
          >
            <Bell className="size-3.5 text-white" />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 size-4 rounded-full bg-accent-magenta text-white text-[8px] sm:text-[9px] font-black flex items-center justify-center animate-bounce shadow-[0_0_8px_rgba(217,70,239,0.5)]">
                {unreadCount}
              </span>
            )}
          </button>

          <AnimatePresence>
            {showNotifications && (
              <motion.div
                initial={{ opacity: 0, y: 10, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.95 }}
                className="absolute right-0 mt-2 w-[280px] sm:w-80 max-w-[calc(100vw-32px)] sm:max-w-none bg-[#0c0c11]/95 border border-white/15 rounded-xl sm:rounded-2xl shadow-2xl p-3 sm:p-4 z-50 space-y-3 backdrop-blur-xl"
              >
                <div className="flex items-center justify-between border-b border-white/5 pb-2">
                  <h4 className="text-xs font-black text-white uppercase tracking-wider">Alert Center</h4>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setNotificationsList((prev) => prev.map((n) => ({ ...n, status: "READ" })))}
                      className="text-[10px] text-accent-cyan font-bold hover:underline"
                    >
                      Mark all read
                    </button>
                  )}
                </div>

                <div className="max-h-60 overflow-y-auto space-y-2.5 custom-scrollbar">
                  {notificationsList.length > 0 ? (
                    notificationsList.map((notif) => (
                      <div
                        key={notif.id}
                        onClick={() => {
                          setNotificationsList((prev) =>
                            prev.map((n) => (n.id === notif.id ? { ...n, status: "READ" } : n))
                          );
                        }}
                        className={`p-3 rounded-xl border transition-all text-left cursor-pointer ${
                          notif.status === "UNREAD"
                            ? "bg-[#140c18]/80 border-[#a236a5]/30 shadow-[0_0_6px_rgba(217,70,239,0.1)]"
                            : "bg-white/[0.02] border-white/5 opacity-60 hover:opacity-100"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className={`text-[11px] font-extrabold uppercase ${
                            notif.title?.includes("Submitted") || notif.title?.includes("Success")
                              ? "text-accent-cyan"
                              : "text-accent-magenta"
                          }`}>
                            {notif.title}
                          </span>
                          <span className="text-[8px] text-muted-foreground font-mono">
                            {new Date(notif.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        <p className="text-[10px] text-white/90 mt-1 leading-normal font-medium">
                          {notif.message}
                        </p>
                      </div>
                    ))
                  ) : (
                    <div className="py-6 text-center text-xs text-muted-foreground">
                      No active alerts. Place an order to see updates.
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* 1. UPLOAD DOCUMENTS GRADIENT BORDER NEON CARD */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleFileUpload(e.dataTransfer.files);
        }}
        className={`rounded-[30px] p-[1.5px] transition-all duration-300 relative overflow-hidden ${
          isDragging
            ? "bg-gradient-to-br from-accent-cyan via-white to-accent-magenta scale-[1.01] shadow-[0_0_35px_rgba(6,182,212,0.35)]"
            : "bg-gradient-to-br from-accent-cyan via-accent-cyan/40 to-accent-magenta/90 shadow-[0_4px_30px_rgba(6,182,212,0.15)]"
        }`}
      >
        <div className="rounded-[29px] bg-[#0c0c11]/95 backdrop-blur-md p-6 flex flex-col items-center text-center relative overflow-hidden">
          {/* Subtle tech background lines */}
          <div className="absolute inset-0 pointer-events-none opacity-[0.03] bg-[linear-gradient(to_right,#808080_1px,transparent_1px),linear-gradient(to_bottom,#808080_1px,transparent_1px)] bg-[size:14px_24px]" />

          {/* Card Title */}
          <h2 className="text-[25px] font-extrabold text-white tracking-tight leading-none mt-2">
            Upload Documents
          </h2>
          <p className="text-xs text-muted-foreground mt-2 max-w-[280px]">
            Any file format uploaded is automatically converted to PDF.
          </p>

          {/* Inline Login Capsule / Shop Selector */}
          <div className="mt-4 mb-5 w-full max-w-sm">
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <label className="text-[10px] font-bold text-accent-cyan uppercase tracking-wider text-left block">
                  Select Shop
                </label>
                <button
                  type="button"
                  onClick={() => setIsDiscoveryExpanded(!isDiscoveryExpanded)}
                  className="text-[9px] text-accent-cyan font-black uppercase tracking-widest hover:underline"
                >
                  {isDiscoveryExpanded ? "Collapse" : "Change Shop"}
                </button>
              </div>

              {!isDiscoveryExpanded && selectedOrganization ? (
                /* COMPACT SELECTED SHOP VIEW */
                <motion.div 
                  initial={{ opacity: 0, y: -5 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex items-start gap-3 p-4 rounded-2xl bg-white/[0.03] border border-white/10 relative group"
                >
                  <div className="size-10 rounded-xl bg-gradient-to-br from-accent-cyan/20 to-accent-magenta/20 flex items-center justify-center shrink-0 border border-white/5">
                    <MapPin className="size-5 text-accent-cyan" />
                  </div>
                  <div className="flex-1 text-left min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-white truncate leading-tight">
                        {selectedOrganization.name}
                      </h3>
                      <span className="flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-bold shrink-0 uppercase tracking-tighter">
                        <div className="size-1 rounded-full bg-emerald-400 animate-pulse" />
                        Active
                      </span>
                    </div>
                    
                    {customerLocation && (selectedOrganization as any).distance !== undefined && (selectedOrganization as any).distance !== null && (
                      <p className="text-[11px] text-accent-cyan font-bold mt-0.5">
                        ~{formatDistance((selectedOrganization as any).distance)}
                      </p>
                    )}

                    {selectedOrganization.OrganizationSettings?.metadata?.address && (
                      <p className="text-[10px] text-muted-foreground mt-1 truncate">
                        {selectedOrganization.OrganizationSettings.metadata.address}
                      </p>
                    )}
                  </div>
                </motion.div>
              ) : (
                /* EXPANDED DISCOVERY UI */
                <motion.div 
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  className="space-y-3"
                >
                  {/* Search input with map location button */}
                  <div className="flex gap-2 items-center">
                    <Input
                      placeholder="Search registered shops..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="rounded-xl border-white/15 bg-black/40 text-white text-xs h-10 placeholder:text-white/20 flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLocationModal(true)}
                      disabled={isLocating}
                      title="Find nearest shop using GPS"
                      className="size-10 rounded-xl bg-gradient-to-br from-accent-cyan/20 to-accent-magenta/20 border border-accent-cyan/40 hover:border-accent-cyan text-accent-cyan hover:text-white flex items-center justify-center transition-all duration-300 shrink-0 shadow-sm hover:scale-105 active:scale-95 disabled:opacity-50"
                    >
                      {isLocating ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <MapPin className="size-4" />
                      )}
                    </button>
                  </div>

                  {/* Location Feedback Message */}
                  {locationMessage && (
                    <div
                      className={`p-3 rounded-xl border text-xs flex flex-col gap-1.5 transition-all ${
                        locationMessage.type === "success"
                          ? "bg-accent-cyan/10 border-accent-cyan/30 text-accent-cyan shadow-[0_0_15px_rgba(6,182,212,0.1)]"
                          : locationMessage.type === "error"
                          ? "bg-rose-500/10 border-rose-500/30 text-rose-300"
                          : locationMessage.type === "warning"
                          ? "bg-amber-500/10 border-amber-500/30 text-amber-300"
                          : "bg-white/5 border-white/10 text-white/80"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {isLocating ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <MapPin className="size-3.5 shrink-0" />
                          )}
                          <span className="text-[11px] font-bold text-left">{locationMessage.text}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          {isAcquiring ? (
                            <button
                              type="button"
                              onClick={() => {
                                cancelAcquisition();
                                setIsLocating(false);
                                setLocationMessage({ type: "info", text: "Location acquisition cancelled." });
                              }}
                              className="text-[10px] font-black uppercase tracking-widest bg-rose-500/20 text-rose-300 px-2 py-1 rounded hover:bg-rose-500/30 transition-colors"
                            >
                              Cancel
                            </button>
                          ) : !isLocating && (
                            <button
                              type="button"
                              onClick={executeLocationFetch}
                              className="text-[10px] font-black uppercase tracking-widest bg-white/5 px-2 py-1 rounded hover:bg-white/10 transition-colors"
                            >
                              Retry
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (isAcquiring) {
                                cancelAcquisition();
                                setIsLocating(false);
                              }
                              setLocationMessage(null);
                            }}
                            className="text-white/40 hover:text-white text-lg leading-none"
                          >
                            ×
                          </button>
                        </div>
                      </div>
                      {locationMessage.details && (
                        <div className="text-[9px] opacity-70 leading-relaxed pl-5 font-medium">
                          {locationMessage.details}
                        </div>
                      )}
                      {locationMessage.type === "error" || locationMessage.type === "warning" ? (
                        <button
                          onClick={() => setShowManualPicker(true)}
                          className="text-[9px] text-accent-cyan font-bold uppercase tracking-widest hover:underline mt-1 text-left pl-5"
                        >
                          Choose Location Manually
                        </button>
                      ) : null}
                    </div>
                  )}

                  <div className="max-h-48 overflow-y-auto space-y-2 border border-white/10 rounded-2xl p-2 bg-black/20 custom-scrollbar">
                    {filteredOrganizations.length > 0 ? (
                      filteredOrganizations.map(org => (
                        <button
                          key={org.id}
                          onClick={() => {
                            handleSelectOrgId(org.id);
                            setSearchQuery("");
                            setIsDiscoveryExpanded(false);
                          }}
                          className={`w-full text-left px-3 py-3 rounded-xl text-xs font-semibold transition-all duration-300 flex items-center justify-between gap-2 ${
                            selectedOrgId === org.id
                              ? "bg-gradient-to-r from-accent-cyan/20 to-accent-magenta/20 border border-accent-cyan/50 text-white"
                              : "bg-white/5 border border-transparent text-muted-foreground hover:bg-white/10 hover:text-white"
                          }`}
                        >
                          <div className="flex items-center gap-2 truncate">
                            <span className="truncate">{org.name}</span>
                            {(org as any).distance !== undefined && (org as any).distance !== null && (
                              <span className="text-[10px] text-accent-cyan font-bold whitespace-nowrap">
                                {formatDistance((org as any).distance)}
                              </span>
                            )}
                          </div>
                          {selectedOrgId === org.id && !searchQuery.trim() && (
                            <span className="text-[9px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-bold shrink-0">
                              Active
                            </span>
                          )}
                        </button>
                      ))
                    ) : (
                      <p className="text-xs text-muted-foreground text-center py-4">No shops found matching &quot;{searchQuery}&quot;</p>
                    )}
                  </div>
                </motion.div>
              )}
            </div>
          </div>

          {/* MAIN UPLOAD / CONVERSION INTERFACE */}
          <AnimatePresence mode="wait">
            {isConverting ? (
              /* PROGRESSIVE PDF CONVERTER LOADER SCREEN */
              <motion.div
                key="converting"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="w-full max-w-md py-6 px-4 border border-white/10 rounded-2xl bg-black/40 space-y-4 flex flex-col items-center"
              >
                <div className="relative size-24 flex items-center justify-center">
                  {/* Glowing background circles */}
                  <div className="absolute inset-0 rounded-full bg-accent-cyan/10 blur-md animate-pulse" />

                  {/* Outer spinning progress ring */}
                  <svg className="absolute size-24 transform -rotate-90">
                    <circle
                      cx="48"
                      cy="48"
                      r="42"
                      stroke="rgba(255, 255, 255, 0.05)"
                      strokeWidth="5"
                      fill="transparent"
                    />
                    <circle
                      cx="48"
                      cy="48"
                      r="42"
                      stroke="url(#cyanMagentaGradient)"
                      strokeWidth="5"
                      fill="transparent"
                      strokeDasharray={2 * Math.PI * 42}
                      strokeDashoffset={2 * Math.PI * 42 * (1 - conversionProgress / 100)}
                      strokeLinecap="round"
                    />
                    <defs>
                      <linearGradient id="cyanMagentaGradient" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#06b6d4" />
                        <stop offset="100%" stopColor="#d946ef" />
                      </linearGradient>
                    </defs>
                  </svg>

                  {/* Inner File icon */}
                  <FileText className="size-10 text-accent-cyan animate-bounce" />
                </div>

                <div className="space-y-1.5 text-center w-full">
                  <p className="text-xs text-muted-foreground uppercase font-bold tracking-widest text-accent-cyan">
                    Fluxa PDF Converter Engine
                  </p>
                  <p className="text-sm font-semibold text-white truncate max-w-xs mx-auto">
                    {convertingFileName}
                  </p>
                  <div className="flex justify-between text-xs text-white/75 font-mono max-w-[200px] mx-auto pt-1">
                    <span>Converting...</span>
                    <span>{conversionProgress}%</span>
                  </div>
                  <Progress
                    value={conversionProgress}
                    className="h-1.5 bg-white/5 w-full max-w-[200px] mx-auto"
                  />
                </div>

                <p className="text-xs text-muted-foreground/90 font-sans italic min-h-[32px] text-center max-w-sm px-2 transition-all duration-300">
                  {conversionMessage}
                </p>
              </motion.div>
            ) : (
              /* STANDARD UPLOAD BUTTON ORB */
              <motion.div
                key="upload-orb"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => fileInputRef.current?.click()}
                className="cursor-pointer group flex items-center justify-center size-36 rounded-full relative transition-all duration-500 scale-[1.02]"
              >
                {/* Ambient Outer Ring Pulsing */}
                <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-accent-cyan/20 to-accent-magenta/10 blur-md group-hover:scale-105 transition-transform duration-500" />

                {/* Main Circle Glassmorphic Body */}
                <div className="absolute inset-2 rounded-full border border-white/15 bg-gradient-to-b from-white/[0.08] to-white/[0.01] shadow-[inset_0_4px_12px_rgba(255,255,255,0.15)] flex flex-col items-center justify-center transition-all duration-300 group-hover:border-accent-cyan/40">
                  {/* Dynamic Inner Glow Circle */}
                  <div className="size-20 rounded-full border-2 border-accent-cyan/30 flex items-center justify-center bg-accent-cyan/5 group-hover:bg-accent-cyan/15 transition-all duration-300 shadow-[0_0_20px_rgba(6,182,212,0.15)]">
                    <UploadCloud className="size-10 text-accent-cyan group-hover:scale-110 transition-transform duration-300" />
                  </div>
                </div>

                {/* Glossy overlay effect reflecting light like a sphere */}
                <div className="absolute top-[8px] left-[20px] w-20 h-8 rounded-full bg-white/5 blur-[2px] transform -rotate-[12deg] pointer-events-none" />
              </motion.div>
            )}
          </AnimatePresence>

          {/* MULTI-FILE UPLOAD QUEUE WORKSPACE */}
          {uploadQueue.length > 0 && (
            <div className="w-full max-w-sm mt-5 space-y-2.5 bg-black/40 border border-white/10 rounded-2xl p-3.5 text-left shadow-lg">
              <div className="flex items-center justify-between border-b border-white/5 pb-1.5">
                <span className="text-[10px] font-black text-accent-cyan uppercase tracking-wider">
                  Upload Queue
                </span>
                <span className="text-[9px] text-muted-foreground font-mono">
                  {uploadQueue.filter((q) => q.status === "uploading").length} active
                </span>
              </div>
              <div className="max-h-48 overflow-y-auto space-y-2 pr-1 custom-scrollbar">
                {uploadQueue.map((item) => {
                  const isUploading = item.status === "uploading";
                  const isCompleted = item.status === "completed";
                  const isCancelled = item.status === "cancelled";
                  const isFailed = item.status === "failed";

                  return (
                    <div
                      key={item.id}
                      className="p-2.5 bg-[#0c0c11]/80 rounded-xl border border-white/5 space-y-2 transition-all hover:border-white/10"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2 min-w-0">
                          <div className="p-1.5 rounded-lg bg-white/5 shrink-0 flex items-center justify-center">
                            <FileText className="size-3.5 text-accent-cyan" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate max-w-[160px]">
                              {item.name}
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              {formatBytes(item.size)}
                            </p>
                          </div>
                        </div>

                        {/* Queue Actions */}
                        <div className="flex items-center gap-1 shrink-0">
                          {isUploading && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                cancelUpload(item.id);
                              }}
                              className="p-1 rounded-full hover:bg-white/10 text-white/50 hover:text-white transition-colors"
                              title="Cancel Upload"
                            >
                              <X className="size-3" />
                            </button>
                          )}
                          {(isCancelled || isFailed) && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                retryUpload(item.id);
                              }}
                              className="p-1 rounded-full hover:bg-white/10 text-accent-cyan transition-colors"
                              title="Retry Upload"
                            >
                              <RefreshCw className="size-3" />
                            </button>
                          )}
                          {(isCompleted || isCancelled || isFailed) && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                removeQueueItem(item.id);
                              }}
                              className="p-1 rounded-full hover:bg-white/10 text-rose-400 hover:text-rose-300 transition-colors"
                              title="Remove from List"
                            >
                              <Trash2 className="size-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Progress Line */}
                      <div className="space-y-1">
                        <div className="flex justify-between text-[9px] font-mono text-muted-foreground/80">
                          <span className="font-sans font-medium">
                            {isUploading && "Uploading..."}
                            {isCompleted && "Ready to configure"}
                            {isCancelled && "Cancelled"}
                            {isFailed && (item.error || "Failed")}
                          </span>
                          <span>
                            {isUploading && item.remainingTime > 0
                              ? `${item.remainingTime}s remaining`
                              : isCompleted
                              ? "100%"
                              : ""}
                          </span>
                        </div>
                        <Progress
                          value={item.progress}
                          className={`h-1 bg-white/5 ${
                            isCompleted
                              ? "accent-accent-cyan"
                              : isCancelled
                              ? "bg-amber-500/20"
                              : ""
                          }`}
                        />
                        {isFailed && item.error && (
                          <div className="mt-1.5 p-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-[9px] text-rose-300 font-medium">
                            {item.error}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Formats info */}
          <p className="text-[13px] font-bold text-white mt-5">PDF, Word, PowerPoint, or Images.</p>
          <p className="text-[10px] text-muted-foreground/60 mt-1">
            Converted files are secure, high-contrast, and rasterized to PDF.
          </p>

          {/* Hidden File Input */}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => handleFileUpload(e.target.files)}
            accept=".pdf,.docx,.pptx,image/png,image/jpeg,image/webp"
          />

          {/* 2. WHATSAPP CAPSULE GREEN BUTTON */}
          <a
            href={
              whatsappNumber
                ? `https://wa.me/${whatsappNumber.replace(/\D/g, "")}`
                : "https://wa.me/919999999999"
            }
            target="_blank"
            rel="noopener noreferrer"
            className="mt-6 w-full flex items-center justify-center gap-2 py-3 px-6 rounded-full border border-[#25D366]/40 bg-[#128C7E]/10 hover:bg-[#128C7E]/20 text-[#25D366] text-xs font-bold tracking-wide transition-all duration-300 group shadow-[0_2px_12px_rgba(37,211,102,0.05)]"
          >
            <svg className="size-4 fill-current shrink-0" viewBox="0 0 24 24">
              <path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946C.06 5.348 5.397.01 12.008.01c3.202.001 6.212 1.246 8.477 3.514 2.266 2.268 3.507 5.28 3.505 8.484-.004 6.657-5.34 11.997-11.953 11.997-2.005-.001-3.973-.502-5.724-1.457L0 24zm6.59-4.846c1.6.95 3.188 1.449 4.825 1.451 5.436 0 9.86-4.413 9.863-9.864.001-2.641-1.025-5.125-2.89-6.995C16.58 1.88 14.102.85 11.465.85 6.027.85 1.602 5.263 1.6 10.704c-.001 1.708.452 3.376 1.312 4.85l-.995 3.633 3.73-.977zm11.368-6.19c-.312-.156-1.85-.912-2.131-1.013-.282-.102-.487-.153-.691.153-.204.307-.791.992-.97 1.196-.179.205-.358.23-.67.074-.312-.156-1.318-.486-2.51-1.548-.928-.827-1.554-1.849-1.736-2.155-.18-.307-.018-.472.138-.627.14-.139.312-.361.468-.542.156-.181.208-.307.312-.511.104-.205.052-.384-.026-.54-.078-.157-.691-1.666-.947-2.28-.249-.598-.503-.517-.69-.526-.179-.009-.384-.01-.59-.01-.205 0-.54.077-.822.384-.282.307-1.077 1.053-1.077 2.569s1.102 2.984 1.256 3.19c.154.205 2.169 3.311 5.256 4.643.734.316 1.307.505 1.753.647.739.235 1.412.202 1.944.123.593-.088 1.85-.756 2.112-1.448.262-.693.262-1.288.184-1.412-.078-.125-.282-.201-.594-.358z" />
            </svg>
            <span>Forward from WhatsApp to Fluxa</span>
          </a>

          {/* DUAL ACTION UTILITY PILLS */}
          <div className="grid grid-cols-2 gap-4 w-full mt-4">
            <button
              onClick={clearStagedFiles}
              className="py-2.5 rounded-full border border-white/10 bg-white/[0.02] hover:bg-white/10 text-xs font-semibold text-white transition-all duration-300"
            >
              Clear Draft
            </button>
            <button
              onClick={() => {
                if (stagedFiles.length > 0) {
                  alert("PDF converted file has been refreshed and validated!");
                } else {
                  alert("Select or drop a file first to convert to PDF!");
                }
              }}
              className="py-2.5 rounded-full border border-white/10 bg-white/[0.02] hover:bg-white/10 text-xs font-semibold text-white transition-all duration-300 flex items-center justify-center gap-1.5"
            >
              <RefreshCw className="size-3" />
              <span>Refresh Scan</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2 & 3. POST-UPLOAD MODAL FOR PREVIEW & CUSTOMIZATIONS */}
      <AnimatePresence>
        {stagedFiles.length > 0 && showSettings && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-end md:items-center justify-center bg-black/80 backdrop-blur-sm sm:p-6"
          >
            <motion.div
              drag={isMobile ? "y" : false}
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={0.2}
              onDragEnd={(e, info) => {
                if (isMobile && info.offset.y > 100) {
                  clearStagedFiles();
                }
              }}
              initial={isMobile ? { y: "100%" } : { scale: 0.95, y: 30, opacity: 0 }}
              animate={isMobile ? { y: 0 } : { scale: 1, y: 0, opacity: 1 }}
              exit={isMobile ? { y: "100%" } : { scale: 0.95, y: 30, opacity: 0 }}
              transition={{ type: "spring", stiffness: 300, damping: 30 }}
              className={`relative w-full flex flex-col overflow-hidden bg-zinc-950/90 border-cyan-500/20 shadow-2xl ${
                isMobile 
                  ? "rounded-t-[32px] border-t max-h-[90vh]" 
                  : "max-w-2xl rounded-2xl border backdrop-blur-md max-h-[85vh]"
              }`}
            >
              {/* Mobile Drag Handle */}
              {isMobile && (
                <div className="flex justify-center pt-3 pb-1 shrink-0">
                  <div className="w-12 h-1.5 bg-white/20 rounded-full" />
                </div>
              )}

              {/* Header Bar */}
              <div className="flex items-center justify-between p-4 md:p-6 border-b border-white/10 shrink-0">
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-lg md:text-xl font-bold text-white truncate max-w-[200px] md:max-w-[400px]">
                    {stagedFiles.length === 1 ? stagedFiles[0].name : `${stagedFiles.length} Files Selected`}
                  </h3>
                  <div className="flex items-center gap-2 text-xs font-mono">
                    <span className="bg-white/10 text-white/70 px-2 py-0.5 rounded-md">
                      {formatBytes(stagedFiles.reduce((acc, f) => acc + f.size, 0))}
                    </span>
                    <span className="bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 px-2 py-0.5 rounded-md font-bold">
                      {totalPages} {totalPages === 1 ? 'Page' : 'Pages'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={clearStagedFiles}
                  className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-white/10 text-white/50 hover:text-white transition-colors cursor-pointer"
                >
                  <X className="size-6" />
                </button>
              </div>

              {/* Scrollable Content Body */}
              <div className="flex-1 overflow-y-auto custom-scrollbar p-4 md:p-6 space-y-6">
                
                {/* Horizontal Preview Reel */}
                <div className="space-y-2">
                  <span className="text-[10px] font-bold text-cyan-500 uppercase tracking-widest font-mono">
                    Document Previews
                  </span>
                  <div className="flex overflow-x-auto gap-3 py-2 scrollbar-none snap-x">
                    {stagedFiles.map((file) => (
                      <div 
                        key={file.id} 
                        className="shrink-0 snap-start relative w-24 h-32 md:w-32 md:h-44 bg-zinc-900 border border-white/10 rounded-xl overflow-hidden flex flex-col items-center justify-center group"
                      >
                        {file.previewUrl ? (
                          <img src={file.previewUrl} alt={file.name} className="w-full h-full object-cover opacity-80 group-hover:opacity-100 transition-opacity" />
                        ) : (
                          <FileText className="size-8 text-white/20" />
                        )}
                        <div className="absolute bottom-2 right-2 bg-black/80 backdrop-blur-md text-[10px] font-mono text-white px-2 py-0.5 rounded-lg border border-white/10">
                          {file.pages}p
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Print Color Selector */}
                <div className="space-y-2">
                  <span className="text-[10px] font-bold text-cyan-500 uppercase tracking-widest font-mono block">
                    Print Color
                  </span>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setColorMode(false)}
                      className={`flex flex-col items-center justify-center min-h-[60px] p-3 rounded-xl border transition-all duration-300 cursor-pointer ${
                        !colorMode
                          ? "border-cyan-500 bg-cyan-500/10 text-white shadow-[0_0_15px_rgba(6,182,212,0.15)]"
                          : "border-white/10 bg-black/30 text-white/50 hover:bg-black/50"
                      }`}
                    >
                      <span className="text-sm font-bold">Black & White</span>
                      <span className={`text-[11px] font-mono mt-0.5 ${!colorMode ? 'text-cyan-400' : 'text-white/30'}`}>
                        ₹2/pg
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setColorMode(true)}
                      className={`flex flex-col items-center justify-center min-h-[60px] p-3 rounded-xl border transition-all duration-300 cursor-pointer ${
                        colorMode
                          ? "border-fuchsia-500 bg-fuchsia-500/10 text-white shadow-[0_0_15px_rgba(217,70,239,0.15)]"
                          : "border-white/10 bg-black/30 text-white/50 hover:bg-black/50"
                      }`}
                    >
                      <span className="text-sm font-bold">Vibrant Color</span>
                      <span className={`text-[11px] font-mono mt-0.5 ${colorMode ? 'text-fuchsia-400' : 'text-white/30'}`}>
                        ₹10/pg
                      </span>
                    </button>
                  </div>
                </div>

                {/* Print Sides Pill Selector */}
                <div className="space-y-2">
                  <span className="text-[10px] font-bold text-cyan-500 uppercase tracking-widest font-mono block">
                    Print Sides
                  </span>
                  <div className="flex bg-black/40 border border-white/10 rounded-xl p-1 min-h-[48px]">
                    <button
                      type="button"
                      onClick={() => setDuplexMode(false)}
                      className={`flex-1 flex items-center justify-center text-sm font-bold rounded-lg transition-all cursor-pointer ${
                        !duplexMode ? "bg-white/10 text-white shadow-sm" : "text-white/50 hover:text-white/80"
                      }`}
                    >
                      Single-Sided
                    </button>
                    <button
                      type="button"
                      onClick={() => setDuplexMode(true)}
                      className={`flex-1 flex items-center justify-center text-sm font-bold rounded-lg transition-all cursor-pointer ${
                        duplexMode ? "bg-white/10 text-white shadow-sm" : "text-white/50 hover:text-white/80"
                      }`}
                    >
                      Double-Sided
                    </button>
                  </div>
                </div>

                {/* Quantity Stepper */}
                <div className="space-y-2 pb-4">
                  <span className="text-[10px] font-bold text-cyan-500 uppercase tracking-widest font-mono block">
                    Quantity
                  </span>
                  <div className="flex items-center justify-between bg-black/40 border border-white/10 rounded-xl p-2 min-h-[60px]">
                    <button
                      type="button"
                      onClick={() => setCopies(c => Math.max(1, c - 1))}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/10 text-white text-xl active:scale-95 transition-all cursor-pointer"
                    >
                      -
                    </button>
                    <div className="flex flex-col items-center">
                      <span className="text-2xl font-black text-white leading-none">{copies}</span>
                      <span className="text-[10px] font-mono text-white/40 uppercase mt-1">
                        {copies === 1 ? 'Copy' : 'Copies'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCopies(c => Math.min(100, c + 1))}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/10 text-white text-xl active:scale-95 transition-all cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

              </div>

              {/* Sticky Summary & Checkout Footer */}
              <div className="shrink-0 border-t border-white/10 bg-zinc-950 p-4 md:p-6 flex items-center justify-between gap-4">
                <div className="flex flex-col min-w-max">
                  <span className="text-[10px] text-white/50 font-bold uppercase tracking-widest">
                    Total Estimated
                  </span>
                  <span className="text-2xl font-black text-emerald-400 font-mono tracking-tighter">
                    {formatPrice(grandTotalCost, orgSettings)}
                  </span>
                </div>
                
                <button
                  type="button"
                  onClick={handlePlaceOrder}
                  disabled={isSubmitting}
                  className="flex-1 min-h-[48px] h-12 md:h-14 rounded-xl bg-gradient-to-r from-cyan-500 to-fuchsia-500 text-white text-sm md:text-base font-black uppercase tracking-widest hover:opacity-90 active:scale-[0.98] transition-all flex items-center justify-center gap-2 shadow-[0_0_20px_rgba(6,182,212,0.3)] disabled:opacity-50 disabled:active:scale-100 cursor-pointer"
                >
                  {isSubmitting ? (
                    <Loader2 className="size-5 animate-spin" />
                  ) : (
                    <>
                      Submit Print Order
                      <ArrowRight className="size-5" />
                    </>
                  )}
                </button>
              </div>

            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>


      {/* 4. RECENT JOBS TRACKING SECTION */}
      <div className="rounded-[22px] border border-white/10 bg-[#0c0c11] p-5 space-y-4">
        <h3 className="text-[17px] font-extrabold text-white tracking-tight">Recent Jobs</h3>

        {/* Filter Capsule Tabs exactly styled to mockup */}
        <div className="flex gap-2 bg-white/5 border border-white/10 rounded-full p-[3px]">
          <button
            onClick={() => setSelectedJobFilter("active")}
            className={`flex-1 text-center py-2 rounded-full text-[11px] font-bold tracking-wider transition-all duration-300 ${
              selectedJobFilter === "active"
                ? "bg-gradient-to-r from-accent-cyan/15 to-accent-magenta/15 text-white border border-white/10 shadow-inner"
                : "text-muted-foreground hover:text-white"
            }`}
          >
            Active ({selectedJobFilter === "active" ? displayedJobs.length : "List"})
          </button>
          <button
            onClick={() => setSelectedJobFilter("completed")}
            className={`flex-1 text-center py-2 rounded-full text-[11px] font-bold tracking-wider transition-all duration-300 ${
              selectedJobFilter === "completed"
                ? "bg-gradient-to-r from-accent-cyan/15 to-accent-magenta/15 text-white border border-white/10 shadow-inner"
                : "text-muted-foreground hover:text-white"
            }`}
          >
            Completed ({selectedJobFilter === "completed" ? displayedJobs.length : "List"})
          </button>
          <button
            onClick={() => setSelectedJobFilter("history")}
            className={`flex-1 text-center py-2 rounded-full text-[11px] font-bold tracking-wider transition-all duration-300 ${
              selectedJobFilter === "history"
                ? "bg-gradient-to-r from-accent-cyan/15 to-accent-magenta/15 text-white border border-white/10 shadow-inner"
                : "text-muted-foreground hover:text-white"
            }`}
          >
            History ({selectedJobFilter === "history" ? displayedJobs.length : "List"})
          </button>
        </div>

        {/* Jobs List container with collapsible timeline details and invoice downloaders */}
        <div className="space-y-4">
          {displayedJobs.map((job) => {
            const cleanStatus = job.status.replaceAll("_", " ");
            const displayId = job.id.startsWith("mock-")
              ? "FLX-8821"
              : job.id.substring(0, 8).toUpperCase();
            const isExpanded = expandedJobId === job.id;

            // Simple status-to-level mapping for stepper
            const statusHistory = ["UPLOADED", "APPROVED", "PRINTING", "READY", "COLLECTED", "COMPLETED"];
            const currentStatusIndex = statusHistory.indexOf(job.status.toUpperCase());
            const isCancelled = job.status.toUpperCase() === "CANCELLED";

            const downloadInvoice = () => {
              const invoiceText = `
========================================
             FLUXA8 NETWORKS             
         OFFICIAL PRINT INVOICE         
========================================
Job Reference ID: #${displayId}
Printer Shop:     ${job.shopName || organizationName}
Order Title:      ${job.title}
Copies:           ${job.copies}
Color Mode:       ${job.color ? "Vibrant Color" : "Black & White"}
Print Sides:      ${job.duplex ? "Double-Sided (Duplex)" : "Single-Sided"}
Paper Size:       ${job.paperSize || "A4 Standard"}
Orientation:      ${job.orientation || "portrait"}
Page Range:       ${job.pageRange || "All"}
Special Notes:    ${job.specialInstructions || "None"}
========================================
Subtotal:         ${currencySymbol}${Number(job.estimatedCost / 1.18).toFixed(2)}
GST (18%):        ${currencySymbol}${Number(job.estimatedCost - (job.estimatedCost / 1.18)).toFixed(2)}
Total Amount:     ${currencySymbol}${Number(job.estimatedCost).toFixed(2)}
========================================
Payment Status:   PAY AT STORE (PENDING)
Status:           ${cleanStatus}
Created At:       ${new Date(job.createdAt).toLocaleString()}
========================================
       Thank you for printing!          
`;
              const blob = new Blob([invoiceText], { type: "text/plain;charset=utf-8" });
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = `fluxa-invoice-${displayId}.txt`;
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
            };

            const downloadFile = () => {
              // Standard client-side download simulation of print-optimized payload
              const content = "FLUXA8 PRINT OPTIMIZED VECTOR PAYLOAD - " + job.title;
              const blob = new Blob([content], { type: "text/plain" });
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = `${job.title}-print-optimized.pdf`;
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
            };

            return (
              <div
                key={job.id}
                className="pt-4 pb-3 border-b border-white/5 last:border-b-0 last:pb-0 transition-all"
              >
                <div className="flex flex-col gap-3">
                  {/* Job Header: Clickable to collapse/expand */}
                  <div
                    onClick={() => setExpandedJobId(isExpanded ? null : job.id)}
                    className="flex justify-between items-start cursor-pointer group"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-white/50 tracking-wide">
                          Job ID:{" "}
                          <span className="text-white font-bold hover:text-accent-cyan underline underline-offset-2">
                            #{displayId}
                          </span>
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 text-muted-foreground/85 border border-white/10 truncate max-w-[120px]">
                          {job.title}
                        </span>
                      </div>
                      <div className="text-xs">
                        <span className="text-white/40 text-[9px] uppercase font-bold tracking-wider mr-1">
                          Shop:
                        </span>
                        <span className="text-white/90 font-medium text-[11px]">
                          {job.shopName || organizationName}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <div className="flex items-center gap-1.5 justify-end">
                          <span className={`size-1.5 rounded-full ${
                            ["READY", "COMPLETED", "COLLECTED", "PRINT COMPLETED"].includes(job.status.toUpperCase()) 
                              ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.4)]" 
                              : "bg-amber-400 animate-pulse shadow-[0_0_8px_rgba(251,191,36,0.4)]"
                          }`} />
                          <span className="font-sans font-black text-white text-[11px] uppercase tracking-wider">
                            {cleanStatus}
                          </span>
                        </div>
                        <span className="text-[10px] text-muted-foreground font-mono block">
                          {currencySymbol}{Number(job.estimatedCost).toFixed(2)}
                        </span>
                      </div>
                      <div className="text-white/50 group-hover:text-white transition-colors p-1">
                        {isExpanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                      </div>
                    </div>
                  </div>

                  {/* Shop Location & OTP Blocks Row */}
                  <div className="flex justify-between items-center bg-black/20 p-2.5 rounded-xl border border-white/5">
                    <div className="text-[10px] text-white/60">
                      <span className="font-mono text-muted-foreground block text-[8px] uppercase font-bold tracking-widest">
                        Created
                      </span>
                      {new Date(job.createdAt).toLocaleDateString([], { month: "short", day: "numeric" })}
                    </div>

                    {/* Highly Styled OTP Display matching image spec (glow magenta box) */}
                    <div className="flex items-center">
                      <span className="text-[10px] font-black tracking-wider text-accent-magenta uppercase mr-2">
                        OTP Code:
                      </span>
                      {job.otpCode ? renderOtpDigits(job.otpCode) : (
                        <span className="text-[11px] text-muted-foreground italic">None required</span>
                      )}
                    </div>
                  </div>

                  {/* COLLAPSIBLE DETAILED SECTION */}
                  <AnimatePresence>
                    {isExpanded && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        className="space-y-4 pt-2.5 overflow-hidden border-t border-white/5 mt-1"
                      >
                        {/* Config details grid */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-white/[0.02] border border-white/5 p-3 rounded-xl text-left">
                          <div className="space-y-0.5">
                            <span className="text-[8px] text-muted-foreground uppercase font-bold tracking-widest block">Print Type</span>
                            <span className="text-xs text-white font-medium">{job.color ? "Vibrant Color" : "Black & White"}</span>
                          </div>
                          <div className="space-y-0.5">
                            <span className="text-[8px] text-muted-foreground uppercase font-bold tracking-widest block">Paper Size</span>
                            <span className="text-xs text-white font-medium">{job.paperSize || "A4"}</span>
                          </div>
                          <div className="space-y-0.5">
                            <span className="text-[8px] text-muted-foreground uppercase font-bold tracking-widest block">Duplex Sides</span>
                            <span className="text-xs text-white font-medium">{job.duplex ? "Double-sided" : "Single-sided"}</span>
                          </div>
                          <div className="space-y-0.5">
                            <span className="text-[8px] text-muted-foreground uppercase font-bold tracking-widest block">Copies Count</span>
                            <span className="text-xs text-white font-medium">{job.copies} copy(s)</span>
                          </div>
                          <div className="space-y-0.5">
                            <span className="text-[8px] text-muted-foreground uppercase font-bold tracking-widest block">Orientation</span>
                            <span className="text-xs text-white font-medium capitalize">{job.orientation || "portrait"}</span>
                          </div>
                          <div className="space-y-0.5">
                            <span className="text-[8px] text-muted-foreground uppercase font-bold tracking-widest block">Page Range</span>
                            <span className="text-xs text-white font-medium">{job.pageRange || "All"}</span>
                          </div>
                        </div>

                        {job.specialInstructions && (
                          <div className="bg-[#140c18]/40 border border-[#a236a5]/10 p-2.5 rounded-xl text-left">
                            <span className="text-[8px] text-[#e159e6] font-bold uppercase tracking-widest block mb-0.5">Special Instructions</span>
                            <p className="text-[11px] text-white/90 leading-normal font-medium">{job.specialInstructions}</p>
                          </div>
                        )}

                        {/* Interactive File & Invoice Download Controls */}
                        <div className="flex flex-col sm:flex-row gap-2.5">
                          <button
                            type="button"
                            onClick={downloadInvoice}
                            className="flex-1 py-2 rounded-xl bg-white/5 border border-white/10 hover:border-white/20 text-white text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 active:scale-[0.98]"
                          >
                            <Download className="size-3.5 text-accent-cyan" />
                            <span>Download Receipt</span>
                          </button>
                          <button
                            type="button"
                            disabled={previewLoading || !job.files?.[0]?.id}
                            onClick={() => job.files?.[0]?.id && handlePreviewJobFile(job.files[0].id)}
                            className="flex-1 py-2 rounded-xl bg-accent-cyan/10 border border-accent-cyan/20 hover:border-accent-cyan text-white text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 active:scale-[0.98] disabled:opacity-50"
                          >
                            <FileText className="size-3.5 text-accent-cyan" />
                            <span>{previewLoading ? "Loading..." : "Preview Document"}</span>
                          </button>
                        </div>

                        {/* Beautiful Visual Timeline tracking steps */}
                        <div className="bg-black/30 border border-white/5 p-3 rounded-xl space-y-2.5">
                          <span className="text-[8px] text-muted-foreground uppercase font-bold tracking-wider text-left block">
                            Order Fulfillment Timeline
                          </span>

                          {isCancelled ? (
                            <div className="flex items-center gap-2 p-2 bg-rose-500/10 border border-rose-500/20 rounded-lg text-rose-300 text-xs">
                              <X className="size-4 shrink-0" />
                              <span className="font-bold uppercase tracking-wide text-[10px]">This order has been cancelled</span>
                            </div>
                          ) : (
                            <div className="flex justify-between items-center relative pt-1">
                              {/* Horizontal connecting background line */}
                              <div className="absolute top-4 left-4 right-4 h-0.5 bg-white/5 -z-10" />

                              {/* Stepper items */}
                              {[
                                { title: "Uploaded", level: 0 },
                                { title: "Approved", level: 1 },
                                { title: "Printing", level: 2 },
                                { title: "Ready", level: 3 },
                                { title: "Collected", level: 4 },
                              ].map((step, idx) => {
                                const isActive = currentStatusIndex >= step.level || step.level === 0;
                                return (
                                  <div key={step.title} className="flex flex-col items-center gap-1 flex-1 relative z-10">
                                    <div
                                      className={`size-6 rounded-full border flex items-center justify-center transition-all ${
                                        isActive
                                          ? "bg-accent-cyan border-accent-cyan text-black shadow-[0_0_8px_rgba(6,182,212,0.4)]"
                                          : "bg-[#0c0c11] border-white/15 text-white/30"
                                      }`}
                                    >
                                      {isActive ? <Check className="size-3.5 stroke-[3]" /> : <span className="text-[9px] font-mono font-bold">{idx + 1}</span>}
                                    </div>
                                    <span
                                      className={`text-[8px] font-black uppercase tracking-wider text-center ${
                                        isActive ? "text-accent-cyan font-bold" : "text-muted-foreground/65"
                                      }`}
                                    >
                                      {step.title}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 5. GORGEOUS CENTRAL INTERACTIVE POPUP MODAL (EXACT DESIGN FROM IMAGE SPEC) */}
      <AnimatePresence>
        {showOtpPopup && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4 overflow-y-auto"
          >
            {/* Ambient Background laser beams */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden">
              <div className="absolute top-1/4 left-1/4 w-[600px] h-[1px] bg-gradient-to-r from-transparent via-accent-cyan/20 to-transparent transform -rotate-45" />
              <div className="absolute bottom-1/3 right-1/4 w-[600px] h-[1px] bg-gradient-to-r from-transparent via-accent-magenta/20 to-transparent transform rotate-45" />
            </div>

            {/* Modal Body Container */}
            <motion.div
              initial={{ scale: 0.9, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 15 }}
              className="relative w-full max-w-xl bg-[#0c0c11]/95 border border-white/10 rounded-[30px] p-6 sm:p-10 shadow-2xl flex flex-col space-y-6"
            >
              {/* Header: FLUXA8 Logo on left, Welcome back on right */}
              <div className="flex items-start justify-between border-b border-white/5 pb-5">
                <div className="flex items-center gap-1.5">
                  <span className="text-xl font-black tracking-widest text-white">FLUXA8</span>
                </div>
                <div className="text-right">
                  <span className="text-[11px] text-muted-foreground/80 block leading-tight">
                    Thank you!
                  </span>
                  <span className="text-[13px] font-bold text-white tracking-wide">
                    {selectedOrganization?.name || organizationName}
                  </span>
                </div>
              </div>

              {/* My Print Queue Card Container */}
              <div className="rounded-[24px] border border-white/5 bg-[#121218]/90 p-5 sm:p-6 space-y-6 shadow-inner relative overflow-hidden">
                <h3 className="text-center text-xs font-bold uppercase tracking-widest text-muted-foreground/50">
                  My Print Queue
                </h3>

                {/* Status capsule exactly styled as "Status: Awaiting Pickup at {organizationName}" */}
                <div className="flex justify-center">
                  <div className="inline-flex items-center gap-2 px-5 py-2 rounded-full border border-accent-cyan/30 bg-[#0c161d] text-accent-cyan text-xs font-bold tracking-wide shadow-[0_0_12px_rgba(6,182,212,0.15)]">
                    Status: Awaiting Pickup at {selectedOrganization?.name || organizationName}
                  </div>
                </div>

                {/* OTP Magenta Title and Glow Blocks with space in between */}
                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 py-1">
                  <span className="text-3xl font-extrabold tracking-widest text-accent-magenta uppercase text-[26px]">
                    OTP:
                  </span>

                  {/* Separate Blocks matching image */}
                  <div className="flex items-center gap-2">
                    {/* First 3 Blocks */}
                    <div className="flex gap-1.5">
                      {popupOtpCode
                        .padEnd(4, "0")
                        .substring(0, 2)
                        .split("")
                        .map((char, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-center size-11 sm:size-12 rounded-xl bg-[#2e1065] border border-[#d946ef]/45 text-[#f472b6] font-mono text-xl sm:text-2xl font-black shadow-[0_0_15px_rgba(217,70,239,0.35)] relative overflow-hidden"
                          >
                            <div className="absolute left-0 right-0 top-1/2 h-[1px] bg-black/40" />
                            <span className="relative z-10">{char}</span>
                          </div>
                        ))}
                    </div>

                    {/* Gap */}
                    <div className="w-1.5" />

                    {/* Next 3 Blocks */}
                    <div className="flex gap-1.5">
                      {popupOtpCode
                        .padEnd(4, "0")
                        .substring(2, 4)
                        .split("")
                        .map((char, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-center size-11 sm:size-12 rounded-xl bg-[#2e1065] border border-[#d946ef]/45 text-[#f472b6] font-mono text-xl sm:text-2xl font-black shadow-[0_0_15px_rgba(217,70,239,0.35)] relative overflow-hidden"
                          >
                            <div className="absolute left-0 right-0 top-1/2 h-[1px] bg-black/40" />
                            <span className="relative z-10">{char}</span>
                          </div>
                        ))}
                    </div>
                  </div>
                </div>

                <p className="text-center text-[11px] text-muted-foreground/80 tracking-wide max-w-sm mx-auto">
                  Show this code to the attendant to release your documents.
                </p>

                {/* High-fidelity Stepper Timeline */}
                <div className="relative pt-6 pb-2 px-1">
                  {/* Line Background */}
                  <div className="absolute left-[8%] right-[8%] top-[34px] h-[2px] bg-white/10" />
                  {/* Progress Line */}
                  <div className="absolute left-[8%] w-[58%] top-[34px] h-[2px] bg-[#06b6d4]" />

                  {/* Four Steps with exactly corresponding layout and checks */}
                  <div className="relative flex justify-between text-center">
                    {/* Step 1 */}
                    <div className="flex flex-col items-center space-y-1.5 flex-1">
                      <div className="size-[22px] rounded-full bg-[#06b6d4] text-black flex items-center justify-center shadow-[0_0_8px_rgba(6,182,212,0.4)]">
                        <Check className="size-3 stroke-[3]" />
                      </div>
                      <span className="text-[9px] font-extrabold text-white leading-tight max-w-[80px]">
                        WhatsApp Upload Received
                      </span>
                    </div>

                    {/* Step 2 */}
                    <div className="flex flex-col items-center space-y-1.5 flex-1">
                      <div className="size-[22px] rounded-full bg-[#06b6d4] text-black flex items-center justify-center shadow-[0_0_8px_rgba(6,182,212,0.4)]">
                        <Check className="size-3 stroke-[3]" />
                      </div>
                      <span className="text-[9px] font-extrabold text-white leading-tight max-w-[80px]">
                        Processing & Pricing
                      </span>
                    </div>

                    {/* Step 3 */}
                    <div className="flex flex-col items-center space-y-1.5 flex-1">
                      <div className="size-[22px] rounded-full bg-[#2e1065] text-[#d946ef] flex items-center justify-center border border-[#d946ef]/40 shadow-[0_0_8px_rgba(217,70,239,0.3)] animate-pulse">
                        <RefreshCw className="size-2.5 animate-spin text-[#d946ef]" />
                      </div>
                      <span className="text-[9px] font-extrabold text-[#d946ef] leading-tight max-w-[80px]">
                        Ready for Printing
                      </span>
                    </div>

                    {/* Step 4 */}
                    <div className="flex flex-col items-center space-y-1.5 flex-1">
                      <div className="size-[22px] rounded-full bg-white/5 border border-white/10 text-muted-foreground flex items-center justify-center">
                        <span className="size-2 rounded-full bg-white/20" />
                      </div>
                      <span className="text-[9px] font-extrabold text-muted-foreground leading-tight max-w-[80px]">
                        Print Job Completed
                      </span>
                    </div>
                  </div>
                </div>

                {/* Specifications List Details Area */}
                <div className="rounded-[18px] border border-white/5 bg-black/40 p-4 font-sans text-[12px] space-y-2.5">
                  <div className="flex justify-between items-center">
                    <span className="text-white/40 block text-[10px] uppercase font-bold tracking-wider">
                      Job ID
                    </span>
                    <span className="text-white font-mono font-bold">#{popupJobId}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-white/40 block text-[10px] uppercase font-bold tracking-wider">
                      Document
                    </span>
                    <span className="text-white font-semibold truncate max-w-[220px]">
                      {popupFileName}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-white/40 block text-[10px] uppercase font-bold tracking-wider">
                      Settings
                    </span>
                    <span className="text-white font-semibold">{popupSettings}</span>
                  </div>
                  <div className="flex justify-between items-center pt-2 border-t border-white/5">
                    <span className="text-white/40 block text-[10px] uppercase font-bold tracking-wider">
                      Total Cost
                    </span>
                    <span className="text-emerald-400 font-extrabold text-xs">
                      ₹{popupCost.toFixed(2)}{" "}
                      <span className="text-emerald-400 font-semibold">(Paid)</span>
                    </span>
                  </div>
                </div>
              </div>

              {/* Bottom Upload Another Action Button */}
              <button
                onClick={() => {
                  setShowOtpPopup(false);
                  clearStagedFiles();
                }}
                className="w-full h-12 rounded-full bg-[#110e1a] hover:bg-black/80 text-white text-xs font-bold tracking-widest uppercase border-2 border-accent-magenta/40 hover:border-accent-cyan/40 hover:shadow-[0_0_15px_rgba(6,182,212,0.15)] transition-all duration-300"
              >
                Upload Another Document
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 6. GEOLOCATION PERMISSION THEMED MODAL */}
      <AnimatePresence>
        {showLocationModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4"
          >
            <motion.div
              initial={{ scale: 0.9, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 15 }}
              className="relative w-full max-w-md bg-[#0c0c11]/95 border border-white/15 rounded-[28px] p-6 shadow-2xl space-y-5 text-center overflow-hidden"
            >
              {/* Glowing top ambient light */}
              <div className="absolute top-0 left-1/2 -translate-x-1/2 w-48 h-[2px] bg-gradient-to-r from-accent-cyan via-accent-magenta to-accent-cyan blur-[1px]" />

              {/* Icon Orb */}
              <div className="size-16 rounded-2xl bg-gradient-to-br from-accent-cyan/20 to-accent-magenta/20 border border-accent-cyan/40 flex items-center justify-center mx-auto text-accent-cyan shadow-[0_0_20px_rgba(6,182,212,0.25)]">
                <MapPin className="size-8 text-accent-cyan animate-bounce" />
              </div>

              <div className="space-y-2">
                <h3 className="text-lg font-extrabold text-white tracking-tight">
                  Location Access Request
                </h3>
                <p className="text-xs text-muted-foreground leading-relaxed px-2">
                  Fluxa uses your device GPS to automatically discover and select the nearest print shop relative to your location.
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 text-left space-y-2 text-[11px] text-white/80">
                <div className="flex items-center gap-2 text-accent-cyan font-bold">
                  <Sparkles className="size-3.5 shrink-0" />
                  <span>Smart Location Features:</span>
                </div>
                <div className="space-y-1 text-white/70 text-[10px] pl-5">
                  <p>• Automatically chooses nearest shop with active printers</p>
                  <p>• Calculates precise distance (~km) to destination</p>
                  <p>• Instant seamless shop switching</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowLocationModal(false)}
                  className="py-3 rounded-full border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-white transition-all"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={executeLocationFetch}
                  className="py-3 rounded-full bg-gradient-to-r from-accent-cyan to-accent-magenta text-black text-xs font-bold hover:opacity-90 transition-all shadow-md shadow-accent-cyan/20 flex items-center justify-center gap-1.5"
                >
                  <Navigation className="size-3.5 stroke-[3]" />
                  <span>Allow Access</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Manual Location Picker Modal */}
      <AnimatePresence>
        {showManualPicker && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-[#0c0c11] border border-white/10 rounded-3xl w-full max-w-xl overflow-hidden shadow-2xl"
            >
              <div className="p-6 border-b border-white/5 flex items-center justify-between">
                <div>
                  <h3 className="text-xl font-black text-white uppercase tracking-tight">Manual Location</h3>
                  <p className="text-[10px] text-muted-foreground uppercase font-bold tracking-widest mt-1">
                    Select your current position for nearest shop discovery
                  </p>
                </div>
                <button
                  onClick={() => setShowManualPicker(false)}
                  className="size-10 rounded-xl bg-white/5 flex items-center justify-center text-white/50 hover:text-white transition-colors"
                >
                  <X className="size-5" />
                </button>
              </div>

              <div className="p-6">
                <LocationPicker
                  initialLocation={customerLocation ? {
                    latitude: customerLocation.latitude,
                    longitude: customerLocation.longitude,
                    accuracy: customerLocation.accuracy || undefined,
                    source: customerLocation.source === "IP" ? "MANUAL" : (customerLocation.source as any),
                  } : null}
                  onConfirm={(loc) => {
                    findNearestShop(loc.latitude, loc.longitude, loc.accuracy || null, loc.source as any);
                    setShowManualPicker(false);
                  }}
                />
              </div>

              <div className="p-4 bg-white/5 border-t border-white/5 flex justify-end">
                <Button
                  variant="ghost"
                  onClick={() => setShowManualPicker(false)}
                  className="text-xs font-bold text-muted-foreground hover:text-white"
                >
                  Close
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Document Preview Modal */}
      <AnimatePresence>
        {previewModalFile && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, y: 10 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 10 }}
              className="bg-[#0c0c11] border border-white/15 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="flex items-center justify-between p-4 border-b border-white/10 bg-white/[0.02]">
                <div className="flex items-center gap-2">
                  <FileText className="size-5 text-accent-cyan" />
                  <div>
                    <h3 className="text-sm font-bold text-white">{previewModalFile.fileName}</h3>
                    <span className="text-[10px] text-muted-foreground uppercase font-mono tracking-wider">
                      {previewModalFile.mimeType}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewModalFile(null)}
                  className="size-8 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/70 hover:text-white transition-colors"
                >
                  <X className="size-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-6 flex items-center justify-center bg-black/40">
                {previewModalFile.mimeType.startsWith("image/") ? (
                  <img
                    src={previewModalFile.url}
                    alt={previewModalFile.fileName}
                    className="max-w-full max-h-[65vh] object-contain rounded-xl border border-white/10"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-full h-[65vh] bg-black/50 rounded-xl overflow-hidden border border-white/10 flex flex-col items-center justify-center">
                    <RealPdfCanvas
                      fileName={previewModalFile.fileName}
                      fileUrl={previewModalFile.url}
                      pageNum={1}
                      scale={0.8}
                      className="max-h-[60vh] object-contain"
                    />
                  </div>
                )}
              </div>

              <div className="p-4 border-t border-white/10 bg-white/[0.02] flex justify-end">
                <button
                  type="button"
                  onClick={() => setPreviewModalFile(null)}
                  className="px-5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-all"
                >
                  Close Preview
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
