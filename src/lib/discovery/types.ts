export type GeoPoint = { lat: number; lng: number };

export type PlaceSource = "overpass" | "wikidata" | "opencorporates" | "catalog" | "directory";

export type Place = {
  sourceId: string;
  source: PlaceSource;
  name: string;
  industries: string[];
  lat?: number;
  lng?: number;
  city?: string;
  country?: string;
  description?: string;
  website?: string;
  image?: string;
  brand?: string;
  price?: string;
  rating?: string;
  facts?: string[];
  distanceKm?: number;
  score: number;
  why: string;
};

export type SearchPayload = {
  results: Place[];
  coverageNote?: string;
  sourcesUsed: string[];
  center?: GeoPoint;
  city?: string;
  country?: string;
  tookMs: number;
  directories?: Place[];
  summary?: {
    title: string;
    extract: string;
    url?: string;
    image?: string;
  };
};

export type TargetProfile = {
  id: string;
  name: string;
  keywords: string;
  radius_km: number;
  center_lat: number | null;
  center_lng: number | null;
  city: string | null;
  country: string | null;
};
