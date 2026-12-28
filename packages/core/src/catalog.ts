/** Fixed lists used by the flat form. They match part 4 of the design diagram. */

export const TIERS = ["basic", "standard", "premium"] as const;
export type Tier = (typeof TIERS)[number];
export const TIER_LABEL: Record<Tier, string> = { basic: "Basic", standard: "Standard", premium: "Premium" };
export const tierRank = (t: Tier): number => TIERS.indexOf(t);

export const MATERIALS = {
  mainDoor: { label: "Main door", basic: "Metal (steel)", standard: "Engineered wood", premium: "Teak wood" },
  roomDoors: { label: "Room doors", basic: "PVC (plastic)", standard: "Plywood", premium: "Solid wood" },
  windows: { label: "Windows", basic: "Steel frame", standard: "Aluminium", premium: "UPVC (less noise)" },
  floor: { label: "Floor", basic: "Ceramic tile", standard: "Vitrified tile", premium: "Marble" },
  kitchen: { label: "Kitchen", basic: "Plain stone", standard: "Granite top", premium: "Full modular" },
  bathFittings: { label: "Bath fittings", basic: "Local make", standard: "Known brand", premium: "Luxury brand" },
} as const;
export type MaterialKey = keyof typeof MATERIALS;
export const MATERIAL_KEYS = Object.keys(MATERIALS) as [MaterialKey, ...MaterialKey[]];

export const AMENITIES = {
  lift: "Lift",
  parking: "Covered parking",
  water24h: "24-hour water",
  powerBackup: "Power backup",
  security: "Security and CCTV",
  gym: "Gym",
  park: "Park",
  clubhouse: "Clubhouse",
} as const;
export type AmenityKey = keyof typeof AMENITIES;
export const AMENITY_KEYS = Object.keys(AMENITIES) as [AmenityKey, ...AmenityKey[]];

export const AMENITY_STATUSES = ["included", "extra", "unavailable"] as const;
export type AmenityStatus = (typeof AMENITY_STATUSES)[number];
export const AMENITY_STATUS_LABEL: Record<AmenityStatus, string> = {
  included: "Included",
  extra: "Extra cost",
  unavailable: "Not available",
};

export const FACINGS = ["North", "North-East", "East", "South-East", "South", "South-West", "West", "North-West"] as const;
export const ROOM_KINDS = ["bedroom", "living", "kitchen", "bathroom", "balcony", "other"] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** Approximate centre points, good enough for distance scoring on sample data. */
export const LOCALITIES = {
  Patia: { lat: 20.354, lng: 85.819 },
  Chandrasekharpur: { lat: 20.327, lng: 85.819 },
  "Jaydev Vihar": { lat: 20.3, lng: 85.818 },
  Nayapalli: { lat: 20.294, lng: 85.808 },
  "Kalinga Nagar": { lat: 20.277, lng: 85.764 },
  Khandagiri: { lat: 20.258, lng: 85.779 },
  Rasulgarh: { lat: 20.296, lng: 85.862 },
  Hanspal: { lat: 20.318, lng: 85.881 },
  "Old Town": { lat: 20.24, lng: 85.834 },
  Sundarpada: { lat: 20.22, lng: 85.815 },
  Tamando: { lat: 20.215, lng: 85.748 },
} as const satisfies Record<string, GeoPoint>;
export type Locality = keyof typeof LOCALITIES;
export const LOCALITY_NAMES = Object.keys(LOCALITIES) as [Locality, ...Locality[]];

export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
