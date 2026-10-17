/**
 * Google Drive import is paused (17 Oct 2026). Google rejects Oyinca's OAuth
 * client ("Error 401: invalid_client — The OAuth client was not found"), so no
 * brand has ever completed a connection. While paused, nothing here calls
 * Google: connect/callback send people back with a clear message, folder
 * listing and selection are refused, and both the scheduled and the manual
 * sync return without work. Disconnect keeps working so any stored
 * connection can still be removed. Code, routes and database fields are
 * kept; set GOOGLE_DRIVE_ENABLED=true (API) and
 * NEXT_PUBLIC_GOOGLE_DRIVE_ENABLED=true (web) to turn it back on once a valid
 * Google OAuth client and Picker key are configured.
 */
export function isGoogleDriveEnabled(): boolean {
  return process.env.GOOGLE_DRIVE_ENABLED === 'true';
}

export const GOOGLE_DRIVE_PAUSED_MESSAGE =
  'Google Drive import is paused for now. Upload photos and videos from your phone or computer instead.';
