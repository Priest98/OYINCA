import Link from "next/link";
import { Monogram } from "@/components/logo";

export default function Footer({ onHome = true }: { onHome?: boolean } = {}) {
  const p = onHome ? '' : '/';
  return (
    <footer className="ls-footer">
      <div className="ls-container">
        <div className="ls-footer-grid">
          <div>
            <Link href="/" className="ls-brand" aria-label="Oyinca home">
              <Monogram className="h-6 w-6" aria-hidden="true" />
              <span translate="no">OYINCA</span>
            </Link>
            <p className="ls-footer-about">
              An AI social media manager for TikTok. Powered by Turaab Technology.
            </p>
          </div>
          <div>
            <h2>Product</h2>
            <ul>
              <li><a href={`${p}#how-it-works`}>How it works</a></li>
              <li><a href={`${p}#control`}>Approval</a></li>
              <li><a href={`${p}#pricing`}>Pricing</a></li>
              <li><a href={`${p}#faq`}>FAQ</a></li>
              <li><Link href="/demo">Watch the demo</Link></li>
            </ul>
          </div>
          <div>
            <h2>Guides</h2>
            <ul>
              <li><Link href="/tiktok-scheduler">TikTok scheduler</Link></li>
              <li><Link href="/tiktok-caption-generator">Caption generator</Link></li>
              <li><Link href="/ai-social-media-manager">AI social media manager</Link></li>
              <li><Link href="/tiktok-marketing-nigeria">For Nigerian businesses</Link></li>
              <li><Link href="/how-to-schedule-tiktok-posts">How to schedule TikTok posts</Link></li>
              <li><Link href="/tiktok-hashtag-generator">TikTok hashtag generator</Link></li>
              <li><Link href="/tiktok-content-calendar">TikTok content calendar and planner</Link></li>
              <li><Link href="/tiktok-scheduler-nigeria">TikTok scheduler for Nigeria</Link></li>
              <li><Link href="/tiktok-approval-workflow">TikTok approval workflow</Link></li>
              <li><Link href="/tiktok-captions-for-business">TikTok captions for business</Link></li>
              <li><Link href="/how-often-to-post-on-tiktok">How often to post on TikTok</Link></li>
            </ul>
          </div>
          <div>
            <h2>Compare</h2>
            <ul>
              <li><Link href="/oyinca-vs-buffer">Oyinca vs Buffer</Link></li>
              <li><Link href="/oyinca-vs-hootsuite">Oyinca vs Hootsuite</Link></li>
              <li><Link href="/oyinca-vs-tiktok-scheduler">Oyinca vs TikTok’s scheduler</Link></li>
            </ul>
          </div>
          <div>
            <h2>Account</h2>
            <ul>
              <li><Link href="/login">Sign in</Link></li>
              <li><Link href="/register?plan=FREE">Start free</Link></li>
            </ul>
          </div>
          <div>
            <h2>Legal and support</h2>
            <ul>
              <li><Link href="/privacy">Privacy Policy</Link></li>
              <li><Link href="/terms">Terms of Service</Link></li>
              <li><a href="mailto:hello@oyinca.com">hello@oyinca.com</a></li>
            </ul>
          </div>
        </div>
        <p className="ls-footer-bottom">&copy; {new Date().getFullYear()} Oyinca. All rights reserved.</p>
      </div>
    </footer>
  );
}
