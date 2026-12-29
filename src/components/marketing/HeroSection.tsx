import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowDown } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Container } from '../common/Container';
import { PrimaryButton, TextButton } from '../ui/Button';
import { TransactionVaultCanvas } from '../three/TransactionVaultCanvas';
import { VintageTransactionFolio } from './VintageTransactionFolio';
import {
  clamp01,
  computeHeroPhaseLabel,
  computeHeroScrollPhases,
} from '../three/transactionVaultMath';
import { PROOFLY_EASE } from '../../lib/motion';

const HERO_HEADLINE_WORDS = ['One', 'record.', 'Every', 'proof.'];

export const HeroSection: React.FC = () => {
  const stageContainerRef = useRef<HTMLElement>(null);
  const headlineLayerRef = useRef<HTMLDivElement>(null);
  const folioLayerRef = useRef<HTMLDivElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);

  const reducedMotion = Boolean(useReducedMotion());
  const scrollProgressRef = useRef(0);
  const pointerOffsetRef = useRef({ x: 0, y: 0 });
  const vaultWakeRef = useRef<(() => void) | null>(null);
  const [phaseMeta, setPhaseMeta] = useState(() => computeHeroPhaseLabel(0));

  useEffect(() => {
    let rafId = 0;

    const applyDomParallax = (progress: number) => {
      const phases = computeHeroScrollPhases(progress);
      const container = stageContainerRef.current;
      if (container) {
        container.setAttribute('data-scroll-progress', phases.clampedScroll.toFixed(3));
        container.setAttribute('data-explosion', phases.explosion.toFixed(3));
      }

      if (headlineLayerRef.current) {
        headlineLayerRef.current.style.transform = reducedMotion
          ? ''
          : `translate3d(0, ${phases.headlineParallaxY.toFixed(2)}px, 0) scale(${phases.headlineScale.toFixed(4)})`;
        headlineLayerRef.current.style.opacity = reducedMotion
          ? '1'
          : phases.headlineOpacity.toFixed(3);
      }

      if (folioLayerRef.current) {
        folioLayerRef.current.style.transform = reducedMotion
          ? ''
          : `translate3d(0, ${(-progress * 18).toFixed(2)}px, 0)`;
      }

      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${Math.max(0.08, phases.explosion).toFixed(4)})`;
      }

      const nextPhase = computeHeroPhaseLabel(progress);
      setPhaseMeta((prev) => (prev.index === nextPhase.index ? prev : nextPhase));
    };

    const measureScroll = () => {
      const el = stageContainerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const scrollableDistance = Math.max(1, el.offsetHeight - window.innerHeight);
      const progress = clamp01(-rect.top / scrollableDistance);
      if (Math.abs(scrollProgressRef.current - progress) < 0.001) return;
      scrollProgressRef.current = progress;
      applyDomParallax(progress);
      vaultWakeRef.current?.();
    };

    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        measureScroll();
      });
    };

    applyDomParallax(scrollProgressRef.current);
    measureScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [reducedMotion]);

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (reducedMotion || e.pointerType === 'touch') return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    pointerOffsetRef.current = {
      x: Math.max(-1, Math.min(1, nx)),
      y: Math.max(-1, Math.min(1, ny)),
    };
    vaultWakeRef.current?.();
  };

  const handlePointerLeave = () => {
    pointerOffsetRef.current = { x: 0, y: 0 };
    vaultWakeRef.current?.();
  };

  return (
    <section
      ref={stageContainerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      data-testid="proofly-hero-stage"
      data-scroll-progress="0.000"
      data-explosion="0.000"
      className="relative bg-ivory text-ink border-b border-neutral-border lg:min-h-[168vh]"
    >
      <div className="lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] lg:min-h-[680px] lg:max-h-[880px] w-full overflow-hidden">
        {/* Layer 0 (Behind 3D Assembly): Single-Line Calligraphic Headline with Subtle Crimson Emphasis */}
        <div
          ref={headlineLayerRef}
          className="relative lg:absolute lg:inset-x-0 lg:top-0 z-0 pt-8 sm:pt-10 lg:pt-8 pointer-events-none select-none will-change-transform"
          style={{ transformOrigin: 'left top' }}
        >
          <Container>
            <p className="font-mono text-xs tracking-[0.04em] text-violet font-medium mb-2 sm:mb-2.5">
              Transaction Evidence Workspace
            </p>
            <h1
              aria-label="One record. Every proof."
              className="font-calligraphic italic font-semibold text-[clamp(3.15rem,7.2vw,7.1rem)] leading-[0.94] tracking-[-0.02em] text-ink lg:whitespace-nowrap pointer-events-auto"
            >
              {HERO_HEADLINE_WORDS.map((word, index) => (
                <span key={word} className="inline-block overflow-hidden align-bottom mr-[0.22em] last:mr-0">
                  <motion.span
                    initial={reducedMotion ? false : { y: '108%', opacity: 0 }}
                    animate={{ y: '0%', opacity: 1 }}
                    transition={{
                      duration: 0.54,
                      delay: 0.05 * index,
                      ease: PROOFLY_EASE,
                    }}
                    className={`inline-block transition-transform duration-150 hover:-translate-y-1 ${
                      index >= 2 ? 'not-italic font-bold tracking-[-0.03em]' : ''
                    } ${index === 3 ? 'text-crimson' : 'text-ink'}`}
                  >
                    {word}
                  </motion.span>
                </span>
              ))}
            </h1>

            {/* Animated Calligraphic Crimson-to-Violet Flourish Rule */}
            <motion.div
              initial={reducedMotion ? false : { scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.62, delay: 0.24, ease: PROOFLY_EASE }}
              className="mt-2.5 h-[2px] w-52 origin-left bg-gradient-to-r from-crimson via-violet/70 to-transparent"
              aria-hidden="true"
            />
          </Container>
        </div>

        {/* Layer 1 (Foreground Depth): Procedural HDRI Brushed-Steel + Crimson/Violet 3D Vault */}
        <div className="relative h-[320px] sm:h-[420px] lg:h-auto lg:absolute lg:inset-0 z-10 pointer-events-none">
          <TransactionVaultCanvas
            scrollProgress={0}
            pointerOffset={{ x: 0, y: 0 }}
            reducedMotion={reducedMotion}
            scrollProgressRef={scrollProgressRef}
            pointerOffsetRef={pointerOffsetRef}
            wakeRenderRef={vaultWakeRef}
          />
        </div>

        {/* Layer 2 (Left Vertical Spine): Aesthetic Animated Vintage Transaction Folio + Bottom CTA */}
        <div className="relative lg:absolute lg:inset-x-0 lg:bottom-0 lg:top-[176px] z-20 pb-8 lg:pb-5 pointer-events-none flex flex-col justify-between">
          <Container className="flex flex-col justify-between h-full gap-4 lg:gap-3">
            <div ref={folioLayerRef} className="pointer-events-auto pt-2 lg:pt-2 will-change-transform">
              <VintageTransactionFolio reducedMotion={reducedMotion} />
            </div>

            <div className="max-w-xl pointer-events-auto">
              <p className="max-w-md text-sm sm:text-base leading-[1.55] text-slate pr-4 hover-steel-text">
                Invoices, payment receipts, courier slips, and customer threads unified around one canonical ledger anchor.
              </p>

              <div className="mt-3.5 flex flex-wrap items-center gap-3 sm:gap-4">
                <PrimaryButton size="lg" tone="crimson" to="/product" className="whitespace-nowrap">
                  Explore PROOFLY
                  <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-1" aria-hidden="true" />
                </PrimaryButton>
                <TextButton size="lg" to="/demo" className="kinetic-link whitespace-nowrap">
                  Open Live Demo
                </TextButton>
                {import.meta.env.DEV && (
                  <TextButton size="sm" to="/__dev/feature-c-preview" className="kinetic-link whitespace-nowrap">
                    Merkle Preview
                  </TextButton>
                )}
              </div>

              <div className="mt-3.5 border-t border-neutral-border pt-2.5 max-w-xs">
                <div className="flex items-center justify-between gap-4 font-mono text-xs text-slate font-tabular">
                  <span>
                    <span className="text-crimson font-semibold">{phaseMeta.index}.</span> {phaseMeta.label}
                  </span>
                  <ArrowDown className="h-3.5 w-3.5 text-crimson/70 shrink-0" aria-hidden="true" />
                </div>
                <div className="mt-1.5 h-[2px] w-full bg-neutral-border overflow-hidden">
                  <div
                    ref={progressBarRef}
                    className="h-full w-full origin-left bg-gradient-to-r from-crimson to-violet will-change-transform"
                    style={{ transform: 'scaleX(0.08)' }}
                  />
                </div>
              </div>
            </div>
          </Container>
        </div>
      </div>
    </section>
  );
};
