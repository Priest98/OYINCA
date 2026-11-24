import '@/styles/home.css';
import SeoLanding, { seoMetadata } from '@/components/landing/SeoLanding';
import { seoPage } from '@/components/landing/seo-pages';

const page = seoPage('tiktok-approval-workflow');
export const metadata = seoMetadata(page);

export default function TiktokApprovalWorkflowPage() {
  return <SeoLanding page={page} />;
}
