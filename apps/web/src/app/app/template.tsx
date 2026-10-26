/**
 * Re-mounted on every /app navigation, so each new screen fades in. Opacity
 * only: a transform here would re-anchor the screens' fixed bars (the Review
 * action bar) to this wrapper while it animates.
 */
export default function AppTemplate({ children }: { children: React.ReactNode }) {
  return <div className="m-route">{children}</div>;
}
