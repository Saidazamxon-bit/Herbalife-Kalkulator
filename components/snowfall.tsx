'use client';

import { useEffect, useRef, useState } from 'react';

/*
 * Yangi yil qori:
 *  - ekran bo'ylab mayin oq qor yog'adi (kunduzgi va tungi mavzuda ham ko'rinadi);
 *  - [data-snow-surface] belgisi bor qutilar ustida qor to'planadi. Qor qatlami
 *    qutining ichiga joylashtirilgan alohida kichik canvas'da chiziladi, shuning
 *    uchun scroll qilganda quti bilan birga siljiydi, orqada qolmaydi;
 *  - telefon silkitilsa (kompyuterda sichqoncha tez silkitilsa) qor sachraydi.
 */

interface Flake {
  x: number;
  y: number;
  r: number;
  speed: number;
  drift: number;
  phase: number;
  opacity: number;
  vx: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
}

interface Pile {
  heights: Float32Array;
  canvas: HTMLCanvasElement;
  cssWidth: number;
  dirty: boolean;
}

const STORAGE_KEY = 'snowfall-enabled';
const HINT_KEY = 'snow-shake-hint-shown';
const COL = 4; // qor qatlami ustunining kengligi (px)
const MAX_PILE = 16; // qor qatlamining eng katta qalinligi (px)
const PILE_PAD = 6; // soya uchun qatlam canvasi tepasidagi bo'sh joy
const PILE_H = MAX_PILE + PILE_PAD;
const SURFACE_SELECTOR = '[data-snow-surface]';
const OCCLUDER_SELECTOR = 'header, .sticky, [data-snow-occluder]';

