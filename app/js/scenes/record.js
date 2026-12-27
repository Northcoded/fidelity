// Record: the listening scene. Grooves fill the room, each ring outward an older moment of the sound.
// When the needle drops on a record with a cover, the cover rises out of the grooves, its colours
// wash across the room, the title lands on the beat, and it all settles into a small card.
import { fullscreenShader } from "../gl.js";
import { HOUSE, readable, stops } from "../palette.js";

// Positions are always in 1920 x 1080 units, whatever resolution the canvas is drawn at.
// R canvas size, C centre of the grooves, W radius they start at, T time, G gain, O dimming, X darkening behind the title
// H sound history, P/BA new palette, Q/BB old palette, V radius the new colours have reached
// I cover, Z half its size, D radius it has risen to, E 0 etched .. 1 solid, NA how far its edges run on, N needle
const SHADER = `
precision highp float;uniform vec2 R,C;uniform float Spin,Label,T,G,X,W,Z,D,E,V,N,NA,O;uniform vec3 P[5],Q[5],BA,BB;uniform sampler2D H,I;
float h1(float n){return fract(sin(n*127.1)*43758.5453);}
float n1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h1(i),h1(i+1.),f);}
vec3 five(vec3 a,vec3 b,vec3 c,vec3 d,vec3 e,float x){x=clamp(x,0.,.999)*4.;vec3 m=mix(a,b,smoothstep(.25,.75,x));m=mix(m,c,smoothstep(1.25,1.75,x));m=mix(m,d,smoothstep(2.25,2.75,x));return mix(m,e,smoothstep(3.25,3.75,x));}
float wedge(float a,float c,float k){return pow(max(0.,cos(a-c)),k);}
void main(){vec2 px=vec2(gl_FragCoord.x*1920./R.x,1080.-gl_FragCoord.y*1920./R.x),q=px-C;float r=length(q),a=atan(q.y,q.x);
float age=clamp((r-W)/1500.,0.,1.);float e=texture2D(H,vec2(age,.25)).r,hi=texture2D(H,vec2(age,.75)).r;
float wob=e*5.5*(sin(a*9.+r*.021-T*.6)*.6+sin(a*23.-r*.047+T*.9)*.4)+hi*2.2*sin(a*71.+r*.11);
float rr=r+wob,k=floor(rr/7.5),f=fract(rr/7.5);
float line=smoothstep(0.,.42,f)*smoothstep(1.,.58,f),slope=(f-.5)*2.,j=h1(k),j2=n1(k*.23);
float sway=.032*sin(Spin)+.16*sin(T*.17)+(j-.5)*.10+(j2-.5)*.22;
float key=wedge(a,-.52+sway,26.)+.55*wedge(a,2.62+sway,34.),fill=wedge(a,.86-sway,12.)+.7*wedge(a,-2.25-sway,14.);
float gap=1.-.8*step(.93,h1(floor(k/9.)+3.)),body=line*(.35+.65*j)*gap;
// colour front: new palette inside, old outside
float fr=1.-smoothstep(V-260.,V,r+wob*6.+(j2-.5)*150.),x=(r-W)/1150.;
vec3 K=mix(five(Q[0],Q[1],Q[2],Q[3],Q[4],x),five(P[0],P[1],P[2],P[3],P[4],x),fr),BC=mix(BB,BA,fr);
vec3 c=vec3(0.);c+=K*key*body*(.42+1.5*e)*(1.+.35*slope);c+=BC*fill*body*(.75+1.1*hi);c+=K*body*pow(e,2.2)*.34;
c+=mix(K,vec3(1.,.97,.92),.5)*pow(key,3.)*pow(line,4.)*e*.55;
c*=1.-.62*smoothstep(500.,1500.,r);c*=O;
// front glow
float fg=exp(-pow((r-V+120.)/110.,2.))*step(1.,V)*(1.-smoothstep(900.,2000.,V));c+=K*line*fg*.5;
// cover texture carried by the grooves, its edges running outward
vec2 d2=max(abs(q)-Z,0.);float od=length(d2);vec2 uv=clamp((q+q/max(r,1.)*wob*(1.+5.*(1.-E))*step(.5,1.-E+.0))/Z*.5+.5,.004,.996);
vec3 t=texture2D(I,uv).rgb;float in1=1.-step(.01,od);
float rise=1.-smoothstep(D-170.,D,r+(j-.5)*70.);
float ln=mix(smoothstep(.05,.5,line)*(.55+.9*j),1.,E);
vec3 art=t*ln*mix(1.05,1.,E)*(1.+.35*(1.-E)*e)/G;
float lum=dot(t,vec3(.3,.6,.1));vec3 et=art+vec3(1.,.96,.88)*(1.-E)*line*.02;
c=mix(c,et,in1*rise);
c+=t*body*(1.-in1)*rise*exp(-od/210.)*(.5+.6*e)*NA;
c*=1.-.6*(1.-in1)*E*exp(-od/42.);
// needle: a bead of light runs once round the lead-in groove
if(N>0.&&N<1.6){float s=mod(a+1.5708,6.28318)/6.28318,hd=min(N,1.);float gr=exp(-pow((r-620.-1.6*sin(a*40.+T*9.))/2.2,2.)),hz=exp(-pow((r-620.)/26.,2.));
float tr=step(s,hd)*exp(-(hd-s)*3.2)*(1.-smoothstep(1.,1.6,N));float bead=exp(-pow((s-hd)*62.,2.))*(1.-smoothstep(.96,1.04,N));
c+=vec3(1.,.86,.62)*(gr*tr*1.5+hz*tr*.16+(gr*2.+hz*.9)*bead);}
c*=mix(1.,X,smoothstep(975.,1090.,px.x));
vec3 g=c*G;g=mix(g/(1.+g*.55)*1.35,g,in1*rise*E);g+=vec3(.022,.022,.019);
if(Label>0. && r<126.){
  vec2 u=mat2(cos(Spin),-sin(Spin),sin(Spin),cos(Spin))*q/250.+.5;
  vec3 label=texture2D(I,u).rgb*(.9+.15*key);
  label=mix(vec3(.07),label,smoothstep(6.,9.,r));
  g=mix(g,label,Label*(1.-smoothstep(123.,126.,r)));
}
g+=(h1(dot(gl_FragCoord.xy,vec2(.129,.782))+fract(T))-.5)*.014;gl_FragColor=vec4(g,1.);}`;

