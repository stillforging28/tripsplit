"use client";

import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Car,
  Bus,
  Train,
  Plane,
  Bike,
  Footprints,
  MapPin,
  Plus,
  Trash2,
  Edit3,
  Clock,
  ExternalLink,
  Navigation,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { Stop, TravelMode, TripStatus } from "@/types/database";

const MODES: { value: TravelMode; label: string; icon: React.ReactNode }[] = [
  { value: "car", label: "Car / Cab", icon: <Car className="w-3.5 h-3.5" /> },
  { value: "train", label: "Train", icon: <Train className="w-3.5 h-3.5" /> },
  { value: "bus", label: "Bus", icon: <Bus className="w-3.5 h-3.5" /> },
  { value: "flight", label: "Flight", icon: <Plane className="w-3.5 h-3.5" /> },
  { value: "bike", label: "Bike", icon: <Bike className="w-3.5 h-3.5" /> },
  { value: "walk", label: "Walk", icon: <Footprints className="w-3.5 h-3.5" /> },
];

const QUICK_CITIES = [
  "New Delhi",
  "Jaipur",
  "Ajmer",
  "Pushkar",
  "Udaipur",
  "Surat",
  "Goa",
  "Manali",
  "Kedarnath",
];

// Converts UTC ISO timestamp to local YYYY-MM-DDTHH:mm for datetime-local inputs (prevents +5:30 IST shift)
function toLocalDateTimeInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

function buildFullGoogleMapsUrl(stops: Stop[]): string | null {
  if (stops.length === 0) return null;
  if (stops.length === 1) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      stops[0].name
    )}`;
  }

  const origin = encodeURIComponent(stops[0].name);
  const destination = encodeURIComponent(stops[stops.length - 1].name);
  const midStops = stops.slice(1, -1).slice(0, 9);
  const waypointsParam =
    midStops.length > 0
      ? `&waypoints=${midStops.map((s) => encodeURIComponent(s.name)).join("%7C")}`
      : "";

  return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}${waypointsParam}&travelmode=driving`;
}

function buildLegGoogleMapsUrl(from: Stop, to: Stop): string {
  const modeMap: Record<TravelMode, string> = {
    car: "driving",
    bike: "driving",
    bus: "transit",
    train: "transit",
    walk: "walking",
    flight: "driving",
  };
  const tm = modeMap[to.travel_mode_from_prev] || "driving";
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(
    from.name
  )}&destination=${encodeURIComponent(to.name)}&travelmode=${tm}`;
}

function buildPlaceGoogleMapsUrl(placeName: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    placeName
  )}`;
}

