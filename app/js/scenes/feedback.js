import { modern } from "../gl.js";
import { HOUSE } from "../palette.js";

// Shared feedback history allows a change of shape without another GL context.
// Presets control zoom, rotation and the rate at which light fades per second.
const looks = [
  ["Afterglow", .4, .17, .08, 2.5],
  ["Gravity", .72, -.25, .6, 1.8],
  ["Kaleidoscope", .8, .12, -.2, 3],
  ["Event Horizon", .91, .72, .17, 2],
  ["Phosphor", .24, .01, 0, 4],
  ["Plasma", .52, .09, -.1, 3.2],
  ["Stardust", .65, .53, .025, 2.4],
  ["Echo", .28, .26, -.07, 1.6],
  ["Magnetic", .58, .03, .32, 3.8],
  ["Bloom", .44, .21, .13, 2.8],
];

const shader = `
in vec2 uv;
out vec4 colour;
uniform sampler2D history, sleeve, wave;
uniform vec3 ink, gold;
uniform float scale, t, dt, zoom, turn, decay, kick, drive, glow, art;
uniform int mode;
mat2 rotate(float a) {
  float c=cos(a), s=sin(a);
  return mat2(c,s,-s,c);
}
float trace(float x) { return scale*(texture(wave,vec2(fract(x),.5)).r-.5); }
float line(float d) { return .003/(.003+abs(d)); }
void main() {
  vec2 aspect=vec2(1.77778,1.);
  vec2 p=(uv-.5)*aspect;
  float r=length(p), a=atan(p.y,p.x+.00001);
  float v=trace(a*.159155+.5);
  float bend=mode==1 ? 1.8/(.17+r) : .12*sin(8.*r-t);
  vec2 q=rotate(dt*(turn+bend))*p*(1.-dt*(zoom+kick*.13));
  float seed=0., cover=0.;
  if (mode==0) {
    q.y+=dt*.05*sin(11.*p.x+t);
    seed=line(p.y-.14*sin(6.*p.x+t)-.43*trace(uv.x));
  } else if (mode==1) {
    seed=line(r-.31-.12*sin(3.*a+t)-.1*v)*(.5+.5*sin(9.*a-t));
  } else if (mode==2) {
    float wedge=abs(mod(a+.524,1.0472)-.524);
    q=rotate(wedge+.02)*vec2(r*.99,0.);
    seed=line(r-.26-.13*cos(12.*a+t)-.12*trace(wedge));
  } else if (mode==3) {
    seed=line(r-.11-.05*kick-.018*sin(8.*a+t*2.))*(.65+.35*sin(35.*a));
  } else if (mode==4) {
    q=p+vec2(0.,dt*.08);
    seed=line(p.y-.58*trace(uv.x))*(.7+.3*cos(gl_FragCoord.y*3.14));
  } else if (mode==5) {
    vec2 flow=sin(8.*p.yx+vec2(t,-t)+sin(5.*p));
    q+=dt*.09*flow;
    seed=.26*pow(max(0.,1.-abs(flow.x+flow.y+v)),4.);
  } else if (mode==6) {
    vec2 cell=floor(p*43.);
    float hash=fract(sin(dot(cell,vec2(17.1,71.7)))*943.1);
    seed=smoothstep(.83,1.,sin(hash*85.+t*2.))*step(.81,hash)*
      (1.-smoothstep(.015,.12,length(fract(p*43.)-.5)));
  } else if (mode==7) {
    vec2 tile=rotate(.15*sin(t*.4))*p;
    float edge=max(abs(tile.x),abs(tile.y));
    cover=art*(1.-smoothstep(.2,.23,edge));
    seed=line(edge-.22-.045*v);
    p=tile;
  } else if (mode==8) {
    float poles=length(p-vec2(.26,0.))-length(p+vec2(.26,0.));
    q.y+=dt*.16*sin(15.*poles+t);
    seed=.36*pow(abs(cos(31.*poles+t+v)),24.)*exp(-3.*r);
  } else {
    seed=line(r-(.21+.07*kick)*(.78+.38*cos(7.*a+t))-.08*v);
  }
  vec3 old=texture(history,q/aspect+.5).rgb*exp(-decay*dt);
  vec3 tint=mix(ink,gold,.5+.48*sin(7.*r-t+.6*sin(a*3.)));
  vec3 light=(tint+.07)*seed*(.28+drive+glow);
  if(cover>0.) light+=cover*texture(sleeve,.5+p*vec2(2.2,-2.2)).rgb*.13;
  colour=vec4(min(vec3(1.),old+light*min(1.6,30.*dt)),1.);
}`;