const BEATS = { needle: 9.6, title: 17, leave: 28, settled: 34 };
const smooth = (a, b, x) => {
  x = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
const ease = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);

// Where everything is at a given beat of the reveal. 5 the old card leaves, 10 needle, 12 cover rises,
// 17 title, 28 shrink to the card, 34 stay there until the record ends.
export function pose(b) {
  const toCentre = ease(smooth(7, 9.8, b)),
    toCard = ease(Math.max(0, Math.min(1, (b - 28) / 3)));
  return {
    x: 184 + 356 * toCentre - 356 * toCard,
    y: 896 - 356 * toCentre + 356 * toCard,
    half: 420 - 316 * toCard,
    inner: 130 + 290 * smooth(12, 15, b) - 290 * toCard,
    dim: 1 - 0.72 * smooth(6, 8.5, b) + 0.72 * smooth(12.5, 17, b),
    needle: b >= 10 && b < 13.2 ? (b - 10) / 2 : 0,
    rise: b < 12 ? -200 : 800 * Math.min(1, (b - 12) / 4.6) ** 1.25,
    solid: smooth(15.2, 18.4, b),
    front: b < 13 ? -600 : b > 21 ? 4000 : -100 + 2900 * ((b - 13) / 8) ** 1.5,
    spill: smooth(12, 15, b) * (1 - 0.86 * smooth(17, 21, b)) * (1 - smooth(26, 30, b)),
    picture: smooth(17.6, 18.6, b),
    quiet: 1 - 0.7 * smooth(14, 16.8, b) + 0.7 * smooth(28, 31, b),
  };
}

// With no cover to show, the grooves simply have the room to themselves.
const open = (b) => ({
  ...pose(b < 12 ? b : 9.5),
  x: 960,
  y: 540,
  inner: 130,
  half: 1,
  needle: pose(b).needle,
  dim: 0.28 + 0.72 * smooth(12, 16, b),
  front: 4000,
  quiet: 1,
});

// The reveal's clock. It waits in the dark, runs when the needle drops, and leans towards the
// record's own beat so the title lands with the music.
export function clock() {
  let running = false,
    ending = false;
  const c = {
    beat: 9.4,
    drop() {
      c.beat = BEATS.needle;
      running = true;
      ending = false;
    },
    end() {
      ending = true;
    },
    tick(dt, signal, showing) {
      if (ending && (!showing || c.beat >= BEATS.settled)) {
        ending = false;
        c.beat = showing ? 5.2 : 9.4;
        running = showing;
        c.left = true;
      }
      if (!running) return c.beat;
      const period = signal.bpm ? 60 / signal.bpm : 60 / 112;
      let speed = c.beat < 12 ? 2 : 1 / period;
      if (c.beat >= 12 && c.beat < 27 && signal.bpm) {
        let off = signal.phase() - (c.beat % 1);
        off -= Math.round(off);
        speed *= 1 + Math.max(-0.45, Math.min(0.45, off * 1.6));
      }
      const waiting = c.beat < 9.4;
      c.beat += Math.min(0.1, dt) * speed;
      if (waiting && c.beat >= 9.4) {
        c.beat = 9.4;
        running = false;
      }
      if (c.beat >= BEATS.settled) {
        c.beat = BEATS.settled;
        running = false;
      }
      return c.beat;
    },
  };
  return c;
}

