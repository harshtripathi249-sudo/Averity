// Shared motion primitives. All of them animate only opacity/transform, share one easing vocabulary
// (see --ease-out in index.css) and respect prefers-reduced-motion (CSS also force-shows [data-reveal]).
import { useEffect, useRef, type CSSProperties, type ElementType, type PointerEvent, type ReactNode } from "react";

// ---- One IntersectionObserver for every entrance on the page -------------------------------------

let sharedObserver: IntersectionObserver | null = null;

function getObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null;
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          (entry.target as HTMLElement).setAttribute("data-in", "");
          sharedObserver?.unobserve(entry.target);
        }
      },
      { threshold: 0.15, rootMargin: "0px 0px -8% 0px" }
    );
  }
  return sharedObserver;
}

/** Marks the element `data-in` the first time it scrolls into view. No React state, no re-render. */
export function useInView<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = getObserver();
    if (!observer) {
      el.setAttribute("data-in", "");
      return;
    }
    observer.observe(el);
    return () => observer.unobserve(el);
  }, []);
  return ref;
}

type RevealVariant = "up" | "scale" | "left" | "right";

export function Reveal({
  children,
  delay = 0,
  className = "",
  variant = "up",
  as: Tag = "div",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
  variant?: RevealVariant;
  as?: ElementType;
}) {
  const ref = useInView<HTMLElement>();
  return (
    <Tag
      ref={ref}
      className={className}
      data-reveal={variant === "up" ? "" : variant}
      style={{ "--d": `${delay}ms` } as CSSProperties}
    >
      {children}
    </Tag>
  );
}

/** Splits text into masked words that rise into place when scrolled into view (or immediately if `immediate`). */
export function WordReveal({
  text,
  className = "",
  baseDelay = 0,
  stagger = 70,
  immediate = false,
}: {
  text: string;
  className?: string;
  baseDelay?: number;
  stagger?: number;
  immediate?: boolean;
}) {
  const ref = useInView<HTMLSpanElement>();
  useEffect(() => {
    if (immediate) {
      // Wait a frame so the initial hidden state is painted and the transition actually runs.
      const id = requestAnimationFrame(() => ref.current?.setAttribute("data-in", ""));
      return () => cancelAnimationFrame(id);
    }
  }, [immediate, ref]);
  const words = text.split(" ");
  return (
    <span ref={ref} className={className} aria-label={text}>
      {words.map((w, i) => (
        <span key={`${w}-${i}`} aria-hidden>
          <span className="word-mask">
            <span style={{ "--d": `${baseDelay + i * stagger}ms` } as CSSProperties}>{w}</span>
          </span>
          {i < words.length - 1 ? " " : ""}
        </span>
      ))}
    </span>
  );
}

// ---- Pointer spotlight (cards) ----------------------------------------------------------------------

/** Spread onto a `.spotlight` element: writes --mx/--my in px. Style-only, no React state. */
export function useSpotlight() {
  return {
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === "touch") return;
      const el = e.currentTarget;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
    },
  };
}

// ---- Scroll parallax ------------------------------------------------------------------------------------

/**
 * Translates elements by `speed` × their distance from the viewport centre. Elements opt in with
 * `data-parallax="0.08"` (positive = drifts slower than the page, negative = faster). One scroll
 * listener + one rAF for the whole container; only elements near the viewport are touched, and the work
 * is transform-only. Disabled for reduced motion.
 */
export function useParallax<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const items = Array.from(root.querySelectorAll<HTMLElement>("[data-parallax]"));
    if (items.length === 0) return;

    let raf = 0;
    let visible = true;
    const update = () => {
      raf = 0;
      const vh = window.innerHeight;
      for (const el of items) {
        const speed = Number(el.dataset.parallax) || 0;
        // Measure the parent so our own transform never feeds back into the calculation.
        const r = (el.parentElement ?? el).getBoundingClientRect();
        if (r.bottom < -200 || r.top > vh + 200) continue;
        const offset = (r.top + r.height / 2 - vh / 2) * speed;
        el.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0)`;
      }
    };
    const onScroll = () => {
      if (!raf && visible) raf = requestAnimationFrame(update);
    };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) onScroll();
    });
    io.observe(root);
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      io.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  return ref;
}
