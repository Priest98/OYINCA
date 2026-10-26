"use client";

import { useCallback, useEffect, useState } from "react";
import { isNativeApp } from "./native";

const STORAGE_KEY = "marketing_os_theme";

/**
 * Single source of truth for light/dark theme, shared by every route --
 * dashboard, landing page, sign in, sign up. Reads/writes the same
 * localStorage key the dashboard has always used, and keeps <html> in
 * sync so both the CSS-variable theme (globals.css's :root,.light / .dark
 * blocks) and Tailwind's `dark:` utilities agree everywhere, not just
 * inside the dashboard shell. Flipping the theme on any one page persists
 * for all the others.
 */
/** In the app, or on its /app screens, appearance follows the phone. */
export function followsSystem(): boolean {
  if (typeof window === "undefined") return false;
  return isNativeApp() || /^\/app(\/|$)/.test(window.location.pathname);
}

export function useTheme() {
  const [isDark, setIsDark] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    // The Android/iOS app (and its /app screens) follows the phone's own
    // Light/Dark setting instead of a separate in-app switch, as Apple's and
    // Google's guidelines ask. The website keeps its saved choice.
    if (followsSystem()) {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      const apply = () => setIsDark(mq.matches);
      apply();
      setMounted(true);
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
    const saved = localStorage.getItem(STORAGE_KEY);
    // Light by default, matching the landing page; dark only when chosen.
    setIsDark(saved === "dark");
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    const root = document.documentElement;
    root.classList.remove("dark", "light");
    root.classList.add(isDark ? "dark" : "light");
  }, [isDark, mounted]);

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => {
      const next = !prev;
      localStorage.setItem(STORAGE_KEY, next ? "dark" : "light");
      return next;
    });
  }, []);

  return { isDark, toggleTheme, mounted };
}