// The page elements for one record. There are two: the one arriving and the one leaving.
function sleeve(stage) {
  const add = (html) => {
    const t = document.createElement("template");
    t.innerHTML = html;
    stage.append(t.content.firstElementChild);
    return stage.lastElementChild;
  };
  const card = add(
    '<div class="card"><div class="gap"></div><div class="text"><div class="title"></div><div class="artist"></div><div class="year"></div></div></div>',
  );
  const cover = add('<img class="cover" alt="">');
  const intro = add(
    '<div class="intro"><div class="artist beat"></div><h1 class="title"></h1><div class="year beat"></div></div>',
  );
  const el = (root, name) => root.querySelector("." + name);
  let words = [],
    step = 1;
  const on = (node, yes, name = "on") => node.classList.toggle(name, yes);
  return {
    cover,
    fill(r) {
      const colours = readable(r.palette);
      card.style.setProperty("--card", colours.panel);
      card.style.setProperty("--accent", colours.text);
      cover.src = r.cover;
      cover.alt = `${r.album} by ${r.artist}, album cover`;
      el(card, "title").textContent = r.track || r.album;
      el(card, "artist").textContent = r.artist;
      el(card, "year").textContent = [r.track && r.album, r.year, r.side].filter(Boolean).join(", ");
      el(intro, "artist").textContent = r.artist;
      el(intro, "year").textContent = [r.track, r.year, r.side].filter(Boolean).join(", ");
      // The biggest size that fits three lines, then fix the line breaks so growing words can't move them.
      const title = el(intro, "title");
      const spans = r.album
        .split(/\s+/)
        .map((w) => Object.assign(document.createElement("span"), { className: "word beat", textContent: w }));
      title.replaceChildren(...spans.flatMap((s) => [s, " "]));
      const leading = parseFloat(getComputedStyle(title).getPropertyValue("--title-leading")) || 0.92;
      for (const size of [188, 164, 140, 116, 96, 76, 60]) {
        title.style.fontSize = size + "px";
        if (title.scrollWidth <= 800 && title.scrollHeight <= size * leading * 3 + 4) break;
      }
      const lines = Map.groupBy
        ? Map.groupBy(spans, (s) => s.offsetTop)
        : spans.reduce((m, s) => m.set(s.offsetTop, [...(m.get(s.offsetTop) || []), s]), new Map());
      title.replaceChildren(
        ...[...lines.values()].map((line) => {
          const l = document.createElement("span");
          l.className = "line";
          l.append(...line.flatMap((s) => [s, " "]));
          return l;
        }),
      );
      words = spans;
      step = Math.min(1, 7 / spans.length);
    },
    // The next song on the same record: only the title turns over.
    side(r) {
      el(card, "year").textContent = [r.track && r.album, r.year, r.side].filter(Boolean).join(", ");
    },
    track(title) {
      const node = el(card, "title");
      if (node.textContent === title) return;
      node.classList.add("turning");
      setTimeout(() => ((node.textContent = title), node.classList.remove("turning")), 350);
    },
    show(b, arriving, visible) {
      const intro_ = arriving && b < BEATS.leave;
      on(el(intro, "artist"), intro_ && b >= 16);
      words.forEach((w, i) => {
        const at = BEATS.title + i * step;
        on(w, intro_ && b >= at);
        on(w, b >= at + 0.9, "settled");
      });
      on(el(intro, "year"), intro_ && b >= BEATS.title + words.length * step + 1);
      on(card, visible >= 0.99 && (arriving ? b >= 31 : b < 6));
      const p = arriving ? pose(b) : { x: 184, y: 896, half: 104, picture: Math.max(0, Math.min(1, 7 - b)) };
      cover.style.transform = `translate(${p.x - p.half}px, ${p.y - p.half}px) scale(${p.half / 420})`;
      cover.style.opacity = p.picture * visible;
    },
    hide() {
      on(card, false);
      cover.style.opacity = 0;
    },
  };
}

