import Link from "next/link";
import { Monogram } from "@/components/logo";

export default function Footer() {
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
              <li><a href="#how-it-works">How it works</a></li>
              <li><a href="#control">Approval</a></li>
              <li><a href="#pricing">Pricing</a></li>
              <li><a href="#faq">FAQ</a></li>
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
