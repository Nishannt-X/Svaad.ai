"use client";

import { useEffect, useRef, useState } from "react";
import { useApp } from "@/lib/app";

type Sprite = [number, number, number, number, number, number];

const pieces: Sprite[] = [
  [362, 128, 170, 172, 0, 0], [93, 291, 203, 81, 172, 0], [305, 300, 69, 98, 377, 0],
  [317, 259, 39, 45, 448, 0], [379, 304, 36, 42, 489, 0], [256, 237, 40, 31, 527, 0],
  [277, 331, 41, 34, 569, 0], [323, 219, 31, 30, 612, 0], [256, 363, 27, 25, 0, 174],
  [345, 218, 28, 40, 29, 174], [262, 272, 35, 23, 59, 174], [234, 278, 32, 19, 96, 174],
  [291, 291, 24, 19, 130, 174], [446, 384, 15, 15, 156, 174], [225, 217, 13, 17, 173, 174],
  [214, 288, 15, 13, 188, 174], [338, 185, 12, 12, 205, 174], [275, 389, 13, 9, 219, 174],
  [297, 378, 12, 13, 234, 174], [289, 390, 11, 10, 248, 174], [208, 197, 10, 9, 261, 174],
  [306, 217, 9, 11, 273, 174], [315, 264, 10, 9, 284, 174], [228, 387, 8, 11, 296, 174],
  [227, 256, 11, 6, 306, 174], [424, 322, 8, 7, 319, 174], [352, 262, 7, 7, 329, 174],
  [229, 208, 6, 7, 338, 174], [299, 234, 8, 8, 346, 174], [200, 272, 8, 5, 356, 174],
  [306, 331, 6, 5, 366, 174],
];

const intact: Sprite = [142, 164, 336, 186, 0, 479];
const lensShard = pieces[2];
const sessionKey = "svaad.chiliIntroSeen.v1";
const typeEnd = 0.62;
const focusStart = 1.1;
const approachEnd = 1.99;
const burstAt = 2.07;
const impactAt = 3.63;
const endAt = 4.48;
const warmWhite = "#fffcf6";
const letterAngle = (-72 * Math.PI) / 180;
const letterOpticalWidth = 129.1;
const letterOpticalHeight = 342.8;
const letterLeftExtent = 38.0;
const letterBottomExtent = 161.6;
const letterDotOffsetX = 11.0;
const letterDotOffsetY = -212.0;
const wordMain = "Svaad";
const wordSuffix = ".a";
const wordFull = `${wordMain}${wordSuffix}`;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const ease = (value: number) => 1 - (1 - clamp(value)) ** 3;
const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;
function smooth(value: number) {
  const progress = clamp(value);
  return progress * progress * (3 - 2 * progress);
}

function center([left, top, width, height]: Sprite): [number, number] {
  return [left + width / 2 - 320, top + height / 2 - 267];
}

function origin(piece: Sprite, index: number) {
  const [x, y] = center(piece);
  if (index === 0) return [x - 58, y + 44];
  if (index === 1) return [x + 52, y - 23];
  return [x * 0.15, y * 0.12];
}

