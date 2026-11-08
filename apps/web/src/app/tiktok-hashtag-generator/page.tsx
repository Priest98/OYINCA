import '@/styles/home.css';
import SeoLanding, { seoMetadata } from '@/components/landing/SeoLanding';
import { seoPage } from '@/components/landing/seo-pages';

const page = seoPage('tiktok-hashtag-generator');
export const metadata = seoMetadata(page);

export default function TiktokHashtagGeneratorPage() {
  return <SeoLanding page={page} />;
}
