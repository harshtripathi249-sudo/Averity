import { useEffect, useRef, useState } from "react";
import { ArrowDown } from "lucide-react";

const TOTAL_FRAMES = 94;
/** Share of the scroll distance spent scrubbing; the rest holds on the final frame before the page continues. */
const SCRUB_END = 0.9;
/** Exponential smoothing rate (1/s). Time-based, so it feels identical at 60, 120 or 144 Hz. */
const SMOOTHING = 14;

function frameUrl(index: number, set: "lg" | "sm"): string {
  return `/frames/${set}/${String(index + 1).padStart(3, "0")}.webp`;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(
    () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/**
 * Scroll-scrubbed opening sequence.
 *
 * Design notes (this is the fix for the old stutter/lag):
 * - Frames are ~35 KB WebP (not 560 KB PNG) and are all preloaded + decoded, so scrubbing never waits on the network.
 * - Scroll geometry is cached; the scroll handler only reads `scrollY` (no forced layout) and wakes a rAF loop.
 * - The loop is time-based and goes back to sleep once settled, so an idle page does zero work.
 * - A frame is drawn only when the rounded frame index changes; canvas size is tracked by ResizeObserver.
 * - Heights use svh so mobile address-bar collapse does not change the scroll length mid-gesture.
 */
export function OpeningScrollReveal() {
  const containerRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const progressFillRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLDivElement>(null);
  const fadeRef = useRef<HTMLDivElement>(null);
  const chromeRef = useRef<HTMLDivElement>(null);

  const [ready, setReady] = useState(false);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d", { alpha: false });
    if (!container || !canvas || !ctx) return;

    const frames: Array<HTMLImageElement | null> = new Array(TOTAL_FRAMES).fill(null);
    const set: "lg" | "sm" = window.matchMedia?.("(max-width: 767px)").matches ? "sm" : "lg";

    let disposed = false;
    let raf = 0;
    let lastTime = 0;
    let top = 0; // document-space offset of the section
    let scrollable = 1; // scroll distance over which the animation plays
    let cssW = 0;
    let cssH = 0;
    let target = reducedMotion ? TOTAL_FRAMES - 1 : 0; // fractional frame we are scrolling towards
    let current = target; // fractional frame currently shown (smoothed)
    let drawn = -1; // frame index last painted
    let drawnSize = "";

    const nearestLoaded = (idx: number): HTMLImageElement | null => {
      for (let d = 0; d < TOTAL_FRAMES; d++) {
        const a = frames[idx - d];
        if (a) return a;
        const b = frames[idx + d];
        if (b) return b;
      }
      return null;
    };

    const draw = (force = false) => {
      const idx = Math.min(TOTAL_FRAMES - 1, Math.max(0, Math.round(current)));
      const sizeKey = `${cssW}x${cssH}`;
      if (!force && idx === drawn && sizeKey === drawnSize) return;
      const img = nearestLoaded(idx);
      if (!img || cssW === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(cssW * dpr);
      const h = Math.round(cssH * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      // Landscape stage: "cover". Portrait phones: start wide (letterboxed on the dark backdrop, 1.6x
      // "contain" so the product is legible) and ease into full-bleed "cover" over the second half, so the
      // sequence still lands edge-to-edge for the hand-off to the page.
      const portrait = h > w;
      const cover = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      const contain = Math.min(w / img.naturalWidth, h / img.naturalHeight);
      const base = Math.min(cover, contain * 1.6);
      const scale = portrait ? base + (cover - base) * smoothstep(0.5, 1, idx / (TOTAL_FRAMES - 1)) : cover;
      if (portrait) {
        ctx.fillStyle = "#080d18";
        ctx.fillRect(0, 0, w, h);
      }
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      drawn = idx;
      drawnSize = sizeKey;
    };

    const progress = () => clamp01((window.scrollY - top) / scrollable);

    /** Cheap, transform/opacity-only UI that tracks the *raw* scroll progress. */
    const paintChrome = (p: number) => {
      if (progressFillRef.current) progressFillRef.current.style.transform = `scaleX(${p})`;
      if (promptRef.current) promptRef.current.style.opacity = String(1 - smoothstep(0, 0.06, p));
      if (fadeRef.current) fadeRef.current.style.opacity = String(smoothstep(0.93, 1, p));
      if (chromeRef.current) {
        const o = 1 - smoothstep(0.9, 0.97, p);
        chromeRef.current.style.opacity = String(o);
        chromeRef.current.style.visibility = o === 0 ? "hidden" : "visible";
      }
    };

    const frameOf = (p: number) => clamp01(p / SCRUB_END) * (TOTAL_FRAMES - 1);

    const tick = (now: number) => {
      raf = 0;
      const dt = Math.min(0.05, (now - lastTime) / 1000 || 0.016);
      lastTime = now;
      const diff = target - current;
      if (Math.abs(diff) < 0.02) {
        current = target;
        draw();
        return; // settled: sleep until the next scroll event
      }
      current += diff * (1 - Math.exp(-SMOOTHING * dt));
      draw();
      raf = requestAnimationFrame(tick);
    };

    const wake = () => {
      if (!raf && !disposed) {
        lastTime = performance.now();
        raf = requestAnimationFrame(tick);
      }
    };

    const onScroll = () => {
      const p = progress();
      paintChrome(p);
      target = frameOf(p);
      wake();
    };

    const measure = () => {
      const rect = container.getBoundingClientRect();
      top = rect.top + window.scrollY;
      scrollable = Math.max(1, container.offsetHeight - window.innerHeight);
      const stage = canvas.parentElement as HTMLElement;
      cssW = stage.clientWidth;
      cssH = stage.clientHeight;
      if (!reducedMotion) {
        const p = progress();
        paintChrome(p);
        target = frameOf(p);
        // Snap (no easing) after a resize/orientation change so we never show a stale frame.
        current = target;
      }
      draw(true);
    };

    const ro = new ResizeObserver(measure);
    ro.observe(container);
    ro.observe(canvas.parentElement as HTMLElement);
    measure();

    // Load order: first + last (instant paint), a sparse keyframe pass, then the rest in small batches.
    const load = (idx: number) =>
      new Promise<void>((resolve) => {
        if (frames[idx] || disposed) return resolve();
        const img = new Image();
        img.decoding = "async";
        img.src = frameUrl(idx, set);
        const done = () => {
          if (disposed) return resolve();
          frames[idx] = img;
          if (idx === 0) setReady(true);
          if (idx === Math.round(current)) draw(true);
          resolve();
        };
        img.decode().then(done, () => {
          if (img.complete && img.naturalWidth > 0) done();
          else resolve();
        });
      });

    void (async () => {
      const first = reducedMotion ? TOTAL_FRAMES - 1 : 0;
      await load(first);
      if (reducedMotion) {
        setReady(true);
        return;
      }
      const sparse = [TOTAL_FRAMES - 1];
      for (let i = 8; i < TOTAL_FRAMES - 1; i += 8) sparse.push(i);
      await Promise.all(sparse.map(load));
      const rest: number[] = [];
      for (let i = 1; i < TOTAL_FRAMES - 1; i++) if (!sparse.includes(i)) rest.push(i);
      for (let i = 0; i < rest.length && !disposed; i += 8) await Promise.all(rest.slice(i, i + 8).map(load));
    })();

    if (!reducedMotion) window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, [reducedMotion]);

  return (
    <section
      ref={containerRef}
      aria-label="AVerity opening showcase"
      className="reveal-track relative bg-[#080d18]"
      data-reduced={reducedMotion ? "true" : undefined}
    >
      <div className="sticky top-0 h-screen h-[100svh] w-full overflow-hidden">
        <canvas
          ref={canvasRef}
          aria-hidden
          className={`absolute inset-0 w-full h-full block transition-opacity duration-700 ${
            ready ? "opacity-100" : "opacity-0"
          }`}
        />

        {/* Hand-off: dissolves the final frame into the page background so the hero follows without a seam. */}
        <div
          ref={fadeRef}
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[38%] opacity-0 bg-gradient-to-b from-transparent to-surface will-change-[opacity]"
        />

        {!reducedMotion && (
          <div
            ref={promptRef}
            className="pointer-events-none absolute bottom-10 inset-x-0 flex justify-center will-change-[opacity]"
          >
            <div className="inline-flex items-center gap-2 rounded-full bg-[#080d18]/70 backdrop-blur-md border border-white/15 px-4 py-2 text-xs font-medium text-white/90 shadow-lg">
              <span>Scroll to reveal AVerity</span>
              <ArrowDown className="w-3.5 h-3.5 text-[#6ffbbe] animate-bounce" />
            </div>
          </div>
        )}

        <div ref={chromeRef} className="absolute inset-0 pointer-events-none will-change-[opacity]">
        <a
          href="#hero-main"
          className="pointer-events-auto absolute bottom-9 right-5 sm:right-8 z-20 rounded-full bg-[#080d18]/70 hover:bg-[#080d18]/90 backdrop-blur-md border border-white/15 px-3.5 py-1.5 text-[11px] font-mono text-white/80 hover:text-white transition-colors"
        >
          Skip intro ↓
        </a>

        {!reducedMotion && (
          <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-white/10">
            <div
              ref={progressFillRef}
              className="h-full origin-left bg-gradient-to-r from-[#635bdb] via-[#6ffbbe] to-[#635bdb] will-change-transform"
              style={{ transform: "scaleX(0)" }}
            />
          </div>
        )}
        </div>
      </div>
    </section>
  );
}
