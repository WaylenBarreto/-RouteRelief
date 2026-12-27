/** Build the standard Android geo URI accepted by Horizon Maps. */
export function horizonDestinationUri(destination: string): string | null {
  const clean = destination.trim();
  if (!clean || /[\u0000-\u001f]/.test(clean)) return null;
  return `geo:0,0?q=${encodeURIComponent(clean)}`;
}

export function supportsAndroidNavigationHandoff(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
}
