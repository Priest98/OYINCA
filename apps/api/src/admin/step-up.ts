import { ForbiddenException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';

type StepUpPrisma = { user: { findUnique: (a: any) => Promise<any> } };

/**
 * Re-checks the admin's own password before an action with real money
 * consequences (a live Stripe Price or Paystack Plan). A stolen session
 * cookie alone can't change prices. 403, not 401: a wrong password must not
 * sign the admin out.
 */
export async function requireCurrentPassword(prisma: StepUpPrisma, userId: string, password: unknown): Promise<void> {
  if (typeof password !== 'string' || !password) {
    throw new ForbiddenException('Enter your password to confirm this change.');
  }
  const user = (await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } })) as { passwordHash: string | null } | null;
  if (!user?.passwordHash) {
    throw new ForbiddenException('Set a password on your account (Settings) before changing prices.');
  }
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    throw new ForbiddenException('That password isn’t right.');
  }
}
