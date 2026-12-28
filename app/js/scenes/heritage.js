// Heritage: one panoramic VU meter over a vacuum-fluorescent spectrum. One meter, because one microphone is mono.
import { css, HOUSE } from "../palette.js";

const DB = [
  [-20, "20"],
  [-10, "10"],
  [-7, "7"],
  [-5, "5"],
  [-3, "3"],
  [-2, "2"],
  [-1, "1"],
  [0, "0"],
  [1, "1"],
  [2, "2"],
  [3, "3"],
];

// The dial is painted once; only the needles move.
function dial(canvas, tint) {
  const c = canvas.getContext("2d"),
    w = 1920,
    h = 1080,
    // Drawn in 1920 x 1080 units, whatever the canvas really has.
    k = canvas.height / h,
    sheet = () => {
      const s = document.createElement("canvas");
      s.width = canvas.width;
      s.height = canvas.height;
      s.getContext("2d").scale(k, k);
      return s;
    },
    PX = w / 2,
    PY = 1500,
    R = 1130,
    SP = 0.69;
  c.scale(k, k);
  let face, over;
  const X0 = 80,
    Y0 = 72,
    X1 = w - 80,
    Y1 = 796;
  function ang(db) {
    return -SP + 2 * SP * (Math.pow(10, db / 20) / Math.pow(10, 0.15));
  }
  function pt(a, r) {
    return [PX + Math.sin(a) * r, PY - Math.cos(a) * r];
  }
  function rr(x, a, b, cc, d, r) {
    x.beginPath();
    x.roundRect(a, b, cc - a, d - b, r);
  }
  function build() {
    face = sheet();
    var x = face.getContext("2d");
    x.save();
    rr(x, X0, Y0, X1, Y1, 22);
    x.clip();
    x.fillStyle = "#5a2f0e";
    x.fillRect(0, 0, w, h);
    [
      [w * 0.24, Y1 - 40, 1150],
      [w * 0.76, Y1 - 40, 1150],
      [w * 0.5, Y1 + 60, 1300],
    ].forEach(function (b) {
      x.save();
      x.translate(b[0], b[1]);
      x.scale(1, 0.78);
      var g = x.createRadialGradient(0, 0, 20, 0, 0, b[2]);
      g.addColorStop(0, "rgba(255,226,160,.80)");
      g.addColorStop(0.32, "rgba(246,190,104,.62)");
      g.addColorStop(0.62, "rgba(214,132,52,.42)");
      g.addColorStop(1, "rgba(120,58,16,0)");
      x.fillStyle = g;
      x.fillRect(-2000, -2000, 4000, 4000);
      x.restore();
    });
    // paper grain
    var n = document.createElement("canvas");
    n.width = n.height = 256;
    var nx = n.getContext("2d"),
      d = nx.createImageData(256, 256);
    for (var i = 0; i < d.data.length; i += 4) {
      var v = Math.sin(i * 12.9898) * 43758.5453;
      v = (v - Math.floor(v)) * 255;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
      d.data[i + 3] = 11;
    }
    nx.putImageData(d, 0, 0);
    x.fillStyle = x.createPattern(n, "repeat");
    x.fillRect(0, 0, w, h);
    var ink = "#20120a",
      red = "#a8240c";
    x.lineCap = "butt";
    x.strokeStyle = ink;
    x.lineWidth = 5;
    x.beginPath();
    x.arc(PX, PY, R, -Math.PI / 2 + ang(-20), -Math.PI / 2 + ang(0));
    x.stroke();
    x.strokeStyle = red;
    x.lineWidth = 26;
    x.beginPath();
    x.arc(PX, PY, R + 10.5, -Math.PI / 2 + ang(0), -Math.PI / 2 + ang(3));
    x.stroke();
    x.textAlign = "center";
    x.textBaseline = "alphabetic";
    DB.forEach(function (m) {
      var a = ang(m[0]),
        p = pt(a, R),
        q = pt(a, R + (m[0] == 0 ? 62 : 46)),
        z = pt(a, R + 84);
      x.strokeStyle = m[0] > 0 ? red : ink;
      x.lineWidth = m[0] == 0 ? 9 : 6;
      x.beginPath();
      x.moveTo(p[0], p[1]);
      x.lineTo(q[0], q[1]);
      x.stroke();
      x.save();
      x.translate(z[0], z[1]);
      x.rotate(a);
      x.fillStyle = m[0] > 0 ? red : ink;
      x.font = "600 " + (m[0] == 0 ? 92 : 66) + 'px Archivo, "Helvetica Neue", Arial, sans-serif';
      x.fillText(m[1], 0, 0);
      x.restore();
    });
    for (var k = -20; k < 3; k += k < -10 ? 1 : 0.5) {
      var a = ang(k),
        p = pt(a, R),
        q = pt(a, R + 20);
      x.strokeStyle = k >= 0 ? "rgba(255,226,180,.0)" : ink;
      x.lineWidth = 2.5;
      x.beginPath();
      x.moveTo(p[0], p[1]);
      x.lineTo(q[0], q[1]);
      x.stroke();
    }
    // percent scale
    x.strokeStyle = "rgba(32,18,10,.75)";
    x.lineWidth = 2;
    x.beginPath();
    x.arc(PX, PY, R - 34, -Math.PI / 2 - SP, -Math.PI / 2 + ang(0));
    x.stroke();
    for (k = 0; k <= 100; k += 5) {
      a = -SP + ((ang(0) + SP) * k) / 100;
      p = pt(a, R - 34);
      q = pt(a, R - 34 - (k % 20 ? 12 : 22));
      x.lineWidth = k % 20 ? 2 : 3.5;
      x.beginPath();
      x.moveTo(p[0], p[1]);
      x.lineTo(q[0], q[1]);
      x.stroke();
      if (k % 20 === 0) {
        const z = pt(a, R - 92);
        x.save();
        x.translate(z[0], z[1]);
        x.rotate(a);
        x.fillStyle = "rgba(32,18,10,.9)";
        x.font = "500 30px Archivo, Arial, sans-serif";
        x.fillText(k + (k == 100 ? "%" : ""), 0, 0);
        x.restore();
      }
    }
    x.fillStyle = ink;
    x.font = "500 132px Archivo, Arial, sans-serif";
    x.fillText("VU", PX, Y1 - 92);
    x.restore();
    // the cover's colour, as light behind the paper
    if (tint) {
      x.save();
      rr(x, X0, Y0, X1, Y1, 22);
      x.clip();
      x.globalCompositeOperation = "color";
      x.globalAlpha = 0.8;
      x.fillStyle = tint;
      x.fillRect(X0, Y0, X1 - X0, Y1 - Y0);
      x.globalAlpha = 1;
      x.globalCompositeOperation = "source-over";
      x.restore();
    }
    // glass, recess and bezel, painted over the needle
    over = sheet();
    x = over.getContext("2d");
    x.save();
    rr(x, X0, Y0, X1, Y1, 22);
    x.clip();
    var g = x.createLinearGradient(0, Y0, 0, Y0 + 230);
    g.addColorStop(0, "rgba(10,5,2,.72)");
    g.addColorStop(0.3, "rgba(10,5,2,.26)");
    g.addColorStop(1, "rgba(10,5,2,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
    [
      [X0, X0 + 150],
      [X1, X1 - 150],
    ].forEach(function (e) {
      g = x.createLinearGradient(e[0], 0, e[1], 0);
      g.addColorStop(0, "rgba(10,5,2,.55)");
      g.addColorStop(1, "rgba(10,5,2,0)");
      x.fillStyle = g;
      x.fillRect(0, 0, w, h);
    });
    x.fillStyle = "rgba(255,244,220,.045)";
    x.beginPath();
    x.moveTo(X0 + 300, Y0);
    x.lineTo(X0 + 900, Y0);
    x.lineTo(X0 + 470, Y1);
    x.lineTo(X0 - 130, Y1);
    x.fill();
    x.restore();
    x.lineWidth = 3;
    x.strokeStyle = "#000";
    rr(x, X0, Y0, X1, Y1, 22);
    x.stroke();
    g = x.createLinearGradient(0, Y0, 0, Y1);
    g.addColorStop(0, "rgba(229,223,208,.05)");
    g.addColorStop(1, "rgba(229,223,208,.34)");
    x.strokeStyle = g;
    x.lineWidth = 2;
    rr(x, X0 - 5, Y0 - 5, X1 + 5, Y1 + 5, 26);
    x.stroke();
  }

  build();
  Promise.all(["600 66px Archivo", "500 66px Archivo"].map((f) => document.fonts.load(f))).then(build);
  let pos = 0,
    vel = 0,
    peak = 0;
  function needle(a, colour, width, dx, dy, alpha) {
    const b = pt(a, R + 58),
      e = pt(a, 300);
    c.globalAlpha = alpha;
    c.strokeStyle = colour;
    c.lineWidth = width;
    c.beginPath();
    c.moveTo(e[0] + dx, e[1] + dy);
    c.lineTo(b[0] + dx, b[1] + dy);
    c.stroke();
    c.globalAlpha = 1;
  }
  return function (level, dt) {
    // a real needle has weight: spring towards the level, settle in about 300 ms
    const target = Math.min(1, 0.02 + 0.83 * level);
    for (let i = 0; i < 3; i++) {
      const s = Math.min(0.05, dt) / 3;
      vel += ((target - pos) * 190 - vel * 20) * s;
      pos = Math.max(0, Math.min(1.02, pos + vel * s));
      peak = Math.max(pos, peak - 0.1 * s);
    }
    c.clearRect(0, 0, w, h);
    c.drawImage(face, 0, 0, w, h);
    c.save();
    rr(c, X0, Y0, X1, Y1, 22);
    c.clip();
    const a = -SP + 2 * SP * pos,
      b = -SP + 2 * SP * peak;
    needle(b, "#a8240c", 3, 0, 0, 0.75);
    needle(a, "#2a1204", 11, 20, 16, 0.16);
    needle(a, "#2a1204", 7, 17, 13, 0.18);
    needle(a, "#120a05", 6.5, 0, 0, 1);
    c.restore();
    c.drawImage(over, 0, 0, w, h);
  };
}

function spectrum(canvas) {
  const c = canvas.getContext("2d"),
    w = canvas.width,
    h = canvas.height,
    cols = 48,
    rows = 11,
    gx = w / cols,
    gy = h / rows,
    hold = [];
  return function (bands) {
    c.clearRect(0, 0, w, h);
    for (let i = 0; i < cols; i++) {
      const v = Math.round(bands[i] * rows);
      hold[i] = Math.max(v, (hold[i] || 0) - 0.16);
      for (let j = 0; j < rows; j++) {
        const lit = j < v,
          top = Math.round(hold[i]) - 1 === j;
        c.fillStyle = "rgba(130,245,179," + (lit ? 0.62 + (0.38 * j) / rows : top ? 0.8 : 0.075) + ")";
        c.fillRect(i * gx + gx * 0.14, h - (j + 1) * gy + gy * 0.2, gx * 0.72, gy * 0.58);
      }
      // One soft peak per column, not a costly shadow for every cell.
      if (v > 0) {
        c.shadowColor="rgba(130,245,179,.55)";
        c.shadowBlur=h/16;
        c.fillStyle="rgba(153,255,191,.65)";
        c.fillRect(i*gx+gx*.14,h-v*gy+gy*.2,gx*.72,gy*.58);
        c.shadowBlur=0;
      }
    }
  };
}

export default {
  id: "heritage",
  name: "Heritage",
  height: 1080,
  energy: 0.35,
  // Resolution can step down on a Pi; only the canvas is scaled, not the surrounding TV interface.

  create({ stage, canvas, signal, palette, record }) {
    const k = canvas.height / 1080;
    stage.insertAdjacentHTML(
      "beforeend",
      `<div class="phosphor"><div><div class="big"></div><div class="small"></div></div><canvas width="${864 * k}" height="${118 * k}"></canvas></div>`,
    );
    const [big, small] = [".big", ".small"].map((s) => stage.querySelector(s));
    const meter = dial(canvas, palette === HOUSE ? null : css(palette.accent)),
      bars = spectrum(stage.querySelector(".phosphor canvas"));
    const say = (node, text) => {
      if (node.textContent !== text) node.textContent = text;
    };
    let line = "",
      title = "";
    return {
      track: (name) => (title = name),
      lyric: (text) => (line = text),
      frame(t, dt) {
        meter(signal.level(), dt);
        bars(signal.bands(48));
        say(big, !signal.music ? "Quiet" : signal.bpm ? Math.round(signal.bpm) + " BPM" : "Listening");
        say(
          small,
          !signal.music
            ? "Waiting for the needle"
            : line || (record ? `${record.artist}, ${title || record.track || record.album}` : "Music playing"),
        );
      },
    };
  },
};
