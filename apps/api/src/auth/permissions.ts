import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

/**
 * Role -> permission map for a brand.
 *   view    : read anything about the brand (every role)
 *   edit    : change drafts / captions / Brain rules
 *   publish : anything that decides what goes out or when (approve, reject,
 *             retry, reschedule, pause/resume Autopilot)
 *   manage  : connections and billing (connect/disconnect accounts, Drive, plan)
 * CLIENT and VIEWER are read-only. Unknown roles get nothing.
 */
export type BrandPermission = 'view' | 'edit' | 'publish' | 'manage';

const ROLE_PERMISSIONS: Record<string, readonly BrandPermission[]> = {
  OWNER: ['view', 'edit', 'publish', 'manage'],
  ADMIN: ['view', 'edit', 'publish', 'manage'],
  MANAGER: ['view', 'edit', 'publish'],
  CREATOR: ['view', 'edit'],
  EDITOR: ['view', 'edit'],
  CLIENT: ['view'],
  VIEWER: ['view'],
};

export function roleCan(role: string | null | undefined, permission: BrandPermission): boolean {
  if (!role) return false;
  return (ROLE_PERMISSIONS[role] ?? []).includes(permission);
}

export const BRAND_PERMISSION_KEY = 'brandPermission';
export const RequireBrandPermission = (permission: BrandPermission) => SetMetadata(BRAND_PERMISSION_KEY, permission);

/** Must run after BrandAccessGuard, which attaches request.memberRole. */
@Injectable()
export class BrandPermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const needed = this.reflector.getAllAndOverride<BrandPermission | undefined>(BRAND_PERMISSION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!needed) return true;
    const request = context.switchToHttp().getRequest();
    if (!roleCan(request.memberRole, needed)) {
      throw new ForbiddenException('Your role does not allow this action.');
    }
    return true;
  }
}
