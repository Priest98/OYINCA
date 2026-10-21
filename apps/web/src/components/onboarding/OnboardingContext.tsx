"use client";

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import { TOUR_STEPS, TOTAL_STEPS, TourStep } from './tourSteps';
import TourOverlay from './TourOverlay';

// New accounts land on the dashboard, whose "Get your first post out"
// checklist (components/kayo/FirstRun.tsx) carries setup from real server
// state. The guided page (/welcome, led by Kayo) is no longer forced on
// anyone; Settings can still restart it.
// The click-through product tour ('touring') stays reachable on demand via
// Settings > Help & Support > "Replay tour" (restartTour below).
type Phase = 'loading' | 'idle' | 'touring';

interface OnboardingContextValue {
  phase: Phase;
  currentStep: TourStep;
  stepIndex: number;
  totalSteps: number;
  startTour: () => void;
  skipTour: () => void;
  nextStep: () => void;
  prevStep: () => void;
  restartTour: () => void;
}

const OnboardingContext = createContext<OnboardingContextValue | null>(null);

export function useOnboarding() {
  return useContext(OnboardingContext);
}

export function OnboardingProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [phase, setPhase] = useState<Phase>('idle');
  const [stepIndex, setStepIndex] = useState(0);

  const goToStep = useCallback((index: number) => {
    const step = TOUR_STEPS[index];
    if (!step) return;
    setStepIndex(index);
    if (step.route && step.route !== pathname) {
      router.push(step.route);
    }
  }, [pathname, router]);

  const startTour = useCallback(() => {
    setPhase('touring');
    goToStep(0);
  }, [goToStep]);

  const skipTour = useCallback(() => {
    setPhase('idle');
    apiFetch('/auth/onboarding', { method: 'PATCH', body: JSON.stringify({ skipped: true }) }).catch(() => {});
  }, []);

  const finishTour = useCallback(() => {
    setPhase('idle');
    apiFetch('/auth/onboarding', { method: 'PATCH', body: JSON.stringify({ completed: true }) }).catch(() => {});
  }, []);

  const nextStep = useCallback(() => {
    if (stepIndex >= TOTAL_STEPS - 1) {
      finishTour();
      return;
    }
    goToStep(stepIndex + 1);
  }, [stepIndex, goToStep, finishTour]);

  const prevStep = useCallback(() => {
    if (stepIndex <= 0) return;
    goToStep(stepIndex - 1);
  }, [stepIndex, goToStep]);

  const restartTour = useCallback(() => {
    apiFetch('/auth/onboarding', { method: 'PATCH', body: JSON.stringify({ restart: true }) }).catch(() => {});
    setPhase('touring');
    goToStep(0);
  }, [goToStep]);

  // This provider sits at the dashboard layout level (same as
  // EngineEventsProvider) and wraps every /dashboard/* page. Without
  // memoizing this object, DashboardLayout state that has nothing to do with
  // onboarding (mobile drawer open/close, header scroll shrink) still forced
  // a brand-new `value` on every render, re-rendering every consumer
  // (TourOverlay and anything calling useOnboarding()) for no
  // reason. It still changes exactly when it should -- on phase/step/route
  // transitions -- since those are real dependencies below.
  const value: OnboardingContextValue = useMemo(() => ({
    phase,
    currentStep: TOUR_STEPS[stepIndex],
    stepIndex,
    totalSteps: TOTAL_STEPS,
    startTour,
    skipTour,
    nextStep,
    prevStep,
    restartTour,
  }), [phase, stepIndex, startTour, skipTour, nextStep, prevStep, restartTour]);

  return (
    <OnboardingContext.Provider value={value}>
      {children}
      {phase === 'touring' && (
        <TourOverlay
          step={TOUR_STEPS[stepIndex]}
          stepIndex={stepIndex}
          totalSteps={TOTAL_STEPS}
          onNext={nextStep}
          onPrev={prevStep}
          onSkip={skipTour}
          onFinish={finishTour}
        />
      )}
    </OnboardingContext.Provider>
  );
}
