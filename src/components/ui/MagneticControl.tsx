import React, { useRef } from 'react';
import { motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react';
import { computeMagneticOffset } from '../three/transactionVaultMath';

interface MagneticControlProps {
  children: React.ReactNode;
  maxPullPx?: number;
  className?: string;
}

export const MagneticControl: React.FC<MagneticControlProps> = ({
  children,
  maxPullPx = 8,
  className = '',
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const x = useSpring(rawX, { stiffness: 460, damping: 30, mass: 0.35 });
  const y = useSpring(rawY, { stiffness: 460, damping: 30, mass: 0.35 });

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (reducedMotion || e.pointerType === 'touch' || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const offset = computeMagneticOffset(e.clientX, e.clientY, rect, maxPullPx);
    rawX.set(offset.x);
    rawY.set(offset.y);
  };

  const handlePointerLeave = () => {
    rawX.set(0);
    rawY.set(0);
  };

  return (
    <motion.div
      ref={ref}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      style={reducedMotion ? undefined : { x, y }}
      className={`inline-flex ${className}`}
    >
      {children}
    </motion.div>
  );
};
