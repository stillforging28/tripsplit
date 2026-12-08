"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import JSZip from "jszip";
import {
  Camera,
  CheckCircle2,
  Download,
  FolderCheck,
  FolderPlus,
  ImagePlus,
  RefreshCw,
  RotateCw,
  Sparkles,
  Trash2,
  Users,
  Video,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { Stop, Trip, TripMember } from "@/types/database";

interface TripPhotoRow {
  id: string;
  trip_id: string;
  uploaded_by_member_id: string | null;
  fancy_name: string;
  filename: string;
  caption: string;
  stop_name: string;
  image_data: string;
  created_at: string;
}

interface WritableFileLike {
  write: (data: Blob) => Promise<void>;
  close: () => Promise<void>;
}

interface FileHandleLike {
  createWritable: () => Promise<WritableFileLike>;
}

interface DirectoryHandleLike {
  name: string;
  getDirectoryHandle: (
    name: string,
    opts?: { create?: boolean }
  ) => Promise<DirectoryHandleLike>;
  getFileHandle: (
    name: string,
    opts?: { create?: boolean }
  ) => Promise<FileHandleLike>;
  removeEntry: (name: string) => Promise<void>;
}

const FANCY_TITLES = [
  "Golden Snap",
  "Squad Frame",
  "Epic Moment",
  "Wander Shot",
  "Trip Memory",
  "Vibe Check",
  "Roadstar Frame",
  "Candid Magic",
];

const emptySubscribe = () => () => {};
const MAX_DATAURL_CHARS = 360000;

function sanitizeName(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, "").trim() || "Trip";
}

function generateFancyPhotoMeta(
  indexOneBased: number,
  stopName: string
): { fancyName: string; filename: string } {
  const num = String(indexOneBased).padStart(2, "0");
  const style = FANCY_TITLES[(indexOneBased - 1) % FANCY_TITLES.length];
  const cleanStop = sanitizeName(stopName || "Trip");
  const fancyName = `✨ ${style} #${num} • ${cleanStop}`;
  const slugStyle = style.replace(/\s+/g, "_");
  const slugStop = cleanStop.replace(/\s+/g, "_").slice(0, 20);
  const uniq = Math.random().toString(36).slice(2, 6);
  const filename = `${num}_${slugStyle}_${slugStop}_${uniq}.jpg`;
  return { fancyName, filename };
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

function encodeCanvasUnderLimit(
  canvas: HTMLCanvasElement,
  initialQuality = 0.78
): string {
  let out = canvas.toDataURL("image/jpeg", initialQuality);
  if (out.length < MAX_DATAURL_CHARS) return out;
  out = canvas.toDataURL("image/jpeg", 0.58);
  if (out.length < MAX_DATAURL_CHARS) return out;
  return canvas.toDataURL("image/jpeg", 0.42);
}

// Compresses photos safely under 360KB for fast realtime sync & DB size guard
function compressImageBlob(
  blob: Blob,
  maxSide = 1080,
  quality = 0.78
): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxSide || height > maxSide) {
        if (width >= height) {
          height = Math.round((height * maxSide) / width);
          width = maxSide;
        } else {
          width = Math.round((width * maxSide) / height);
          height = maxSide;
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas unavailable"));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(encodeCanvasUnderLimit(canvas, quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read image"));
    };
    img.src = url;
  });
}

interface MemoriesTabProps {
  trip: Trip;
  stops: Stop[];
  members: TripMember[];
  currentUserId: string | null;
  onToast: (msg: string) => void;
}

