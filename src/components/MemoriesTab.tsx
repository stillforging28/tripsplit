"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import {
  Camera,
  CheckCircle2,
  Download,
  FolderCheck,
  FolderPlus,
  ImagePlus,
  Lock,
  Trash2,
  Video,
  X,
} from "lucide-react";
import {
  deleteTripPhoto,
  listTripPhotos,
  saveTripPhoto,
  type LocalTripPhoto,
} from "@/lib/storage/photoVault";
import type { Stop, Trip } from "@/types/database";

// Minimal typed interfaces for the File System Access API (Chrome / Edge)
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
}

interface PhotoWithPreview extends LocalTripPhoto {
  previewUrl: string;
}

function sanitizeFolderName(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, "").trim() || "Trip";
}

function buildPhotoFilename(tripName: string, ext = "jpg"): string {
  const safe = sanitizeFolderName(tripName).replace(/\s+/g, "_");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `${safe}_${stamp}.${ext}`;
}

interface MemoriesTabProps {
  trip: Trip;
  stops: Stop[];
  onToast: (msg: string) => void;
}

export default function MemoriesTab({ trip, stops, onToast }: MemoriesTabProps) {
  const folderName = useMemo(
    () => `TripSplit - ${sanitizeFolderName(trip.name)}`,
    [trip.name]
  );

  const [photos, setPhotos] = useState<PhotoWithPreview[]>([]);
  const [caption, setCaption] = useState("");
  const [selectedStop, setSelectedStop] = useState(stops[0]?.name || trip.destination);
  const [autoSaveFolder, setAutoSaveFolder] = useState<DirectoryHandleLike | null>(null);
  const [folderSupported, setFolderSupported] = useState(false);
  const [zipping, setZipping] = useState(false);

  // Live Webcam Modal State (great for Laptop demo!)
  const [webcamOpen, setWebcamOpen] = useState(false);
  const [webcamError, setWebcamError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mobileCameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined" && "showDirectoryPicker" in window) {
      setFolderSupported(true);
    }
  }, []);

  const refreshPhotos = useCallback(async () => {
    try {
      const items = await listTripPhotos(trip.id);
      setPhotos((prev) => {
        prev.forEach((p) => URL.revokeObjectURL(p.previewUrl));
        return items.map((item) => ({
          ...item,
          previewUrl: URL.createObjectURL(item.blob),
        }));
      });
    } catch {
      // Ignore if IndexedDB is unavailable
    }
  }, [trip.id]);

  useEffect(() => {
    refreshPhotos();
    return () => {
      setPhotos((prev) => {
        prev.forEach((p) => URL.revokeObjectURL(p.previewUrl));
        return [];
      });
    };
  }, [refreshPhotos]);

  // Stop webcam tracks cleanly when closing or unmounting
  const stopWebcam = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setWebcamOpen(false);
    setWebcamError(null);
  }, []);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  // Link a real folder on device & auto-create "TripSplit - <TripName>" subfolder
  async function handleLinkDeviceFolder() {
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker?: (opts?: { mode?: string }) => Promise<DirectoryHandleLike>;
        }
      ).showDirectoryPicker;

      if (!picker) {
        onToast("Direct folder linking works on Chrome/Edge — use 'Download Folder (.zip)' below!");
        return;
      }

      const parentDir = await picker({ mode: "readwrite" });
      const tripDir = await parentDir.getDirectoryHandle(folderName, { create: true });
      setAutoSaveFolder(tripDir);
      onToast(`Auto-folder ready: "${parentDir.name}/${folderName}" 📁✨`);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      onToast("Could not link device folder — photos still save safely in your local vault!");
    }
  }

  // Save a captured Blob to local IndexedDB AND directly into the linked OS folder!
  async function persistCapturedBlob(blob: Blob, ext = "jpg") {
    const filename = buildPhotoFilename(trip.name, ext);
    let savedToDeviceFolder = false;

    if (autoSaveFolder) {
      try {
        const fileHandle = await autoSaveFolder.getFileHandle(filename, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();
        savedToDeviceFolder = true;
      } catch {
        savedToDeviceFolder = false;
      }
    }

    const label = [selectedStop, caption.trim()].filter(Boolean).join(" — ");
    const record: LocalTripPhoto = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      tripId: trip.id,
      filename,
      caption: label || trip.name,
      takenAt: new Date().toISOString(),
      blob,
      savedToDeviceFolder,
    };

    await saveTripPhoto(record);
    setCaption("");
    await refreshPhotos();

    if (savedToDeviceFolder) {
      onToast(`Saved directly into folder "${folderName}/${filename}"! 📁✅`);
    } else {
      onToast(`Saved privately to "${folderName}" vault! 📸🔒`);
    }
  }

  async function handleFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const ext = f.name.split(".").pop()?.toLowerCase() || "jpg";
      await persistCapturedBlob(f, ext);
    }
    e.target.value = "";
  }

  async function handleOpenWebcam() {
    setWebcamError(null);
    setWebcamOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch {
      setWebcamError(
        "Camera access blocked or unavailable — allow camera permission or use Mobile Camera / Gallery button."
      );
    }
  }

  function handleSnapFromWebcam() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      async (blob) => {
        if (!blob) return;
        await persistCapturedBlob(blob, "jpg");
        stopWebcam();
      },
      "image/jpeg",
      0.92
    );
  }

  function handleDownloadSingle(photo: PhotoWithPreview) {
    const a = document.createElement("a");
    a.href = photo.previewUrl;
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
        folder.file(p.filename, p.blob);
      }

      const zipBlob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${folderName} - Photos.zip`;
      a.click();
      URL.revokeObjectURL(url);
      onToast(`Downloaded folder "${folderName} - Photos.zip" (${photos.length} photos)! 📦`);
    } catch {
      onToast("Could not create photo folder zip.");
    } finally {
      setZipping(false);
    }
  }

  async function handleDeletePhoto(id: string) {
    await deleteTripPhoto(id);
    await refreshPhotos();
    onToast("Removed photo from local trip album.");
  }

  return (
    <div className="space-y-5">
      {/* Privacy & Auto-Folder Header */}
      <div className="nb-card p-4 bg-gradient-to-r from-amber-50 via-white to-emerald-50 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-extrabold text-base sm:text-lg flex items-center gap-2">
              <Camera className="w-5 h-5 text-[#ff6b35]" /> Trip Camera &amp; Auto-Folder Vault 📸
            </h2>
            <p className="text-xs font-semibold text-slate-600 mt-0.5 inline-flex items-center gap-1">
              <Lock className="w-3.5 h-3.5 text-emerald-700" />
              100% On-Device Private Storage — zero photos ever uploaded to any cloud server!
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
                    <FolderCheck className="w-4 h-4" /> Auto-Saving to &quot;{folderName}&quot; ✓
                  </>
                ) : (
                  <>
                    <FolderPlus className="w-4 h-4" /> Link Auto-Save Folder on Device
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
            <label className="block text-[11px] font-bold mb-1">Memory Caption (Optional)</label>
            <input
              className="nb-input w-full text-xs"
              placeholder="e.g., Sunset at Nahargarh Fort..."
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
            />
          </div>

          <div className="sm:col-span-4 flex flex-wrap gap-2">
            {/* Hidden native mobile camera input */}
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
              onClick={() => mobileCameraInputRef.current?.click()}
              className="nb-btn bg-[#ff6b35] text-white px-3 py-2 text-xs inline-flex items-center gap-1.5 flex-1 justify-center"
            >
              <Camera className="w-3.5 h-3.5" /> Snap Photo
            </button>

            <button
              type="button"
              onClick={handleOpenWebcam}
              title="Open Live Camera Preview"
              className="nb-btn bg-[#7c3aed] text-white px-3 py-2 text-xs inline-flex items-center gap-1.5"
            >
              <Video className="w-3.5 h-3.5" /> Live Cam
            </button>

            <button
              type="button"
              onClick={() => galleryInputRef.current?.click()}
              title="Add Existing Photos to Trip Folder"
              className="nb-btn bg-white text-slate-900 px-3 py-2 text-xs inline-flex items-center gap-1"
            >
              <ImagePlus className="w-3.5 h-3.5" /> Add
            </button>
          </div>
        </div>
      </div>

      {/* Live Webcam Capture Modal */}
      {webcamOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4">
          <div className="nb-card bg-white p-4 max-w-lg w-full space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-sm">
                Live Camera → Saves to &quot;{folderName}&quot; 📸
              </h3>
              <button
                type="button"
                onClick={stopWebcam}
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
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full rounded-xl border-2 border-slate-900 bg-black aspect-video object-cover"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={stopWebcam}
                    className="nb-btn bg-white px-4 py-2 text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSnapFromWebcam}
                    className="nb-btn bg-[#ff6b35] text-white px-5 py-2 text-xs inline-flex items-center gap-1.5"
                  >
                    <Camera className="w-4 h-4" /> Capture &amp; Save to Folder
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Trip Photo Album Grid */}
      {photos.length === 0 ? (
        <div className="nb-card p-8 text-center text-slate-600 space-y-2">
          <Camera className="w-9 h-9 mx-auto text-[#ff6b35]" />
          <p className="font-extrabold text-sm text-slate-800">
            Folder &quot;{folderName}&quot; is empty!
          </p>
          <p className="text-xs max-w-md mx-auto">
            Click <strong>Link Auto-Save Folder</strong> (on Chrome/Edge) so every photo you click saves directly into a real folder on your device, or tap <strong>Snap Photo</strong> to store privately in your local trip vault!
          </p>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-4">
          {photos.map((photo) => (
            <div
              key={photo.id}
              className="nb-card overflow-hidden bg-white flex flex-col justify-between"
            >
              <div className="relative aspect-[4/3] bg-slate-100 border-b-2 border-slate-900">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.previewUrl}
                  alt={photo.caption}
                  className="w-full h-full object-cover"
                />
                {photo.savedToDeviceFolder && (
                  <span className="absolute top-2 left-2 text-[10px] font-extrabold bg-emerald-600 text-white px-2 py-0.5 rounded-full border border-slate-900 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> In Device Folder
                  </span>
                )}
              </div>

              <div className="p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-extrabold text-xs truncate">{photo.caption}</p>
                  <p className="text-[10px] font-mono text-slate-500">
                    {new Date(photo.takenAt).toLocaleString("en-IN", {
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
                    title="Delete photo"
                    onClick={() => handleDeletePhoto(photo.id)}
                    className="p-1.5 rounded-lg border border-slate-300 hover:bg-rose-100 text-rose-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}