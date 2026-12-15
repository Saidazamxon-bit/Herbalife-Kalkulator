'use client';

import { useEffect, useRef, useState } from 'react';

/*
 * Yangi yil qori:
 *  - ekran bo'ylab qor yog'adi;
 *  - [data-snow-surface] belgisi bor qutilar (mahsulot kartochkalari, savatcha)
 *    ustida qor asta-sekin to'planadi;
 *  - telefon silkitilsa (kompyuterda sichqonchani tez u yoqdan-bu yoqqa
 *    silkitilsa) to'plangan qor sachrab ketadi.
 */

interface Flake {
  x: number;
  y: number;
  r: number;
  speed: number;
  drift: number;
  phase: number;
  opacity: number;
  vx: number; // silkitishdan keyingi shamol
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
  width: number;
}

const STORAGE_KEY = 'snowfall-enabled';
const HINT_KEY = 'snow-shake-hint-shown';
const COL = 4; // qor qatlamining bitta ustuni kengligi (px)
const MAX_PILE = 16; // qor qatlamining eng katta qalinligi (px)
const SURFACE_SELECTOR = '[data-snow-surface]';
const OCCLUDER_SELECTOR = 'header, .sticky, [data-snow-occluder]';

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
    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];
    let particles: Particle[] = [];
    let surfaces: HTMLElement[] = [];
    let occluders: HTMLElement[] = [];
    const piles = new WeakMap<HTMLElement, Pile>();
    let frame = 0;
    let last = performance.now();

    // ---------- Qor parchalari ----------
    const makeFlake = (randomY: boolean): Flake => ({
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -10,
      // Uzoqdagi parchalar kichik va sekin, yaqindagilari kattaroq
      r: Math.random() * Math.random() * 3.2 + 1.2,
      speed: Math.random() * 0.3 + 0.25,
      drift: Math.random() * 0.4 + 0.15,
      phase: Math.random() * Math.PI * 2,
      opacity: Math.random() * 0.35 + 0.65,
      vx: 0,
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
      const count = Math.min(140, Math.round((width * height) / 9000));
      flakes = Array.from({ length: count }, () => makeFlake(true));
    };

    // ---------- Qor to'planadigan qutilar ----------
    const refreshElements = () => {
      surfaces = Array.from(document.querySelectorAll<HTMLElement>(SURFACE_SELECTOR));
      occluders = Array.from(document.querySelectorAll<HTMLElement>(OCCLUDER_SELECTOR));
    };

    const getPile = (el: HTMLElement, w: number): Pile => {
      const cols = Math.max(2, Math.ceil(w / COL) + 1);
      let pile = piles.get(el);
      if (!pile) {
        // Boshida yupqa qor qatlami bo'lsin, darrov ko'rinsin
        const heights = new Float32Array(cols);
        for (let i = 0; i < cols; i++) heights[i] = 4 + Math.random() * 2;
        pile = { heights, width: w };
        piles.set(el, pile);
      } else if (pile.heights.length !== cols) {
        // Quti o'lchami o'zgarsa, qatlamni yangi kenglikka moslaymiz
        const old = pile.heights;
        const heights = new Float32Array(cols);
        for (let i = 0; i < cols; i++) {
          heights[i] = old[Math.min(old.length - 1, Math.floor((i / cols) * old.length))];
        }
        pile.heights = heights;
        pile.width = w;
      }
      return pile;
    };

    const visibleRects = () => {
      const out: { el: HTMLElement; rect: DOMRect }[] = [];
      for (const el of surfaces) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.bottom < 0 || rect.top - MAX_PILE > height) continue;
        out.push({ el, rect });
      }
      return out;
    };

    const occluderRects = () =>
      occluders
        .filter((el) => {
          const pos = getComputedStyle(el).position;
          return pos === 'sticky' || pos === 'fixed';
        })
        .map((el) => ({ el, rect: el.getBoundingClientRect() }));
    type Occ = ReturnType<typeof occluderRects>;

    const isOccluded = (x: number, y: number, occ: Occ, self: HTMLElement) =>
      occ.some(
        ({ el, rect: r }) =>
          el !== self && !el.contains(self) && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
      );

    const addSnow = (pile: Pile, col: number, amount: number) => {
      const h = pile.heights;
      for (let d = -3; d <= 3; d++) {
        const i = col + d;
        if (i < 0 || i >= h.length) continue;
        const add = amount * (1 - Math.abs(d) / 4);
        h[i] = Math.min(MAX_PILE, h[i] + add);
      }
    };

    // Qor tik devor bo'lib qolmasin: qo'shni ustunlar orasini tekislaymiz
    const relax = (pile: Pile) => {
      const h = pile.heights;
      for (let i = 1; i < h.length; i++) {
        const diff = h[i] - h[i - 1];
        if (Math.abs(diff) > 2.5) {
          const move = diff * 0.25;
          h[i] -= move;
          h[i - 1] += move;
        }
      }
    };

    // Qutining burchaklari yumaloq: chetlarda qor yupqaroq
    const edgeFactor = (x: number, w: number) => {
      const edge = Math.min(x, w - x);
      return Math.max(0, Math.min(1, edge / 14));
    };

    // ---------- Silkitish: qor sachraydi ----------
    const shake = (power = 1) => {
      const rects = visibleRects();
      for (const { el, rect } of rects) {
        const pile = piles.get(el);
        if (!pile) continue;
        const h = pile.heights;
        for (let i = 0; i < h.length; i++) {
          const x = rect.left + i * COL;
          const n = Math.ceil((h[i] * edgeFactor(i * COL, rect.width)) / 2.5);
          for (let k = 0; k < n && particles.length < 2500; k++) {
            particles.push({
              x: x + Math.random() * COL,
              y: rect.top - Math.random() * h[i],
              vx: (Math.random() - 0.5) * 7 * power,
              vy: -(Math.random() * 7 + 2) * power,
              r: Math.random() * 2 + 1.2,
              life: 1,
            });
          }
          h[i] = 0;
        }
      }
      // Havodagi qor ham shamolga uchadi
      for (const f of flakes) {
        f.vx += (Math.random() - 0.5) * 10 * power;
        f.y -= Math.random() * 30 * power;
      }
      if ('vibrate' in navigator) navigator.vibrate?.(40);
    };

    // ---------- Chizish ----------
    // Haqiqiy qordek mayin parcha: oq, chetlari xira. Oq fonda ham ko'rinishi
    // uchun atrofida juda yengil kulrang soya bor. Bir marta chizib, keyin
    // nusxasini ishlatamiz (tezroq ishlaydi).
    const SPRITE = 32;
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = SPRITE * 2;
    const sctx = sprite.getContext('2d')!;
    const c = SPRITE;
    const halo = sctx.createRadialGradient(c, c, 0, c, c, c);
    halo.addColorStop(0, 'rgba(100, 116, 139, 0.35)');
    halo.addColorStop(0.45, 'rgba(100, 116, 139, 0.12)');
    halo.addColorStop(1, 'rgba(100, 116, 139, 0)');
    sctx.fillStyle = halo;
    sctx.fillRect(0, 0, SPRITE * 2, SPRITE * 2);
    const core = sctx.createRadialGradient(c, c, 0, c, c, c * 0.5);
    core.addColorStop(0, 'rgba(255, 255, 255, 1)');
    core.addColorStop(0.6, 'rgba(255, 255, 255, 0.95)');
    core.addColorStop(1, 'rgba(255, 255, 255, 0)');
    sctx.fillStyle = core;
    sctx.beginPath();
    sctx.arc(c, c, c * 0.5, 0, Math.PI * 2);
    sctx.fill();

    const drawFlake = (x: number, y: number, r: number, opacity: number) => {
      const size = r * 4;
      ctx.globalAlpha = opacity;
      ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size);
      ctx.globalAlpha = 1;
    };

    const drawPiles = (rects: { el: HTMLElement; rect: DOMRect }[], occ: Occ) => {
      for (const { el, rect } of rects) {
        const pile = getPile(el, rect.width);
        const h = pile.heights;

        ctx.save();
        // Sticky header yoki savatcha orqasiga o'tib ketgan qorni yashiramiz
        const myOcc = occ.filter((o) => o.el !== el && !o.el.contains(el)).map((o) => o.rect);
        if (myOcc.length) {
          ctx.beginPath();
          ctx.rect(0, 0, width, height);
          for (const o of myOcc) ctx.rect(o.left, o.top, o.width, o.height);
          ctx.clip('evenodd');
        }

        ctx.beginPath();
        ctx.moveTo(rect.left, rect.top + 1);
        for (let i = 0; i < h.length; i++) {
          const lx = Math.min(i * COL, rect.width);
          const y = rect.top + 1 - h[i] * edgeFactor(lx, rect.width);
          ctx.lineTo(rect.left + lx, y);
        }
        ctx.lineTo(rect.right, rect.top + 1);
        ctx.closePath();

        ctx.shadowColor = 'rgba(100, 116, 139, 0.35)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 0;
        const grad = ctx.createLinearGradient(0, rect.top - MAX_PILE, 0, rect.top);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(1, '#f8fafc');
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.9)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
    };

    const render = (rects: { el: HTMLElement; rect: DOMRect }[], occ: Occ) => {
      ctx.clearRect(0, 0, width, height);
      drawPiles(rects, occ);
      for (const f of flakes) drawFlake(f.x, f.y, f.r, f.opacity);
      for (const p of particles) drawFlake(p.x, p.y, p.r, Math.max(0, p.life));
    };

    // ---------- Asosiy sikl ----------
    let relaxTimer = 0;
    const tick = (now: number) => {
      const dt = Math.min(3, (now - last) / 16.67);
      last = now;
      const rects = visibleRects();
      const occ = occluderRects();

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        const prevY = f.y;
        f.phase += 0.01 * dt;
        f.vx *= Math.pow(0.97, dt);
        f.y += f.speed * (0.6 + f.r * 0.35) * dt;
        f.x += (Math.sin(f.phase) * f.drift + f.vx) * dt;

        // Qor quti ustiga tushdimi?
        let landed = false;
        for (const { el, rect } of rects) {
          if (f.x < rect.left || f.x > rect.right) continue;
          const pile = getPile(el, rect.width);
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

      // Sachragan qor zarralari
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
        for (const { el } of rects) {
          const pile = piles.get(el);
          if (pile) relax(pile);
        }
      }

      render(rects, occ);
      frame = requestAnimationFrame(tick);
    };

    // ---------- Telefonni silkitish ----------
    let lastAcc: { x: number; y: number; z: number } | null = null;
    let lastShake = 0;
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x == null || a.y == null || a.z == null) return;
      const cur = { x: a.x, y: a.y, z: a.z };
      if (lastAcc) {
        const delta =
          Math.abs(cur.x - lastAcc.x) + Math.abs(cur.y - lastAcc.y) + Math.abs(cur.z - lastAcc.z);
        const now = Date.now();
        if (delta > 25 && now - lastShake > 700) {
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
    const askPermission = () => {
      DME?.requestPermission?.().catch(() => {});
    };
    const needsPermission = typeof DME?.requestPermission === 'function';

    // ---------- Kompyuterda: sichqonchani tez silkitish ----------
    let lastMouseX = 0;
    let lastDir = 0;
    let turns: number[] = [];
    const onMouseMove = (e: MouseEvent) => {
      const dx = e.clientX - lastMouseX;
      lastMouseX = e.clientX;
      if (Math.abs(dx) < 25) return;
      const dir = Math.sign(dx);
      if (dir !== lastDir) {
        lastDir = dir;
        const now = Date.now();
        turns = turns.filter((t) => now - t < 600);
        turns.push(now);
        if (turns.length >= 5 && now - lastShake > 700) {
          lastShake = now;
          turns = [];
          shake(1.2);
        }
      }
    };

    resize();
    refreshElements();
    const refreshTimer = window.setInterval(refreshElements, 1000);
    window.addEventListener('resize', resize);

    if (reduceMotion) {
      render(visibleRects(), occluderRects());
      const onScroll = () => render(visibleRects(), occluderRects());
      window.addEventListener('scroll', onScroll, { passive: true });
      return () => {
        window.clearInterval(refreshTimer);
        window.removeEventListener('resize', resize);
        window.removeEventListener('scroll', onScroll);
      };
    }

    window.addEventListener('devicemotion', onMotion);
    window.addEventListener('mousemove', onMouseMove);
    if (needsPermission) window.addEventListener('touchend', askPermission, { once: true });
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(refreshTimer);
      window.removeEventListener('resize', resize);
      window.removeEventListener('devicemotion', onMotion);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('touchend', askPermission);
    };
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
        <div className="fixed bottom-[4.5rem] right-4 z-50 rounded-xl bg-white text-slate-700 border border-slate-200 text-sm font-semibold px-3 py-2 shadow-lg animate-bounce">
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
