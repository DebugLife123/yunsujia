import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { readAuthSession } from './authSession';
import { newUuid } from './uuid';

type PendingSubmission = { key: string; expiresAt: number };

const storageKey = 'decoration-pending-submissions';
const retentionMs = 24 * 60 * 60 * 1000;
let pending: Record<string, PendingSubmission> | undefined;

function loadPending(): Record<string, PendingSubmission> {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

function savePending(entries: Record<string, PendingSubmission>) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(entries));
  } catch {
    // The in-memory copy still supports retries when browser storage is unavailable.
  }
}

export async function submitOnce<T>(
  kind: string,
  input: unknown,
  submit: (key: string) => Promise<T>,
): Promise<T> {
  // Keep the contact details, message and grant note out of browser storage.
  const fingerprint = bytesToHex(sha256(new TextEncoder().encode(
    JSON.stringify([kind, readAuthSession()?.user.id, input]),
  )));
  const entries = pending ??= loadPending();
  const now = Date.now();
  for (const [id, entry] of Object.entries(entries)) {
    if (!entry || typeof entry.key !== 'string' || !(entry.expiresAt > now)) delete entries[id];
  }
  const request = entries[fingerprint] ??= { key: kind + '-' + newUuid(), expiresAt: now + retentionMs };
  savePending(entries);

  const result = await submit(request.key);
  if (entries[fingerprint] === request) {
    delete entries[fingerprint];
    savePending(entries);
  }
  return result;
}
