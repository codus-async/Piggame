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

export function stopConfetti(): void {
  if (typeof window === 'undefined') return;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  const canvas = document.getElementById('confetti-canvas') as HTMLCanvasElement | null;
  if (canvas) {
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  }
}

export function launchConfetti(): void {
  if (typeof window === 'undefined' || prefersReducedMotion()) return;
  const canvas = document.getElementById('confetti-canvas') as HTMLCanvasElement | null;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  stopConfetti();

  const dpr = window.devicePixelRatio || 1;
  const width = window.innerWidth;
  const height = window.innerHeight;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const colors = ['#e11d48', '#2563eb', '#059669', '#f59e0b', '#71717a', '#18181b'];
  const particles: Particle[] = Array.from({ length: 100 }, () => ({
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
    ctx.clearRect(0, 0, width, height);
    let alive = 0;
    for (const particle of particles) {
      if (particle.life <= 0) continue;
      alive += 1;
      particle.life -= 1;
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.rotation += particle.vr;
      particle.vy += 0.04;

      ctx.save();
      ctx.globalAlpha = Math.min(1, particle.life / 40);
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rotation);
      ctx.fillStyle = particle.color;
      ctx.fillRect(-particle.w / 2, -particle.h / 2, particle.w, particle.h);
      ctx.restore();
    }
    if (alive > 0) {
      rafId = requestAnimationFrame(frame);
    } else {
      rafId = null;
      ctx.clearRect(0, 0, width, height);
    }
  };
  rafId = requestAnimationFrame(frame);
}
