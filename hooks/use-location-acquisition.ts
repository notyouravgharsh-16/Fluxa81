"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { validateCoordinates, LOCATION_CONFIG, PrecisionLocationResult } from "@/lib/location-utils";

interface UseLocationAcquisitionProps {
  onSuccess: (location: PrecisionLocationResult) => void;
  onError: (error: GeolocationPositionError | Error) => void;
  onProgress?: (bestAccuracy: number) => void;
}

export function useLocationAcquisition({ onSuccess, onError, onProgress }: UseLocationAcquisitionProps) {
  const [isAcquiring, setIsAcquiring] = useState(false);
  const watchIdRef = useRef<number | null>(null);
  const bestReadingRef = useRef<PrecisionLocationResult | null>(null);
  const timeoutIdRef = useRef<NodeJS.Timeout | null>(null);

  const cleanup = useCallback(() => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (timeoutIdRef.current !== null) {
      clearTimeout(timeoutIdRef.current);
      timeoutIdRef.current = null;
    }
    setIsAcquiring(false);
  }, []);

  const finalize = useCallback(() => {
    if (bestReadingRef.current) {
      onSuccess(bestReadingRef.current);
    } else {
      onError(new Error("No valid location acquired."));
    }
    cleanup();
  }, [onSuccess, onError, cleanup]);

  const startAcquisition = useCallback(() => {
    if (!navigator.geolocation) {
      onError(new Error("Geolocation not supported"));
      return;
    }

    cleanup();
    setIsAcquiring(true);
    bestReadingRef.current = null;

    const handleNewPosition = (position: GeolocationPosition) => {
      const { latitude, longitude, accuracy } = position.coords;

      if (!validateCoordinates(latitude, longitude)) return;

      const currentReading: PrecisionLocationResult = {
        latitude,
        longitude,
        accuracy,
        timestamp: position.timestamp,
        source: "DEVICE",
      };

      // If it's the first or a better reading (lower accuracy value)
      if (!bestReadingRef.current || accuracy < bestReadingRef.current.accuracy) {
        bestReadingRef.current = currentReading;
        if (onProgress) onProgress(accuracy);

        // Early success if preferred accuracy met
        if (accuracy <= LOCATION_CONFIG.PREFERRED_ACCURACY) {
          finalize();
        }
      }
    };

    const handleError = (error: GeolocationPositionError) => {
      if (bestReadingRef.current) {
        finalize();
      } else {
        onError(error);
        cleanup();
      }
    };

    // FAST-FIRST STRATEGY:
    // 1. Try to get a cached or quick position first (max 2 seconds)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        handleNewPosition(pos);
        // If the quick result is already good enough, we stop here (finalize was called in handleNewPosition)
        // If not, the watchPosition below is already running or starting.
      },
      () => {
        // Ignore errors for the fast check, rely on watchPosition
      },
      {
        enableHighAccuracy: false, // Fast check doesn't need high accuracy
        timeout: (LOCATION_CONFIG as any).FAST_TIMEOUT || 2000,
        maximumAge: 60000, // Use a result up to 1 minute old
      }
    );

    // 2. Start high-accuracy watch for refinement
    watchIdRef.current = navigator.geolocation.watchPosition(
      handleNewPosition,
      handleError,
      {
        enableHighAccuracy: LOCATION_CONFIG.HIGH_ACCURACY,
        timeout: LOCATION_CONFIG.MAX_ACQUISITION_TIME,
        maximumAge: 0,
      }
    );

    timeoutIdRef.current = setTimeout(() => {
      finalize();
    }, LOCATION_CONFIG.MAX_ACQUISITION_TIME);
  }, [cleanup, finalize, onError, onProgress]);

  const cancelAcquisition = useCallback(() => {
    cleanup();
  }, [cleanup]);

  useEffect(() => {
    return () => cleanup();
  }, [cleanup]);

  return {
    startAcquisition,
    cancelAcquisition,
    isAcquiring,
    bestAccuracy: bestReadingRef.current?.accuracy || null,
  };
}
