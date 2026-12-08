"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowRight, ArrowUp, Check, X } from "lucide-react";

export interface TourStep {
  target: string; // matches data-tour="..."
  title: string;
  description: string;
  onEnter?: () => void; // optional callback to auto-switch tabs
}

interface GameTourProps {
  storageKey: string;
  steps: TourStep[];
  forceRunToken?: number; // increment to manually replay tutorial
}

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export default function GameTour({
  storageKey,
  steps,
  forceRunToken = 0,
}: GameTourProps) {
  const [active, setActive] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<TargetRect | null>(null);

  const stepsRef = useRef(steps);
  useEffect(() => {
    stepsRef.current = steps;
  }, [steps]);

  // Auto-start ONLY ONCE for brand-new users
  useEffect(() => {
    if (stepsRef.current.length === 0) return;
    try {
      const seen = window.localStorage.getItem(storageKey);
      if (!seen) {
        const timer = setTimeout(() => {
          setStepIdx(0);
          setActive(true);
        }, 500);
        return () => clearTimeout(timer);
      }
    } catch {
      // Ignore if storage is restricted
    }
  }, [storageKey]);

  // Manual replay when user clicks "? Guide" / "How it works"
  useEffect(() => {
    if (forceRunToken > 0 && stepsRef.current.length > 0) {
      setStepIdx(0);
      setActive(true);
    }
  }, [forceRunToken]);

  const finishTour = useCallback(() => {
    setActive(false);
    setRect(null);
    try {
      window.localStorage.setItem(storageKey, "done");
    } catch {
      // Ignore
    }
  }, [storageKey]);

  const measureTarget = useCallback((idx: number) => {
    const currentStep = stepsRef.current[idx];
    if (!currentStep) return;

    const el = document.querySelector(
      `[data-tour="${currentStep.target}"]`
    ) as HTMLElement | null;

    if (!el) {
      setRect(null);
      return;
    }

    const r = el.getBoundingClientRect();
    setRect({
      top: r.top,
      left: r.left,
      width: r.width,
      height: r.height,
    });
  }, []);

  // Trigger optional tab switch, scroll cleanly, and track layout
  useEffect(() => {
    if (!active) return;
    const currentStep = stepsRef.current[stepIdx];
    if (!currentStep) return;

    if (currentStep.onEnter) {
      currentStep.onEnter();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    const scrollAndMeasure = () => {
      const el = document.querySelector(
        `[data-tour="${currentStep.target}"]`
      ) as HTMLElement | null;
      if (el && !currentStep.onEnter) {
        el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      }
      measureTarget(stepIdx);
    };

    const t1 = setTimeout(scrollAndMeasure, 140);
    const t2 = setTimeout(() => measureTarget(stepIdx), 450);

    const handleReposition = () => measureTarget(stepIdx);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") finishTour();
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [active, stepIdx, measureTarget, finishTour]);

  if (!active || !steps[stepIdx]) return null;

  const step = steps[stepIdx];
  const isLast = stepIdx === steps.length - 1;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const vh = typeof window !== "undefined" ? window.innerHeight : 768;

  const pad = 8;
  const placeAbove = rect ? rect.top > vh * 0.55 : false;
  const cardWidth = Math.min(350, vw - 24);
  const centerX = rect ? rect.left + rect.width / 2 : vw / 2;
  const clampedLeft = Math.max(
    12,
    Math.min(centerX - cardWidth / 2, vw - cardWidth - 12)
  );

  const cardTop = rect
    ? placeAbove
      ? Math.max(16, rect.top - 245)
      : Math.min(vh - 220, rect.top + rect.height + 54)
    : vh / 2 - 95;

  return (
    <div className="fixed inset-0 z-[2000] pointer-events-auto">
      {/* Subtle dark backdrop with crisp spotlight cutout */}
      {rect ? (
        <div
          className="fixed rounded-2xl border-4 border-[#ff6b35] pointer-events-none transition-all duration-300"
          style={{
            top: rect.top - pad,
            left: rect.left - pad,
            width: rect.width + pad * 2,
            height: rect.height + pad * 2,
            boxShadow: "0 0 0 9999px rgba(15, 23, 42, 0.62)",
          }}
        />
      ) : (
        <div className="fixed inset-0 bg-slate-900/62" />
      )}

      {/* Bouncing Game-Style Pointer Arrow */}
      {rect && (
        <div
          className="fixed z-[2002] pointer-events-none transition-all duration-300"
          style={{
            left: Math.max(20, Math.min(centerX - 18, vw - 52)),
            top: placeAbove
              ? Math.max(8, rect.top - 48)
              : Math.min(vh - 48, rect.top + rect.height + 12),
          }}
        >
          <div className="w-9 h-9 rounded-full bg-[#ff6b35] text-white border-2 border-slate-900 shadow-[2px_2px_0px_#1e293b] flex items-center justify-center animate-bounce">
            {placeAbove ? (
              <ArrowDown className="w-5 h-5 stroke-[3]" />
            ) : (
              <ArrowUp className="w-5 h-5 stroke-[3]" />
            )}
          </div>
        </div>
      )}

      {/* Compact Guide Card */}
      <div
        className="fixed z-[2003] nb-card bg-white p-4 space-y-3 transition-all duration-300"
        style={{
          top: cardTop,
          left: clampedLeft,
          width: cardWidth,
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <span className="inline-block text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-200 border border-slate-900 mb-1">
              Quick Guide • {stepIdx + 1} / {steps.length}
            </span>
            <h3 className="font-black text-sm sm:text-base text-slate-900 leading-snug">
              {step.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={finishTour}
            title="Skip Guide"
            className="p-1 rounded-lg border border-slate-300 hover:bg-slate-100 text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs font-semibold text-slate-700 leading-relaxed">
          {step.description}
        </p>

        <div className="flex items-center justify-between pt-1 border-t border-slate-200">
          <button
            type="button"
            onClick={finishTour}
            className="text-xs font-bold text-slate-500 hover:text-slate-900 underline cursor-pointer"
          >
            Skip Tutorial
          </button>

          <div className="flex items-center gap-2">
            {stepIdx > 0 && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                className="nb-btn bg-white text-slate-800 px-3 py-1.5 text-xs"
              >
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLast) finishTour();
                else setStepIdx((i) => i + 1);
              }}
              className="nb-btn bg-[#ff6b35] text-white px-3.5 py-1.5 text-xs inline-flex items-center gap-1"
            >
              {isLast ? (
                <>
                  Got It! <Check className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  Next <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}