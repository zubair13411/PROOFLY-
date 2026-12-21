import type { Transition, Variants } from 'motion/react';

export const PROOFLY_EASE = [0.16, 1, 0.3, 1] as const;

export const settleTransition: Transition = {
  duration: 0.28,
  ease: PROOFLY_EASE,
};

export const fastTransition: Transition = {
  duration: 0.14,
  ease: PROOFLY_EASE,
};

export const fadeSlideUp: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: settleTransition,
  },
};

export const staggerContainer: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.04,
      delayChildren: 0.02,
    },
  },
};

export const viewportRevealProps = {
  initial: 'hidden',
  whileInView: 'visible',
  viewport: { once: true, amount: 0.08 },
} as const;
