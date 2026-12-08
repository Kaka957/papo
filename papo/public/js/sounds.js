// Sons gerados na hora com Web Audio (nenhum arquivo de som de terceiros).
let ctx;
function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function tone(freqs, { dur = 0.12, gap = 0.02, type = 'sine', vol = 0.08 } = {}) {
  try {
    const a = ac();
    let t = a.currentTime;
    for (const f of freqs) {
      const o = a.createOscillator();
      const g = a.createGain();
      o.type = type;
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(a.destination);
      o.start(t);
      o.stop(t + dur + 0.02);
      t += dur + gap;
    }
  } catch { /* sem áudio */ }
}

export const sounds = {
  message: () => tone([880, 1175], { dur: 0.08 }),
  mention: () => tone([660, 990, 1320], { dur: 0.09, vol: 0.1 }),
  join: () => tone([523, 784], { dur: 0.1 }),
  leave: () => tone([784, 523], { dur: 0.1 }),
  mute: () => tone([440], { dur: 0.06, vol: 0.06 }),
  unmute: () => tone([660], { dur: 0.06, vol: 0.06 }),
};

let ringTimer = null;
export function startRinging() {
  stopRinging();
  const ring = () => tone([740, 988, 740, 988], { dur: 0.14, gap: 0.04, vol: 0.09, type: 'triangle' });
  ring();
  ringTimer = setInterval(ring, 2200);
}
export function stopRinging() {
  clearInterval(ringTimer);
  ringTimer = null;
}
