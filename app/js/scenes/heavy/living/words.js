// The line being sung, standing in the photo. It goes as far back as what is behind it there, so whatever is nearer, a pair of
// legs or a tree, passes in front of it.
import * as T from "/vendor/three.module.min.js";
import { clearing } from "./clearing.js";

const W = 2048,
  H = 512;

export function words(scene, canvas) {
  const line = () => {
    const c = Object.assign(document.createElement("canvas"), { width: W, height: H }),
      map = new T.CanvasTexture(c),
      m = new T.Mesh(
        new T.PlaneGeometry(1, H / W),
        new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, opacity: 0, toneMapped: false }),
      );
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    m.visible = false;
    m.renderOrder = 2;
    scene.add(m);
    return { x: c.getContext("2d"), map, m, age: 0 };
  };
  let [now, old] = [line(), line()],
    text = "",
    place = null;

  // Big, over two lines if that lets it be bigger.
  function write({ x, map }, say) {
    const style = getComputedStyle(canvas),
      font = (size) =>
        `${style.getPropertyValue("--words-weight").trim() || 600} ${size}px ${style.getPropertyValue("--words-font").trim() || style.fontFamily}`,
      wide = (s) => x.measureText(s).width;
    x.clearRect(0, 0, W, H);
    x.font = font(100);
    const all = say.split(" ");
    let rows = [say];
    if (wide(say) > 1250 && all.length > 1) {
      const cuts = all.slice(1).map((_, i) => [all.slice(0, i + 1).join(" "), all.slice(i + 1).join(" ")]);
      rows = cuts.sort((a, b) => Math.max(...a.map(wide)) - Math.max(...b.map(wide)))[0];
    }
    const size = Math.min(rows.length > 1 ? 200 : 250, (100 * (W - 120)) / Math.max(...rows.map(wide)));
    x.font = font(size);
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.fillStyle = "#f6f1e6";
    // Only enough shadow to lift it off a white cloud.
    x.shadowColor = "rgb(0 0 0 / 0.55)";
    x.shadowBlur = 26;
    rows.forEach((row, i) => x.fillText(row, W / 2, H / 2 + (i - (rows.length - 1) / 2) * size * 1.08));
    map.needsUpdate = true;
  }

  return {
    settle: (near) => void (place = near && clearing(near)),
    get placed() {
      return Boolean(place);
    },
    // How far away the words are from an eye at this place, while there are any.
    distance: (eye) => (now.m.visible && text ? eye.z - now.m.position.z : 0),
    say(next) {
      if (next === text) return;
      text = next;
      [now, old] = [old, now];
      now.age = 0;
      if (text) write(now, text);
    },
    step(dt, shown) {
      now.age += dt;
      for (const l of [now, old]) {
        const on = l === now && text && shown && place;
        l.m.material.opacity += ((on ? 1 : 0) - l.m.material.opacity) * (1 - Math.exp(-dt * (on ? 7 : 5)));
        l.m.visible = l.m.material.opacity > 0.01;
        if (!place || !l.m.visible) continue;
        // It comes forward a little as it's sung, and falls back when it's over.
        const far = place.far * (l === now ? 1 + 0.05 * Math.exp(-l.age * 3) : 1.03),
          k = far / 58;
        l.m.position.set(0, (0.5 - place.y) * 36 * k, 58 - far);
        l.m.scale.setScalar(38 * k);
      }
    },
    dispose() {
      for (const { map } of [now, old]) map.dispose();
    },
  };
}
