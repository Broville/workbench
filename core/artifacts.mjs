// Metadata contract only. Byte adapters and upload/download routes are deliberately absent.
import {APIError} from "./state.mjs";
export const OWNER_NAMESPACE = "instance-owner";
export const ARTIFACT_MAX_BYTES = 20 * 1024 * 1024;
const mimeTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf", "text/plain", "text/markdown", "text/csv", "application/octet-stream"]);
export function artifactMetadata(input, owner = OWNER_NAMESPACE) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(k => !["id","ownerNamespace","mime","size","sha256"].includes(k)) ||
      typeof input.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(input.id) ||
      input.ownerNamespace !== owner || owner !== OWNER_NAMESPACE ||
      !mimeTypes.has(input.mime) || !Number.isSafeInteger(input.size) || input.size < 1 ||
      input.size > ARTIFACT_MAX_BYTES || typeof input.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(input.sha256)) {
    throw new APIError("Invalid private artifact metadata");
  }
  return {id: input.id, ownerNamespace: owner, mime: input.mime, size: input.size, sha256: input.sha256};
}
// A future byte-store implementation must expose only private namespaced handles.
export async function verifyArtifactBytes(metadata, bytes) {
  const m = artifactMetadata(metadata);
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== m.size) throw new APIError("Artifact size mismatch");
  const sha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2,"0")).join("");
  if (sha !== m.sha256) throw new APIError("Artifact hash mismatch");
  return m;
}
export class PrivateArtifactStore {
  async put(_metadata, _bytes) { throw new APIError("Private artifact bytes are not enabled", 501); }
  async get(_metadata) { throw new APIError("Private artifact bytes are not enabled", 501); }
}
