import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import type { Lang } from '../lib/i18n.ts';

export interface TourStep {
  id: string;
  targetSelector: string;
  requiredTab?: 'dashboard' | 'ledger' | 'approvals' | 'details';
  titleEn: string;
  titleHi: string;
  bodyEn: string;
  bodyHi: string;
}

interface CoachmarksTourProps {
  open: boolean;
  lang: Lang;
  steps: TourStep[];
  onSwitchTab: (tab: 'dashboard' | 'ledger' | 'approvals' | 'details') => void;
  onFinish: () => void;
}

interface HighlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export const CoachmarksTour: React.FC<CoachmarksTourProps> = ({
  open,
  lang,
  steps,
  onSwitchTab,
  onFinish,
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<HighlightRect | null>(null);
  const [cardHeight, setCardHeight] = useState(210);
  const cardRef = useRef<HTMLDivElement>(null);

  const currentStep = steps[stepIndex];

  useEffect(() => {
    if (open) {
      setStepIndex(0);
    }
  }, [open]);

  // Ensure the required tab is active whenever step changes
  useEffect(() => {
    if (!open || !currentStep) return;
    if (currentStep.requiredTab) {
      onSwitchTab(currentStep.requiredTab);
    }
  }, [open, currentStep, onSwitchTab]);

  const findVisibleTarget = useCallback((selector: string): HTMLElement | null => {
    const matches = document.querySelectorAll<HTMLElement>(selector);
    for (const el of matches) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
    return null;
  }, []);

  const measureTarget = useCallback(() => {
    if (!open || !currentStep) {
      setRect(null);
      return;
    }
    const el = findVisibleTarget(currentStep.targetSelector);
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
  }, [open, currentStep, findVisibleTarget]);

  useEffect(() => {
    if (!open || !currentStep) return;

    // Wait briefly for tab content to mount, scroll into view, then measure
    const timer = setTimeout(() => {
      const el = findVisibleTarget(currentStep.targetSelector);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.top < 72 || r.bottom > window.innerHeight - 120) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
      measureTarget();
    }, 120);

    const timer2 = setTimeout(measureTarget, 380);

    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);
    return () => {
      clearTimeout(timer);
      clearTimeout(timer2);
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [open, currentStep, findVisibleTarget, measureTarget]);

  useLayoutEffect(() => {
    if (!open || !cardRef.current) return;
    const h = cardRef.current.getBoundingClientRect().height;
    if (h > 0 && Math.abs(h - cardHeight) > 2) {
      setCardHeight(h);
    }
  }, [open, stepIndex, lang, rect, cardHeight]);

  // Escape key closes tour cleanly
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onFinish();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onFinish]);

  if (!open || !currentStep) return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;

  // Compute exact spotlight, pointer arrow, and tooltip card geometry
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const cardWidth = Math.min(340, viewportW - 32);
  const gap = 18;

  let placement: 'bottom' | 'top' | 'center' = 'center';
  let tooltipTop = Math.max(80, Math.round(viewportH / 2 - cardHeight / 2));
  let tooltipLeft = Math.round((viewportW - cardWidth) / 2);

  let spotlightTop = 0;
  let spotlightLeft = 0;
  let spotlightWidth = 0;
  let spotlightHeight = 0;
  let targetCenterX = viewportW / 2;
  let arrowOffsetX = cardWidth / 2;
  let pinTop = 0;

  if (rect) {
    spotlightTop = Math.max(4, rect.top - 6);
    spotlightLeft = Math.max(4, rect.left - 6);
    spotlightWidth = Math.min(viewportW - spotlightLeft - 4, rect.width + 12);
    spotlightHeight = rect.height + 12;

    const spotlightBottom = spotlightTop + spotlightHeight;
    const spaceBelow = viewportH - spotlightBottom;
    const spaceAbove = spotlightTop;
    const preferAbove = spaceBelow < cardHeight + gap + 16 && spaceAbove > cardHeight + gap + 16;

    placement = preferAbove ? 'top' : 'bottom';
    tooltipTop = preferAbove
      ? Math.max(16, spotlightTop - cardHeight - gap)
      : Math.min(viewportH - cardHeight - 16, spotlightBottom + gap);

    targetCenterX = rect.left + rect.width / 2;
    const centeredLeft = targetCenterX - cardWidth / 2;
    tooltipLeft = Math.max(16, Math.min(viewportW - cardWidth - 16, centeredLeft));

    // Align the pointer beak exactly with targetCenterX (clamped safely inside card corners)
    arrowOffsetX = Math.max(22, Math.min(cardWidth - 22, targetCenterX - tooltipLeft));
    pinTop = placement === 'bottom' ? spotlightBottom : spotlightTop;
  }

  // Tip coordinates of the card's beak for drawing a clean connector if ever offset from target center
  const beakTipX = tooltipLeft + arrowOffsetX;
  const beakTipY = placement === 'bottom' ? tooltipTop - 9 : tooltipTop + cardHeight + 9;
  const needsConnector = rect !== null && Math.abs(beakTipX - targetCenterX) > 4;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Guided app tour"
      className="fixed inset-0 z-50 print:hidden"
    >
      {/* Clickable dismissal layer (transparent when spotlight cutout provides the backdrop) */}
      <div
        className={`fixed inset-0 ${rect ? 'bg-transparent' : 'bg-slate-900/60'}`}
        onClick={onFinish}
        aria-hidden="true"
      />

      {/* True cutout spotlight ring keeping the exact target 100% bright & clear */}
      {rect && (
        <>
          <div
            aria-hidden="true"
            className="fixed rounded-xl border-2 border-white shadow-[0_0_0_4px_rgba(29,78,216,0.95),0_0_0_9999px_rgba(15,23,42,0.58)] pointer-events-none transition-all duration-200"
            style={{
              top: spotlightTop,
              left: spotlightLeft,
              width: spotlightWidth,
              height: spotlightHeight,
            }}
          />

          {/* Pulsing pinpoint beacon directly at the exact target location */}
          <div
            aria-hidden="true"
            className="fixed z-20 pointer-events-none -translate-x-1/2 -translate-y-1/2 transition-all duration-200"
            style={{
              top: pinTop,
              left: Math.max(12, Math.min(viewportW - 12, targetCenterX)),
            }}
          >
            <span className="absolute inset-0 rounded-full bg-[#1D4ED8] opacity-75 animate-ping" />
            <span className="relative block w-3.5 h-3.5 rounded-full bg-[#1D4ED8] border-2 border-white shadow-md" />
          </div>

          {/* Crisp SVG guide line if target center is near screen edge beyond card corner clamp */}
          {needsConnector && (
            <svg
              aria-hidden="true"
              className="fixed inset-0 z-10 pointer-events-none w-full h-full"
            >
              <line
                x1={beakTipX}
                y1={beakTipY}
                x2={Math.max(12, Math.min(viewportW - 12, targetCenterX))}
                y2={pinTop}
                stroke="#1D4ED8"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </svg>
          )}
        </>
      )}

      {/* Coachmark Tooltip Card with Exact Directional Pointer Arrow */}
      <div
        ref={cardRef}
        className="fixed z-20 rounded-2xl bg-white border-2 border-[#1D4ED8]/25 shadow-2xl p-5 space-y-3.5 transition-all duration-200"
        style={{
          top: tooltipTop,
          left: tooltipLeft,
          width: cardWidth,
        }}
      >
        {/* Directional Pointer Beak (Up when below target, Down when above target) */}
        {rect && placement === 'bottom' && (
          <div
            aria-hidden="true"
            className="absolute -top-[10px] w-4 h-4 bg-white border-t-2 border-l-2 border-[#1D4ED8]/25 rotate-45 -translate-x-1/2"
            style={{ left: arrowOffsetX }}
          />
        )}
        {rect && placement === 'top' && (
          <div
            aria-hidden="true"
            className="absolute -bottom-[10px] w-4 h-4 bg-white border-b-2 border-r-2 border-[#1D4ED8]/25 rotate-45 -translate-x-1/2"
            style={{ left: arrowOffsetX }}
          />
        )}

        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-xs font-mono font-semibold text-[#1D4ED8] tabular-nums">
              {lang === 'hi'
                ? `Step ${stepIndex + 1} / ${steps.length}`
                : `Step ${stepIndex + 1} of ${steps.length}`}
            </div>
            <h3 className="text-base font-bold text-slate-900 mt-0.5">
              {lang === 'hi' ? currentStep.titleHi : currentStep.titleEn}
            </h3>
          </div>
          <button
            type="button"
            onClick={onFinish}
            aria-label="Close tour"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-sm text-slate-600 leading-relaxed">
          {lang === 'hi' ? currentStep.bodyHi : currentStep.bodyEn}
        </p>

        <div className="pt-2 flex items-center justify-between gap-2 border-t border-slate-200">
          <button
            type="button"
            onClick={onFinish}
            className="min-h-[40px] px-2.5 text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            {lang === 'hi' ? 'Skip Karein' : 'Skip'}
          </button>

          <div className="flex items-center gap-2">
            {!isFirst && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'Pichla' : 'Back'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLast) {
                  onFinish();
                } else {
                  setStepIndex((i) => Math.min(steps.length - 1, i + 1));
                }
              }}
              className="inline-flex items-center gap-1 min-h-[40px] px-4 py-1.5 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-blue-800 cursor-pointer"
            >
              <span>
                {isLast
                  ? lang === 'hi'
                    ? 'Samajh Gaya'
                    : 'Done'
                  : lang === 'hi'
                    ? 'Agla'
                    : 'Next'}
              </span>
              {!isLast && <ArrowRight className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
