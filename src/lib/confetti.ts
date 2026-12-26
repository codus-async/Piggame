interface Particle {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  rotation: number;
  vr: number;
  color: string;
  shape: 0 | 1 | 2;
  life: number;
  maxLife: number;
}

let rafId: number | null = null;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  );
}

function clearCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function readPalette(): string[] {
  const fallbacks = ['#e11d48', '#2563eb', '#059669', '#f59e0b', '#71717a', '#18181b'];
  try {
    const styles = getComputedStyle(document.documentElement);
    const accent = styles.getPropertyValue('--primary').trim();
    const foreground = styles.getPropertyValue('--pig-fg').trim();
    const palette: string[] = [];
    if (accent) palette.push(accent);
    palette.push(...fallbacks);
    if (foreground) palette.push(foreground);
    return palette;
  } catch {
    return fallbacks;
  }
}

export function stopConfetti(): void {
  if (typeof window === 'undefined') return;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  const canvas = document.getElementById('confetti-canvas') as HTMLCanvasElement | null;
  if (canvas) {
    const ctx = canvas.getContext('2d');
    if (ctx) clearCanvas(canvas, ctx);
  }
}

export function launchConfetti(): void {
  if (typeof window === 'undefined' || prefersReducedMotion()) return;
  const canvas = document.getElementById('confetti-canvas') as HTMLCanvasElement | null;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  stopConfetti();

  // Cap the backing-store resolution: full 3x phone canvases are costly to
  // clear every frame while the victory dialog animates above them.
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = window.innerWidth;
  const height = window.innerHeight;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);

  const colors = readPalette();
  const count = width < 680 ? 72 : 108;
  const pick = (): string => colors[Math.floor(Math.random() * colors.length)];

  // Two corner cannons plus a gentle overhead shower give the victory moment
  // a full-screen, animated burst without a heavy particle count.
  const particles: Particle[] = Array.from({ length: count }, (_, index) => {
    const cannon = index < Math.round(count * 0.56);
    if (cannon) {
      const fromLeft = index % 2 === 0;
      const x = fromLeft ? 8 + Math.random() * width * 0.08 : width - 8 - Math.random() * width * 0.08;
      const y = height * (0.76 + Math.random() * 0.12);
      const speed = 6.5 + Math.random() * 6.5;
      const angle = (fromLeft ? -58 : -122) * (Math.PI / 180) + (Math.random() - 0.5) * 0.55;
      return {
        x,
        y,
        w: 6 + Math.random() * 6,
        h: 4 + Math.random() * 5,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        gravity: 0.17 + Math.random() * 0.06,
        drag: 0.988,
        rotation: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.42,
        color: pick(),
        shape: (index % 3) as 0 | 1 | 2,
        life: 150 + Math.random() * 100,
        maxLife: 250,
      };
    }
    return {
      x: Math.random() * width,
      y: -24 - Math.random() * height * 0.35,
      w: 6 + Math.random() * 5,
      h: 4 + Math.random() * 4,
      vx: -1.8 + Math.random() * 3.6,
      vy: 2.6 + Math.random() * 3.4,
      gravity: 0.04,
      drag: 1,
      rotation: Math.random() * Math.PI * 2,
      vr: -0.14 + Math.random() * 0.28,
      color: pick(),
      shape: (index % 3) as 0 | 1 | 2,
      life: 160 + Math.random() * 90,
      maxLife: 250,
    };
  });

  const frame = (): void => {
    clearCanvas(canvas, ctx);
    let alive = 0;
    for (const particle of particles) {
      if (particle.life <= 0) continue;
      alive += 1;
      particle.life -= 1;
      particle.vx *= particle.drag;
      particle.vy = particle.vy * particle.drag + particle.gravity;
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.rotation += particle.vr;

      ctx.setTransform(dpr, 0, 0, dpr, particle.x * dpr, particle.y * dpr);
      ctx.rotate(particle.rotation);
      ctx.globalAlpha = Math.min(1, particle.life / 38);
      ctx.fillStyle = particle.color;
      if (particle.shape === 1) {
        ctx.beginPath();
        ctx.arc(0, 0, particle.w * 0.42, 0, Math.PI * 2);
        ctx.fill();
      } else if (particle.shape === 2) {
        const flutter = 0.55 + Math.abs(Math.sin(particle.life * 0.16)) * 0.45;
        ctx.fillRect(-particle.w / 2, -particle.h / 3, particle.w * 0.9, particle.h * flutter);
      } else {
        ctx.fillRect(-particle.w / 2, -particle.h / 2, particle.w, particle.h);
      }
    }
    if (alive > 0) {
      rafId = requestAnimationFrame(frame);
    } else {
      rafId = null;
      clearCanvas(canvas, ctx);
    }
  };
  rafId = requestAnimationFrame(frame);
}
