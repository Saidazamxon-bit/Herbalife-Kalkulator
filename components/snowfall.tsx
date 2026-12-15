'use client';

import { useEffect, useRef, useState } from 'react';

interface Flake {
  x: number;
  y: number;
  r: number;
  speed: number;
  drift: number;
  phase: number;
  opacity: number;
}

const STORAGE_KEY = 'snowfall-enabled';

export function Snowfall() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [enabled, setEnabled] = useState(true);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'false') setEnabled(false);
  }, []);

  useEffect(() => {
    if (!mounted || !enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];
    let frame = 0;

    const makeFlake = (randomY: boolean): Flake => ({
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -10,
      r: Math.random() * 3 + 1.5,
      speed: Math.random() * 0.8 + 0.4,
      drift: Math.random() * 0.6 + 0.2,
      phase: Math.random() * Math.PI * 2,
      opacity: Math.random() * 0.5 + 0.5,
    });

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Ekran kattaligiga qarab qor parchalari soni (telefonda kamroq)
      const count = Math.min(140, Math.round((width * height) / 9000));
      flakes = Array.from({ length: count }, () => makeFlake(true));
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      for (const f of flakes) {
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        // Oq fonda ham ko'rinishi uchun ochiq ko'k qor, oq chegara bilan
        ctx.fillStyle = `rgba(147, 197, 253, ${f.opacity})`;
        ctx.shadowColor = 'rgba(59, 130, 246, 0.5)';
        ctx.shadowBlur = 6;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = `rgba(255, 255, 255, ${f.opacity})`;
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    };

    const tick = () => {
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.phase += 0.01;
        f.y += f.speed * (f.r / 2);
        f.x += Math.sin(f.phase) * f.drift;
        if (f.y > height + 10 || f.x < -10 || f.x > width + 10) {
          flakes[i] = makeFlake(false);
        }
      }
      draw();
      frame = requestAnimationFrame(tick);
    };

    resize();
    window.addEventListener('resize', resize);
    if (reduceMotion) {
      draw(); // harakatsiz qor
    } else {
      frame = requestAnimationFrame(tick);
    }

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
    };
  }, [mounted, enabled]);

  const toggle = () => {
    setEnabled((prev) => {
      localStorage.setItem(STORAGE_KEY, String(!prev));
      return !prev;
    });
  };

  if (!mounted) return null;

  return (
    <>
      {enabled && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="fixed inset-0 z-[45] pointer-events-none"
        />
      )}
      <button
        type="button"
        onClick={toggle}
        title={enabled ? "Qorni o'chirish" : 'Qorni yoqish'}
        aria-label={enabled ? "Qorni o'chirish" : 'Qorni yoqish'}
        className={`fixed bottom-4 right-4 z-50 h-11 w-11 rounded-full shadow-lg border-2 text-xl flex items-center justify-center transition-all hover:scale-110 ${
          enabled
            ? 'bg-sky-500 border-sky-300 text-white'
            : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 opacity-70'
        }`}
      >
        ❄️
      </button>
    </>
  );
}