interface RouteTabProps {
  tripId: string;
  tripStatus: TripStatus;
  stops: Stop[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export default function RouteTab({
  tripId,
  tripStatus,
  stops,
  onRefresh,
  onToast,
}: RouteTabProps) {
  const supabase = useMemo(() => createClient(), []);
  const isClosed = tripStatus === "closed";

  const [formOpen, setFormOpen] = useState(false);
  const [editingStop, setEditingStop] = useState<Stop | null>(null);
  const [targetOrderIndex, setTargetOrderIndex] = useState<number>(1000);

  const [name, setName] = useState("");
  const [travelMode, setTravelMode] = useState<TravelMode>("car");
  const [arrivalAt, setArrivalAt] = useState("");
  const [departureAt, setDepartureAt] = useState("");
  const [durationMins, setDurationMins] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const fullMapsUrl = useMemo(() => buildFullGoogleMapsUrl(stops), [stops]);

  function openAddModal(orderIdx: number) {
    setEditingStop(null);
    setTargetOrderIndex(orderIdx);
    setName("");
    setTravelMode("car");
    setArrivalAt("");
    setDepartureAt("");
    setDurationMins("");
    setNotes("");
    setFormOpen(true);
  }

  function openEditModal(stop: Stop) {
    setEditingStop(stop);
    setTargetOrderIndex(stop.order_index);
    setName(stop.name);
    setTravelMode(stop.travel_mode_from_prev);
    setArrivalAt(stop.arrival_at ? toLocalDateTimeInput(stop.arrival_at) : "");
    setDepartureAt(stop.departure_at ? toLocalDateTimeInput(stop.departure_at) : "");
    setDurationMins(stop.duration_mins != null ? String(stop.duration_mins) : "");
    setNotes(stop.notes || "");
    setFormOpen(true);
  }

  async function handleSaveStop(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || isClosed) return;
    setSaving(true);

    const payload = {
      name: name.trim(),
      lat: editingStop?.lat ?? null,
      lng: editingStop?.lng ?? null,
      travel_mode_from_prev: travelMode,
      arrival_at: arrivalAt ? new Date(arrivalAt).toISOString() : null,
      departure_at: departureAt ? new Date(departureAt).toISOString() : null,
      duration_mins: durationMins ? Math.max(0, parseInt(durationMins, 10)) : null,
      notes: notes.trim(),
    };

    try {
      if (editingStop) {
        const { data, error } = await supabase
          .from("stops")
          .update({ ...payload, version: editingStop.version + 1 })
          .eq("id", editingStop.id)
          .eq("version", editingStop.version)
          .select("id");

        if (error) throw error;
        if (!data || data.length === 0) {
          onToast("Someone just updated this stop — reloaded latest version!");
          await onRefresh();
          setFormOpen(false);
          return;
        }
        onToast(`Updated stop "${payload.name}"`);
      } else {
        const { error } = await supabase.from("stops").insert({
          trip_id: tripId,
          order_index: targetOrderIndex,
          ...payload,
        });
        if (error) throw error;
        onToast(`Added stop "${payload.name}"`);
      }

      setFormOpen(false);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to save stop");
    } finally {
      setSaving(false);
    }
  }

  async function handleModeChange(stop: Stop, newMode: TravelMode) {
    if (isClosed) return;
    const { data, error } = await supabase
      .from("stops")
      .update({ travel_mode_from_prev: newMode, version: stop.version + 1 })
      .eq("id", stop.id)
      .eq("version", stop.version)
      .select("id");

    if (error) {
      onToast(error.message);
      return;
    }
    if (!data || data.length === 0) {
      onToast("Someone just updated this leg — reloaded!");
    }
    await onRefresh();
  }

  async function handleReorder(idx: number, direction: "up" | "down") {
    if (isClosed) return;
    const targetIdx = direction === "up" ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= stops.length) return;

    const moving = stops[idx];
    let newOrder: number;

    if (direction === "up") {
      const above = stops[targetIdx - 1];
      const below = stops[targetIdx];
      newOrder = above ? (above.order_index + below.order_index) / 2 : below.order_index - 1000;
    } else {
      const above = stops[targetIdx];
      const below = stops[targetIdx + 1];
      newOrder = below ? (above.order_index + below.order_index) / 2 : above.order_index + 1000;
    }

    const { data, error } = await supabase
      .from("stops")
      .update({ order_index: newOrder, version: moving.version + 1 })
      .eq("id", moving.id)
      .eq("version", moving.version)
      .select("id");

    if (error) {
      onToast(error.message);
      return;
    }
    if (!data || data.length === 0) {
      onToast("Someone just reordered this route — reloaded!");
    }
    await onRefresh();
  }

  async function handleDeleteStop(stop: Stop) {
    if (isClosed) return;
    const { error } = await supabase.from("stops").delete().eq("id", stop.id);
    if (error) {
      onToast(error.message);
      return;
    }
    onToast(`Removed "${stop.name}"`);
    await onRefresh();
  }

  const nextEndOrder =
    stops.length > 0 ? stops[stops.length - 1].order_index + 1000 : 1000;