function beginAnimation(canvas: HTMLCanvasElement, image: HTMLImageElement, finish: () => void) {
  const drawingContext = canvas.getContext("2d");
  if (!drawingContext) {
    finish();
    return;
  }
  const context = drawingContext;
  const displayFont = getComputedStyle(canvas).fontFamily || "Outfit, system-ui, sans-serif";

  function sprite(piece: Sprite, x: number, y: number, angle = 0, scale = 1, tilt = 1, pivotX = 0, pivotY = 0) {
    const [, , width, height, left, top] = piece;
    context.save();
    context.translate(x, y);
    context.rotate(angle);
    context.scale(scale * tilt, scale);
    context.drawImage(image, left, top, width, height, -width / 2 - pivotX, -height / 2 - pivotY, width, height);
    context.restore();
  }

  let frame = 0;
  const start = performance.now();

  const draw = (now: number) => {
    const compact = canvas.clientWidth < 600;
    const time = ((now - start) / 1000) * (compact ? 1.25 : 1);
    if (time >= endAt) {
      finish();
      return;
    }
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) {
      finish();
      return;
    }
    const density = Math.min(window.devicePixelRatio || 1, compact ? 1.5 : 2);
    const drawWidth = Math.round(width * density);
    const drawHeight = Math.round(height * density);
    if (canvas.width !== drawWidth || canvas.height !== drawHeight) {
      canvas.width = drawWidth;
      canvas.height = drawHeight;
    }
    context.setTransform(density, 0, 0, density, 0, 0);
    context.clearRect(0, 0, width, height);
    context.globalAlpha = 1;
    context.filter = "none";

    const photoScale = compact
      ? Math.min(width / 400, height / 650)
      : Math.min(width / 530, height / 367);
    const approach = clamp((time - focusStart) / (approachEnd - focusStart));
    const camera = 0.245 + 0.765 * approach ** 2.1 + 0.04 * smooth(approach);
    const subjectX = width * (0.54 - 0.04 * approach);
    const subjectY = height * (0.51 - 0.015 * approach);
    const age = time - burstAt;
    const flight = clamp(age / (impactAt - burstAt));
    const dissolve = smooth((time - impactAt) / (endAt - impactAt));
    const near = smooth((flight - 0.63) / 0.37);

    if (time < impactAt) {
      const light = context.createRadialGradient(
        width * (0.63 - 0.12 * approach),
        height * 0.29,
        4,
        width * 0.52,
        height * 0.48,
        Math.max(width, height) * 0.72,
      );
      light.addColorStop(0, warmWhite);
      light.addColorStop(0.61, "#f3eee4");
      light.addColorStop(1, "#d9cabe");
      context.fillStyle = light;
      context.fillRect(0, 0, width, height);

      for (const [position, vertical, size, opacity, depth] of [
        [0.07, 0.72, 0.29, 0.13, 2.5], [0.83, 0.25, 0.24, 0.15, 2.2],
        [0.23, 0.20, 0.14, 0.14, 1.1], [0.89, 0.93, 0.29, 0.08, 1.6],
      ]) {
        const x = width * (0.5 + (position - 0.5) * (1 + approach * depth));
        const y = height * (0.5 + (vertical - 0.5) * (1 + approach * depth * 0.74));
        const radius = Math.max(width, height) * size * (1 + approach * 0.45);
        const glow = context.createRadialGradient(x, y, 1, x, y, radius);
        glow.addColorStop(0, `rgba(150,67,40,${opacity})`);
        glow.addColorStop(1, "rgba(150,67,40,0)");
        context.fillStyle = glow;
        context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      }

      const drift = clamp(time / focusStart) * 0.08 + approach;
      for (let index = 0; index < (compact ? 12 : 20); index++) {
        const angle = index * 2.39996;
        const distance = (0.30 + (index % 9) * 0.052) * (1 + drift * (0.61 + (index % 5) * 0.58));
        const x = width / 2 + Math.cos(angle) * width * distance;
        const y = height / 2 + Math.sin(angle) * height * distance;
        const size = (1.2 + (index % 5) * 0.88) * (1 + approach * 0.65);
        const dust = context.createRadialGradient(x, y, 0, x, y, size);
        dust.addColorStop(0, index % 3 === 0 ? "#b45b3f43" : "#d5a46970");
        dust.addColorStop(1, "#d5a46900");
        context.fillStyle = dust;
        context.fillRect(x - size, y - size, size * 2, size * 2);
      }

      if (age < 0) {
        const measureLockup = (size: number) => {
          context.font = `500 ${size}px ${displayFont}`;
          const mainW = context.measureText(wordMain).width;
          const suffixW = context.measureText(wordSuffix).width;
          const lScale = (size * 0.68) / letterOpticalHeight;
          const chilliGap = size * 0.06;
          const chilliW = letterOpticalWidth * lScale;
          const totalW = mainW + suffixW + chilliGap + chilliW;
          return { mainW, suffixW, lScale, chilliGap, chilliW, totalW };
        };

        let fontSize = Math.max(40, Math.min(width * 0.16, height * 0.22, 136));
        let metrics = measureLockup(fontSize);
        if (metrics.totalW > width * 0.84) {
          fontSize *= (width * 0.84) / metrics.totalW;
          metrics = measureLockup(fontSize);
        }

        const wordLeft = (width - metrics.totalW) / 2;
        const baselineY = height * 0.5 + fontSize * 0.3;
        const chilliLeft = wordLeft + metrics.mainW + metrics.suffixW + metrics.chilliGap;
        const restX = chilliLeft + letterLeftExtent * metrics.lScale;
        const restY = baselineY + fontSize * 0.015 - letterBottomExtent * metrics.lScale;
        const focusProgress = clamp((time - focusStart) / (approachEnd - focusStart));
        const textFade = 1 - smooth(focusProgress / 0.48);

        if (time > 0.24 && textFade > 0.01) {
          const haloIn = smooth((time - 0.24) / 0.45);
          const haloPulse = 0.06 + 0.09 * smooth(focusProgress);
          const haloRadius = fontSize * (0.72 + 1.2 * smooth(focusProgress));
          const haloX = mix(restX, width * 0.5, smooth(focusProgress));
          const haloY = mix(restY, height * 0.495, smooth(focusProgress));
          const halo = context.createRadialGradient(haloX, haloY, 2, haloX, haloY, haloRadius);
          halo.addColorStop(0, `rgba(180,53,38,${haloPulse * haloIn})`);
          halo.addColorStop(1, "rgba(180,53,38,0)");
          context.fillStyle = halo;
          context.fillRect(haloX - haloRadius, haloY - haloRadius, haloRadius * 2, haloRadius * 2);
        }

        if (textFade > 0.01) {
          const pushScale = 1 + 0.46 * smooth(focusProgress) ** 1.4;
          const pushBlur = smooth((focusProgress - 0.04) / 0.45) * 9 * density;
          context.save();
          context.font = `500 ${fontSize}px ${displayFont}`;
          context.textBaseline = "alphabetic";
          context.textAlign = "left";
          context.translate(restX - smooth(focusProgress) * fontSize * 0.35, restY);
          context.scale(pushScale, pushScale);
          context.translate(-restX, -restY);
          context.filter = pushBlur > 0.2 ? `blur(${pushBlur}px)` : "none";

          for (let index = 0; index < wordFull.length; index++) {
            const charEnter = ease((time - index * 0.042) / 0.34);
            const alpha = charEnter * textFade;
            if (alpha <= 0.01) continue;
            const prefix = wordFull.slice(0, index);
            const x = wordLeft + context.measureText(prefix).width;
            const y = baselineY + (1 - charEnter) * fontSize * 0.24;
            context.globalAlpha = alpha;
            context.fillStyle = index < wordMain.length ? "#4f0e08" : "#b43526";
            context.fillText(wordFull[index], x, y);
          }

          const dotEnter = ease((time - 0.3) / 0.32);
          const dotAlpha = dotEnter * textFade;
          if (dotAlpha > 0.01) {
            const dotX = restX + letterDotOffsetX * metrics.lScale;
            const dotY = restY + letterDotOffsetY * metrics.lScale - (1 - dotEnter) * fontSize * 0.16;
            context.globalAlpha = dotAlpha;
            context.fillStyle = "#b43526";
            context.beginPath();
            context.arc(dotX, dotY, fontSize * 0.058, 0, Math.PI * 2);
            context.fill();
          }

          context.restore();
          context.filter = "none";
          context.globalAlpha = 1;
        }

        const chilliEnter = ease((time - 0.14) / (typeEnd - 0.14));
        const [intactCx, intactCy] = center(intact);
        const burstCamera = 1.05;
        const burstScale = photoScale * burstCamera;
        const burstX = width * 0.5 + intactCx * burstScale;
        const burstY = height * 0.495 + intactCy * burstScale;

        const move = smooth(focusProgress);
        const zoomCurve = 0.32 * smooth(focusProgress) + 0.68 * focusProgress ** 2.2;
        const settleTilt = letterAngle - (1 - chilliEnter) * 0.14;
        const introX = restX;
        const introY = restY - (1 - chilliEnter) * fontSize * 0.26;
        const drawX = time < focusStart ? introX : mix(restX, burstX, move);
        const drawY = time < focusStart ? introY : mix(restY, burstY, move);
        const drawAngle = time < focusStart ? settleTilt : mix(letterAngle, 0, move);
        const drawScale = time < focusStart ? metrics.lScale * (0.94 + 0.06 * chilliEnter) : mix(metrics.lScale, burstScale, zoomCurve);
        const alpha = time < focusStart ? smooth((time - 0.1) / 0.2) : 1;

        context.save();
        context.globalAlpha = alpha;
        if (time >= focusStart && focusProgress < 0.72) {
          const shadowFade = 1 - smooth(focusProgress / 0.72);
          context.shadowColor = `rgba(79,14,8,${0.18 * shadowFade})`;
          context.shadowBlur = 16 * density * shadowFade;
          context.shadowOffsetY = 5 * density * shadowFade;
        }
        sprite(intact, drawX, drawY, drawAngle, drawScale);
        context.restore();
        context.globalAlpha = 1;
      } else {
        context.filter = near > 0 ? `blur(${near * 7 * density}px)` : "none";
        context.save();
        const recoil = Math.sin(age * 53) * Math.exp(-age * 17) * 9;
        const kick = 0.043 * Math.sin(Math.min(1, age / 0.18) * Math.PI);
        context.translate(subjectX + recoil, subjectY - recoil * 0.58);
        context.scale(photoScale * (camera + kick), photoScale * (camera + kick));
        context.rotate(-0.22 * (1 - approach));
        if (age < 0.27) {
          const pressure = ease(age / 0.27);
          const radius = 6 + pressure * 70;
          const dust = context.createRadialGradient(0, 10, radius * 0.35, 0, 10, radius);
          dust.addColorStop(0, "#a33f1f00");
          dust.addColorStop(0.52, "#b8542654");
          dust.addColorStop(1, "#b8542600");
          context.globalAlpha = smooth(age / 0.035) * (1 - pressure);
          context.fillStyle = dust;
          context.fillRect(-radius, 10 - radius, radius * 2, radius * 2);
        }
        for (let index = 0; index < (compact ? 36 : 62); index++) {
          const angle = index * 2.39996;
          const progress = Math.max(0, age - (index % 4) * 0.009);
          const reach = (29 + index * 3.1) * (1 - Math.exp(-progress * 9)) + progress * (23 + (index % 7) * 8);
          context.save();
          context.translate(Math.cos(angle) * reach * (0.58 + 0.53 * Math.abs(Math.cos(angle + 0.64))), Math.sin(angle) * reach * 0.91);
          context.rotate(angle + progress * (index % 3 === 0 ? -2 : 1.3));
          context.globalAlpha = 0.93 * smooth(progress * 45);
          context.fillStyle = index % 3 === 0 ? "#a7341c" : "#e6bf79";
          context.beginPath();
          context.ellipse(0, 0, 1.6 + (index % 3) * 0.72 + Math.exp(-progress * 13) * (6 + index % 5),
            0.75 + Math.abs(Math.cos(progress * 3 + index)) * 0.8, 0, 0, Math.PI * 2);
          context.fill();
          context.restore();
        }
        pieces.forEach((piece, index) => {
          if (piece === lensShard) return;
          const major = index < 2;
          const progress = Math.max(0, age - (major ? 0 : (index % 6) * 0.025));
          const outward = 1 - Math.exp(-progress * (major ? 6.6 : 9.2));
          const [x, y] = center(piece);
          const [fromX, fromY] = origin(piece, index);
          const spread = major ? 1.46 : 1.73;
          const roll = (index % 2 ? 1 : -1) * (0.41 + (index % 5) * 0.24) * progress;
          const depth = major ? 1 - progress * 0.094 : 1 + ((index % 5) - 1) * progress * 0.22;
          context.globalAlpha = major ? 1 : smooth((age - (index % 6) * 0.014) / 0.042);
          sprite(piece, mix(fromX, x * spread, outward) + x * progress * 0.25,
            mix(fromY, y * spread, outward) + y * progress * 0.25, roll,
            depth * (major ? 1 : 0.56 + 0.44 * ease(progress * 5)),
            Math.max(0.2, Math.abs(Math.cos(progress * (0.55 + (index % 6) * 0.38)))));
        });
        context.restore();
        context.filter = "none";
      }
    }

    if (age >= 0) {
      const [x, y] = origin(lensShard, 2);
      const thrust = 1 - Math.exp(-flight * 8);
      const travel = flight ** 1.6;
      const launchX = subjectX + (x + thrust * 42) * photoScale * camera;
      const launchY = subjectY + (y + thrust * 27) * photoScale * camera;
      const shardScale = photoScale * camera * (0.57 + 0.58 * thrust) / (1 - 0.956 * flight ** 1.77);
      const coverScale = Math.hypot(width, height) / 16;
      if (time >= impactAt) {
        context.globalAlpha = 1 - dissolve;
        context.fillStyle = "#a92319";
        context.fillRect(0, 0, width, height);
      }
      const settle = smooth((time - impactAt) / 0.63);
      context.globalAlpha = smooth(age / 0.045) * (1 - dissolve) * (1 - 0.94 * settle);
      context.filter = near > 0 ? `blur(${(near * 16 + settle * 19) * density}px)` : "none";
      sprite(lensShard, mix(launchX, width / 2, travel) + width * 0.016 * settle,
        mix(launchY, height / 2, travel), 0.06 + 1.30 * flight + 0.045 * settle,
        mix(shardScale, coverScale, smooth((flight - 0.85) / 0.15)) * (1 + 0.04 * settle),
        0.98 - 0.27 * Math.sin(flight * Math.PI), -3, 9);
      context.filter = "none";
      context.globalAlpha = smooth((time - (impactAt - 0.055)) / 0.48) * (1 - dissolve) * 0.38;
      context.fillStyle = "#a92319";
      context.fillRect(0, 0, width, height);
      context.globalAlpha = 1;
    }

    frame = window.requestAnimationFrame(draw);
  };

  draw(start);
  canvas.style.background = "transparent";
  return () => window.cancelAnimationFrame(frame);
}

