import '@/styles/home.css';
import SeoLanding, { seoMetadata } from '@/components/landing/SeoLanding';
import { seoPage } from '@/components/landing/seo-pages';

const page = seoPage('oyinca-vs-tiktok-scheduler');
export const metadata = seoMetadata(page);

export default function OyincaVsTiktokSchedulerPage() {
  return <SeoLanding page={page} />;
}
