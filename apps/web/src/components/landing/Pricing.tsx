"use client";

import React, { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { getPlans } from "@/lib/billing";
import type { PlanEntitlements, PlanPricing, PlanTier } from "@/lib/billing";
import { formatPrice, type Currency } from "@/lib/currency";
import { GOOGLE_DRIVE_ENABLED } from "@/lib/featureFlags";

type PlansResponse = {
  plans: PlanEntitlements[];
  pricing: Record<PlanTier, Record<Currency, PlanPricing>>;
};

interface CardCopy {
  tier: PlanTier;
  badge?: string;
  heading: string;
  includes: string[];
  cta: string;
  highlighted?: boolean;
}

const CARD_COPY: Record<PlanTier, Omit<CardCopy, "tier">> = {
  FREE: {
    heading: "For one brand getting started on TikTok.",
    includes: [
      "Captions, hashtags and scheduling for TikTok",
      "You approve every post",
      "Post performance",
      "Learns your brand from your edits",
      ...(GOOGLE_DRIVE_ENABLED ? ["Google Drive folder sync"] : []),
    ],
    cta: "Start free",
  },
  PRO: {
    badge: "Most popular",
    heading: "For a business posting every week, with Autopilot when you want it.",
    includes: [
      "Everything in Free",
      "Autopilot: Oyinca plans and schedules, you OK TikTok posts in one tap",
      "Detailed analytics and activity log",
      "Deeper brand memory",
      "Faster processing",
    ],
    cta: "Choose Pro",
    highlighted: true,
  },
  CREATOR: {
    heading: "For creators and teams running more than one brand.",
    includes: [
      "Everything in Pro",
      "A command center for all your brands",
      "Insights across accounts",
      "More posts each month",
      "Separate memory for each brand",
    ],
    cta: "Choose Creator",
  },
  AGENCY: {
    heading: "For agencies managing clients in separate workspaces.",
    includes: [
      "Everything in Creator",
      "A workspace per client",
      "Team seats and client management",
      "Separate brand memory per client",
      "Agency overview and cross-client analytics",
    ],
    cta: "Choose Agency",
  },
};

const TIERS: PlanTier[] = ["FREE", "PRO", "CREATOR", "AGENCY"];
const PHONE_TIERS: PlanTier[] = ["PRO", "FREE", "CREATOR", "AGENCY"];
const PHONE_QUERY = "(max-width: 699px)";

/* Phones stack the plans with Pro first. The order changes in the markup, not
   with CSS, so reading and keyboard order match what is on screen. */
function usePhone(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(PHONE_QUERY);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(PHONE_QUERY).matches,
    () => false,
  );
}

function formatStorage(bytes: number): string {
  const gb = bytes / (1024 * 1024 * 1024);
  return gb >= 1 ? `${gb} GB` : `${Math.round(bytes / (1024 * 1024))} MB`;
}

function toByTier(data: PlansResponse): Record<PlanTier, PlanEntitlements> {
  const byTier = {} as Record<PlanTier, PlanEntitlements>;
  data.plans.forEach((p) => {
    byTier[p.tier] = p;
  });
  return byTier;
}

export default function Pricing({
  initialData,
  currency,
}: {
  initialData?: PlansResponse | null;
  currency: Currency;
}) {
  const [plans, setPlans] = useState<Record<PlanTier, PlanEntitlements> | null>(
    initialData ? toByTier(initialData) : null
  );
  const [pricing, setPricing] = useState<Record<
    PlanTier,
    Record<Currency, PlanPricing>
  > | null>(initialData?.pricing ?? null);
  const [loadError, setLoadError] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const phone = usePhone();

  const retryPlans = async () => {
    setRetrying(true);
    setLoadError(false);
    try {
      const data = await getPlans();
      setPlans(toByTier(data));
      setPricing(data.pricing);
    } catch {
      setLoadError(true);
    } finally {
      setRetrying(false);
    }
  };

  useEffect(() => {
    if (initialData) return;
    getPlans()
      .then((data) => {
        setPlans(toByTier(data));
        setPricing(data.pricing);
      })
      .catch(() => setLoadError(true));
  }, [initialData]);

  const dynamicLimits = (tier: PlanTier): string[] => {
    if (!plans) return [];
    const p = plans[tier];
    const acct = `${p.maxBrands === -1 ? "Unlimited" : p.maxBrands} workspace${p.maxBrands === 1 ? "" : "s"}`;
    const posts =
      p.maxMonthlyPosts === -1
        ? "Unlimited posts a month"
        : `${p.maxMonthlyPosts} posts a month`;
    const ai =
      p.maxMonthlyAiGenerations === -1
        ? "Unlimited AI drafts"
        : `${p.maxMonthlyAiGenerations} AI drafts a month`;
    const storage = `${formatStorage(p.maxStorageBytes)} storage`;
    return [acct, posts, ai, storage];
  };

  return (
    <section
      id="pricing"
      className="ls-band"
      aria-labelledby="pricing-title"
      data-pricing-currency={currency}
    >
      <div className="ls-container">
        <h2 id="pricing-title" className="ls-heading">Start free. Pay when you post more.</h2>
        <p className="ls-lede">Prices in {currency}.</p>

        {loadError && (
          <p className="ls-pricing-error" role="alert">
            Plan details could not load.{" "}
            <button type="button" disabled={retrying} onClick={retryPlans}>
              {retrying ? "Retrying\u2026" : "Try again"}
            </button>
          </p>
        )}

        <div className="ls-pricing-grid">
          {(phone ? PHONE_TIERS : TIERS).map((tier) => {
            const copy = CARD_COPY[tier];
            const price = pricing?.[tier]?.[currency];
            const amount = tier === "FREE"
              ? formatPrice(0, currency)
              : price?.newUserMonthly != null
                ? formatPrice(price.newUserMonthly, currency)
                : price?.regularMonthly != null
                  ? formatPrice(price.regularMonthly, currency)
                  : null;

            return (
              <article
                key={tier}
                data-tier={tier}
                className="ls-plan"
                data-featured={copy.highlighted || undefined}
                aria-labelledby={`plan-${tier}`}
              >
                {copy.badge && <span className="ls-plan-tag">{copy.badge}</span>}
                <h3 id={`plan-${tier}`}>{plans?.[tier]?.displayName || tier.charAt(0) + tier.slice(1).toLowerCase()}</h3>
                <p className="ls-plan-for">{copy.heading}</p>
                <p className="ls-plan-price">
                  <strong>{amount ?? "\u2014"}</strong>
                  {(tier === "FREE" || amount) && <span>{tier === "FREE" ? "forever" : "per month"}</span>}
                </p>
                {plans && (
                  <ul className="ls-plan-limits">
                    {dynamicLimits(tier).map((lim) => <li key={lim}>{lim}</li>)}
                  </ul>
                )}
                <ul className="ls-plan-features">
                  {copy.includes.map((feat) => (
                    <li key={feat}>
                      <Check className="h-4 w-4" aria-hidden="true" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
                <Link
                  href={`/register?plan=${tier}`}
                  className={`ls-btn ${copy.highlighted ? "ls-btn-primary" : "ls-btn-quiet"}`}
                >
                  {copy.cta}
                </Link>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
