// How it's looked at: a lens that puts what is out of focus out of focus and darkens corners, then the last picture laid
// back over the new one for trails and for tearing, then out to the canvas. Colours go through untouched.
import * as T from "/vendor/three.module.min.js";

const FLAT = "varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0., 1.); }";
const LENS = `varying vec2 v;uniform sampler2D c,d;uniform vec2 R;uniform float near,far,tan_,focus,open_,ao,t;
 float dep(vec2 u){float z=texture2D(d,u).r;return near*far/(far-z*(far-near));}
 vec3 at(vec2 u){float z=dep(u);return vec3((u*2.-1.)*vec2(tan_*R.x/R.y,tan_)*z,-z);}
 float soft(float z){return clamp((abs(z-focus)-3.)/z*open_,0.,1.);}
 void main(){float z=dep(v),n=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584)))+t);vec3 col=texture2D(c,v).rgb;
  float dark=0.;if(z<far*.5&&ao>0.){vec3 P=at(v),N=normalize(cross(dFdx(P),dFdy(P)));float px=1.9/(z*tan_)*.5;for(int i=0;i<AO;i++){float k=(float(i)+n)/float(AO),a=k*21.+n*6.283;vec2 u=v+vec2(cos(a)*R.y/R.x,sin(a))*k*px;vec3 q=at(u)-P;float l=dot(q,q);dark+=max(0.,dot(q,N)/sqrt(l+.0001)-.12)*smoothstep(6.,.3,l);}dark=min(.85,dark/float(AO)*2.4*ao);}
  float s0=soft(z);vec3 sum=col;float w=1.;for(int i=0;i<BLUR;i++){float k=sqrt((float(i)+.5+n*.6)/float(BLUR)),a=float(i)*2.39996+n*2.;vec2 u=v+vec2(cos(a)*R.y/R.x,sin(a))*k*.017;float zz=dep(u),q=soft(zz);if(zz>z)q=min(q,s0);float g=smoothstep(k-.12,k+.12,q);vec3 e=texture2D(c,u).rgb;sum+=e*g;w+=g;}
  gl_FragColor=vec4(sum/w*(1.-dark),1.);}`;
const TRAIL = `varying vec2 v;uniform sampler2D now,old;uniform float t,wild,kick,snare,voice,silk;uniform vec2 R;float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 vec3 lit(vec3 a,vec3 b){vec3 k=vec3(.3,.6,.1);float x=dot(a,k),y=dot(b,k)-.002;return mix(a,b,smoothstep(-.012,.012,y-x)*step(.0005,y));}
 void main(){vec2 A=vec2(R.x/R.y,1.),p=v-.5;float beat=floor(t*6.4);
  float row=floor(v.y*(14.+30.*h(vec2(beat,3.)))),tear=step(1.-.55*snare*wild,h(vec2(row,beat)))*(h(vec2(row,beat+9.))-.5)*.34*wild;vec2 q=v+vec2(tear,0.);
  vec3 c=texture2D(now,q).rgb;
  vec2 cell=floor(v*A*26.),drift=vec2(h(cell+beat)-.5,h(cell+beat+5.)-.5);
  float turn=.010*wild*sin(t*.7);vec2 w=(mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*(p*A))/A*(1.-.012*wild-.03*kick*wild)+.5;
  vec3 trail=texture2D(old,w).rgb*(.66+.22*wild)*step(.02,wild);
  // Whichever is brighter, all of it. Taking the most of each colour would make ones that aren't on the cover.
  c=lit(c,trail);c=lit(c,texture2D(old,v).rgb*silk*.985);float stuck=step(1.-(.05*wild+.50*snare)*wild*.8,h(cell+floor(t*3.2)*7.));c=mix(c,texture2D(old,v+drift*.05*wild).rgb,stuck*.88);
  gl_FragColor=vec4(min(c,vec3(3.)),1.);}`;

export function lens(renderer, scene, camera, samples) {
  const half = () => new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, depthBuffer: false });
  const seen = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples }),
    sharp = half();
  let [now, old] = [half(), half()];
  seen.depthTexture = new T.DepthTexture(4, 4, T.UnsignedIntType);
  const size = { value: new T.Vector2() };
  const material = (fragmentShader, uniforms, more) =>
    new T.ShaderMaterial({
      vertexShader: FLAT,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
      ...more,
    });
  const look = material(
    LENS,
    {
      c: { value: seen.texture },
      d: { value: seen.depthTexture },
      R: size,
      near: { value: camera.near },
      far: { value: camera.far },
      tan_: { value: 1 },
      focus: { value: 50 },
      open_: { value: 0.6 },
      ao: { value: 1 },
      t: { value: 0 },
    },
    { defines: { AO: 14, BLUR: 26 } },
  );
  const trail = material(TRAIL, {
    now: { value: sharp.texture },
    old: { value: null },
    t: { value: 0 },
    wild: { value: 0 },
    kick: { value: 0 },
    snare: { value: 0 },
    voice: { value: 0 },
    silk: { value: 0 },
    R: size,
  });
  const out = material(
    "varying vec2 v; uniform sampler2D c; uniform float lamp; void main(){ gl_FragColor = vec4(texture2D(c, v).rgb * lamp, 1.);\n#include <colorspace_fragment>\n}",
    { c: { value: null }, lamp: { value: 1 } },
  );
  const sheet = new T.Mesh(new T.PlaneGeometry(2, 2), look),
    only = new T.Scene().add(sheet),
    eye = new T.Camera();
  sheet.frustumCulled = false;
  // Fill a picture, or the canvas, with a material.
  function draw(using, target) {
    sheet.material = using;
    renderer.setRenderTarget(target);
    renderer.render(only, eye);
  }
  return {
    look: look.uniforms,
    trail: trail.uniforms,
    lamp: out.uniforms.lamp,
    draw,
    resize(w, h) {
      for (const t of [seen, sharp, now, old]) t.setSize(w, h);
      size.value.set(w, h);
    },
    render() {
      look.uniforms.tan_.value = Math.tan((camera.fov * Math.PI) / 360);
      renderer.setRenderTarget(seen);
      renderer.clear();
      renderer.render(scene, camera);
      draw(look, sharp);
      trail.uniforms.old.value = old.texture;
      draw(trail, now);
      [now, old] = [old, now];
      out.uniforms.c.value = old.texture;
      draw(out, null);
    },
    dispose() {
      for (const t of [seen, sharp, now, old]) t.dispose();
    },
  };
}
