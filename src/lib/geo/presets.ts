export interface CityPreset {
  name: string;
  lat: number;
  lng: number;
}

export const CITY_PRESETS: CityPreset[] = [
  { name: "Delhi", lat: 28.6139, lng: 77.209 },
  { name: "Jaipur", lat: 26.9124, lng: 75.7873 },
  { name: "Ajmer", lat: 26.4499, lng: 74.6399 },
  { name: "Pushkar", lat: 26.4897, lng: 74.5511 },
  { name: "Udaipur", lat: 24.5854, lng: 73.7125 },
  { name: "Kedarnath", lat: 30.7346, lng: 79.0669 },
  { name: "Rishikesh", lat: 30.0869, lng: 78.2676 },
  { name: "Manali", lat: 32.2432, lng: 77.1892 },
  { name: "Leh", lat: 34.1526, lng: 77.5771 },
  { name: "Patna", lat: 25.5941, lng: 85.1376 },
  { name: "Goa", lat: 15.2993, lng: 74.124 },
  { name: "Mumbai", lat: 19.076, lng: 72.8777 },
  { name: "Bengaluru", lat: 12.9716, lng: 77.5946 },
  { name: "Varanasi", lat: 25.3176, lng: 82.9739 },
  { name: "Surat", lat: 21.1702, lng: 72.8311 },
];

export function matchPresetCity(query: string): CityPreset | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  return (
    CITY_PRESETS.find((c) => c.name.toLowerCase() === q) ||
    CITY_PRESETS.find((c) => q.includes(c.name.toLowerCase())) ||
    null
  );
}