import { chromium } from 'playwright';
import { preview } from 'vite';

/**
 * Measures the score, since nothing here can listen to it: renders it offline
 * at three intensities and checks that it sounds at all, never clips, gets
 * fuller with intensity, and changes under danger.
 */
const server = await preview({ preview: { port: 4176, host: '127.0.0.1' }, logLevel: 'error' });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
await page.goto('http://127.0.0.1:4176/');
await page.waitForFunction('window.__rr !== undefined');
await page.keyboard.press('KeyW');
await page.waitForFunction('window.__rr.audio.music', null, { timeout: 30000 });
const out = await page.evaluate(async () => {
  const live = window.__rr.audio.music;
  const render = async (state) => {
    const SECS = 17;
    const ctx = new OfflineAudioContext(1, 44100 * SECS, 44100);
    const noise = ctx.createBuffer(1, live.noise.length, live.noise.sampleRate);
    noise.copyToChannel(live.noise.getChannelData(0), 0);
    const nil = ctx.createGain();
    const m = new live.constructor(ctx, ctx.destination, nil, noise);
    m.start(0);
    m.update(0, { place: 0, low: 0, alive: true, danger: false, ...state });
    m.schedule(SECS);
    const d = (await ctx.startRendering()).getChannelData(0);
    let peak = 0; let sum = 0; let diff = 0; let bad = 0;
    for (let i = 44100; i < d.length; i++) { const v = d[i]; if (!(v === v)) bad++; peak = Math.max(peak, Math.abs(v)); sum += v * v; diff += (v - d[i - 1]) ** 2; }
    return { peak: +peak.toFixed(3), rms: +Math.sqrt(sum / d.length).toFixed(4), bright: +Math.sqrt(diff / sum).toFixed(3), bad };
  };
  return { calm: await render({ intensity: 0.1 }), full: await render({ intensity: 1 }), danger: await render({ intensity: 1, danger: true }), low: await render({ intensity: 0.5, low: 1 }) };
});
console.log(out);
await browser.close();
await server.close();
const { calm, full, danger, low } = out;
const ok = [calm, full, danger, low].every((q) => !q.bad && q.rms > 0.004 && q.peak < 0.95) && full.rms > calm.rms * 1.1 && low.rms < calm.rms && Math.abs(danger.bright - full.bright) > 0.005;
console.log(ok ? 'music check passed' : 'MUSIC CHECK FAILED');
process.exit(ok ? 0 : 1);
