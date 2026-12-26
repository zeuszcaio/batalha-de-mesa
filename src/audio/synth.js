// Sons sintetizados uma única vez em AudioBuffers (nenhum arquivo).
function render(ctx, seconds, fn) {
  const sr = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, Math.ceil(seconds * sr), sr);
  const d = buffer.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) {
    d[i] = fn(i / sr);
    peak = Math.max(peak, Math.abs(d[i]));
  }
  const fade = Math.min(d.length, Math.floor(sr * 0.02));
  for (let i = 0; i < d.length; i++) d[i] *= 0.9 / (peak || 1) * Math.min(1, (d.length - i) / fade);
  return buffer;
}

const noise = () => Math.random() * 2 - 1;
// ruído passa-baixa de um polo (a: 0..1, menor = mais grave)
const lowNoise = (a) => { let y = 0; return () => (y += a * (noise() - y)); };
const decay = (t, tau) => Math.exp(-t / tau);
// seno com frequência caindo de f0 para f1
const sweep = (t, f0, f1, tau) => Math.sin(2 * Math.PI * (f1 * t + (f0 - f1) * tau * (1 - Math.exp(-t / tau))));

export function createBuffers(ctx) {
  const rifle = () => {
    const n = lowNoise(0.55), tail = lowNoise(0.12);
    return render(ctx, 0.28, (t) => n() * decay(t, 0.018) * 1.6 + tail() * decay(t, 0.08) * 0.9 + sweep(t, 420, 110, 0.02) * decay(t, 0.025) * 0.6);
  };
  const impact = () => {
    const n = lowNoise(0.25);
    return render(ctx, 0.18, (t) => n() * decay(t, 0.03) + sweep(t, 900, 300, 0.03) * decay(t, 0.015) * 0.25);
  };
  const boom = (seconds, tau, f0, f1, crack) => {
    const n = lowNoise(0.5), rumble = lowNoise(0.04);
    return render(ctx, seconds, (t) => Math.tanh(1.8 * (
      n() * decay(t, 0.03) * crack
      + rumble() * decay(t, tau) * 4 * (0.75 + 0.25 * Math.sin(t * 43))
      + sweep(t, f0, f1, 0.09) * decay(t, tau * 0.7) * 0.9)));
  };
  // motor: período fechado de 1 s (frequências inteiras) para o laço não estalar
  const engineNoise = lowNoise(0.03);
  const engine = render(ctx, 1, (t) => {
    const w = 2 * Math.PI * t;
    const chug = 0.65 + 0.35 * Math.sin(w * 18);
    return (Math.sin(w * 46) * 0.6 + Math.sin(w * 92) * 0.3 + Math.sin(w * 138) * 0.12 + engineNoise() * 0.8) * chug;
  });
  return {
    rifle: [rifle(), rifle(), rifle()],
    mg: [rifle(), rifle()],
    cannon: [boom(1.6, 0.32, 150, 45, 1.3), boom(1.6, 0.36, 130, 40, 1.1)],
    impact: [impact(), impact(), impact()],
    shell: [boom(1.1, 0.22, 190, 60, 1.0)],
    explosion: [boom(2.4, 0.6, 110, 32, 1.0)],
    engine,
  };
}
