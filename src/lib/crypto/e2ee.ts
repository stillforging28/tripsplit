// 100% Client-Side AES-256-GCM End-to-End Encryption (Web Crypto API)
// Zero plaintext ever touches the database or any external server.

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const keyCache = new Map<string, CryptoKey>();

async function deriveRoomKey(
  tripId: string,
  joinCode: string,
  dmPairIds?: [string, string]
): Promise<CryptoKey> {
  const roomScope = dmPairIds
    ? `dm:${[...dmPairIds].sort().join(":")}`
    : "group";
  const cacheKey = `${tripId}::${joinCode}::${roomScope}`;

  const cached = keyCache.get(cacheKey);
  if (cached) return cached;

  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(`tripsplit-e2ee-v1:${tripId}:${joinCode}:${roomScope}`),
    "PBKDF2",
    false,
    ["deriveKey"]
  );

  const saltBytes = enc.encode(`salt:${tripId}:${roomScope}`);
  const derivedKey = await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: 100_000,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );

  keyCache.set(cacheKey, derivedKey);
  return derivedKey;
}

export async function encryptMessage(
  plaintext: string,
  tripId: string,
  joinCode: string,
  dmPairIds?: [string, string]
): Promise<{ ciphertext: string; iv: string }> {
  const key = await deriveRoomKey(tripId, joinCode, dmPairIds);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);

  const encryptedBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoded
  );

  return {
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
    iv: bytesToBase64(iv),
  };
}

export async function decryptMessage(
  ciphertext: string,
  iv: string,
  tripId: string,
  joinCode: string,
  dmPairIds?: [string, string]
): Promise<string> {
  try {
    const key = await deriveRoomKey(tripId, joinCode, dmPairIds);
    const decryptedBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(iv) },
      key,
      base64ToBytes(ciphertext)
    );
    return new TextDecoder().decode(decryptedBuf);
  } catch {
    return "🔒 [Encrypted message — unable to decrypt on this session]";
  }
}