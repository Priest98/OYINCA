import '@/styles/home.css';
import SeoLanding, { seoMetadata } from '@/components/landing/SeoLanding';
import { seoPage } from '@/components/landing/seo-pages';

const page = seoPage('oyinca-vs-buffer');
export const metadata = seoMetadata(page);

export default function OyincaVsBufferPage() {
  return <SeoLanding page={page} />;
}
