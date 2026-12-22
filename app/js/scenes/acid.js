// Acid: MilkDrop, through Butterchurn. The presets keep their light and shade; the cover supplies the colour.
import { css, HOUSE } from "../palette.js";

const HOLD = 24,
  FADE = 3.5; // seconds
let presets;

export default {
  id: "acid",
  name: "Acid",
  height: 720,
  card: true, // the host shows the info card over it

  create({ stage, canvas, signal, palette }) {
    const engine = window.butterchurn.default || window.butterchurn;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
    });
    if (!gl) throw new Error("This browser has no WebGL 2, which MilkDrop needs");
    const visualizer = engine.createVisualizer(null, canvas, {
      width: canvas.width,
      height: canvas.height,
      pixelRatio: 1,
      textureRatio: 1,
    });
    let names = [],
      at = 0,
      next = Infinity,
      gone = false;
    (presets ??= fetch("/vendor/presets.json").then((r) => r.json())).then((all) => {
      if (gone) return;
      names = Object.entries(all);
      visualizer.loadPreset(names[0][1], 0);
      next = 0;
    });
    if (palette !== HOUSE) {
      const colours = palette.list.length > 1 ? palette.list : [palette.second, palette.accent];
      stage.insertAdjacentHTML(
        "beforeend",
        `<div class="fill" style="mix-blend-mode:color;opacity:.88;background:linear-gradient(100deg,${colours.map((c) => css(c)).join(",")})"></div>`,
      );
    }
    return {
      frame(t, dt) {
        if (!names.length) return;
        if (!next) next = t + HOLD;
        if (t > next) {
          at = (at + 1) % names.length;
          visualizer.loadPreset(names[at][1], FADE);
          next = t + HOLD;
        }
        const wave = signal.wave(1024);
        visualizer.render({
          elapsedTime: Math.max(0.008, Math.min(0.05, dt)),
          audioLevels: { timeByteArray: wave, timeByteArrayL: wave, timeByteArrayR: wave },
        });
      },
      dispose() {
        gone = true;
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      },
    };
  },
};
