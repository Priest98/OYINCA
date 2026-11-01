import { permanentRedirect } from 'next/navigation';

/** Retired: the founding members form is now the early access form. */
export default function FoundingPage() {
  permanentRedirect('/early-access');
}