export function ChiliIntro({ replayToken }: { replayToken: number }) {
  const { t } = useApp();
  const [playing, setPlaying] = useState(true);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const skipRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const forced = replayToken > 0 || new URLSearchParams(window.location.search).get("intro") === "1";
    if (forced) document.documentElement.removeAttribute("data-chili-intro-seen");
    let shouldPlay = !reducedMotion;
    try {
      if (!forced && window.sessionStorage.getItem(sessionKey)) {
        shouldPlay = false;
      }
    } catch {}
    const frame = window.requestAnimationFrame(() => setPlaying(shouldPlay));
    return () => window.cancelAnimationFrame(frame);
  }, [replayToken]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!playing || !canvas) return;

    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const finish = () => {
      document.documentElement.dataset.chiliIntroSeen = "true";
      setPlaying(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish();
      if (event.key === "Tab") event.preventDefault();
    };
    const onMotion = () => { if (motion.matches) finish(); };
    let stopAnimation: (() => void) | undefined;
    let cancelled = false;
    let started = false;
    let fontTimeout = 0;
    const image = new Image();
    const timeout = window.setTimeout(finish, 2500);

    document.body.style.overflow = "hidden";
    skipRef.current?.focus({ preventScroll: true });
    window.addEventListener("keydown", onKey);
    motion.addEventListener("change", onMotion);
    image.onload = () => {
      window.clearTimeout(timeout);
      const startIntro = () => {
        if (cancelled || started) return;
        started = true;
        window.clearTimeout(fontTimeout);
        // Record the visit only when playback starts. React can cancel setup on mount.
        try { window.sessionStorage.setItem(sessionKey, "1"); } catch {}
        stopAnimation = beginAnimation(canvas, image, finish);
      };
      if (document.fonts) {
        const displayFont = getComputedStyle(canvas).fontFamily;
        fontTimeout = window.setTimeout(startIntro, 250);
        Promise.race([
          document.fonts.load(`500 96px ${displayFont}`).catch(() => undefined),
          document.fonts.ready.catch(() => undefined),
        ]).finally(startIntro);
      } else {
        startIntro();
      }
    };
    image.onerror = finish;
    image.src = "/intro/chilli-atlas.webp";

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      window.clearTimeout(fontTimeout);
      stopAnimation?.();
      image.onload = null;
      image.onerror = null;
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
      window.removeEventListener("keydown", onKey);
      motion.removeEventListener("change", onMotion);
    };
  }, [playing, replayToken]);

  if (!playing) return null;

  return (
    <div className="ci-root" role="dialog" aria-modal="true" aria-label={t("Opening animation", "शुरुआती ऐनिमेशन")}>
      <canvas ref={canvasRef} className="ci-canvas" aria-hidden="true" />
      <button ref={skipRef} type="button" className="ci-skip" onClick={() => {
        try { window.sessionStorage.setItem(sessionKey, "1"); } catch {}
        document.documentElement.dataset.chiliIntroSeen = "true";
        setPlaying(false);
      }}>
        {t("Skip intro", "इंट्रो छोड़ें")}
      </button>
    </div>
  );
}
