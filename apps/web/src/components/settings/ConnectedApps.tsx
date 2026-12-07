"use client";

import React, { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";

interface Connection {
  id: string;
  partner: string;
  label: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
}

/** Apps the user has allowed to send clips into their approval queue. Shows nothing until one is connected. */
export default function ConnectedApps() {
  const [items, setItems] = useState<Connection[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    apiFetch<Connection[]>("/integrations/partner-tokens")
      .then((rows) => setItems(rows.filter((r) => r.partner !== "personal" && !r.revokedAt && new Date(r.expiresAt).getTime() > Date.now())))
      .catch(() => setItems([]));
  }, []);
  useEffect(load, [load]);

  const disconnect = async (id: string) => {
    setBusyId(id);
    setError("");
    try {
      await apiFetch(`/integrations/partner-tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
      load();
    } catch {
      setError("Couldn’t disconnect. Try again.");
    } finally {
      setBusyId(null);
    }
  };

  if (!items?.length) return null;
  return (
    <div className="exec-card card-pad space-y-4">
      <div className="space-y-1">
        <h3 className="text-h3" style={{ color: "var(--text-primary)" }}>Connected apps</h3>
        <p className="text-body-sm" style={{ color: "var(--text-secondary)" }}>
          These apps can send clips to your approval queue. They can’t post. Nothing goes out until you approve it.
        </p>
      </div>
      <ul className="divide-y" style={{ borderColor: "var(--card-border)" }}>
        {items.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-body-sm font-semibold" style={{ color: "var(--text-primary)" }}>{c.label}</p>
              <p className="text-caption" style={{ color: "var(--text-muted)" }}>
                {c.lastUsedAt ? `Last used ${new Date(c.lastUsedAt).toLocaleDateString()}` : "Not used yet"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => disconnect(c.id)}
              disabled={busyId === c.id}
              className="btn-secondary touch-target rounded-[var(--radius-md)] px-4 py-2.5 text-xs font-bold"
            >
              {busyId === c.id ? "Disconnecting…" : "Disconnect"}
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="text-caption" style={{ color: "var(--danger, #b42318)" }}>{error}</p>}
    </div>
  );
}
