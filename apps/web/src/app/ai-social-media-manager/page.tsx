import '@/styles/home.css';
import SeoLanding, { seoMetadata } from '@/components/landing/SeoLanding';
import { seoPage } from '@/components/landing/seo-pages';

const page = seoPage('ai-social-media-manager');
export const metadata = seoMetadata(page);

export default function AiSocialMediaManagerPage() {
  return <SeoLanding page={page} />;
}
