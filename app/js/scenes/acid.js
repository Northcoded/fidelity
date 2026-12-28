// Acid: MilkDrop, through Butterchurn. The presets keep their light and shade; the cover supplies the colour.
import {presetIndex, slowPreset} from "../benchmark.js";
import { HOUSE } from "../palette.js";

const HOLD = 24,
  FADE = 3.5; // seconds
let presets;
// "Someone + Another - the name (a remix)" is called "The name".
const title = (key) =>
  (key.split(" - ")[1] || key)
    .replace(/\s*[([].*/, "")
    .trim()
    .replace(/^./, (c) => c.toUpperCase());

// The cover's colours, as the last thing the preset's own shader does: keep the light and shade, change the hue.
// It is the browser's "color" blend, without the browser having to blend the whole screen again.
export function tinted(preset, colours) {
  if (!preset.comp?.includes("}")) return preset;
  const vec = (c) => `vec3(${c.map((v) => Math.min(1, v).toFixed(4)).join(",")})`;
  const steps = colours.length - 1;
  const mixes = colours
    .slice(1)
    .map((c, i) => `ink = mix(ink, ${vec(c)}, clamp(along * ${steps}. - ${i}., 0., 1.));`)
    .join("\n");
  const tint = `{
    ret = clamp(ret, 0., 1.);
    float along = dot(vec2(vUv.x - .5, .5 - vUv.y), vec2(.9097, .0902)) + .5;
    vec3 ink = ${vec(colours[0])};
    ${mixes}
    const vec3 eye = vec3(.3, .59, .11);
    float light = dot(ret, eye);
    ink += light - dot(ink, eye);
    float low = min(min(ink.r, ink.g), ink.b), high = max(max(ink.r, ink.g), ink.b);
    if (low < 0.) ink = light + (ink - light) * light / (light - low);
    if (high > 1.) ink = light + (ink - light) * (1. - light) / (high - light);
    ret = mix(ret, ink, .88);
  }`;
  const end = preset.comp.lastIndexOf("}");
  return { ...preset, comp: preset.comp.slice(0, end) + tint + "}" };
}

export default {
  id: "acid",
  name: "Acid",
  height: 720,
  card: true, // the host shows the info card over it
  energy: 0.85,

  create({ canvas, signal, palette, saved, timing, rich }) {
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
    const favourites = () => saved.get("favourites") || [],
      loved = (i) => favourites().includes(names[i][0]),
      blocked = key => !rich && slowPreset(timing?.data.rows["acid:" + key]),
      select = (start,by) => presetIndex(names,start,by,blocked,saved.get("favourites.only") ? favourites() : []);
    let failure = null;
    const colours = () => palette.list.length > 1 ? palette.list : [palette.second, palette.accent];
    const play = (seconds) =>
      visualizer.loadPreset(palette === HOUSE ? names[at][1] : tinted(names[at][1], colours()), seconds);
    function step(by, manual=false) {
      const start = (at + by + names.length) % names.length;
      const choice = manual ? start : select(start,by);
      if (choice < 0 || choice === at) return false;
      at = choice;
      return true;
    }
    (presets ??= fetch("/vendor/presets.json", {signal:AbortSignal.timeout(10000)})
      .then(r => { if (!r.ok) throw Error("Preset library unavailable"); return r.json(); })
      .then(async builtin => {
        try {
          const local=await (await fetch("/api/acid",{signal:AbortSignal.timeout(1000)})).json();
          if (Array.isArray(local)) {
            const extra=local.slice(0,48).filter(row=>Array.isArray(row) &&
              typeof row[0]==="string" && row[1]?.baseVals && Array.isArray(row[1].waves) &&
              Array.isArray(row[1].shapes));
            return {...Object.fromEntries(extra), ...builtin};
          }
        } catch { /* Optional owner-installed presets. */ }
        return builtin;
      })
      .catch(error => {presets=null;throw error;})).then(all => {
      if (gone) return;
      names = Object.entries(all);
      at = select(Math.floor(Math.random()*names.length),1);
      if (at<0) throw Error("No suitable presets");
      play(0);
      next=0;
    }).catch(error=>{if(!gone){failure=error;names=[];}});
    return {
      // Apply tint at the next scheduled switch, avoiding a shader rebuild here.
      artwork(album) { palette=album?.palette || HOUSE; },
      presetKey: () => names[at] ? "acid:" + names[at][0] : null,
      // Called only if this preset is consistently slow at the 360p floor.
      skipSlow() {
        if (names.length < 2) return false;
        const old = at;
        step(1);
        if (at === old) return false;
        play(0);
        next = 0;
        return true;
      },
      // Extra rows for the menu.
      options() {
        if (!names.length) return [];
        const name = names[at][0];
        return [
          {
            name: "Preset",
            value: title(name),
            change(by) {
              step(by,true);
              play(rich ? 1 : 0);
              next = 0;
            },
          },
          {
            name: "Favourite",
            value: loved(at) ? "Yes" : "No",
            on: loved(at),
            change: () =>
              saved.set("favourites", loved(at) ? favourites().filter((f) => f !== name) : [...favourites(), name]),
          },
          {
            name: "Play",
            value: saved.get("favourites.only") ? "Favourites" : "All presets",
            change: () => saved.set("favourites.only", !saved.get("favourites.only")),
          },
        ];
      },
      frame(t, dt) {
        if (failure) throw failure;
        if (!names.length) return;
        if (!next) next = t + HOLD;
        if (t > next) {
          if(step(1))play(rich ? FADE : 0);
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
