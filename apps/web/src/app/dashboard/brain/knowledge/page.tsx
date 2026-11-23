'use client';
import React from 'react';
import KnowledgeManager from '@/components/knowledge/KnowledgeManager';
import { brandFetch } from '@/lib/api';

/** This brand's own knowledge bank. Platform-wide points from Oyinca are added on top automatically. */
export default function KnowledgePage() {
  return (
    <KnowledgeManager
      request={brandFetch}
      base="/knowledge"
      title="Knowledge bank"
      subtitle="Research Oyinca can use when it writes."
      addSubtitle="Add research. Oyinca uses only the points you switch on, and only when they fit the post."
      backHref="/dashboard/brain"
      backLabel="Back to Oyinca Brain"
    />
  );
}