export default function MemoriesTab({
  trip,
  stops,
  members,
  currentUserId,
  onToast,
}: MemoriesTabProps) {
  const supabase = useMemo(() => createClient(), []);
  const folderName = useMemo(
    () => `TripSplit - ${sanitizeName(trip.name)}`,
    [trip.name]
  );

  const memberMap = useMemo(() => {
    const m = new Map<string, TripMember>();
    members.forEach((x) => m.set(x.id, x));
    return m;
  }, [members]);

  const myMember = useMemo(
    () => members.find((m) => m.user_id === currentUserId) || null,
    [members, currentUserId]
  );

  const folderSupported = useSyncExternalStore(
    emptySubscribe,
    () => typeof window !== "undefined" && "showDirectoryPicker" in window,
    () => false
  );

  const [photos, setPhotos] = useState<TripPhotoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [caption, setCaption] = useState("");
  const [selectedStop, setSelectedStop] = useState(stops[0]?.name || trip.destination);
  const [autoSaveFolder, setAutoSaveFolder] = useState<DirectoryHandleLike | null>(null);
  const [syncedIds, setSyncedIds] = useState<Set<string>>(new Set());
  const [zipping, setZipping] = useState(false);

  // Live Webcam Modal State (with Front/Rear Flip + 90° Rotation!)
  const [webcamOpen, setWebcamOpen] = useState(false);
  const [webcamError, setWebcamError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [rotationDeg, setRotationDeg] = useState<number>(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const autoFolderRef = useRef<DirectoryHandleLike | null>(null);
  const mobileCameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    autoFolderRef.current = autoSaveFolder;
  }, [autoSaveFolder]);

  // Write a photo into this device's linked OS folder (if linked)
  const writePhotoToLinkedFolder = useCallback(async (photo: TripPhotoRow) => {
    const dir = autoFolderRef.current;
    if (!dir) return false;
    try {
      const blob = await dataUrlToBlob(photo.image_data);
      const fh = await dir.getFileHandle(photo.filename, { create: true });
      const writable = await fh.createWritable();
      await writable.write(blob);
      await writable.close();
      setSyncedIds((prev) => new Set(prev).add(photo.id));
      return true;
    } catch {
      return false;
    }
  }, []);

  // Remove a photo from this device's linked OS folder (when ANYONE deletes it!)
  const deletePhotoFromLinkedFolder = useCallback(async (filename: string) => {
    const dir = autoFolderRef.current;
    if (!dir || !filename) return;
    try {
      await dir.removeEntry(filename);
    } catch {
      // File may already be absent locally
    }
  }, []);

  const fetchPhotos = useCallback(async () => {
    const { data, error } = await supabase
      .from("trip_photos")
      .select("*")
      .eq("trip_id", trip.id)
      .order("created_at", { ascending: false })
      .limit(100);

    if (!error && data) {
      setPhotos(data as TripPhotoRow[]);
    }
    setLoading(false);
  }, [supabase, trip.id]);

  // Real-time Group Photo Sync: INSERT auto-downloads to linked folder, DELETE auto-removes from linked folder!
  useEffect(() => {
    void Promise.resolve().then(fetchPhotos);

    const channel = supabase
      .channel(`trip-photos-${trip.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "trip_photos",
          filter: `trip_id=eq.${trip.id}`,
        },
        async (payload) => {
          const newPhoto = payload.new as TripPhotoRow;
          setPhotos((prev) =>
            prev.some((p) => p.id === newPhoto.id) ? prev : [newPhoto, ...prev]
          );
          if (autoFolderRef.current) {
            const ok = await writePhotoToLinkedFolder(newPhoto);
            if (ok && newPhoto.uploaded_by_member_id !== myMember?.id) {
              onToast(`Auto-saved "${newPhoto.fancy_name}" into your linked folder! 📁✨`);
            }
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "trip_photos",
          filter: `trip_id=eq.${trip.id}`,
        },
        async (payload) => {
          const oldRow = payload.old as Partial<TripPhotoRow>;
          if (oldRow?.id) {
            setPhotos((prev) => prev.filter((p) => p.id !== oldRow.id));
          }
          if (oldRow?.filename && autoFolderRef.current) {
            await deletePhotoFromLinkedFolder(oldRow.filename);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [
    fetchPhotos,
    supabase,
    trip.id,
    writePhotoToLinkedFolder,
    deletePhotoFromLinkedFolder,
    myMember?.id,
    onToast,
  ]);

  const stopWebcamTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const closeWebcam = useCallback(() => {
    stopWebcamTracks();
    setWebcamOpen(false);
    setWebcamError(null);
    setRotationDeg(0);
  }, [stopWebcamTracks]);

  useEffect(() => {
    return () => stopWebcamTracks();
  }, [stopWebcamTracks]);

  const startCameraStream = useCallback(
    async (mode: "environment" | "user") => {
      stopWebcamTracks();
      setWebcamError(null);
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: mode } },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      } catch {
        setWebcamError(
          "Camera permission blocked or no camera detected — allow access or use Snap Photo / Add button."
        );
      }
    },
    [stopWebcamTracks]
  );

  async function handleOpenWebcam() {
    setWebcamOpen(true);
    await startCameraStream(facingMode);
  }

  async function handleFlipCamera() {
    const nextMode = facingMode === "environment" ? "user" : "environment";
    setFacingMode(nextMode);
    await startCameraStream(nextMode);
    onToast(
      nextMode === "user" ? "Switched to Front Camera 🤳" : "Switched to Rear Camera 📷"
    );
  }

  function handleRotateCamera() {
    setRotationDeg((deg) => (deg + 90) % 360);
  }

  // Link local device folder & mirror ALL existing + future group photos into it!
  async function handleLinkDeviceFolder() {
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker?: (opts?: { mode?: string }) => Promise<DirectoryHandleLike>;
        }
      ).showDirectoryPicker;

      if (!picker) {
        onToast("Direct folder mirroring works on Chrome/Edge — use 'Download Folder (.zip)'!");
        return;
      }

      const parentDir = await picker({ mode: "readwrite" });
      const tripDir = await parentDir.getDirectoryHandle(folderName, { create: true });
      setAutoSaveFolder(tripDir);
      autoFolderRef.current = tripDir;

      let syncedCount = 0;
      for (const p of photos) {
        const ok = await writePhotoToLinkedFolder(p);
        if (ok) syncedCount++;
      }

      onToast(
        `Linked "${parentDir.name}/${folderName}" (${syncedCount} squad photos mirrored & live sync ON)! 📁✨`
      );
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      onToast("Could not link device folder — shared squad album still syncs live!");
    }
  }

  async function uploadCapturedDataUrl(imageDataUrl: string) {
    setUploading(true);
    try {
      const nextNum = photos.length + 1;
      const { fancyName, filename } = generateFancyPhotoMeta(nextNum, selectedStop);

      const { data, error } = await supabase
        .from("trip_photos")
        .insert({
          trip_id: trip.id,
          uploaded_by_member_id: myMember?.id || null,
          fancy_name: fancyName,
          filename,
          caption: caption.trim(),
          stop_name: selectedStop,
          image_data: imageDataUrl,
        })
        .select()
        .single();

      if (error) throw error;

      const inserted = data as TripPhotoRow;
      setPhotos((prev) =>
        prev.some((p) => p.id === inserted.id) ? prev : [inserted, ...prev]
      );
      setCaption("");

      const savedLocal = await writePhotoToLinkedFolder(inserted);
      onToast(
        savedLocal
          ? `Saved "${fancyName}" to Squad Vault + your Device Folder! 📸📁`
          : `Synced "${fancyName}" live to all ${members.length} squad members! 📸✨`
      );
    } catch (err) {
      onToast(
        err instanceof Error
          ? err.message
          : "Upload failed — make sure trip_photos SQL was run!"
      );
    } finally {
      setUploading(false);
    }
  }

  async function handleFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    for (let i = 0; i < files.length; i++) {
      try {
        const compressed = await compressImageBlob(files[i]);
        await uploadCapturedDataUrl(compressed);
      } catch {
        onToast(`Could not process "${files[i].name}"`);
      }
    }
    e.target.value = "";
  }

  async function handleSnapFromWebcam() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;

    let vw = video.videoWidth;
    let vh = video.videoHeight;
    const maxSide = 1080;
    if (vw > maxSide || vh > maxSide) {
      if (vw >= vh) {
        vh = Math.round((vh * maxSide) / vw);
        vw = maxSide;
      } else {
        vw = Math.round((vw * maxSide) / vh);
        vh = maxSide;
      }
    }

    const swap = rotationDeg === 90 || rotationDeg === 270;
    const canvas = document.createElement("canvas");
    canvas.width = swap ? vh : vw;
    canvas.height = swap ? vw : vh;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotationDeg * Math.PI) / 180);
    ctx.drawImage(video, -vw / 2, -vh / 2, vw, vh);

    const dataUrl = encodeCanvasUnderLimit(canvas, 0.78);
    closeWebcam();
    await uploadCapturedDataUrl(dataUrl);
  }

  async function handleDeletePhoto(photo: TripPhotoRow) {
    const { error } = await supabase.from("trip_photos").delete().eq("id", photo.id);
    if (error) {
      onToast(error.message);
      return;
    }

    setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
    await deletePhotoFromLinkedFolder(photo.filename);
    onToast(`Deleted "${photo.fancy_name}" from every member's vault & linked folders! 🗑️`);
  }

  function handleDownloadSingle(photo: TripPhotoRow) {
    const a = document.createElement("a");
    a.href = photo.image_data;
    a.download = photo.filename;
    a.click();
  }

  async function handleDownloadFolderZip() {
    if (photos.length === 0) return;
    setZipping(true);
    try {
      const zip = new JSZip();
      const folder = zip.folder(folderName);
      if (!folder) return;

      for (const p of photos) {
        const blob = await dataUrlToBlob(p.image_data);
        folder.file(p.filename, blob);
      }

      const zipBlob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${folderName} - Squad Photos.zip`;
      a.click();
      URL.revokeObjectURL(url);
      onToast(`Downloaded "${folderName}" folder (${photos.length} squad photos)! 📦`);
    } catch {
      onToast("Could not build photo zip.");
    } finally {
      setZipping(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Shared Squad Vault & Auto-Folder Mirror Header */}
      <div className="nb-card p-4 bg-gradient-to-r from-amber-50 via-white to-emerald-50 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-extrabold text-base sm:text-lg flex items-center gap-2">
              <Camera className="w-5 h-5 text-[#ff6b35]" /> Shared Squad Camera &amp; Auto-Folder 📸
            </h2>
            <p className="text-xs font-semibold text-slate-600 mt-0.5 inline-flex items-center gap-1">
              <Users className="w-3.5 h-3.5 text-emerald-700" />
              Anyone clicks a photo → auto-syncs to EVERY member&apos;s device &amp; linked folder • Deleting removes it everywhere!
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {folderSupported && (
              <button
                type="button"
                onClick={handleLinkDeviceFolder}
                className={`nb-btn px-3.5 py-2 text-xs inline-flex items-center gap-1.5 ${
                  autoSaveFolder
                    ? "bg-emerald-600 text-white"
                    : "bg-slate-900 text-white"
                }`}
              >
                {autoSaveFolder ? (
                  <>
                    <FolderCheck className="w-4 h-4" /> Live Mirroring to &quot;{folderName}&quot; ✓
                  </>
                ) : (
                  <>
                    <FolderPlus className="w-4 h-4" /> Link Auto-Sync Folder on Device
                  </>
                )}
              </button>
            )}

            {photos.length > 0 && (
              <button
                type="button"
                disabled={zipping}
                onClick={handleDownloadFolderZip}
                className="nb-btn bg-white text-slate-900 px-3.5 py-2 text-xs inline-flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                {zipping ? "Packing Folder..." : `Download Folder (.zip) (${photos.length})`}
              </button>
            )}
          </div>
        </div>

        {/* Capture Controls */}
        <div className="pt-3 border-t border-slate-200 grid sm:grid-cols-12 gap-2.5 items-end">
          <div className="sm:col-span-4">
            <label className="block text-[11px] font-bold mb-1">Tag Location (Stop)</label>
            <select
              className="nb-input w-full text-xs font-bold"
              value={selectedStop}
              onChange={(e) => setSelectedStop(e.target.value)}
            >
              {stops.map((s) => (
                <option key={s.id} value={s.name}>
                  📍 {s.name}
                </option>
              ))}
              <option value={trip.destination}>📍 {trip.destination}</option>
            </select>
          </div>

          <div className="sm:col-span-4">
            <label className="block text-[11px] font-bold mb-1">
              Note / Caption (Optional)
            </label>
            <input
              className="nb-input w-full text-xs"
              placeholder="e.g., Sunset gang shot..."
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
            />
          </div>

          <div className="sm:col-span-4 flex flex-wrap gap-2">
            <input
              ref={mobileCameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handleFilePicked}
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={handleFilePicked}
            />

            <button
              type="button"
              disabled={uploading}
              onClick={() => mobileCameraInputRef.current?.click()}
              className="nb-btn bg-[#ff6b35] text-white px-3 py-2 text-xs inline-flex items-center gap-1.5 flex-1 justify-center"
            >
              <Camera className="w-3.5 h-3.5" />
              {uploading ? "Syncing..." : "Snap Photo"}
            </button>

            <button
              type="button"
              disabled={uploading}
              onClick={handleOpenWebcam}
              title="Open Live Camera (with Flip & Rotate)"
              className="nb-btn bg-[#7c3aed] text-white px-3 py-2 text-xs inline-flex items-center gap-1.5"
            >
              <Video className="w-3.5 h-3.5" /> Live Cam
            </button>

            <button
              type="button"
              disabled={uploading}
              onClick={() => galleryInputRef.current?.click()}
              title="Upload Photos to Shared Squad Folder"
              className="nb-btn bg-white text-slate-900 px-3 py-2 text-xs inline-flex items-center gap-1"
            >
              <ImagePlus className="w-3.5 h-3.5" /> Add
            </button>
          </div>
        </div>
      </div>

      {/* Live Camera Modal (with Front/Rear Flip + 90° Rotate!) */}
      {webcamOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="nb-card bg-white p-4 max-w-lg w-full space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-extrabold text-sm">
                Live Camera → Syncs to All Squad Devices 📸
              </h3>
              <button
                type="button"
                onClick={closeWebcam}
                className="p-1.5 rounded-lg border-2 border-slate-900 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {webcamError ? (
              <div className="p-4 rounded-xl bg-rose-50 border-2 border-rose-500 text-xs font-bold text-rose-800">
                {webcamError}
              </div>
            ) : (
              <>
                <div className="w-full rounded-xl border-2 border-slate-900 bg-black aspect-video overflow-hidden flex items-center justify-center">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover transition-transform duration-200"
                    style={{ transform: `rotate(${rotationDeg}deg)` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleFlipCamera}
                      className="nb-btn bg-amber-200 text-slate-900 px-3 py-2 text-xs inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      {facingMode === "environment" ? "Flip: Front" : "Flip: Rear"}
                    </button>

                    <button
                      type="button"
                      onClick={handleRotateCamera}
                      className="nb-btn bg-white text-slate-900 px-3 py-2 text-xs inline-flex items-center gap-1.5"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      Rotate ({rotationDeg}°)
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleSnapFromWebcam}
                    className="nb-btn bg-[#ff6b35] text-white px-4 py-2 text-xs inline-flex items-center gap-1.5"
                  >
                    <Camera className="w-4 h-4" /> Capture &amp; Sync
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Shared Squad Photo Album Grid */}
      {loading ? (
        <div className="nb-card p-8 text-center text-xs font-bold text-slate-600">
          Syncing shared squad album... 📸
        </div>
      ) : photos.length === 0 ? (
        <div className="nb-card p-8 text-center text-slate-600 space-y-2">
          <Sparkles className="w-9 h-9 mx-auto text-[#ff6b35]" />
          <p className="font-extrabold text-sm text-slate-800">
            Shared Album &quot;{folderName}&quot; is ready!
          </p>
          <p className="text-xs max-w-md mx-auto">
            Anyone in the trip can click <strong>Snap Photo</strong> or <strong>Live Cam</strong> — it instantly appears on every member&apos;s device and auto-saves into linked folders!
          </p>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-4">
          {photos.map((photo) => {
            const uploaderName =
              memberMap.get(photo.uploaded_by_member_id || "")?.display_name || "Squad Member";
            const inFolder = syncedIds.has(photo.id);

            return (
              <div
                key={photo.id}
                className="nb-card overflow-hidden bg-white flex flex-col justify-between"
              >
                <div className="relative aspect-[4/3] bg-slate-100 border-b-2 border-slate-900">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.image_data}
                    alt={photo.fancy_name}
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute bottom-2 left-2 text-[10px] font-extrabold bg-slate-900/85 text-white px-2 py-0.5 rounded-full">
                    📸 By {uploaderName}
                  </span>
                  {inFolder && (
                    <span className="absolute top-2 left-2 text-[10px] font-extrabold bg-emerald-600 text-white px-2 py-0.5 rounded-full border border-slate-900 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> In Folder
                    </span>
                  )}
                </div>

                <div className="p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-black text-xs text-slate-900 truncate">
                      {photo.fancy_name}
                    </p>
                    {photo.caption && (
                      <p className="text-[11px] font-semibold text-slate-600 truncate">
                        {photo.caption}
                      </p>
                    )}
                    <p className="text-[10px] font-mono text-slate-400">
                      {new Date(photo.created_at).toLocaleString("en-IN", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      title="Save photo to device"
                      onClick={() => handleDownloadSingle(photo)}
                      className="p-1.5 rounded-lg border border-slate-300 hover:bg-amber-100"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Delete photo from ALL devices & linked folders"
                      onClick={() => handleDeletePhoto(photo)}
                      className="p-1.5 rounded-lg border border-slate-300 hover:bg-rose-100 text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}