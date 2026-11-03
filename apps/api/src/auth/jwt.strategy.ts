import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AUTH_COOKIE_NAME, parseCookieHeader } from '../common/cookies.util';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly logger = new Logger(JwtStrategy.name);

  constructor(private prisma: PrismaService) {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      throw new Error('[FATAL] JWT_SECRET environment variable is not set. Application cannot start securely.');
    }
    super({
      // Security audit fix (3.5): the httpOnly cookie set by
      // AuthController.login is now the primary credential source (the
      // Bearer header can never see this token from page JS again, since
      // that's the entire point of httpOnly). The Bearer-header and
      // `?token=` query-param extractors are kept as fallbacks -- neither
      // is reachable from ordinary page JS in the current frontend
      // (which no longer persists a raw token anywhere client-side), but
      // keeping them costs nothing and avoids a hard cutover if anything
      // else (an internal script, a future integration) still needs
      // header-based auth.
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req: any) => parseCookieHeader(req?.headers?.cookie)[AUTH_COOKIE_NAME] || null,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
        // No query-string extractor: tokens in URLs leak into access logs,
        // browser history and Referer headers. Every client now uses the
        // httpOnly cookie (including EventSource and OAuth navigations).
      ]),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: any) {
    const startedAt = performance.now();
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
      });

      if (!user) {
        throw new UnauthorizedException();
      }
      // Sessions issued before the latest password reset are revoked.
      if ((payload.sv ?? 0) !== (user.sessionVersion ?? 0)) {
        throw new UnauthorizedException();
      }
      // A suspended account loses every session at once (AdminCustomersService.suspend).
      if (user.suspendedAt) {
        throw new UnauthorizedException('ACCOUNT_SUSPENDED: This account is suspended. Contact support@oyinca.com.');
      }

      // Merge the brandId claim (resolved from real org/brand membership at
      // login time — see AuthService.generateAuthResponse) onto the request
      // user so downstream guards can verify brand-scoped access.
      // Never carry credential material on req.user.
      const { passwordHash: _passwordHash, verificationToken: _verificationToken, passwordResetToken: _passwordResetToken, ...safeUser } = user;
      return { ...safeUser, brandId: payload.brandId };
    } finally {
      this.logger.log(`[PERF] ${JSON.stringify({ label: 'authentication', duration: Math.round(performance.now() - startedAt) })}`);
    }
  }
}
