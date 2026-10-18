import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

/**
 * For routes that set the session cookie (login, verify-email).
 *
 * A cross-site page could otherwise auto-submit an HTML form to these routes
 * and plant the attacker's session in a victim's browser (login CSRF).
 * SameSite=Lax limits when the cookie is sent, not when it is set.
 *
 * Two checks, both cheap and independent of deployment hostnames:
 * - the body must be JSON. HTML forms cannot send application/json, and a
 *   cross-origin script that tries needs a CORS preflight, which is refused
 *   for other origins;
 * - browsers that send Fetch Metadata must not mark the request cross-site.
 *   (www.oyinca.com and oyinca.com are same-site, so both keep working.)
 */
@Injectable()
export class SameOriginJsonGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const contentType = String(req.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/json') {
      throw new ForbiddenException('This request must be sent from the Oyinca app.');
    }
    if (String(req.headers?.['sec-fetch-site'] || '').toLowerCase() === 'cross-site') {
      throw new ForbiddenException('This request must be sent from the Oyinca app.');
    }
    return true;
  }
}
