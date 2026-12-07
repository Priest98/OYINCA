import type { Metadata } from 'next';

const OG_IMAGE = {
  url: '/og-kayo.jpg',
  width: 1200,
  height: 630,
  alt: 'Oyinca: your content, handled. Kayo, the Oyinca character, beside the headline.',
};

/**
 * A page's own link preview. Next merges openGraph/twitter shallowly, so a
 * page that sets only a title would otherwise share the home page's
 * title, description and URL.
 */
export function socialPreview(title: string, description: string, path: string): Pick<Metadata, 'openGraph' | 'twitter'> {
  const fullTitle = `${title} · Oyinca`;
  return {
    openGraph: { title: fullTitle, description, url: path, siteName: 'Oyinca', images: [OG_IMAGE], locale: 'en_US', type: 'website' },
    twitter: { card: 'summary_large_image', title: fullTitle, description, images: [OG_IMAGE.url] },
  };
}