function create({canvas, audio, record, palette}, shape) {
  const gpu=modern(canvas), {gl}=gpu;
  const program=gpu.program(shader), u=program.u;
  const sleeve=gpu.texture(), wave=gpu.texture();
  let front, back, hasCover, colours, target=shape, pulse=0;
  const settings = s => typeof s === "number" ? looks[s] : s;
  const mode = s => typeof s === "number" ? s : s[0];
  let [, , zoom, turn, decay, scale=1]=settings(shape);
  let ink, gold, cover;
  function upload() {
    const album=cover;

    hasCover=false;
    gpu.bind(1,sleeve);
    if (mode(target)===7 && album?.image) {
      try {
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,album.image);
        hasCover=true;
      } catch { /* A blocked cover can still supply palette colours. */ }
    }
    if (!hasCover) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  }
  function artwork(album) {
    colours=album?.palette || HOUSE;
    ink ??= [...colours.accent];
    gold ??= [...colours.second];
    cover=album;
    if (mode(target)===7 || hasCover===undefined) upload();
  }
  artwork(record || {palette});
  gpu.bind(2,wave);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,256,1,0,gl.RED,gl.UNSIGNED_BYTE,null);
  program.use();
  gl.uniform1i(u.history,0);
  gl.uniform1i(u.sleeve,1);
  gl.uniform1i(u.wave,2);
  function resize() {
    for (const buffer of [front,back]) if (buffer) {
      gl.deleteFramebuffer(buffer.frame);
      gl.deleteTexture(buffer.texture);
    }
    gl.activeTexture(gl.TEXTURE0);
    const make=()=>gpu.target(canvas.width,canvas.height,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE);
    front=make(); back=make();
  }
  return {
    artwork, dispose:gpu.dispose,
    become(next) { target=next; if (mode(next)===7) upload(); },
    frame(t,dt) {
      if (front?.h!==canvas.height || front.w!==canvas.width) resize();
      const f=audio.current, mix=1-Math.exp(-dt*3);
      const look=settings(target);
      zoom+=(look[2]-zoom)*mix;
      turn+=(look[3]-turn)*mix;
      decay+=(look[4]-decay)*mix;
      scale+=((look[5] ?? 1)-scale)*mix;
      for (let i=0;i<3;i++) {
        ink[i]+=(colours.accent[i]-ink[i])*mix;
        gold[i]+=(colours.second[i]-gold[i])*mix;
      }
      pulse=f.structure?.event==="drop" ? .55 : pulse*Math.exp(-4*dt);
      gpu.bind(0,front.texture);
      gpu.bind(2,wave);
      if (f.waveform.length===256)
        gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,256,1,gl.RED,gl.UNSIGNED_BYTE,f.waveform);
      gl.uniform1i(u.mode,mode(target));
      gl.uniform3fv(u.ink,ink);
      gl.uniform3fv(u.gold,gold);
      gl.uniform1f(u.art,hasCover?1:0);
      gl.uniform1f(u.t,t);
      gl.uniform1f(u.dt,Math.min(.1,dt));
      gl.uniform1f(u.scale,scale);
      gl.uniform1f(u.zoom,zoom);
      gl.uniform1f(u.turn,turn);
      gl.uniform1f(u.decay,decay);
      gl.uniform1f(u.drive,f.energy+.25*(f.structure?.build||0));
      gl.uniform1f(u.kick,f.bass);
      gl.uniform1f(u.glow,pulse+f.onset*.4);
      gpu.fill(back);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,null);
      gl.blitFramebuffer(0,0,back.w,back.h,0,0,back.w,back.h,gl.COLOR_BUFFER_BIT,gl.NEAREST);
      [front,back]=[back,front];
    },
  };
}

const builtin = looks.map(([name,energy],shape)=>({
  id:"feedback-"+name.toLowerCase().replaceAll(" ","-"), name, energy, shape,
  set:"feedback", engine:"feedback", height:720, resizes:true, card:true,
  create: options=>create(options,shape),
}));

export default builtin;

export function profiles(rows) {
  const seen=new Set(), scenes=[];
  for (const p of Array.isArray(rows) ? rows.slice(0,32) : []) {
    if (!p || typeof p.id!=="string" || !/^[a-f0-9]{16}$/.test(p.id) || seen.has(p.id) ||
        typeof p.name!=="string" || !p.name.trim() || p.name.length>64 ||
        !Number.isInteger(p.mode) || !builtin[p.mode] ||
        ![p.zoom,p.turn,p.decay,p.scale].every(Number.isFinite) ||
        Math.abs(p.zoom)>.8 || Math.abs(p.turn)>1 || p.decay<.6 || p.decay>6 ||
        p.scale<.25 || p.scale>2) continue;
    seen.add(p.id);
    const shape=[p.mode,null,p.zoom,p.turn,p.decay,p.scale];
    scenes.push({...builtin[p.mode], id:"milk-"+p.id, name:p.name, shape,
      create:options=>create(options,shape)});
  }
  return scenes;
}
