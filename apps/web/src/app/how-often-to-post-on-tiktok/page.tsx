import '@/styles/home.css';
import SeoLanding, { seoMetadata } from '@/components/landing/SeoLanding';
import { seoPage } from '@/components/landing/seo-pages';

const page = seoPage('how-often-to-post-on-tiktok');
export const metadata = seoMetadata(page);

export default function HowOftenToPostOnTiktokPage() {
  return <SeoLanding page={page} />;
}
