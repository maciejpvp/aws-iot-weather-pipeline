import { animate, useMotionValue, useTransform, motion } from "motion/react";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { useLanguage } from "./i18n";
import { formatNumber } from "./weather";

// Observe changes made in system settings while the workspace is open.
const preference = matchMedia("(prefers-reduced-motion: reduce)");
function subscribe(listener: () => void) {
  preference.addEventListener("change", listener);
  return () => preference.removeEventListener("change", listener);
}
export function useReducedMotion() {
  return useSyncExternalStore(subscribe, () => preference.matches);
}

export const timing = {
  standard: [0.2, 0, 0, 1] as const,
  content: 0.2,
  value: 0.44,
  chart: 0.52,
  field: 550,
};

type Props = {
  value?: number | null;
  precision?: number;
  signed?: boolean;
};

// Only the text node subscribes to frames. Assistive technology reads the target.
export function AnimatedNumber({
  value,
  precision = 1,
  signed = false,
}: Props) {
  const language = useLanguage();
  const reduced = useReducedMotion();
  const valid = value != null && Number.isFinite(value);
  const current = useMotionValue(valid ? value : NaN);
  const format = (v: number) =>
    Number.isFinite(v) ? formatNumber(v, precision, signed) : "—";
  const displayed = useTransform(current, format);
  useLayoutEffect(() => {
    displayed.set(format(current.get()));
  }, [language, displayed, current]);
  const target = valid ? value : NaN;
  useLayoutEffect(() => {
    if (
      reduced ||
      !valid ||
      !Number.isFinite(current.get()) ||
      format(current.get()) === format(target)
    ) {
      current.set(target);
      return;
    }
    const animation = animate(current, target, {
      duration: timing.value,
      ease: timing.standard,
    });
    return () => animation.stop();
  }, [target, reduced, current, precision, signed]);
  return (
    <span className="numeric">
      <motion.span aria-hidden="true">{displayed}</motion.span>
      <span className="sr-only">{format(target)}</span>
    </span>
  );
}
