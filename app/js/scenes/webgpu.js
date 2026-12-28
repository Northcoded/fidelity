// An original, tiny experimental WGSL renderer. Cantrip is not loaded into
// Fidelity; its beta API is not a dependency. Keep this visual opt-in.
const shader = `
struct Params { size: vec2f, time: f32, pulse: f32, bass: f32, treble: f32, _pad: vec2f, a: vec4f, b: vec4f }
@group(0) @binding(0) var<uniform> p: Params;
@vertex fn vs(@builtin(vertex_index) idx: u32) -> @builtin(position) vec4f {
  var v = array<vec2f,3>(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));
  return vec4f(v[idx],0.,1.);
}
@fragment fn fs(@builtin(position) xy: vec4f) -> @location(0) vec4f {
  let q = (xy.xy-p.size*.5)/p.size.y;
  let t = p.time*.19;
  let a = atan2(q.y,q.x);
  let r = length(q);
  let warp = .1*sin(a*5.+t*2.) + .06*sin(a*9.-t*3.);
  let phase = (r + warp) * (42.+p.bass*7.) - t*5.;
  let wave = .5 + .5*cos(phase);
  let ridge = pow(wave, 9.);
  let band = .5 + .5*cos(a*3.+r*7.+t);
  let tint = mix(p.a.rgb,p.b.rgb,band);
  let light = .13 + .72*ridge + .12*wave + .12*p.pulse;
  let falloff = 1.-smoothstep(.45,1.1,r);
  return vec4f(tint*light*falloff + vec3f(.013,.013,.018),1.);
}`;

// Capability is decided by actually compiling a pipeline, not navigator.gpu alone.
// A hard timeout keeps the optional probe out of the normal boot path.
export async function webgpuScene(gpu = globalThis.navigator?.gpu) {
  if (!gpu) return null;
  let device, timedOut = false, timer;
  const probe = async () => {
    const adapter = await gpu.requestAdapter({powerPreference:"low-power"});
    if (!adapter || (adapter.info?.isFallbackAdapter || adapter.isFallbackAdapter) || timedOut) return null;
    device=await adapter.requestDevice();
    if(timedOut) {device.destroy();return null;}
    const format=gpu.getPreferredCanvasFormat();
    const module=device.createShaderModule({code:shader});
    const pipeline=await device.createRenderPipelineAsync({
      layout:"auto", vertex:{module,entryPoint:"vs"},
      fragment:{module,entryPoint:"fs",targets:[{format}]},
      primitive:{topology:"triangle-list"},
    });
    if(timedOut) {device.destroy();return null;}
    let lost=false;
    device.lost.then(()=>{lost=true;});
    return {
      id:"interference",name:"Interference · GPU lab",height:480,card:true,energy:.65,
      experimental:true,resizes:true,
      available:()=>!lost,
      create({canvas,signal,audio,palette}) {
        if(lost)throw new Error("WebGPU device lost");
        const ctx=canvas.getContext("webgpu");
        if(!ctx)throw new Error("No WebGPU canvas");
        ctx.configure({device,format,alphaMode:"opaque"});
        const uniforms=device.createBuffer({size:64,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
        const bind=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:uniforms}}]});
        const values=new Float32Array(16);
        values.set([...palette.accent,1,...palette.second,1],8);
        let t=0, last=-Infinity;
        return {
          frame(now,dt) {
            if(lost || now-last<1/31)return;
            const elapsed = Number.isFinite(last) ? Math.min(.1,now-last) : dt;
            last=now;
            t+=elapsed*(signal.music?1:.2);
            const a=audio?.current;
            values.set([canvas.width,canvas.height,t,a?.prediction?.pulse??a?.onset??0,a?.bass??0,a?.treble??0],0);
            device.queue.writeBuffer(uniforms,0,values);
            const commands=device.createCommandEncoder();
            const pass=commands.beginRenderPass({colorAttachments:[{view:ctx.getCurrentTexture().createView(),
              clearValue:{r:0,g:0,b:0,a:1},loadOp:"clear",storeOp:"store"}]});
            pass.setPipeline(pipeline);pass.setBindGroup(0,bind);pass.draw(3);pass.end();
            device.queue.submit([commands.finish()]);
          },
          dispose(){uniforms.destroy();ctx.unconfigure();},
        };
      },
      close(){device.destroy();},
    };
  };
  try {
    return await Promise.race([probe(),new Promise(resolve=>{
      timer=setTimeout(()=>{timedOut=true;device?.destroy();resolve(null);},1800);
    })]);
  } catch {
    device?.destroy();
    return null;
  } finally {clearTimeout(timer);}
}