export default {
  id: "record",
  name: "Record",
  height: 1080,
  resizes: true, // the host may change the canvas size while it runs
  energy: 0.45, // how lively it is, 0 to 1, for the director

  create({ stage, canvas, signal, palette, saved }) {
    const view = fullscreenShader(canvas, SHADER, "R C Spin Label T G X W Z D E V N NA O P Q BA BB H I");
    const { gl, u } = view;
    const history = view.texture(0),
      picture = view.texture(1);
    gl.uniform1i(u.H, 0);
    gl.uniform1i(u.I, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
    const N = 256,
      sound = new Uint8Array(N * 2);

    const time = clock(),
      sleeves = [sleeve(stage), sleeve(stage)];
    const arm = document.createElement("div");
    arm.className = "pickup";
    stage.append(arm);
    const finishes = ["Original", "Amber", "Smoke"];
    let finish = Math.max(0, finishes.indexOf(saved.get("vinyl")));
    let spin = 0, rpm = 0, opacity = 1, elapsed = 0;
    function paint() {
      canvas.style.filter = ["", "sepia(.65)", "grayscale(.85)"][finish];
    }
    paint();
    let from = null, // where the grooves were, when a record is named while the music is already playing
      shown = null,
      arriving = null,
      leaving = null,
      record = null,
      now = palette,
      before = palette;

    return {
      options: () => [{
        name: "Vinyl", value: finishes[finish],
        change(by) {
          finish = (finish + by + finishes.length) % finishes.length;
          saved.set("vinyl", finishes[finish]);
          paint();
        },
      }],
      drop(r) {
        elapsed = 0;
        from = !record && shown && shown.dim > 0.5 ? { ...shown, left: 1 } : null;
        before = now;
        leaving?.hide();
        leaving = arriving;
        arriving = null;
        record = r;
        now = r ? r.palette : HOUSE;
        if (r) {
          arriving = sleeves.find((s) => s !== leaving);
          arriving.fill(r);
          if (r.image) {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, picture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, r.image);
          }
        }
        time.drop();
      },
      // Coming back to this scene mid-record: straight to the card.
      settle(r) {
        this.drop(r);
        before = now;
        time.beat = BEATS.settled;
      },
      end: () => time.end(),
      side: r => arriving?.side(r),
      track: (title) => arriving?.track(title),
      busy: () => !!record && time.beat < 31, // the reveal has the screen

      frame(t, dt, visible = true) {
        const b = time.tick(dt, signal, !!record);
        if (time.left) {
          time.left = false;
          before = now;
          leaving = arriving;
          arriving = null;
        }
        const p = record || b < 9.4 ? pose(b) : open(b);
        if (from) {
          from.left -= dt / 1.4;
          if (from.left <= 0) from = null;
          else for (const k of ["x", "y", "inner", "dim", "quiet"]) p[k] += (from[k] - p[k]) * ease(from.left);
        }
        // Let the record coast to rest. When the sleeve recedes, glide to the centre.
        rpm += ((signal.music ? 33 + 1/3 : 0) - rpm) * (1 - Math.exp(-dt * 2));
        spin = (spin + rpm * dt / 60) % 1;
        if (signal.music) elapsed += dt;
        // A stylised twenty-minute side. The mic cannot measure stylus position.
        const travel = Math.min(1, elapsed / 1200);
        arm.style.transform = `rotate(${-38 + Math.min(1,rpm/32)*(85-travel*29)}deg)`;
        arm.classList.toggle("down", Boolean(signal.music && arriving && b >= 31 && !visible));
        const openCard = visible || (arriving && b < 31);
        opacity = Math.max(0, Math.min(1, opacity + dt * (openCard ? 2 : -1.4)));
        if (arriving && b >= 31) {
          p.x += (960 - p.x) * ease(1 - opacity);
          p.y += (540 - p.y) * ease(1 - opacity);
          p.rise *= opacity;
        }
        shown = p;
        arriving?.show(b, true, b < 31 ? 1 : opacity);
        leaving?.show(b, false, opacity);

        for (let i = 0; i < N; i++) {
          const e = signal.env((i / N) * 4.6);
          sound[i] = Math.min(255, 255 * (0.72 * e.kick + 0.38 * e.horn));
          sound[N + i] = Math.min(255, 255 * (0.6 * e.hat + 0.35 * e.horn));
        }
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, history);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, N, 2, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, sound);
        gl.uniform2f(u.R, canvas.width, canvas.height);
        gl.uniform2f(u.C, p.x, p.y);
        const values = {
          T: t,
          Spin: spin * Math.PI * 2,
          Label: arriving && b >= 31 ? 1 - opacity : 0,
          G: 1.9,
          X: p.quiet,
          W: p.inner,
          Z: p.half,
          D: p.rise,
          E: p.solid,
          V: p.front,
          N: p.needle,
          NA: p.spill,
          O: p.dim,
        };
        for (const k in values) gl.uniform1f(u[k], values[k]);
        gl.uniform3fv(u.P, stops(now));
        gl.uniform3fv(u.Q, stops(before));
        gl.uniform3fv(u.BA, now.second);
        gl.uniform3fv(u.BB, before.second);
        view.draw();
      },
      dispose: view.dispose,
    };
  },
};
