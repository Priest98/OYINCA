'use client';
import React from 'react';
import KnowledgeManager from '@/components/knowledge/KnowledgeManager';
import { apiFetch } from '@/lib/api';

/**
 * Platform-wide knowledge bank (admin only). Points switched on here are used
 * for every brand's captions when they fit the post. The server enforces who
 * may view or change them (GET /admin/knowledge, PlatformAdminGuard).
 */
export default function AdminKnowledgePage() {
  return (
    <KnowledgeManager
      request={apiFetch}
      base="/admin/knowledge"
      title="Knowledge bank"
      subtitle="Research every brand's captions can use."
      addSubtitle="Add research for the whole platform. Only points you switch on are used, and only when they fit the post."
      backHref="/dashboard/admin"
      backLabel="Back to admin overview"
      scopeNote="Points switched on here are used for every brand on Oyinca. Read each one before you switch it on."
    />
  );
}
