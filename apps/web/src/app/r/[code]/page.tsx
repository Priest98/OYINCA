import { redirect } from 'next/navigation';

/** Old referral links: the referral waitlist is retired, so they open the early access form. */
export default function ReferralRedirectPage() {
  redirect('/early-access');
}
