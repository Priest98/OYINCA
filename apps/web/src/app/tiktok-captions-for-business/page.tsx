import '@/styles/home.css';
import SeoLanding, { seoMetadata } from '@/components/landing/SeoLanding';
import { seoPage } from '@/components/landing/seo-pages';

const page = seoPage('tiktok-captions-for-business');
export const metadata = seoMetadata(page);

export default function TiktokCaptionsForBusinessPage() {
  return <SeoLanding page={page} />;
}
