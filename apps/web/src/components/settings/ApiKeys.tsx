"use client";

import React, { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";

interface ApiKey {
  id: string;
  partner: string;
  label: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
}

interface IssuedKey {
  id: string;
  token: string;
  expiresAt: string;
}

const SCOPES = ["accounts:read", "submissions:create"];

/**
 * Personal API keys for n8n, scripts and AI agents. A key can list accounts and send videos to Review; it can't post.
 * The key is shown once, right after it is made; the server keeps only its hash.
 */
export default function ApiKeys() {
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [issued, setIssued] = useState<IssuedKey | null>(null);
  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    apiFetch<ApiKey[]>("/integrations/partner-tokens")
      .then((rows) =>
        setKeys(rows.filter((r) => r.partner === "personal" && !r.revokedAt && new Date(r.expiresAt).getTime() > Date.now())),
      )
      .catch(() => setKeys([]));
  }, []);
  useEffect(load, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError("");
    setCopied(false);
    try {
      const res = await apiFetch<IssuedKey>("/integrations/partner-tokens", {
        method: "POST",
        body: JSON.stringify({ label: name.trim() || "API key", scopes: SCOPES, ttlDays: 365 }),
      });
      setIssued(res);
      setName("");
      load();
    } catch {
      setError("Couldn’t create a key. Try again.");
    } finally {
      setCreating(false);
    }
  };

  const copy = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      setCopied(true);
    } catch {
      setError("Couldn’t copy. Select the key and copy it.");
    }
  };

  const revoke = async (id: string) => {
    setBusyId(id);
    setError("");
    try {
      await apiFetch(`/integrations/partner-tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (issued?.id === id) setIssued(null);
      load();
    } catch {
      setError("Couldn’t revoke. Try again.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="exec-card card-pad space-y-5">
      <div className="space-y-1">
        <h3 className="text-h3" style={{ color: "var(--text-primary)" }}>API keys</h3>
        <p className="text-body-sm" style={{ color: "var(--text-secondary)" }}>
          Connect n8n, your own scripts or an AI agent. A key can send videos to Review. It can’t post: nothing goes out until you approve it.
        </p>
      </div>

      <form onSubmit={create} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Input
            label="Key name"
            placeholder="n8n"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Button type="submit" loading={creating}>{creating ? "Creating…" : "Create key"}</Button>
      </form>

      {issued && (
        <div className="space-y-2 rounded-[var(--radius-md)] border p-4" style={{ background: "var(--surface-recessed)", borderColor: "var(--border-subtle)" }} role="status">
          <p className="text-body-sm font-semibold" style={{ color: "var(--text-primary)" }}>
            Copy this key now. You won’t see it again.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              readOnly
              aria-label="New API key"
              value={issued.token}
              onFocus={(e) => e.currentTarget.select()}
              className="input-field w-full px-3.5 py-3 text-body font-mono"
            />
            <Button type="button" variant="secondary" onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
          </div>
          <p className="text-caption" style={{ color: "var(--text-muted)" }}>
            Send it as <code>Authorization: Bearer &lt;key&gt;</code>. It expires {new Date(issued.expiresAt).toLocaleDateString()}.
          </p>
        </div>
      )}

      {!!keys?.length && (
        <ul className="divide-y" style={{ borderColor: "var(--card-border)" }}>
          {keys.map((k) => (
            <li key={k.id} className="flex items-center justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-body-sm font-semibold" style={{ color: "var(--text-primary)" }}>{k.label}</p>
                <p className="text-caption" style={{ color: "var(--text-muted)" }}>
                  {k.lastUsedAt ? `Last used ${new Date(k.lastUsedAt).toLocaleDateString()}` : "Not used yet"} · Expires{" "}
                  {new Date(k.expiresAt).toLocaleDateString()}
                </p>
              </div>
              <Button type="button" variant="secondary" size="md" onClick={() => revoke(k.id)} loading={busyId === k.id}>
                {busyId === k.id ? "Revoking…" : "Revoke"}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {error && <p role="alert" className="text-caption" style={{ color: "var(--accent-error)" }}>{error}</p>}
    </div>
  );
}
