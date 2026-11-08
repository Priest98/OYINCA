import '@/styles/home.css';
import SeoLanding, { seoMetadata } from '@/components/landing/SeoLanding';
import { seoPage } from '@/components/landing/seo-pages';

const page = seoPage('tiktok-scheduler-nigeria');
export const metadata = seoMetadata(page);

export default function TiktokSchedulerNigeriaPage() {
  return <SeoLanding page={page} />;
}
