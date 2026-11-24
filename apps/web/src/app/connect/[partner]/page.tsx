"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Check, Loader2, X } from "lucide-react";
import { Logo } from "@/components/logo";
import { apiFetch, isAuthenticated } from "@/lib/api";
import { rememberConnectDestination } from "@/lib/plan-intent";
import "@/styles/auth.css";

interface Preview { partner: string; name: string; canDo: string[]; cannotDo: string[] }

function ConnectInner() {
  const router = useRouter();
  const params = useParams<{ partner: string }>();
  const search = useSearchParams();
  const partner = params.partner;
  const redirectUri = search.get("redirect_uri") ?? "";
  const state = search.get("state") ?? "";
  const codeChallenge = search.get("code_challenge") ?? "";

  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Not signed in: go to Oyinca sign-in, then come straight back here to give permission.
    if (!isAuthenticated()) {
      rememberConnectDestination(`/connect/${partner}?${search.toString()}`);
      router.replace("/login");
      return;
    }
    apiFetch<Preview>(`/integrations/partner-connect/preview?partner=${encodeURIComponent(partner)}&redirectUri=${encodeURIComponent(redirectUri)}`)
      .then(setPreview)
      .catch(() => setError("This app can’t connect to Oyinca. Go back and try again."));
  }, [partner, redirectUri, router, search]);

  const allow = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch<{ redirectTo: string }>("/integrations/partner-connect/approve", {
        method: "POST",
        body: JSON.stringify({ partner, redirectUri, state, codeChallenge }),
      });
      window.location.assign(res.redirectTo);
    } catch {
      setError("Couldn’t connect. Try again.");
      setBusy(false);
    }
  };

  const cancel = () => {
    // The address was validated by the preview call, so it is safe to send the browser back.
    const to = new URL(redirectUri);
    to.searchParams.set("error", "access_denied");
    to.searchParams.set("state", state);
    window.location.assign(to.toString());
  };

  return (
    <div className="oy-auth-container">
      <div className="oy-auth-card">
        <Logo className="h-8" />
        {!preview && !error && (
          <p className="oy-auth-sub" role="status"><Loader2 className="inline h-4 w-4 animate-spin" /> Checking…</p>
        )}
        {error && <div role="alert" className="oy-auth-error"><span>{error}</span></div>}
        {preview && (
          <>
            <h1 className="oy-auth-heading">Connect {preview.name} to Oyinca</h1>
            <p className="oy-auth-sub">{preview.name} is asking to work with your Oyinca account.</p>
            <h2 className="mt-5 text-sm font-semibold">It will be able to</h2>
            <ul className="mt-2 space-y-2 text-sm">
              {preview.canDo.map((t) => (
                <li key={t} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t}</li>
              ))}
            </ul>
            <h2 className="mt-4 text-sm font-semibold">It will not be able to</h2>
            <ul className="mt-2 space-y-2 text-sm">
              {preview.cannotDo.map((t) => (
                <li key={t} className="flex gap-2"><X className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t}</li>
              ))}
            </ul>
            <p className="mt-4 text-sm" style={{ color: "var(--text-muted)" }}>
              Everything it sends waits in your approval queue until you approve it. You can disconnect it any time.
            </p>
            <div className="mt-6 flex flex-col gap-3">
              <button type="button" onClick={allow} disabled={busy} className="oy-auth-submit-btn" style={{ minHeight: 44 }}>
                {busy ? "Connecting…" : `Allow ${preview.name}`}
              </button>
              <button type="button" onClick={cancel} disabled={busy} className="oy-auth-switch-link" style={{ minHeight: 44, background: "none", border: 0, cursor: "pointer" }}>
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function ConnectPage() {
  return (
    <Suspense fallback={null}>
      <ConnectInner />
    </Suspense>
  );
}
