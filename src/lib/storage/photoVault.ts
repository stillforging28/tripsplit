// 100% On-Device Private Photo Storage (IndexedDB)
// Zero photos ever leave your device or touch any external server.

export interface LocalTripPhoto {
  id: string;
  tripId: string;
  filename: string;
  caption: string;
  takenAt: string;
  blob: Blob;
  savedToDeviceFolder: boolean;
}

const DB_NAME = "tripsplit_private_photos_v1";
const STORE_NAME = "photos";
const DB_VERSION = 1;

function openVaultDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("by_trip", "tripId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open local photo vault"));
  });
}

export async function listTripPhotos(tripId: string): Promise<LocalTripPhoto[]> {
  if (typeof window === "undefined" || !("indexedDB" in window)) return [];
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const idx = tx.objectStore(STORE_NAME).index("by_trip");
    const req = idx.getAll(IDBKeyRange.only(tripId));
    req.onsuccess = () => {
      const rows = (req.result as LocalTripPhoto[]) || [];
      rows.sort((a, b) => b.takenAt.localeCompare(a.takenAt));
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveTripPhoto(photo: LocalTripPhoto): Promise<void> {
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(photo);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteTripPhoto(photoId: string): Promise<void> {
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(photoId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}