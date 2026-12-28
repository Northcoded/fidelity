// The microphone, with every speech "improvement" switched off: they ruin music.
import { Listener } from "./listener.js";
import { toWav } from "./names.js";

export async function openMic(wanted) {
  if (!navigator.mediaDevices) throw { name: "Insecure" };
  const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
  const ask = (id) => navigator.mediaDevices.getUserMedia({ audio: id ? { deviceId: { exact: id }, ...raw } : raw });

  let stream;
  try {
    stream = await ask(wanted);
  } catch (e) {
    if (!wanted || !/NotFound|Overconstrained/.test(e.name)) throw e;
    stream = await ask(); // the remembered microphone is gone
  }
  const list = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.kind === "audioinput" && !["default", "communications"].includes(d.deviceId),
  );
  // Nothing chosen yet: a USB microphone is a better guess than a built-in one.
  const usb = list.find((d) => /usb/i.test(d.label));
  if (!wanted && usb && !/usb/i.test(stream.getAudioTracks()[0].label)) {
    stream.getTracks().forEach((t) => t.stop());
    stream = await ask(usb.deviceId);
  }

  const track = stream.getAudioTracks()[0];
  const context = new AudioContext();
  const resumed = await Promise.race([
    context.resume().then(() => true),
    new Promise((r) => setTimeout(r, 1200, false)),
  ]);
  if (!resumed) {
    context.close();
    stream.getTracks().forEach((t) => t.stop());
    throw { name: "NeedsKey" };
  }
  const listener = Listener(context.sampleRate);
  const source = context.createMediaStreamSource(stream);
  const tap = context.createScriptProcessor(1024, 1, 1);
  // The last 12 seconds, in memory only, for naming the record.
  const kept = new Float32Array(Math.ceil(context.sampleRate * 12));
  let written = 0,
    heard = 0;
  tap.onaudioprocess = (e) => {
    const samples = e.inputBuffer.getChannelData(0);
    const start = written % kept.length, first = Math.min(samples.length, kept.length-start);
    kept.set(samples.subarray(0, first), start);
    if (first < samples.length) kept.set(samples.subarray(first));
    written += samples.length;
    heard = performance.now() / 1000;
    listener.push(samples);
  };
  source.connect(tap);
  tap.connect(context.destination);

  let checked = performance.now()/1000;
  const watchdog = setInterval(() => {
    const now = performance.now()/1000;
    if (!document.hidden && now - Math.max(checked, heard) > 12) {
      clearInterval(watchdog);
      mic.onlost?.();
    }
    if (document.hidden) checked = now;
  }, 3000);
  const mic = {
    listener,
    list,
    id: track.getSettings().deviceId || wanted || "",
    name: track.label || "Microphone",
    onlost: null,
    async clip(seconds) {
      const n = Math.min(kept.length, written, Math.floor(seconds * context.sampleRate)),
        from = heard - n / context.sampleRate;
      const samples = new Float32Array(n), start = (written-n)%kept.length;
      const first = Math.min(n, kept.length-start);
      samples.set(kept.subarray(start,start+first));
      if (first < n) samples.set(kept.subarray(0,n-first), first);
      if (n < context.sampleRate * 2.8 || performance.now()/1000-heard>1) throw new Error("Not enough fresh microphone audio");
      return { from, duration:n/context.sampleRate, wav: await toWav(samples, context.sampleRate) };
    },
    keep: [source, tap],
    close() {
      clearInterval(watchdog);
      track.onended = null;
      tap.onaudioprocess = null;
      stream.getTracks().forEach((t) => t.stop());
      context.close();
    },
  };
  track.onended = () => mic.onlost?.();
  return mic;
}
