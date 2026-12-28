// A CRT oscilloscope showing the actual last samples, not a sine-wave animation.
export function tracePoints(bytes, count=384) {
  if (!bytes?.length) return [];
  const points=[];
  for(let i=0;i<count;i++){
    const j=Math.min(bytes.length-1,Math.floor(i*bytes.length/count));
    points.push([200 + i*1520/(count-1),540-(bytes[j]-128)*2.4]);
  }
  return points;
}
export default {
  id:"scope",name:"Oscilloscope",height:720,card:true,energy:.42,
  create({canvas,signal,audio,record}) {
    const c=canvas.getContext("2d",{alpha:false}), face=document.createElement("canvas");
    face.width=canvas.width;face.height=canvas.height;
    const f=face.getContext("2d",{alpha:false});
    f.scale(face.width/1920,face.height/1080);
    f.fillStyle="#111713";f.fillRect(0,0,1920,1080);
    f.fillStyle="#4a4e47";f.fillRect(84,86,1752,906);
    f.fillStyle="#071b12";f.fillRect(145,157,1630,748);
    f.lineWidth=2;f.strokeStyle="#173b28";
    for(let x=200;x<=1720;x+=95){f.beginPath();f.moveTo(x,174);f.lineTo(x,884);f.stroke();}
    for(let y=205;y<=855;y+=65){f.beginPath();f.moveTo(166,y);f.lineTo(1750,y);f.stroke();}
    f.fillStyle="#cbd0b9";f.font="31px monospace";f.fillText("FIDELITY  /  OSCILLOSCOPE",176,133);
    f.font="27px monospace";f.fillText("CH 01   LIVE INPUT",176,962);
    if(record?.artist)f.fillText(record.artist.slice(0,28),1050,962);
    c.setTransform(canvas.width/1920,0,0,canvas.height/1080,0,0);
    return {frame(){
      c.drawImage(face,0,0,1920,1080);
      const wave=audio?.current.waveform?.length ? audio.current.waveform : signal.wave(256);
      const pts=tracePoints(wave);
      c.save();c.beginPath();c.rect(160,166,1600,716);c.clip();
      c.lineWidth=7;c.strokeStyle="rgba(94,255,141,.19)";
      c.shadowColor="#4fff88";c.shadowBlur=18;
      c.beginPath();
      pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));
      c.stroke();c.shadowBlur=0;c.strokeStyle="#a6ffb0";c.lineWidth=3;c.stroke();
      c.restore();
    }};
  },
};
