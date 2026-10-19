import { redirect } from 'next/navigation';

/** The marketing admin moved inside the gated admin area. */
export default function MarketingAdminRedirect() {
  redirect('/dashboard/admin/marketing');
}
