/**
 * FLUXA Location Utilities
 * Shared geographic distance and accuracy classification engine.
 */

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface LocationState extends Coordinates {
  accuracy: number | null;
  source: "DEVICE" | "MANUAL" | "ADDRESS" | "IP";
  status: "excellent" | "good" | "approximate" | "poor";
  timestamp: number;
}

/**
 * Haversine formula to compute distance between two points in km.
 */
export function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371; // Earth's radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Classify location accuracy based on meter value.
 */
export function classifyAccuracy(accuracy: number | null): LocationState["status"] {
  if (accuracy === null) return "approximate";
  if (accuracy <= 15) return "excellent";
  if (accuracy <= 50) return "good";
  if (accuracy <= 200) return "approximate";
  return "poor";
}

/**
 * Format distance for display.
 */
export function formatDistance(km: number): string {
  if (km < 1) {
    return `${Math.round(km * 1000)} m`;
  }
  return `${km.toFixed(1)} km`;
}

export interface PrecisionLocationResult extends Coordinates {
  accuracy: number;
  timestamp: number;
  source: LocationState["source"];
}

/**
 * Configuration for high-precision acquisition.
 */
export const LOCATION_CONFIG = {
  PREFERRED_ACCURACY: 30, // meters (30m is sufficient for shop proximity)
  MAX_ACQUISITION_TIME: 8000, // Reduced from 15s to 8s for faster feedback
  FAST_TIMEOUT: 2000, // 2 seconds for a quick initial check
  HIGH_ACCURACY: true,
};

/**
 * Validate geographic coordinates.
 */
export function validateCoordinates(lat: any, lng: any): boolean {
  const latitude = Number(lat);
  const longitude = Number(lng);

  if (isNaN(latitude) || isNaN(longitude)) return false;
  if (latitude < -90 || latitude > 90) return false;
  if (longitude < -180 || longitude > 180) return false;

  return true;
}
