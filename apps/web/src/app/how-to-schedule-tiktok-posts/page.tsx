import '@/styles/home.css';
import SeoLanding, { seoMetadata } from '@/components/landing/SeoLanding';
import { seoPage } from '@/components/landing/seo-pages';

const page = seoPage('how-to-schedule-tiktok-posts');
export const metadata = seoMetadata(page);

export default function HowToScheduleTiktokPostsPage() {
  return <SeoLanding page={page} />;
}
