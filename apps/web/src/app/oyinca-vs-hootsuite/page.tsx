import '@/styles/home.css';
import SeoLanding, { seoMetadata } from '@/components/landing/SeoLanding';
import { seoPage } from '@/components/landing/seo-pages';

const page = seoPage('oyinca-vs-hootsuite');
export const metadata = seoMetadata(page);

export default function OyincaVsHootsuitePage() {
  return <SeoLanding page={page} />;
}
