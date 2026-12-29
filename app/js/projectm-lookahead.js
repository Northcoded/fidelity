export function lookahead(read) {
  let item=null;
  function clear() {item?.abort.abort();item=null;}
  function prime(index) {
    if(item?.index===index)return;
    clear();
    const abort=new AbortController(), next={index,abort};
    item=next;
    next.promise=Promise.resolve().then(()=>read(index,abort.signal)).catch(()=>null);
  }
  async function take(index,signal) {
    if(item?.index!==index)return null;
    const next=item;
    item=null;
    const cancel=()=>next.abort.abort();
    if(signal?.aborted)cancel();
    signal?.addEventListener("abort",cancel,{once:true});
    try{return await next.promise;}finally{signal?.removeEventListener("abort",cancel);}
  }
  return {prime,take,clear};
}
