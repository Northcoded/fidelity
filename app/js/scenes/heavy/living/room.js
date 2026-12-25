// The room: black, with the cover's own light thrown softly on the wall behind it. On a dark cover that light is what the
// black pieces stand out against.
import * as T from "/vendor/three.module.min.js";

export function room(scene) {
  const pal = [new T.Color("#e08a3c"), new T.Color("#3f8fb5")];
  const skyU = {
    a: { value: pal[0] },
    b: { value: pal[1] },
    k: { value: 0 },
    t: { value: 0 },
    beat: { value: 0 },
    to: { value: new T.Vector3() },
    rt: { value: new T.Vector3() },
    up_: { value: new T.Vector3() },
    spill: { value: null },
    cover: { value: null },
    dark: { value: 0 },
  };
  const sky = new T.Mesh(
    new T.SphereGeometry(280, 48, 32),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { ...skyU },
      vertexShader:
        "varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: `varying vec3 d;uniform vec3 a,b,to,rt,up_;uniform float k,t,dark,beat;uniform sampler2D spill,cover;float h(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}
 void main(){vec3 n=normalize(d);vec2 q=vec2(dot(n,rt),dot(n,up_))/max(.2,dot(n,to));float L=length(q),ang=atan(q.y,q.x);vec2 at_=.5+.44*q/max(L,.001)*smoothstep(0.,.30,L);vec3 c=vec3(0.);for(int i=-3;i<4;i++){float g=ang+float(i)*.11;c+=texture2D(spill,.5+.44*vec2(cos(g),sin(g))*smoothstep(0.,.45,L)).rgb*(4.-abs(float(i)))/16.;}c=mix(vec3(dot(c,vec3(.33))),c,.85);
 float ray=.88+.12*sin(ang*5.+t*.21+sin(ang*3.-t*.13)*1.6),halo=.8*exp(-L*L*4.)*ray+.2*exp(-L*L*1.3);vec3 o=c*halo*(.007+.068*dark)*(.75+.35*beat+.25*k)+mix(a,b,.5+.5*sin(n.x*2.+t*.15+n.y*3.))*.003+.002;// the cover again, as far out of focus as it goes and very dim, so the rest of the room isn't simply black
 vec3 hz=vec3(0.);for(int y=-1;y<2;y++)for(int x=-1;x<2;x++)hz+=textureLod(cover,.5+q*vec2(.55,.62)+vec2(x,y)*.055,6.5).rgb*float((2-abs(x))*(2-abs(y)))/16.;o+=hz*.065*(1.-dark)*exp(-L*L*.55)*(.8+.35*beat);
 gl_FragColor=vec4(o+(h(n*900.+fract(t))-.5)*.0035,1.);}`,
    }),
  );
  scene.add(sky);
  const sun = new T.DirectionalLight("#fffaf2", 1.25);
  sun.position.set(44, 50, 46);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -58, right: 58, top: 58, bottom: -58, near: 5, far: 190 });
  sun.shadow.normalBias = 0.12;
  sun.shadow.bias = -0.0006;
  scene.add(sun);
  const left = new T.PointLight("#fff", 0, 0, 1.1),
    right = new T.PointLight("#fff", 0, 0, 1.1);
  left.position.set(-32, 14, 18);
  right.position.set(34, 10, -14);
  scene.add(left, right);
  scene.add(new T.AmbientLight("#fff", 0.9));
  return { pal, sky: sky.material.uniforms, sun, left, right };
}
