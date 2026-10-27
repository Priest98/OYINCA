import '@/styles/home.css';
import SeoLanding, { seoMetadata } from '@/components/landing/SeoLanding';
import { seoPage } from '@/components/landing/seo-pages';

const page = seoPage('tiktok-marketing-nigeria');
export const metadata = seoMetadata(page);

export default function TiktokMarketingNigeriaPage() {
  return <SeoLanding page={page} />;
}
