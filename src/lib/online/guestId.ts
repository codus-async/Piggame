const GUEST_ID_KEY = 'pig-guest-id';
let memoryId: string | null = null;

function generateGuestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined') crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Anonymous, per-tab guest identity. sessionStorage survives a refresh but is
 * not shared with a normally opened new tab.
 */
export function getGuestId(): string {
  if (memoryId) return memoryId;
  try {
    const existing = window.sessionStorage.getItem(GUEST_ID_KEY);
    if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) {
      memoryId = existing;
      return existing;
    }
    const created = generateGuestId();
    window.sessionStorage.setItem(GUEST_ID_KEY, created);
    memoryId = created;
    return created;
  } catch {
    memoryId = generateGuestId();
    return memoryId;
  }
}

/** Used by the "Open in new tab" link so a copied sessionStorage cannot collide. */
export function rotateGuestId(): string {
  const created = generateGuestId();
  memoryId = created;
  try {
    window.sessionStorage.setItem(GUEST_ID_KEY, created);
  } catch {
    // In-memory identity still works for this tab.
  }
  return created;
}
