import { Injectable, UnauthorizedException, ConflictException, ForbiddenException, BadRequestException, Logger, ServiceUnavailableException, HttpException, HttpStatus, Optional } from '@nestjs/common';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { grantEarlyAccessPro } from '../billing/early-access-grant';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterDto, LoginDto, ForgotPasswordDto, ResetPasswordDto, VerifyEmailDto, ResendVerificationDto } from './dto';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { JwtService } from '@nestjs/jwt';
import { Prisma, Role, PlanTier, SubscriptionStatus } from '@prisma/client';
import { getAppUrl } from '../common/app-url.util';
import { EmailDeliveryError, EmailService } from '../email/email.service';
import { StorageService } from '../storage/storage.service';
import { accountExistsEmail, passwordResetEmail, verificationEmail, welcomeEmail } from '../email/email.templates';

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private emailService: EmailService,
    private storageService: StorageService,
    @Optional() private featureFlags?: FeatureFlagsService,
  ) {}

  /** Unauthenticated auth emails allowed per recipient address per hour, per purpose. */
  static readonly AUTH_EMAILS_PER_RECIPIENT_PER_HOUR = 5;
  /**
   * App-wide ceilings protect the shared email provider quota and sender
   * reputation. Hourly and daily, each per bucket, so a flood of signups
   * cannot stop password resets. Tune to the provider plan with
   * AUTH_EMAIL_HOURLY_LIMIT and AUTH_EMAIL_DAILY_LIMIT.
   */
  static globalHourlyLimit(): number { return positiveInt(process.env.AUTH_EMAIL_HOURLY_LIMIT, 100); }
  static globalDailyLimit(): number { return positiveInt(process.env.AUTH_EMAIL_DAILY_LIMIT, 1000); }

  /**
   * Budget for verification/resend/reset emails. The IP throttle alone lets
   * anyone send unlimited mail to one address from enough IPs, so sends are
   * counted in the database, which every instance shares: per recipient
   * (5 per hour per bucket) and app-wide (hourly and daily, per bucket).
   * Runs under one advisory lock so concurrent requests cannot all pass.
   * Verification (register + resend) and reset have separate budgets, so
   * flooding signups cannot block a member's password reset. Checked before
   * any token is rotated, so a refused request changes nothing; the last
   * email sent still holds a valid link.
   */
  async reserveAuthEmail(recipient: string, purpose: 'verify' | 'resend' | 'reset'): Promise<'ok' | 'recipient' | 'global'> {
    const recipientHash = crypto.createHash('sha256').update(recipient.toLowerCase().trim()).digest('hex');
    const bucket = purpose === 'reset' ? 'reset' : 'verify';
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const outcome = await this.prisma.$transaction(async (tx) => {
      // One lock for all auth emails: the app-wide count must be serialised too.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('auth-email-budget'))`;
      await tx.authEmailSend.deleteMany({ where: { createdAt: { lt: dayAgo } } });
      const recent = await tx.authEmailSend.count({ where: { recipientHash, purpose: bucket, createdAt: { gte: hourAgo } } });
      if (recent >= AuthService.AUTH_EMAILS_PER_RECIPIENT_PER_HOUR) return 'recipient' as const;
      const [hourly, daily] = await Promise.all([
        tx.authEmailSend.count({ where: { purpose: bucket, createdAt: { gte: hourAgo } } }),
        tx.authEmailSend.count({ where: { purpose: bucket, createdAt: { gte: dayAgo } } }),
      ]);
      if (hourly >= AuthService.globalHourlyLimit() || daily >= AuthService.globalDailyLimit()) return 'global' as const;
      await tx.authEmailSend.create({ data: { recipientHash, purpose: bucket } });
      return 'ok' as const;
    });
    if (outcome === 'global') this.logger.warn(`App-wide auth email limit reached (${bucket}); sends refused until the window passes.`);
    return outcome;
  }

  private tooManyAuthEmails(reason: 'recipient' | 'global'): HttpException {
    return new HttpException(
      reason === 'global'
        ? { code: 'EMAIL_SENDING_PAUSED', message: 'We are sending a lot of emails right now. Please try again in a little while.' }
        : { code: 'TOO_MANY_EMAILS', message: 'Too many emails were sent to this address recently. Please wait an hour and try again.' },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  private hashOneTimeToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  private async activatePendingRegistration(tokenHash: string, password?: string): Promise<any | null> {
    const candidate = await this.prisma.pendingRegistration.findUnique({ where: { tokenHash } });
    if (!candidate) return null;
    if (candidate.expiresAt < new Date()) {
      throw new BadRequestException('This link has expired. Request a new one.');
    }
    // Anyone can (re)register an unverified email, which replaces the pending
    // password. Clicking the link proves inbox control but not who chose the
    // password, so activation also requires that password. A link triggered
    // by someone else therefore cannot activate an account with their
    // password, and they cannot activate it without the inbox.
    if (!password) {
      throw new BadRequestException({ code: 'PASSWORD_REQUIRED', message: 'Enter the password you chose when you signed up to activate your account.' });
    }
    if (!(await bcrypt.compare(password, candidate.passwordHash))) {
      throw new BadRequestException({
        code: 'PASSWORD_MISMATCH',
        message: "That password doesn't match the one used for this signup. If you didn't sign up, ignore the email. Otherwise sign up again to get a fresh link.",
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const pending = await tx.pendingRegistration.findUnique({ where: { tokenHash } });
      // The row must be the one whose password was just checked (a concurrent
      // re-registration rotates the token, so a changed row is not found).
      if (!pending || pending.passwordHash !== candidate.passwordHash) {
        throw new BadRequestException('This verification link is invalid or has already been used.');
      }
      if (pending.expiresAt < new Date()) {
        throw new BadRequestException('This link has expired. Request a new one.');
      }

      const existingUser = await tx.user.findUnique({ where: { email: pending.email } });
      if (existingUser) {
        throw new BadRequestException('This verification link is invalid or has already been used.');
      }

      const user = await tx.user.create({
        data: {
          email: pending.email,
          passwordHash: pending.passwordHash,
          fullName: pending.fullName,
          emailVerified: true,
          emailVerifiedAt: new Date(),
          role: Role.OWNER,
        },
      });
      const workspaceName = `${pending.fullName || 'My'} Workspace`;
      const organization = await tx.organization.create({
        data: {
          name: workspaceName,
          slug: `${workspaceName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomBytes(5).toString('hex')}`,
          ownerId: user.id,
          members: { create: { userId: user.id, role: Role.OWNER } },
          subscription: { create: { plan: PlanTier.FREE, status: SubscriptionStatus.ACTIVE } },
        },
      });
      await tx.brand.create({
        data: { name: 'My Primary Brand', organizationId: organization.id },
      });
      await tx.pendingRegistration.delete({ where: { id: pending.id } });
      return user;
    });
  }

  private escapeEmailText(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private emailShell(bodyHtml: string): string {
    return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Oyinca</title>
</head>
<body style="margin: 0; padding: 0; background-color: #0B0D12; font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #F8FAFC;">
  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #0B0D12; padding: 40px 20px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" max-width="560px" border="0" cellspacing="0" cellpadding="0" style="max-width: 560px; background-color: #12151D; border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 24px; padding: 40px; box-shadow: 0 20px 40px rgba(0,0,0,0.5);">
          <tr>
            <td align="center" style="padding-bottom: 30px;">
              <table role="presentation" border="0" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="background: linear-gradient(135deg, #F43F5E 0%, #8B5CF6 100%); width: 36px; height: 36px; border-radius: 10px; text-align: center; vertical-align: middle; color: #ffffff; font-weight: 900; font-size: 20px; line-height: 36px;">
                    O
                  </td>
                  <td style="padding-left: 12px; font-size: 24px; font-weight: 800; letter-spacing: -0.03em; color: #ffffff;">
                    Oyinca
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          ${bodyHtml}
          <tr>
            <td align="center" style="padding-top: 32px; font-size: 11px; color: #475569;">
              © ${new Date().getFullYear()} Turaab Technology. All rights reserved.<br>
              Powered by Turaab Technology<br>
              <a href="${getAppUrl()}/privacy" style="color: #8B5CF6; text-decoration: none;">Privacy Policy</a> &bull;
              <a href="${getAppUrl()}/terms" style="color: #8B5CF6; text-decoration: none;">Terms of Service</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
    `;
  }

  private generateWelcomeEmailHtml(fullName: string, verificationUrl: string): string {
    const safeFullName = this.escapeEmailText(fullName);
    return this.emailShell(`
          <tr>
            <td align="left" style="padding-bottom: 16px;">
              <h1 style="margin: 0; font-size: 22px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Verify your email for Oyinca
              </h1>
            </td>
          </tr>
          <tr>
            <td align="left" style="padding-bottom: 24px; font-size: 14px; line-height: 1.6; color: #94A3B8;">
              Welcome, ${safeFullName}. Verify your email address to secure your account and enter your Oyinca workspace.
            </td>
          </tr>
          <tr>
            <td align="center" style="padding-bottom: 32px;">
              <a href="${verificationUrl}" target="_blank" style="display: inline-block; padding: 14px 32px; background: linear-gradient(135deg, #F43F5E 0%, #8B5CF6 100%); color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; border-radius: 14px; box-shadow: 0 10px 25px rgba(244, 63, 94, 0.3);">
                Verify email
              </a>
            </td>
          </tr>
          <tr>
            <td align="left" style="padding-top: 24px; border-top: 1px solid rgba(255, 255, 255, 0.08); font-size: 12px; line-height: 1.5; color: #64748B;">
              If the button does not work, copy and paste this secure link into your browser:<br>
              <a href="${verificationUrl}" style="color: #C9A96E; overflow-wrap: anywhere;">${verificationUrl}</a><br><br>
              If you did not create an Oyinca account, you can safely ignore this email. This link expires in 24 hours.
            </td>
          </tr>
    `);
  }

  private generatePasswordResetEmailHtml(resetUrl: string): string {
    return this.emailShell(`
          <tr>
            <td align="left" style="padding-bottom: 16px;">
              <h1 style="margin: 0; font-size: 22px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Reset your Oyinca password
              </h1>
            </td>
          </tr>
          <tr>
            <td align="left" style="padding-bottom: 24px; font-size: 14px; line-height: 1.6; color: #94A3B8;">
              We received a request to reset your Oyinca account password. Click below to choose a new one. This link expires in 1 hour.
            </td>
          </tr>
          <tr>
            <td align="center" style="padding-bottom: 32px;">
              <a href="${resetUrl}" target="_blank" style="display: inline-block; padding: 14px 32px; background: linear-gradient(135deg, #F43F5E 0%, #8B5CF6 100%); color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; border-radius: 14px; box-shadow: 0 10px 25px rgba(244, 63, 94, 0.3);">
                Reset Password
              </a>
            </td>
          </tr>
          <tr>
            <td align="left" style="padding-top: 24px; border-top: 1px solid rgba(255, 255, 255, 0.08); font-size: 12px; line-height: 1.5; color: #64748B;">
              If you didn't request this, you can safely ignore this email. Your password will not be changed.
            </td>
          </tr>
    `);
  }

  async register(dto: RegisterDto) {
    const cleanEmail = dto.email.toLowerCase().trim();
    await this.featureFlags?.assertEnabled('NEW_SIGNUPS', 'New sign-ups are paused for now. Please try again later.');

    const existingUser = await this.prisma.user.findUnique({ where: { email: cleanEmail } });
    if (existingUser) {
      // Don't reveal that this email has an account (OWASP A07, account
      // enumeration). The response matches a normal signup; the owner gets
      // an email telling them to sign in or reset instead. Same email budget
      // as verification, so this can't be used to flood an inbox.
      const existingBudget = await this.reserveAuthEmail(cleanEmail, 'verify');
      if (existingBudget === 'ok') {
        const appUrl = getAppUrl();
        const notice = accountExistsEmail(`${appUrl}/login`, `${appUrl}/forgot-password`);
        await this.emailService.sendEmail(cleanEmail, notice.subject, notice.html, notice.text).catch((error: any) => {
          this.logger.warn(`Account-exists notice was not accepted (code=${error?.code || 'unknown'}).`);
        });
      }
      // Same hashing cost as a real signup, so timing doesn't tell them apart either.
      await bcrypt.hash(dto.password, 10);
      return this.signupAcceptedResponse(cleanEmail);
    }

    const budget = await this.reserveAuthEmail(cleanEmail, 'verify');
    if (budget !== 'ok') throw this.tooManyAuthEmails(budget);

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(dto.password, salt);

    const verificationToken = crypto.randomBytes(32).toString('hex');
    const verificationTokenExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    try {
      await this.prisma.pendingRegistration.upsert({
        where: { email: cleanEmail },
        create: {
          email: cleanEmail,
          passwordHash,
          fullName: dto.fullName,
          tokenHash: this.hashOneTimeToken(verificationToken),
          expiresAt: verificationTokenExpiresAt,
        },
        update: {
          passwordHash,
          fullName: dto.fullName,
          tokenHash: this.hashOneTimeToken(verificationToken),
          expiresAt: verificationTokenExpiresAt,
        },
      });
    } catch (dbErr: any) {
      this.logger.error(`Pending registration persistence error: ${dbErr.message}`);
      throw new BadRequestException(
        'We could not start registration right now. Please try again in a moment.',
      );
    }

    const appUrl = getAppUrl();
    const verificationUrl = `${appUrl}/verify-email?token=${verificationToken}`;

    const email = verificationEmail(dto.fullName || 'Creator', verificationUrl);
    try {
      await this.emailService.sendEmail(
        cleanEmail,
        email.subject,
        email.html,
        email.text,
      );
    } catch (error) {
      if (error instanceof EmailDeliveryError) {
        this.logger.error(`Verification email was not accepted for pending registration (code=${error.code}).`);
        throw new ServiceUnavailableException({
          code: 'VERIFICATION_EMAIL_NOT_ACCEPTED',
          accountCreated: false,
          signupPending: true,
          message: 'We saved your signup request, but could not send the verification email. Please try resending it shortly.',
        });
      }
      throw error;
    }

    return this.signupAcceptedResponse(cleanEmail);
  }

  /** The one response a signup gets, whether or not the email already had an account. */
  private signupAcceptedResponse(email: string) {
    return {
      success: true,
      message: 'Your verification email was accepted for delivery.',
      deliveryStatus: 'accepted',
      accountCreated: false,
      signupPending: true,
      email,
    };
  }

  async verifyEmail(dto: VerifyEmailDto) {
    try {
      const pendingUser = await this.activatePendingRegistration(this.hashOneTimeToken(dto.token), dto.password);
      if (pendingUser) {
        // Accepted early access members land on Pro as soon as they sign up.
        await grantEarlyAccessPro(this.prisma as any, pendingUser.email).catch((error: any) => {
          this.logger.warn(`Early access grant check failed after signup (code=${error?.code || 'unknown'}).`);
        });
        const welcome = welcomeEmail();
        try {
          await this.emailService.sendEmail(pendingUser.email, welcome.subject, welcome.html, welcome.text);
        } catch (error: any) {
          this.logger.warn(`Welcome email was not accepted after activation (code=${error?.code || 'unknown'}).`);
        }
        return this.generateAuthResponse(pendingUser, true);
      }

      // Legacy fallback for verification links issued before pending-signup
      // activation was introduced. New registrations never create a User here.
      const user = await this.prisma.user.findFirst({
        where: {
          verificationToken: this.hashOneTimeToken(dto.token),
        },
      });

      if (!user) {
        throw new BadRequestException('This verification link is invalid or has already been used.');
      }

      if (user.verificationTokenExpiresAt && user.verificationTokenExpiresAt < new Date()) {
        throw new BadRequestException('This link has expired. Request a new one.');
      }

      const verifiedUser = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          emailVerified: true,
          emailVerifiedAt: new Date(),
          verificationToken: null,
          verificationTokenExpiresAt: null,
        },
      });
      // The token is unique and cleared above. Only the request that consumes
      // it can reach this send, keeping welcome delivery one-time.
      const welcome = welcomeEmail();
      try {
        await this.emailService.sendEmail(verifiedUser.email, welcome.subject, welcome.html, welcome.text);
      } catch (error: any) {
        this.logger.warn(`Welcome email was not accepted after verification (code=${error?.code || 'unknown'}).`);
      }
      return this.generateAuthResponse(verifiedUser, true);
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      this.logger.warn(`Verify email error: ${e}`);
      throw new BadRequestException('Couldn’t verify your email. Try again.');
    }

  }

  async resendVerification(dto: ResendVerificationDto) {
    const cleanEmail = dto.email.toLowerCase().trim();

    try {
      const pending = await this.prisma.pendingRegistration.findUnique({ where: { email: cleanEmail } });
      if (pending) {
        const budget = await this.reserveAuthEmail(cleanEmail, 'resend');
        if (budget !== 'ok') throw this.tooManyAuthEmails(budget);
        const verificationToken = crypto.randomBytes(32).toString('hex');
        const verificationTokenExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await this.prisma.pendingRegistration.update({
          where: { id: pending.id },
          data: { tokenHash: this.hashOneTimeToken(verificationToken), expiresAt: verificationTokenExpiresAt },
        });
        const verificationUrl = `${getAppUrl()}/verify-email?token=${verificationToken}`;
        const email = verificationEmail(pending.fullName || 'Creator', verificationUrl);
        await this.emailService.sendEmail(pending.email, email.subject, email.html, email.text);
        return {
          success: true,
          deliveryStatus: 'accepted',
          message: 'A new verification email was accepted for delivery. Check your inbox and spam folder.',
        };
      }

      // Compatibility for accounts created before pending registration was
      // introduced. No new unverified User rows are created by register().
      const user = await this.prisma.user.findUnique({ where: { email: cleanEmail } });

      // Always return the same generic response whether or not the account
      // exists, and whether or not it's already verified — avoids leaking
      // account existence to an unauthenticated caller.
      if (user && !user.emailVerified) {
        const budget = await this.reserveAuthEmail(cleanEmail, 'resend');
        if (budget !== 'ok') throw this.tooManyAuthEmails(budget);
        const verificationToken = crypto.randomBytes(32).toString('hex');
        const verificationTokenExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

        await this.prisma.user.update({
          where: { id: user.id },
          data: { verificationToken: this.hashOneTimeToken(verificationToken), verificationTokenExpiresAt },
        });

        const appUrl = getAppUrl();
        const verificationUrl = `${appUrl}/verify-email?token=${verificationToken}`;
        const email = verificationEmail(user.fullName || 'Creator', verificationUrl);
        await this.emailService.sendEmail(
          user.email,
          email.subject,
          email.html,
          email.text,
        );
        return {
          success: true,
          deliveryStatus: 'accepted',
          message: 'A new verification email was accepted for delivery. Check your inbox and spam folder.',
        };
      }
    } catch (e: any) {
      if (e instanceof HttpException && e.getStatus() === HttpStatus.TOO_MANY_REQUESTS) throw e;
      if (e instanceof EmailDeliveryError) {
        this.logger.error(`Verification resend was not accepted (code=${e.code}).`);
        throw new ServiceUnavailableException({
          code: 'VERIFICATION_EMAIL_NOT_ACCEPTED',
          message: 'We could not send the verification email right now. Please try again shortly.',
        });
      }
      this.logger.warn(`resendVerification lookup error: ${e.message}`);
    }

    return {
      success: true,
      message: 'If an eligible account exists, a new verification link has been requested. Check your inbox and spam folder.',
    };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const cleanEmail = dto.email.toLowerCase().trim();
    const passwordResetToken = crypto.randomBytes(32).toString('hex');
    const passwordResetExpiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    try {
      const user = await this.prisma.user.findUnique({ where: { email: cleanEmail } });
      // Over budget: send nothing and keep the current link valid, but answer
      // exactly as usual so the response reveals nothing about the account.
      if (user && (await this.reserveAuthEmail(cleanEmail, 'reset')) === 'ok') {
        await this.prisma.user.update({
          where: { id: user.id },
          data: { passwordResetToken: this.hashOneTimeToken(passwordResetToken), passwordResetExpiresAt },
        });

        const appUrl = getAppUrl();
        const resetUrl = `${appUrl}/reset-password?token=${passwordResetToken}`;
        const email = passwordResetEmail(resetUrl);
        await this.emailService.sendEmail(
          cleanEmail,
          email.subject,
          email.html,
          email.text,
        );
      }
    } catch (e: any) {
      this.logger.warn(`forgotPassword lookup error: ${e.message}`);
    }

    // Always return the same generic response whether or not the account
    // exists — this avoids leaking which emails are registered.
    return {
      success: true,
      message: 'If an account exists for that email, a password reset link has been sent.',
    };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { passwordResetToken: this.hashOneTimeToken(dto.token) },
    });

    if (!user || !user.passwordResetExpiresAt || user.passwordResetExpiresAt < new Date()) {
      throw new BadRequestException('This reset link has expired or was already used. Request a new one.');
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(dto.newPassword, salt);

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        passwordResetToken: null,
        passwordResetExpiresAt: null,
        // Revoke every session issued with the old password.
        sessionVersion: { increment: 1 },
      },
    });
    // A reset proves ownership, so it lifts any sign-in lock on the account.
    await this.clearFailedLogins(user.email.toLowerCase().trim());

    return {
      success: true,
      message: 'Password reset successfully! Please log in with your new password.',
    };
  }

  /** A bcrypt hash of a random value, compared against when no account exists. */
  static readonly TIMING_DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);

  /**
   * Security event for a failed sign-in, so brute force and credential
   * stuffing show up in logs. The email is a short SHA-256 prefix (enough to
   * group attempts on one account, not to recover it); the password is never
   * logged.
   */
  private logFailedLogin(email: string, reason: 'no_account' | 'bad_password' | 'no_password') {
    const account = crypto.createHash('sha256').update(email).digest('hex').slice(0, 12);
    this.logger.warn(JSON.stringify({ event: 'auth_login_failed', reason, account }));
  }

  /** Failed password sign-ins allowed per account in LOGIN_LOCK_WINDOW_MIN before a lock of the same length. */
  static readonly LOGIN_FAILURES_BEFORE_LOCK = 10;
  static readonly LOGIN_LOCK_WINDOW_MIN = 15;

  private loginLockKey(email: string) {
    return `login-account:${crypto.createHash('sha256').update(email).digest('hex').slice(0, 32)}`;
  }

  private canUseLockStore() {
    return typeof (this.prisma as any).$queryRaw === 'function' && typeof (this.prisma as any).$executeRaw === 'function';
  }

  /**
   * Per-account brute-force lock (OWASP A07), on top of the per-IP limit:
   * a distributed attack on one account is stopped after
   * LOGIN_FAILURES_BEFORE_LOCK failures. Applies to unknown emails too, so
   * the lock itself doesn't reveal which emails have accounts. Only password
   * sign-in is locked; password reset and TikTok sign-in still work, so a
   * real owner is never shut out. Counted in the shared ThrottleCounter
   * table; if it can't be read, sign-in proceeds (per-IP limits still apply).
   */
  private async lockQuery(sql: Prisma.Sql): Promise<{ seconds: number }[]> {
    try {
      return await this.prisma.$queryRaw<{ seconds: number }[]>(sql);
    } catch {
      return [];
    }
  }

  private async lockExec(sql: Prisma.Sql): Promise<void> {
    try {
      await this.prisma.$executeRaw(sql);
    } catch (e: any) {
      this.logger.warn(`Login lock counter unavailable: ${e?.message || e}`);
    }
  }

  private async assertAccountNotLocked(email: string): Promise<void> {
    if (!this.canUseLockStore()) return;
    const rows = await this.lockQuery(Prisma.sql`
      SELECT GREATEST(0, CEIL(EXTRACT(EPOCH FROM ("blockedUntil" - now()))))::int AS seconds
      FROM "ThrottleCounter" WHERE "key" = ${this.loginLockKey(email)} AND "blockedUntil" > now()`);
    if (rows.length) {
      const minutes = Math.max(1, Math.ceil(Number(rows[0].seconds) / 60));
      throw new HttpException(
        { statusCode: 429, code: 'ACCOUNT_TEMPORARILY_LOCKED', message: `Too many failed sign-ins for this account. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or reset your password.` },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async recordFailedLogin(email: string): Promise<void> {
    if (!this.canUseLockStore()) return;
    const key = this.loginLockKey(email);
    const windowMin: number = AuthService.LOGIN_LOCK_WINDOW_MIN;
    const max: number = AuthService.LOGIN_FAILURES_BEFORE_LOCK;
    await this.lockExec(Prisma.sql`
      INSERT INTO "ThrottleCounter" ("key", "hits", "expiresAt", "blockedUntil")
      VALUES (${key}, 1, now() + ${windowMin} * interval '1 minute', NULL)
      ON CONFLICT ("key") DO UPDATE SET
        "hits" = CASE WHEN "ThrottleCounter"."expiresAt" <= now() THEN 1 ELSE "ThrottleCounter"."hits" + 1 END,
        "expiresAt" = CASE WHEN "ThrottleCounter"."expiresAt" <= now() THEN now() + ${windowMin} * interval '1 minute' ELSE "ThrottleCounter"."expiresAt" END,
        "blockedUntil" = CASE
          WHEN "ThrottleCounter"."expiresAt" > now() AND "ThrottleCounter"."hits" + 1 >= ${max} THEN now() + ${windowMin} * interval '1 minute'
          ELSE "ThrottleCounter"."blockedUntil" END`);
    const locked = await this.lockQuery(Prisma.sql`SELECT 0 AS seconds FROM "ThrottleCounter" WHERE "key" = ${key} AND "blockedUntil" > now()`);
    if (locked.length) this.logger.warn(JSON.stringify({ event: 'auth_account_locked', account: key.slice(-12), minutes: windowMin }));
  }

  private async clearFailedLogins(email: string): Promise<void> {
    if (!this.canUseLockStore()) return;
    await this.lockExec(Prisma.sql`DELETE FROM "ThrottleCounter" WHERE "key" = ${this.loginLockKey(email)}`);
  }

  async login(dto: LoginDto) {
    const cleanEmail = dto.email.toLowerCase().trim();
    await this.assertAccountNotLocked(cleanEmail);

    let user: any;
    try {
      user = await this.prisma.user.findUnique({
        where: { email: cleanEmail },
      });
    } catch (err: any) {
      this.logger.error(`Prisma login lookup error: ${err.message}`);
      throw new BadRequestException('Sign-in isn’t available right now. Try again in a minute.');
    }

    if (!user) {
      // Same bcrypt cost as a real check, so response time doesn't reveal
      // whether an account exists for this email.
      await bcrypt.compare(dto.password, AuthService.TIMING_DUMMY_HASH);
      this.logFailedLogin(cleanEmail, 'no_account');
      await this.recordFailedLogin(cleanEmail);
      throw new UnauthorizedException('Invalid email address or password.');
    }

    const isPasswordValid = user.passwordHash ? await bcrypt.compare(dto.password, user.passwordHash) : false;
    if (!isPasswordValid) {
      this.logFailedLogin(cleanEmail, user.passwordHash ? 'bad_password' : 'no_password');
      await this.recordFailedLogin(cleanEmail);
      throw new UnauthorizedException('Invalid email address or password.');
    }

    if (!user.emailVerified) {
      throw new ForbiddenException('UNVERIFIED_EMAIL: Verify your email before you sign in.');
    }

    if (user.suspendedAt) {
      throw new ForbiddenException('ACCOUNT_SUSPENDED: This account is suspended. Contact support@oyinca.com.');
    }

    await this.clearFailedLogins(cleanEmail);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() },
    }).catch(() => {});

    return this.generateAuthResponse(user, dto.rememberMe !== false);
  }

  /**
   * Signing out ends every session for the account: bumping sessionVersion
   * makes JwtStrategy refuse all tokens issued before (OWASP A07, session
   * expiration). Only a valid, current token can do this, and failures are
   * swallowed so sign-out itself always succeeds.
   */
  async revokeSessions(token: string): Promise<boolean> {
    try {
      const payload: any = await this.jwtService.verifyAsync(token);
      if (!payload?.sub) return false;
      const result = await this.prisma.user.updateMany({
        where: { id: payload.sub, sessionVersion: payload.sv ?? 0 },
        data: { sessionVersion: { increment: 1 } },
      });
      return result.count > 0;
    } catch {
      return false;
    }
  }

  async generateAuthResponse(user: any, rememberMe: boolean = true) {
    let brandId = 'primary_brand';
    try {
      const membership = await this.prisma.organizationMember.findFirst({
        where: { userId: user.id },
        include: {
          organization: {
            include: { brands: { take: 1, orderBy: { createdAt: 'asc' } } }
          }
        }
      });
      if (membership?.organization?.brands?.[0]?.id) {
        brandId = membership.organization.brands[0].id;
      }
    } catch (e) {}

    const payload = { sub: user.id, email: user.email, brandId, sv: user.sessionVersion ?? 0 };
    const expiresInDays = rememberMe ? 30 : 1;
    const expiresIn = `${expiresInDays}d`;
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.fullName || user.email.split('@')[0],
        fullName: user.fullName,
        brandId,
        emailVerified: user.emailVerified ?? true,
      },
      // Security audit fix (3.5): still returned from the service (the
      // controller needs the raw value to set the httpOnly cookie), but
      // AuthController.login no longer echoes this back in the HTTP
      // response body -- see that method's comment for why.
      accessToken: this.jwtService.sign(payload, { expiresIn }),
      expiresAt,
      maxAgeMs: expiresInDays * 24 * 60 * 60 * 1000,
    };
  }

  async resolveTikTokUser(profile: { openId: string; unionId?: string; displayName?: string; avatarUrl?: string }) {
    const existing = await this.prisma.authIdentity.findUnique({
      where: { provider_providerAccountId: { provider: 'TIKTOK', providerAccountId: profile.openId } },
      include: { user: true },
    });
    if (existing) {
      await this.prisma.user.update({ where: { id: existing.userId }, data: { lastLogin: new Date() } });
      return { user: existing.user, created: false };
    }

    await this.featureFlags?.assertEnabled('NEW_SIGNUPS', 'New sign-ups are paused for now. Please try again later.');

    try {
      const user = await this.prisma.$transaction(async (tx) => {
      const suffix = crypto.createHash('sha256').update(profile.openId).digest('hex').slice(0, 24);
      const user = await tx.user.create({
        data: {
          email: `tiktok+${suffix}@identity.oyinca.invalid`,
          passwordHash: null,
          fullName: profile.displayName || 'TikTok creator',
          avatar: profile.avatarUrl,
          emailVerified: false,
          role: Role.OWNER,
          lastLogin: new Date(),
        },
      });
      const org = await tx.organization.create({
        data: {
          name: `${profile.displayName || 'TikTok'} Workspace`,
          slug: `tiktok-${suffix}`,
          ownerId: user.id,
          members: { create: { userId: user.id, role: Role.OWNER } },
          subscription: { create: { plan: PlanTier.FREE, status: SubscriptionStatus.ACTIVE } },
        },
      });
      await tx.brand.create({ data: { name: profile.displayName || 'My TikTok Brand', organizationId: org.id } });
      await tx.authIdentity.create({
        data: { userId: user.id, provider: 'TIKTOK', providerAccountId: profile.openId, providerUnionId: profile.unionId, profile },
      });
      return user;
      });
      return { user, created: true };
    } catch (error) {
      const winner = await this.prisma.authIdentity.findUnique({
        where: { provider_providerAccountId: { provider: 'TIKTOK', providerAccountId: profile.openId } },
        include: { user: true },
      });
      if (winner) return { user: winner.user, created: false };
      throw error;
    }
  }

  /** Weekly summary email on/off for the signed-in user's own row. */
  async setWeeklyDigestOptOut(userId: string, optOut: boolean) {
    await this.prisma.user.update({ where: { id: userId }, data: { weeklyDigestOptOut: optOut } });
    return { weeklyDigestOptOut: optOut };
  }

  async getMe(userId: string, sessionUser?: any) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { authIdentities: { where: { provider: 'TIKTOK' }, take: 1 } },
    });
    if (!user) throw new UnauthorizedException();
    const identity = user.authIdentities[0];
    const safe = this.toSafeUser({ ...user, authIdentities: undefined, brandId: sessionUser?.brandId });
    return {
      ...safe,
      tiktokIdentity: identity ? {
        displayName: (identity.profile as any)?.displayName || user.fullName,
        avatarUrl: (identity.profile as any)?.avatarUrl || user.avatar,
        username: (identity.profile as any)?.username || null,
        connected: true,
      } : null,
    };
  }

  /**
   * Strips sensitive/internal fields before a user record is ever sent to
   * the frontend (used by GET /auth/me).
   */
  toSafeUser(user: any) {
    const {
      passwordHash,
      verificationToken,
      verificationTokenExpiresAt,
      passwordResetToken,
      passwordResetExpiresAt,
      ...safe
    } = user;
    return safe;
  }

  /**
   * Drives the onboarding welcome modal + product tour state. Persisted on
   * the User row (not the JWT, which is signed at login time and can be
   * cached client-side for up to 30 days) so completion/skip is durable and
   * survives across devices and sessions.
   */
  async updateOnboarding(userId: string, dto: { completed?: boolean; skipped?: boolean; restart?: boolean }) {
    const data: any = {};

    if (dto.restart) {
      data.onboardingCompleted = false;
      data.onboardingSkipped = false;
      data.onboardingCompletedAt = null;
    } else {
      if (dto.completed) {
        data.onboardingCompleted = true;
        data.onboardingCompletedAt = new Date();
      }
      if (dto.skipped) {
        data.onboardingSkipped = true;
      }
    }

    const user = await this.prisma.user.update({ where: { id: userId }, data });
    return {
      hasCompletedOnboarding: user.onboardingCompleted,
      hasSkippedOnboarding: user.onboardingSkipped,
      onboardingCompletedAt: user.onboardingCompletedAt,
    };
  }

  /** Portable, secret-free copy of the customer's Oyinca workspace. */
  async exportAccount(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();
    const memberships = await this.prisma.organizationMember.findMany({
      where: { userId },
      include: {
        organization: {
          include: {
            brands: {
              include: {
                businessBrain: true,
                memoryEntries: true,
                products: true,
                mediaAssets: true,
                posts: { include: { targets: true, media: true } },
                socialAccounts: { select: { id: true, platform: true, platformAccountId: true, metadata: true, status: true, createdAt: true, updatedAt: true } },
              },
            },
          },
        },
      },
    });
    const kayoConversations = await this.prisma.kayoConversation.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      select: {
        title: true, status: true, createdAt: true,
        messages: { orderBy: { createdAt: 'asc' }, select: { role: true, content: true, createdAt: true } },
        attachments: { select: { blobUrl: true, createdAt: true, expiresAt: true } },
      },
    });
    return {
      exportedAt: new Date().toISOString(),
      account: this.toSafeUser(user),
      workspaces: memberships.map((membership) => ({ role: membership.role, ...membership.organization })),
      kayoConversations,
    };
  }

  /** Deletes a solo-owned account and its stored media. Paid subscriptions
   * and shared workspaces must be resolved first so deletion cannot keep
   * billing a now-inaccessible account or erase another member's work. */
  async deleteAccount(userId: string) {
    // The admin audit log is append-only (DB trigger), so an account that
    // performed admin actions can't be deleted out from under its history.
    const auditRows = (this.prisma as any).auditLog ? await this.prisma.auditLog.count({ where: { adminUserId: userId } }).catch(() => 0) : 0;
    if (auditRows > 0) {
      throw new BadRequestException('This account has admin actions in the audit log, so it can’t be deleted. Contact support@oyinca.com.');
    }
    const owned = await this.prisma.organization.findMany({
      where: { ownerId: userId },
      include: {
        members: true,
        subscription: true,
        brands: { include: { mediaAssets: { include: { optimizedVersions: true } } } },
      },
    });
    if (owned.some((org) => org.members.some((member) => member.userId !== userId))) {
      throw new BadRequestException('Transfer or remove the other workspace members before deleting your account.');
    }
    if (owned.some((org) => org.subscription && org.subscription.plan !== PlanTier.FREE && ['ACTIVE', 'TRIALING', 'PAST_DUE'].includes(org.subscription.status))) {
      throw new BadRequestException('Cancel your paid subscription from Billing before deleting your account.');
    }

    const urls = owned.flatMap((org) => org.brands.flatMap((brand) => brand.mediaAssets.flatMap((asset) => [
      asset.blobUrl,
      ...asset.optimizedVersions.flatMap((version) => [version.blobUrl, version.thumbnailUrl]),
    ]))).filter((url): url is string => !!url);
    // Support screenshots the user attached to Kayo (rows go with the user; files must be removed here).
    const kayoFiles = await this.prisma.kayoAttachment.findMany({ where: { userId }, select: { blobUrl: true } });
    urls.push(...kayoFiles.map((file) => file.blobUrl));
    await Promise.allSettled(urls.map((url) => this.storageService.deleteFile(url)));

    await this.prisma.$transaction(async (tx) => {
      await tx.organization.deleteMany({ where: { ownerId: userId } });
      await tx.user.delete({ where: { id: userId } });
    });
    return { success: true };
  }
}
