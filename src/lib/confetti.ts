interface Particle {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  rotation: number;
  vr: number;
  color: string;
  life: number;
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
  ctx.clearRect(0, 0, canvas.width, canvas.height);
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

  const colors = ['#e11d48', '#2563eb', '#059669', '#f59e0b', '#71717a', '#18181b'];
  const count = width < 680 ? 64 : 90;
  const particles: Particle[] = Array.from({ length: count }, () => ({
    x: Math.random() * width,
    y: -20 - Math.random() * height * 0.35,
    w: 6 + Math.random() * 5,
    h: 4 + Math.random() * 4,
    vx: -1.8 + Math.random() * 3.6,
    vy: 2.5 + Math.random() * 3.5,
    rotation: Math.random() * Math.PI * 2,
    vr: -0.12 + Math.random() * 0.24,
    color: colors[Math.floor(Math.random() * colors.length)],
    life: 150 + Math.random() * 70,
  }));

  const frame = (): void => {
    clearCanvas(canvas, ctx);
    let alive = 0;
    for (const particle of particles) {
      if (particle.life <= 0) continue;
      alive += 1;
      particle.life -= 1;
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.rotation += particle.vr;
      particle.vy += 0.04;

      ctx.setTransform(dpr, 0, 0, dpr, particle.x * dpr, particle.y * dpr);
      ctx.rotate(particle.rotation);
      ctx.globalAlpha = Math.min(1, particle.life / 40);
      ctx.fillStyle = particle.color;
      ctx.fillRect(-particle.w / 2, -particle.h / 2, particle.w, particle.h);
    }
    if (alive > 0) {
      rafId = requestAnimationFrame(frame);
    } else {
      rafId = null;
      ctx.globalAlpha = 1;
      clearCanvas(canvas, ctx);
    }
  };
  rafId = requestAnimationFrame(frame);
}
