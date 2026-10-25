/**
 * Geocoding Service Abstraction for FLUXA
 * Currently uses Nominatim (OpenStreetMap) as the free-first provider.
 */

export interface GeocodeResult {
  latitude: number;
  longitude: number;
  address: string;
  display_name: string;
}

export async function geocodeAddress(query: string): Promise<GeocodeResult[]> {
  if (!query || query.length < 3) return [];

  try {
    // Nominatim usage policy: https://operations.osmfoundation.org/policies/nominatim/
    // - No more than 1 request per second
    // - Identify yourself (we use User-Agent)
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5`;
    
    const response = await fetch(url, {
      headers: {
        "User-Agent": "FLUXA-App/1.0",
      },
    });

    if (!response.ok) {
      throw new Error("Geocoding service unavailable");
    }

    const data = await response.json();

    return data.map((item: any) => ({
      latitude: parseFloat(item.lat),
      longitude: parseFloat(item.lon),
      address: item.display_name,
      display_name: item.display_name,
    }));
  } catch (error) {
    console.error("Geocoding error:", error);
    return [];
  }
}

export async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`;
    
    const response = await fetch(url, {
      headers: {
        "User-Agent": "FLUXA-App/1.0",
      },
    });

    if (!response.ok) {
      throw new Error("Reverse geocoding service unavailable");
    }

    const data = await response.json();
    return data.display_name || null;
  } catch (error) {
    console.error("Reverse geocoding error:", error);
    return null;
  }
}