  return (
    <div className="space-y-5">
      {/* Top Action Header */}
      <div className="nb-card p-4 flex flex-wrap items-center justify-between gap-3 bg-amber-50/60">
        <div>
          <h2 className="text-lg font-extrabold">Journey Itinerary 🧭</h2>
          <p className="text-xs text-slate-600 font-semibold">
            Add stops, insert mid-route detours &amp; launch the exact multi-stop route in Google Maps
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isClosed && (
            <button
              onClick={() => openAddModal(nextEndOrder)}
              className="nb-btn bg-[#ff6b35] text-white px-3.5 py-2 text-sm inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Add Stop
            </button>
          )}
        </div>
      </div>

      {/* Add / Edit Stop Form */}
      {formOpen && !isClosed && (
        <form onSubmit={handleSaveStop} className="nb-card p-4 bg-white space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-extrabold text-base">
              {editingStop ? `Edit Stop: ${editingStop.name}` : "Add New Stop 📍"}
            </h3>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="text-xs font-bold underline text-slate-600"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1">
                Place / Address (Used directly in Google Maps)
              </label>
              <input
                className="nb-input w-full text-sm"
                placeholder="e.g., New Delhi, Jaipur, Raj Empire Surat..."
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {QUICK_CITIES.map((city) => (
                  <button
                    key={city}
                    type="button"
                    onClick={() => setName(city)}
                    className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-50 border border-slate-400 hover:bg-orange-100"
                  >
                    {city}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-bold mb-1">
                  Travel Mode (to this stop)
                </label>
                <select
                  className="nb-input w-full text-sm"
                  value={travelMode}
                  onChange={(e) => setTravelMode(e.target.value as TravelMode)}
                >
                  {MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold mb-1">
                  Stay Duration (mins)
                </label>
                <input
                  type="number"
                  min={0}
                  className="nb-input w-full text-sm"
                  placeholder="e.g., 180"
                  value={durationMins}
                  onChange={(e) => setDurationMins(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-xs font-bold mb-1">Arrival (optional)</label>
                <input
                  type="datetime-local"
                  className="nb-input w-full text-xs"
                  value={arrivalAt}
                  onChange={(e) => setArrivalAt(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-xs font-bold mb-1">Departure (optional)</label>
                <input
                  type="datetime-local"
                  className="nb-input w-full text-xs"
                  value={departureAt}
                  onChange={(e) => setDepartureAt(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold mb-1">Notes</label>
            <input
              className="nb-input w-full text-sm"
              placeholder="Hotel check-in time, train number, food spots..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={saving}
              className="nb-btn bg-emerald-500 text-white px-5 py-2 text-sm"
            >
              {saving ? "Saving..." : editingStop ? "Update Stop" : "Save Stop"}
            </button>
          </div>
        </form>
      )}

      {/* Multi-Stop Timeline */}
      <div className="space-y-2">
        {stops.length === 0 ? (
          <div className="nb-card p-8 text-center text-slate-600">
            <MapPin className="w-8 h-8 mx-auto mb-2 text-[#ff6b35]" />
            <p className="font-bold">No stops added yet!</p>
            <p className="text-xs mt-1">
              Click &quot;Add Stop&quot; above to build your journey and generate your Google Maps route link.
            </p>
          </div>
        ) : (
          stops.map((stop, idx) => (
            <div key={stop.id}>
              {idx > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pl-5 py-2 border-l-4 border-dashed border-slate-400 ml-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-500">
                      Leg {idx}:
                    </span>
                    <select
                      disabled={isClosed}
                      value={stop.travel_mode_from_prev}
                      onChange={(e) =>
                        handleModeChange(stop, e.target.value as TravelMode)
                      }
                      className="text-xs font-bold bg-white border-2 border-slate-800 rounded-lg px-2 py-1"
                    >
                      {MODES.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>

                    <a
                      href={buildLegGoogleMapsUrl(stops[idx - 1], stop)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-300 px-2.5 py-1 rounded-full inline-flex items-center gap-1"
                    >
                      <Navigation className="w-3 h-3" /> Directions
                    </a>
                  </div>

                  {!isClosed && (
                    <button
                      onClick={() =>
                        openAddModal(
                          (stops[idx - 1].order_index + stop.order_index) / 2
                        )
                      }
                      className="text-xs font-bold text-violet-700 bg-violet-100 hover:bg-violet-200 border border-violet-400 px-2.5 py-1 rounded-full inline-flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" /> Insert Stop Here
                    </button>
                  )}
                </div>
              )}

              <div className="nb-card p-3.5 flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-full bg-[#ff6b35] text-white font-extrabold text-sm flex items-center justify-center border-2 border-slate-900 shrink-0 mt-0.5">
                    {idx + 1}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-extrabold text-base">{stop.name}</h3>
                      {idx === 0 && (
                        <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-400">
                          Origin
                        </span>
                      )}
                      {idx === stops.length - 1 && stops.length > 1 && (
                        <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 border border-orange-400">
                          Destination
                        </span>
                      )}
                      {stop.duration_mins != null && (
                        <span className="text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" /> {stop.duration_mins} min
                        </span>
                      )}
                      <a
                        href={buildPlaceGoogleMapsUrl(stop.name)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`View ${stop.name} on Google Maps`}
                        className="text-[11px] font-bold text-slate-600 hover:text-blue-700 inline-flex items-center gap-0.5 underline"
                      >
                        Map <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    {stop.notes && (
                      <p className="text-xs text-slate-600 mt-1">{stop.notes}</p>
                    )}
                    {(stop.arrival_at || stop.departure_at) && (
                      <p className="text-[11px] font-mono text-slate-500 mt-1">
                        {stop.arrival_at &&
                          `Arr: ${new Date(stop.arrival_at).toLocaleString("en-IN", {
                            dateStyle: "short",
                            timeStyle: "short",
                          })}`}
                        {stop.arrival_at && stop.departure_at && " • "}
                        {stop.departure_at &&
                          `Dep: ${new Date(stop.departure_at).toLocaleString("en-IN", {
                            dateStyle: "short",
                            timeStyle: "short",
                          })}`}
                      </p>
                    )}
                  </div>
                </div>

                {!isClosed && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      title="Move Up"
                      disabled={idx === 0}
                      onClick={() => handleReorder(idx, "up")}
                      className="p-1.5 rounded-lg border border-slate-300 hover:bg-slate-100 disabled:opacity-30"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      title="Move Down"
                      disabled={idx === stops.length - 1}
                      onClick={() => handleReorder(idx, "down")}
                      className="p-1.5 rounded-lg border border-slate-300 hover:bg-slate-100 disabled:opacity-30"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      title="Edit Stop"
                      onClick={() => openEditModal(stop)}
                      className="p-1.5 rounded-lg border border-slate-300 hover:bg-amber-100"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      title="Delete Stop"
                      onClick={() => handleDeleteStop(stop)}
                      className="p-1.5 rounded-lg border border-slate-300 hover:bg-rose-100 text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Automatic Full Journey Google Maps Launcher */}
      {fullMapsUrl && (
        <div className="nb-card p-5 bg-gradient-to-br from-blue-50 via-white to-emerald-50 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide bg-slate-900 text-white px-2.5 py-0.5 rounded-full">
                <Navigation className="w-3 h-3 text-emerald-400" /> Live Google Maps Route
              </span>
              <h3 className="font-black text-base sm:text-lg">
                View Complete Journey on Google Maps 🗺️
              </h3>
              <p className="text-xs text-slate-600 font-semibold">
                Automatically loads all {stops.length} stops with live traffic, satellite view, fuel pumps &amp; turn-by-turn navigation!
              </p>
            </div>

            <a
              href={fullMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="nb-btn bg-blue-600 text-white px-5 py-3 text-sm inline-flex items-center justify-center gap-2 shrink-0"
            >
              Open Full Route in Google Maps
              <ExternalLink className="w-4 h-4" />
            </a>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200 text-xs font-bold text-slate-700">
            {stops.map((s, i) => (
              <span key={s.id} className="inline-flex items-center gap-1.5">
                <span className="px-2 py-0.5 rounded-md bg-white border border-slate-300">
                  {s.name}
                </span>
                {i < stops.length - 1 && (
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                )}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}