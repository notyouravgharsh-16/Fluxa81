"use client";

import { motion, useSpring, useMotionValue, useTransform } from "framer-motion";
import { useEffect, useState } from "react";

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mql.matches);
    const handler = (e: MediaQueryListEvent) => setReduced(e.matches);
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, []);
  return reduced;
}

export function PremiumAnimatedBackground() {
  const [mounted, setMounted] = useState(false);
  const reducedMotion = useReducedMotion();
  const mouseX = useMotionValue(0.5);
  const mouseY = useMotionValue(0.5);

  const springConfig = { damping: 40, stiffness: 80 };
  const springX = useSpring(mouseX, springConfig);
  const springY = useSpring(mouseY, springConfig);

  const dx = useTransform(springX, [0, 1], [-15, 15]);
  const dy = useTransform(springY, [0, 1], [-15, 15]);

  useEffect(() => {
    setMounted(true);
    if (reducedMotion) return;

    // Check for touch / mobile screen to avoid useless mouse listener
    const isMobile = window.matchMedia("(max-width: 768px)").matches || "ontouchstart" in window;
    if (isMobile) return;

    const handleMouseMove = (e: MouseEvent) => {
      mouseX.set(e.clientX / window.innerWidth);
      mouseY.set(e.clientY / window.innerHeight);
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    return () => window.removeEventListener("mousemove", handleMouseMove);
  }, [mouseX, mouseY, reducedMotion]);

  if (!mounted) return <div className="fixed inset-0 bg-background" />;

  // Static background for reduced motion
  if (reducedMotion) {
    return (
      <div className="fixed inset-0 -z-10 bg-background pointer-events-none">
        <div 
          className="absolute inset-0 opacity-[0.02]"
          style={{
            backgroundImage: `linear-gradient(hsl(var(--accent-cyan) / 0.15) 1px, transparent 1px), linear-gradient(90deg, hsl(var(--accent-cyan) / 0.15) 1px, transparent 1px)`,
            backgroundSize: '60px 60px',
          }}
        />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_0%,hsl(var(--background))_100%)]" />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 -z-10 overflow-hidden bg-background pointer-events-none">
      {/* Grid Pattern */}
      <motion.div 
        className="absolute inset-0 opacity-[0.025] animate-grid-scroll will-change-transform"
        style={{
          backgroundImage: `linear-gradient(hsl(var(--accent-cyan) / 0.2) 1px, transparent 1px), linear-gradient(90deg, hsl(var(--accent-cyan) / 0.2) 1px, transparent 1px)`,
          backgroundSize: '60px 60px',
          x: dx,
          y: dy,
        }}
      />

      {/* Ambient Gradients — 2 subtle layers */}
      <div className="absolute inset-0 overflow-hidden">
        <motion.div 
          className="absolute -top-1/3 -left-1/3 h-[140%] w-[140%] opacity-20 blur-[50px] md:blur-[100px] transform-gpu animate-aurora-slow will-change-transform"
          style={{
            background: `radial-gradient(circle at center, hsl(var(--accent-cyan) / 0.2), hsl(210 70% 50% / 0.1), transparent 65%)`,
            x: dx,
            y: dy,
          }}
        />
        <div 
          className="absolute -bottom-1/3 -right-1/3 h-[140%] w-[140%] opacity-15 blur-[50px] md:blur-[100px] transform-gpu animate-aurora-reverse will-change-transform"
          style={{
            background: `radial-gradient(circle at center, hsl(var(--accent-magenta) / 0.15), hsl(var(--accent-cyan) / 0.08), transparent 65%)`,
          }}
        />
      </div>

      {/* Streaks — hidden on mobile for performance */}
      <div className="absolute inset-0 overflow-hidden hidden md:block">
        {[0, 1, 2].map((i) => (
          <div
            key={`streak-${i}`}
            className="absolute h-px w-[600px] bg-gradient-to-r from-transparent via-accent-cyan/40 to-transparent animate-streak will-change-transform"
            style={{
              top: `${25 + i * 20}%`,
              left: '-600px',
              transform: 'rotate(-35deg)',
              animationDelay: `${i * 4}s`,
              animationDuration: `${16 + i * 3}s`
            }}
          />
        ))}
      </div>

      {/* Vignette */}
      <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-background opacity-80" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_0%,hsl(var(--background))_100%)] opacity-40" />
    </div>
  );
}
