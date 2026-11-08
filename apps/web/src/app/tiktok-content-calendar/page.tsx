import '@/styles/home.css';
import SeoLanding, { seoMetadata } from '@/components/landing/SeoLanding';
import { seoPage } from '@/components/landing/seo-pages';

const page = seoPage('tiktok-content-calendar');
export const metadata = seoMetadata(page);

export default function TiktokContentCalendarPage() {
  return <SeoLanding page={page} />;
}
