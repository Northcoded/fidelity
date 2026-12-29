let engine, closed=false;
self.onmessage=async({data:m})=>{
  if(closed)return;
  try {
    let result;
    if(m.op==="init") {
      const canvas=m.canvas;
      canvas.id="projectm-screen";
      // The pinned wrapper resolves the canvas by document.querySelector.
      // Only this selector is emulated; the actual context is OffscreenCanvas.
      self.document={querySelector:selector=>selector==="#projectm-screen"?canvas:null};
      canvas.addEventListener("webglcontextlost",()=>{
        closed=true;self.postMessage({fault:"Graphics context lost in render worker"});
      },{once:true});
      const {openEngine}=await import("./projectm-engine.js");
      engine=await openEngine(canvas,m.width,m.height);
      result={heap_mb:engine.heap(),gpu:engine.gpu};
    } else if(m.op==="load") {
      engine.load(m.text);
      result={heap_mb:engine.heap()};
    } else if(m.op==="resize")engine.resize(m.width,m.height);
    else if(m.op==="frame")result=engine.frame(new Uint8Array(m.wave),m.gain,m.reset);
    else if(m.op==="dispose"){closed=true;engine?.dispose();self.close();return;}
    else throw Error("Unknown renderer operation");
    self.postMessage({id:m.id,result});
  } catch(error) {self.postMessage({id:m.id,error:String(error?.message||error)});}
};
