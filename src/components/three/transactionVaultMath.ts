export interface PartVectorOffset {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
}

export interface HeroScrollPhases {
  clampedScroll: number;
  explosion: number;
  headlineParallaxY: number;
  headlineScale: number;
  headlineOpacity: number;
  assemblyRotationX: number;
  assemblyRotationY: number;
  guidePinsScale: number;
  parts: {
    outerFrame: PartVectorOffset;
    invoicePlate: PartVectorOffset;
    paymentRing: PartVectorOffset;
    courierBlade: PartVectorOffset;
    commsPlate: PartVectorOffset;
    coreSeal: PartVectorOffset;
  };
}

export interface MagneticBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function computeHeroScrollPhases(scrollProgress: number): HeroScrollPhases {
  const s = clamp01(scrollProgress);
  const e = smoothstep(0.04, 0.86, s);
  const cleanZero = (n: number) => (n === 0 ? 0 : n);

  return {
    clampedScroll: s,
    explosion: e,
    headlineParallaxY: cleanZero(Number((-108 * s).toFixed(2))),
    headlineScale: Number((1 - 0.045 * s).toFixed(4)),
    headlineOpacity: Number((1 - smoothstep(0.76, 1.0, s) * 0.38).toFixed(4)),
    assemblyRotationX: 0.16 - e * 0.24,
    assemblyRotationY: -0.34 + e * 0.88,
    guidePinsScale: 1 + e * 0.44,
    parts: {
      outerFrame: {
        x: cleanZero(-0.22 * e),
        y: cleanZero(0.24 * e),
        z: cleanZero(-0.95 * e),
        rx: cleanZero(-0.08 * e),
        ry: cleanZero(-0.2 * e),
        rz: 0,
      },
      invoicePlate: {
        x: cleanZero(-1.42 * e),
        y: cleanZero(0.82 * e),
        z: cleanZero(0.42 * e),
        rx: cleanZero(0.1 * e),
        ry: cleanZero(0.22 * e),
        rz: cleanZero(0.09 * e),
      },
      paymentRing: {
        x: cleanZero(1.46 * e),
        y: cleanZero(0.54 * e),
        z: cleanZero(0.88 * e),
        rx: cleanZero(0.34 * e),
        ry: cleanZero(-0.24 * e),
        rz: cleanZero(-0.15 * e),
      },
      courierBlade: {
        x: cleanZero(1.18 * e),
        y: cleanZero(-0.94 * e),
        z: cleanZero(0.52 * e),
        rx: cleanZero(-0.18 * e),
        ry: cleanZero(-0.16 * e),
        rz: cleanZero(-0.12 * e),
      },
      commsPlate: {
        x: cleanZero(-1.16 * e),
        y: cleanZero(-0.88 * e),
        z: cleanZero(-0.34 * e),
        rx: cleanZero(0.14 * e),
        ry: cleanZero(0.2 * e),
        rz: cleanZero(-0.08 * e),
      },
      coreSeal: {
        x: 0,
        y: cleanZero(0.08 * e),
        z: cleanZero(1.04 * e),
        rx: cleanZero(0.28 * e),
        ry: cleanZero(1.15 * e),
        rz: cleanZero(0.18 * e),
      },
    },
  };
}

export function computeHeroPhaseLabel(scrollProgress: number): {
  index: string;
  label: string;
} {
  const s = clamp01(scrollProgress);
  if (s < 0.22) {
    return { index: '01', label: 'Unified Transaction Assembly' };
  }
  if (s < 0.68) {
    return { index: '02', label: 'Evidence Plates Separating' };
  }
  return { index: '03', label: 'SHA-256 Verification Core Exposed' };
}

export function computeMagneticOffset(
  cursorX: number,
  cursorY: number,
  bounds: MagneticBounds,
  maxPullPx = 9
): { x: number; y: number } {
  if (
    !Number.isFinite(cursorX) ||
    !Number.isFinite(cursorY) ||
    bounds.width <= 0 ||
    bounds.height <= 0
  ) {
    return { x: 0, y: 0 };
  }

  const centerX = bounds.left + bounds.width / 2;
  const centerY = bounds.top + bounds.height / 2;

  const normX = Math.max(-1, Math.min(1, (cursorX - centerX) / (bounds.width / 2)));
  const normY = Math.max(-1, Math.min(1, (cursorY - centerY) / (bounds.height / 2)));

  return {
    x: Number((normX * maxPullPx).toFixed(2)),
    y: Number((normY * maxPullPx).toFixed(2)),
  };
}
