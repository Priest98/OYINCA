import { permanentRedirect } from 'next/navigation';

/** Retired: the founding creators form is now the early access form. */
export default function FoundingCreatorsPage() {
  permanentRedirect('/early-access');
}
