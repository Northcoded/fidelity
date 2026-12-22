// The microphone, with every speech "improvement" switched off: they ruin music.
import { Listener } from "./listener.js";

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
  tap.onaudioprocess = (e) => listener.push(e.inputBuffer.getChannelData(0));
  source.connect(tap);
  tap.connect(context.destination);

  const mic = {
    listener,
    list,
    id: track.getSettings().deviceId || wanted || "",
    name: track.label || "Microphone",
    onlost: null,
    keep: [source, tap],
    close() {
      track.onended = null;
      tap.onaudioprocess = null;
      stream.getTracks().forEach((t) => t.stop());
      context.close();
    },
  };
  track.onended = () => mic.onlost?.();
  return mic;
}
