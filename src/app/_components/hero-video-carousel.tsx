"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";

const clips = [
  { src: "/hero-video.mp4", poster: "/hero-cuts/degrade.webp", label: "Degradê em execução" },
  { src: "/hero-cuts/tesoura.mp4", poster: "/hero-cuts/tesoura.webp", label: "Corte na tesoura" },
  { src: "/hero-cuts/platinado.mp4", poster: "/hero-cuts/platinado.webp", label: "Corte platinado" },
];

const motionQuery = "(prefers-reduced-motion: reduce)";
const playbackPreferenceKey = "barber-on:video-autoplay";
const touchControlDuration = 3_500;
const controlClass = "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

function subscribeToAutoplay(onChange: () => void) {
  const preference = window.matchMedia(motionQuery);
  preference.addEventListener("change", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    preference.removeEventListener("change", onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readAutoplayPreference(): boolean {
  try {
    const preference = window.localStorage.getItem(playbackPreferenceKey);
    if (preference === "on" || preference === "off") return preference === "on";
  } catch {
    // Browser storage can be unavailable in private contexts.
  }
  return !window.matchMedia(motionQuery).matches;
}

export function HeroVideoCarousel() {
  const preferredAutoplay = useSyncExternalStore(subscribeToAutoplay, readAutoplayPreference, () => false);
  const [index, setIndex] = useState(0);
  const [userPlayback, setUserPlayback] = useState<boolean | null>(null);
  const [visible, setVisible] = useState(false);
  const [pointerInside, setPointerInside] = useState(false);
  const [touchControlsUntil, setTouchControlsUntil] = useState(0);
  const carousel = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const rotating = userPlayback ?? preferredAutoplay;
  const autoPlay = visible && rotating;
  const controlsVisible = pointerInside || touchControlsUntil > 0;
  const clip = clips[index];

  useEffect(() => {
    const surface = carousel.current;
    if (!surface) return;

    let inViewport = false;
    function updateVisibility() {
      setVisible(inViewport && !document.hidden);
    }
    const observer = new IntersectionObserver(([entry]) => {
      inViewport = entry.isIntersecting;
      updateVisibility();
    });
    observer.observe(surface);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", updateVisibility);
    };
  }, []);

  useEffect(() => {
    const media = video.current;
    if (!media) return;
    if (!autoPlay) {
      media.pause();
      return;
    }
    void media.play().catch((error: DOMException) => {
      if (error.name === "NotAllowedError" && video.current === media) setUserPlayback(false);
    });
  }, [index, autoPlay]);

  useEffect(() => {
    if (!touchControlsUntil) return;

    const timer = window.setTimeout(() => setTouchControlsUntil(0), Math.max(0, touchControlsUntil - performance.now()));
    function dismissOnOutsideTouch(event: PointerEvent) {
      if (event.target instanceof Node && !carousel.current?.contains(event.target)) setTouchControlsUntil(0);
    }
    document.addEventListener("pointerdown", dismissOnOutsideTouch);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", dismissOnOutsideTouch);
    };
  }, [touchControlsUntil]);

  function step(offset: number) {
    setIndex(current => (current + offset + clips.length) % clips.length);
  }

  function togglePlayback() {
    const next = !rotating;
    setUserPlayback(next);
    try {
      window.localStorage.setItem(playbackPreferenceKey, next ? "on" : "off");
    } catch {
      // The current page can still play or pause when storage is unavailable.
    }
    if (next) void video.current?.play().catch(() => {});
  }

  return (
    <div
      ref={carousel}
      role="region"
      aria-label="Vídeos de cortes"
      aria-roledescription="carrossel"
      className="relative isolate mx-auto aspect-[9/16] w-full max-w-md overflow-hidden rounded-2xl border border-bo-border/60 bg-black shadow-[0_0_40px_rgba(8,102,232,0.2)] lg:rounded-3xl"
      onPointerEnter={event => {
        if (event.pointerType === "mouse") {
          setPointerInside(true);
          setTouchControlsUntil(0);
        }
      }}
      onPointerLeave={event => {
        if (event.pointerType === "mouse") setPointerInside(false);
      }}
      onPointerDown={event => {
        if (event.pointerType !== "mouse") {
          setPointerInside(false);
          setTouchControlsUntil(performance.now() + touchControlDuration);
        }
      }}
      onFocusCapture={event => {
        if (event.target.matches(":focus-visible") && !event.currentTarget.contains(event.relatedTarget)) setUserPlayback(false);
      }}
    >
      <video
        key={clip.src}
        ref={video}
        src={clip.src}
        poster={clip.poster}
        aria-label={clip.label}
        autoPlay={autoPlay}
        muted
        playsInline
        preload="none"
        onEnded={() => { if (autoPlay) step(1); }}
        className="absolute inset-0 size-full object-contain"
      />
      <div
        role="group"
        aria-label="Controles dos vídeos"
        className={`absolute bottom-2 left-1/2 flex w-max -translate-x-1/2 items-center rounded-full bg-black/35 px-1 text-white ring-1 ring-white/10 backdrop-blur-sm transition-opacity duration-200 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100 motion-reduce:transition-none sm:bottom-3 ${controlsVisible ? "opacity-100" : "pointer-events-none opacity-0"}`}
      >
        <div className="flex items-center">
          <button type="button" className={controlClass} aria-label="Vídeo anterior" onClick={() => step(-1)}>
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <button type="button" className={controlClass} aria-label="Próximo vídeo" onClick={() => step(1)}>
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
        <div role="group" aria-label="Escolher vídeo" className="flex items-center">
          {clips.map((item, position) => (
            <button
              key={item.src}
              type="button"
              aria-label={item.label}
              aria-current={index === position ? "true" : undefined}
              className="inline-flex h-11 w-6 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-white"
              onClick={() => setIndex(position)}
            >
              <span className={`h-1 rounded-full ${index === position ? "w-3 bg-white" : "w-1 bg-white/65"}`} />
            </button>
          ))}
        </div>
        <button
          type="button"
          className={controlClass}
          aria-label={rotating ? "Pausar vídeos" : "Reproduzir vídeos"}
          onClick={togglePlayback}
        >
          {rotating ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
        </button>
      </div>
    </div>
  );
}
