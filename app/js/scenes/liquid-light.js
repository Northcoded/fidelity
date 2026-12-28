// One lightweight WebGL pass: analogue oil-projection colours, no feedback textures
// or expensive multi-pass simulation. All movement comes from the shared audio state.
import {fullscreenShader} from "../gl.js";
import {stops,HOUSE} from "../palette.js";
const FRAGMENT=`
precision mediump float;
uniform vec2 R;
uniform float T,K,M,H,B;
uniform vec3 P[5];
float field(vec2 q,float t){
  float a=sin(q.x*3.2+sin(q.y*3.4+t*.41));
  float b=cos(q.y*4.1+cos(q.x*2.8-t*.27));
  float c=sin(length(q)*7.0-t*.19);
  return (a+b+c)/3.0;
}
void main(){
  vec2 q=(gl_FragCoord.xy-.5*R)/R.y;
  float distort=.16*K+.05*M;
  q+=distort*vec2(sin(q.y*5.+T*.67),cos(q.x*4.-T*.61));
  float v=field(q,T), n=field(q*1.7+.2,T*.76);
  float w=clamp(.51+.35*v+.14*n+.15*H,0.,.999)*4.;
  vec3 colour=mix(P[0],P[1],smoothstep(0.,1.,w));
  colour=mix(colour,P[2],smoothstep(1.,2.,w));
  colour=mix(colour,P[3],smoothstep(2.,3.,w));
  colour=mix(colour,P[4],smoothstep(3.,4.,w));
  float light=.70+.33*B+.18*K+.17*cos(n*5.);
  colour=pow(colour*light,vec3(.88));
  gl_FragColor=vec4(colour,1.);
}`;
export default {
  id:"liquid-light",name:"Liquid Light",height:720,resizes:true,card:true,energy:.63,
  create({canvas,signal,audio,palette,pace=1}) {
    const view=fullscreenShader(canvas,FRAGMENT,"R T K M H B P"),{gl,u}=view;
    gl.useProgram(gl.getParameter(gl.CURRENT_PROGRAM));
    gl.uniform3fv(u.P,stops(palette));
    let clock=0;
    return {
      artwork(album) {
        palette=album?.palette || HOUSE;
        const next=stops(palette.list.length > 1 ? palette : {list:[palette.accent,palette.second]});
        gl.uniform3fv(u.P, next);
      },
      frame(t,dt){
        const e=signal.env(0),a=audio?.current;
        clock+=dt*Math.min(1.4,pace)*(signal.music?1:.2);
        gl.uniform2f(u.R,canvas.width,canvas.height);
        gl.uniform1f(u.T,clock);
        gl.uniform1f(u.K,Math.max(a?.bass??e.kick, (a?.prediction?.pulse??0)*.65));
        gl.uniform1f(u.M,a?.mid??e.horn);
        gl.uniform1f(u.H,a?.treble??e.hat);
        gl.uniform1f(u.B,a?.brightness??.5);
        view.draw();
      },
      dispose:view.dispose,
    };
  },
};