// Bitta qor parchasi rasmi (bir marta chiziladi, keyin nusxa olinadi)
function makeSprite(dark: boolean) {
  const S = 32;
  const c = document.createElement('canvas');
  c.width = c.height = S * 2;
  const g = c.getContext('2d')!;
  if (dark) {
    // Tungi mavzu: oq parcha, atrofida yengil yorug'lik
    const halo = g.createRadialGradient(S, S, 0, S, S, S);
    halo.addColorStop(0, 'rgba(255, 255, 255, 0.35)');
    halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = halo;
    g.fillRect(0, 0, S * 2, S * 2);
    const core = g.createRadialGradient(S, S, 0, S, S, S * 0.5);
    core.addColorStop(0, 'rgba(255, 255, 255, 1)');
    core.addColorStop(0.65, 'rgba(255, 255, 255, 0.95)');
    core.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = core;
    g.beginPath();
    g.arc(S, S, S * 0.5, 0, Math.PI * 2);
    g.fill();
  } else {
    // Kunduzgi mavzu: oq fonda ko'rinishi uchun o'rtasi oq, chetiga qarab
    // kumushrang tus oladigan yumshoq parcha (kunduzi qor shunday ko'rinadi)
    const flake = g.createRadialGradient(S * 0.85, S * 0.85, 0, S, S, S * 0.75);
    flake.addColorStop(0, 'rgba(255, 255, 255, 1)');
    flake.addColorStop(0.45, 'rgba(226, 232, 240, 1)');
    flake.addColorStop(0.8, 'rgba(148, 163, 184, 0.75)');
    flake.addColorStop(1, 'rgba(148, 163, 184, 0)');
    g.fillStyle = flake;
    g.beginPath();
    g.arc(S, S, S * 0.75, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

export function Snowfall() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [enabled, setEnabled] = useState(true);
  const [mounted, setMounted] = useState(false);
  const [hint, setHint] = useState(false);

  useEffect(() => {
    setMounted(true);
    if (localStorage.getItem(STORAGE_KEY) === 'false') setEnabled(false);
  }, []);

  useEffect(() => {
    if (!mounted || !enabled) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dpr = () => window.devicePixelRatio || 1;
    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];
    let particles: Particle[] = [];
    let surfaces: HTMLElement[] = [];
    let occluders: HTMLElement[] = [];
    const piles = new Map<HTMLElement, Pile>();
    let frame = 0;
    let last = performance.now();

    const sprites = { light: makeSprite(false), dark: makeSprite(true) };
    let isDark = document.documentElement.classList.contains('dark');

    // ---------- Qor parchalari ----------
    const makeFlake = (randomY: boolean): Flake => ({
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -10,
      r: Math.random() * Math.random() * 3.2 + 1.4,
      speed: Math.random() * 0.3 + 0.25,
      drift: Math.random() * 0.4 + 0.15,
      phase: Math.random() * Math.PI * 2,
      opacity: Math.random() * 0.3 + 0.7,
      vx: 0,
    });

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * dpr();
      canvas.height = height * dpr();
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr(), 0, 0, dpr(), 0, 0);
      const count = Math.min(150, Math.round((width * height) / 8500));
      if (flakes.length === 0) {
        flakes = Array.from({ length: count }, () => makeFlake(true));
      } else if (flakes.length < count) {
        while (flakes.length < count) flakes.push(makeFlake(true));
      } else {
        flakes.length = count;
      }
    };

    // ---------- Qutilar ustidagi qor qatlami ----------
    const createPile = (el: HTMLElement): Pile => {
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      const pc = document.createElement('canvas');
      pc.setAttribute('aria-hidden', 'true');
      pc.dataset.snowPile = '';
      Object.assign(pc.style, {
        position: 'absolute',
        left: '-1px',
        top: `${-PILE_H}px`,
        width: 'calc(100% + 2px)',
        height: `${PILE_H}px`,
        pointerEvents: 'none',
        zIndex: '2',
      });
      el.appendChild(pc);
      return { heights: new Float32Array(0), canvas: pc, cssWidth: 0, dirty: true };
    };

    const fitPile = (pile: Pile, w: number) => {
      const cols = Math.max(2, Math.ceil(w / COL) + 1);
      if (pile.heights.length === cols) return;
      const old = pile.heights;
      const heights = new Float32Array(cols);
      for (let i = 0; i < cols; i++) {
        heights[i] = old.length
          ? old[Math.min(old.length - 1, Math.floor((i / cols) * old.length))]
          : 4 + Math.random() * 2; // boshida yupqa qatlam, darrov ko'rinsin
      }
      pile.heights = heights;
      pile.dirty = true;
    };

    const refreshElements = () => {
      isDark = document.documentElement.classList.contains('dark');
      surfaces = Array.from(document.querySelectorAll<HTMLElement>(SURFACE_SELECTOR));
      occluders = Array.from(document.querySelectorAll<HTMLElement>(OCCLUDER_SELECTOR));
      for (const el of surfaces) {
        let pile = piles.get(el);
        if (!pile || !el.contains(pile.canvas)) {
          pile = createPile(el);
          piles.set(el, pile);
        }
        fitPile(pile, el.offsetWidth);
      }
      // Sahifadan olib tashlangan qutilarni unutamiz
      for (const [el, pile] of piles) {
        if (!el.isConnected) {
          pile.canvas.remove();
          piles.delete(el);
        }
      }
    };

    const edgeFactor = (x: number, w: number) => Math.max(0, Math.min(1, Math.min(x, w - x) / 14));

    const drawPile = (pile: Pile, w: number) => {
      const pc = pile.canvas;
      const cw = w + 2;
      const scale = dpr();
      if (pile.cssWidth !== cw || pc.width !== Math.round(cw * scale)) {
        pile.cssWidth = cw;
        pc.width = Math.round(cw * scale);
        pc.height = Math.round(PILE_H * scale);
      }
      const g = pc.getContext('2d');
      if (!g) return;
      g.setTransform(scale, 0, 0, scale, 0, 0);
      g.clearRect(0, 0, cw, PILE_H);
      const h = pile.heights;
      const base = PILE_H;
      g.beginPath();
      g.moveTo(0, base);
      for (let i = 0; i < h.length; i++) {
        const x = Math.min(i * COL, w);
        g.lineTo(x + 1, base - h[i] * edgeFactor(x, w));
      }
      g.lineTo(cw, base);
      g.closePath();
      if (isDark) {
        g.shadowColor = 'rgba(255, 255, 255, 0.35)';
        g.shadowBlur = 6;
        g.fillStyle = '#ffffff';
        g.fill();
        g.shadowBlur = 0;
      } else {
        // Kunduzi: oq qor, pastga qarab kumushrang soya, chegarasi aniq
        g.shadowColor = 'rgba(71, 85, 105, 0.45)';
        g.shadowBlur = 4;
        g.shadowOffsetY = -1;
        const grad = g.createLinearGradient(0, base - MAX_PILE, 0, base);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(1, '#e2e8f0');
        g.fillStyle = grad;
        g.fill();
        g.shadowBlur = 0;
        g.shadowOffsetY = 0;
        g.strokeStyle = 'rgba(148, 163, 184, 0.8)';
        g.lineWidth = 1;
        g.stroke();
      }
      pile.dirty = false;
    };

    const addSnow = (pile: Pile, col: number, amount: number) => {
      const h = pile.heights;
      for (let d = -3; d <= 3; d++) {
        const i = col + d;
        if (i < 0 || i >= h.length) continue;
        h[i] = Math.min(MAX_PILE, h[i] + amount * (1 - Math.abs(d) / 4));
      }
      pile.dirty = true;
    };

    // Qor tik devor bo'lib qolmasin: qo'shni ustunlarni tekislaymiz
    const relax = (pile: Pile) => {
      const h = pile.heights;
      for (let i = 1; i < h.length; i++) {
        const diff = h[i] - h[i - 1];
        if (Math.abs(diff) > 2.5) {
          h[i] -= diff * 0.25;
          h[i - 1] += diff * 0.25;
          pile.dirty = true;
        }
      }
    };

    const visibleSurfaces = () => {
      const out: { el: HTMLElement; rect: DOMRect; pile: Pile }[] = [];
      for (const el of surfaces) {
        const pile = piles.get(el);
        if (!pile) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.bottom < 0 || rect.top - PILE_H > height) continue;
        out.push({ el, rect, pile });
      }
      return out;
    };

    // Qor sticky header yoki savatcha ortidagi qutiga tushmasin
    const occluderRects = () =>
      occluders
        .filter((el) => {
          const pos = getComputedStyle(el).position;
          return pos === 'sticky' || pos === 'fixed';
        })
        .map((el) => ({ el, rect: el.getBoundingClientRect() }));

    const isOccluded = (
      x: number,
      y: number,
      occ: ReturnType<typeof occluderRects>,
      self: HTMLElement
    ) =>
      occ.some(
        ({ el, rect: r }) =>
          el !== self && !el.contains(self) && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
      );

    // ---------- Silkitish: qor sachraydi ----------
    let lastShake = 0;
    const shake = (power = 1) => {
      for (const { rect, pile } of visibleSurfaces()) {
        const h = pile.heights;
        for (let i = 0; i < h.length; i++) {
          const n = Math.ceil((h[i] * edgeFactor(i * COL, rect.width)) / 2.5);
          for (let k = 0; k < n && particles.length < 2500; k++) {
            particles.push({
              x: rect.left + i * COL + Math.random() * COL,
              y: rect.top - Math.random() * h[i],
              vx: (Math.random() - 0.5) * 7 * power,
              vy: -(Math.random() * 7 + 2) * power,
              r: Math.random() * 2 + 1.4,
              life: 1,
            });
          }
          h[i] = 0;
        }
        pile.dirty = true;
      }
      for (const f of flakes) {
        f.vx += (Math.random() - 0.5) * 10 * power;
        f.y -= Math.random() * 30 * power;
      }
      if ('vibrate' in navigator) navigator.vibrate?.(40);
    };

    // ---------- Chizish ----------
    const drawFlake = (x: number, y: number, r: number, opacity: number) => {
      const size = r * 4;
      ctx.globalAlpha = opacity;
      ctx.drawImage(isDark ? sprites.dark : sprites.light, x - size / 2, y - size / 2, size, size);
    };

    const render = (vis: ReturnType<typeof visibleSurfaces>) => {
      for (const { rect, pile } of vis) if (pile.dirty) drawPile(pile, rect.width);
      ctx.clearRect(0, 0, width, height);
      for (const f of flakes) drawFlake(f.x, f.y, f.r, f.opacity);
      for (const p of particles) drawFlake(p.x, p.y, p.r, Math.max(0, p.life));
      ctx.globalAlpha = 1;
    };

    // ---------- Asosiy sikl ----------
    let relaxTimer = 0;
    const tick = (now: number) => {
      const dt = Math.min(3, (now - last) / 16.67);
      last = now;
      const vis = visibleSurfaces();
      const occ = occluderRects();

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        const prevY = f.y;
        f.phase += 0.01 * dt;
        f.vx *= Math.pow(0.97, dt);
        f.y += f.speed * (0.6 + f.r * 0.35) * dt;
        f.x += (Math.sin(f.phase) * f.drift + f.vx) * dt;

        let landed = false;
        for (const { el, rect, pile } of vis) {
          if (f.x < rect.left || f.x > rect.right) continue;
          const col = Math.round((f.x - rect.left) / COL);
          const surfaceY = rect.top - (pile.heights[col] ?? 0);
          if (prevY <= surfaceY && f.y >= surfaceY) {
            if (isOccluded(f.x, surfaceY, occ, el)) break;
            addSnow(pile, col, f.r * 0.7);
            landed = true;
            break;
          }
        }

        if (landed || f.y > height + 10 || f.x < -20 || f.x > width + 20) {
          flakes[i] = makeFlake(false);
        }
      }

      for (const p of particles) {
        p.vy += 0.3 * dt;
        p.vx *= Math.pow(0.985, dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= 0.012 * dt;
      }
      particles = particles.filter((p) => p.life > 0 && p.y < height + 20);

      relaxTimer += dt;
      if (relaxTimer > 10) {
        relaxTimer = 0;
        for (const { pile } of vis) relax(pile);
      }

      render(vis);
      frame = requestAnimationFrame(tick);
    };

    // ---------- Telefonni silkitish ----------
    let lastAcc: { x: number; y: number; z: number } | null = null;
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x == null || a.y == null || a.z == null) return;
      const cur = { x: a.x, y: a.y, z: a.z };
      if (lastAcc) {
        const delta =
          Math.abs(cur.x - lastAcc.x) + Math.abs(cur.y - lastAcc.y) + Math.abs(cur.z - lastAcc.z);
        const now = Date.now();
        if (delta > 25 && now - lastShake > 800) {
          lastShake = now;
          shake(Math.min(1.6, delta / 25));
        }
      }
      lastAcc = cur;
    };

    // iPhone'da harakat sensoriga ruxsat faqat ekranga tegilganda so'raladi
    const DME = (typeof DeviceMotionEvent !== 'undefined' ? DeviceMotionEvent : null) as
      | (typeof DeviceMotionEvent & { requestPermission?: () => Promise<string> })
      | null;
    const needsPermission = typeof DME?.requestPermission === 'function';
    const askPermission = () => {
      DME?.requestPermission?.().catch(() => {});
    };

    // ---------- Kompyuterda: sichqonchani tez silkitish ----------
    let lastMouseX = 0;
    let lastDir = 0;
    let turns: number[] = [];
    const onMouseMove = (e: MouseEvent) => {
      const dx = e.clientX - lastMouseX;
      lastMouseX = e.clientX;
      if (Math.abs(dx) < 40) return;
      const dir = Math.sign(dx);
      if (dir === lastDir) return;
      lastDir = dir;
      const now = Date.now();
      turns = turns.filter((t) => now - t < 700);
      turns.push(now);
      if (turns.length >= 6 && now - lastShake > 800) {
        lastShake = now;
        turns = [];
        shake(1.2);
      }
    };

    resize();
    refreshElements();
    const refreshTimer = window.setInterval(refreshElements, 800);
    const themeObserver = new MutationObserver(() => {
      isDark = document.documentElement.classList.contains('dark');
      for (const pile of piles.values()) pile.dirty = true;
      if (reduceMotion) render(visibleSurfaces());
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', resize);

    const cleanup = () => {
      cancelAnimationFrame(frame);
      window.clearInterval(refreshTimer);
      themeObserver.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('devicemotion', onMotion);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('touchend', askPermission);
      for (const pile of piles.values()) pile.canvas.remove();
      piles.clear();
    };

    if (reduceMotion) {
      // Harakatsiz: faqat qor qatlami va to'xtab turgan parchalar
      render(visibleSurfaces());
      const onScroll = () => render(visibleSurfaces());
      window.addEventListener('scroll', onScroll, { passive: true });
      return () => {
        window.removeEventListener('scroll', onScroll);
        cleanup();
      };
    }

    window.addEventListener('devicemotion', onMotion);
    window.addEventListener('mousemove', onMouseMove);
    if (needsPermission) window.addEventListener('touchend', askPermission, { once: true });
    frame = requestAnimationFrame(tick);

    return cleanup;
  }, [mounted, enabled]);

  // Telefonda bir marta "silkiting" maslahatini ko'rsatamiz
  useEffect(() => {
    if (!mounted || !enabled) return;
    if (!('ontouchstart' in window) || localStorage.getItem(HINT_KEY)) return;
    const show = window.setTimeout(() => setHint(true), 6000);
    const hide = window.setTimeout(() => {
      setHint(false);
      localStorage.setItem(HINT_KEY, '1');
    }, 12000);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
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
      {enabled && hint && (
        <div className="fixed bottom-[4.5rem] right-4 z-50 rounded-xl bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-slate-600 text-sm font-semibold px-3 py-2 shadow-lg animate-bounce">
          📱 Telefonni silkiting!
        </div>
      )}
      <button
        type="button"
        onClick={toggle}
        title={enabled ? "Qorni o'chirish" : 'Qorni yoqish'}
        aria-label={enabled ? "Qorni o'chirish" : 'Qorni yoqish'}
        className={`fixed bottom-4 right-4 z-50 h-11 w-11 rounded-full shadow-lg border-2 text-xl flex items-center justify-center transition-all hover:scale-110 ${
          enabled
            ? 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-600'
            : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 opacity-60 grayscale'
        }`}
      >
        ❄️
      </button>
    </>
  );
}
