import React, { createContext, useContext, useEffect, useRef, useState, useImperativeHandle, forwardRef } from "react";
import Lenis, { ScrollEventData } from "@/lib/lenis";

export interface SmoothScrollContextValue {
  lenis: Lenis | null;
  scrollTo: (target: number | HTMLElement, options?: { immediate?: boolean }) => void;
  scrollProgress: number;
}

const SmoothScrollContext = createContext<SmoothScrollContextValue>({
  lenis: null,
  scrollTo: () => {},
  scrollProgress: 0,
});

export const useLenis = () => useContext(SmoothScrollContext);

export interface SmoothScrollHandle {
  scrollTo: (target: number | HTMLElement, options?: { immediate?: boolean }) => void;
  scrollToBottom: (immediate?: boolean) => void;
  getContainer: () => HTMLDivElement | null;
  getLenis: () => Lenis | null;
}

interface SmoothScrollProps {
  children: React.ReactNode;
  className?: string;
  showScrollbar?: boolean;
}

export const SmoothScroll = forwardRef<SmoothScrollHandle, SmoothScrollProps>(({
  children,
  className = "",
  showScrollbar = false,
}, ref) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const lenisRef = useRef<Lenis | null>(null);
  const [scrollProgress, setScrollProgress] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    // Check prefers-reduced-motion per Constitution
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) return;

    const lenis = new Lenis({
      wrapper: el,
      duration: 1.15,
      smoothWheel: true,
      wheelMultiplier: 1.05,
    });

    lenisRef.current = lenis;

    const unbind = lenis.on("scroll", (data: ScrollEventData) => {
      setScrollProgress(data.progress);
    });

    return () => {
      unbind();
      lenis.destroy();
      lenisRef.current = null;
    };
  }, []);

  const scrollTo = (target: number | HTMLElement, options?: { immediate?: boolean }) => {
    if (lenisRef.current) {
      lenisRef.current.scrollTo(target, options);
    } else {
      const el = containerRef.current;
      if (!el) return;
      const top = typeof target === "number"
        ? target
        : el.scrollTop + target.getBoundingClientRect().top - el.getBoundingClientRect().top;
      el.scrollTop = top;
    }
  };

  const scrollToBottom = (immediate = false) => {
    const el = containerRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll > 0) {
      if (lenisRef.current) {
        lenisRef.current.scrollTo(maxScroll, { immediate });
      } else {
        el.scrollTop = maxScroll;
      }
    }
  };

  useImperativeHandle(ref, () => ({
    scrollTo,
    scrollToBottom,
    getContainer: () => containerRef.current,
    getLenis: () => lenisRef.current,
  }));

  return (
    <SmoothScrollContext.Provider value={{ lenis: lenisRef.current, scrollTo, scrollProgress }}>
      <div
        ref={containerRef}
        className={`relative overflow-y-auto [scroll-behavior:auto] ${showScrollbar ? "smooth-scroll-visible" : ""} ${className}`}
      >
        {children}

      </div>
    </SmoothScrollContext.Provider>
  );
});

SmoothScroll.displayName = "SmoothScroll";

export default SmoothScroll;
