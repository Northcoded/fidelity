// Fidelity amplifier: cached aluminium face and moving meter needles.
// The mic is mono; the two dials represent low and high frequencies, not stereo.
export default {
  id:"amplifier", name:"Amplifier", height:720, card:true, energy:.32,
  create({canvas, signal, audio, record}) {
    const c=canvas.getContext("2d",{alpha:false});
    const face=document.createElement("canvas");
    face.width=canvas.width; face.height=canvas.height;
    const f=face.getContext("2d",{alpha:false});
    f.scale(face.width/1920,face.height/1080);
    const panel=f.createLinearGradient(0,130,0,920);
    panel.addColorStop(0,"#d9d6cb"); panel.addColorStop(.46,"#929188");panel.addColorStop(.52,"#c4c2b8");panel.addColorStop(1,"#696e68");
    f.fillStyle="#171917";f.fillRect(0,0,1920,1080);
    f.fillStyle=panel; f.fillRect(103,160,1714,750);
    f.strokeStyle="#1d2426";f.lineWidth=13;f.strokeRect(103,160,1714,750);
    f.fillStyle="#24231f";f.font="bold 69px Georgia";f.fillText("FIDELITY",190,290);
    f.font="24px monospace";f.fillText("REFERENCE AMPLIFIER   /   1978",194,327);
    for(let i=0;i<2;i++){
      const x=660+i*630;
      f.fillStyle="#251a10";f.fillRect(x-275,365,550,315);
      const light=f.createLinearGradient(0,375,0,675);
      light.addColorStop(0,"#9a633a");light.addColorStop(.6,"#f4c979");light.addColorStop(1,"#bd8b4b");
      f.fillStyle=light;f.fillRect(x-258,382,516,280);
      f.strokeStyle="#49311d";f.lineWidth=5;f.beginPath();f.arc(x,700,218,Math.PI*1.18,Math.PI*1.82);f.stroke();
      for(let k=0;k<=10;k++){
        const a=Math.PI*(1.18 + .064*k);
        const dx=Math.cos(a),dy=Math.sin(a);
        f.strokeStyle=k>7?"#a52414":"#35291d";f.lineWidth=k%5===0?6:3;
        f.beginPath();f.moveTo(x+185*dx,700+185*dy);f.lineTo(x+211*dx,700+211*dy);f.stroke();
      }
      f.fillStyle="#37261b";f.font="bold 31px monospace";f.textAlign="center";f.fillText(i?"HIGH":"LOW",x,618);
    }
    f.textAlign="left";
    f.fillStyle="#212321";f.font="32px monospace";f.fillText("POWER",214,811);
    f.fillStyle="#d34222";f.beginPath();f.arc(354,798,13,0,Math.PI*2);f.fill();
    if(record?.album){f.font="28px Georgia";f.textAlign="right";f.fillText(record.album.slice(0,54),1730,815);}
    c.setTransform(canvas.width/1920,0,0,canvas.height/1080,0,0);
    let low=0,high=0;
    return {
      frame(t,dt) {
        const data=audio?.current, env=signal.env(0);
        const l=data?.bass ?? env.kick, h=data?.treble ?? env.hat;
        low+=(l-low)*(1-Math.exp(-dt*(l>low?18:5)));
        high+=(h-high)*(1-Math.exp(-dt*(h>high?18:5)));
        c.drawImage(face,0,0,1920,1080);
        [low,high].forEach((v,i)=>{
          const x=660+i*630, a=Math.PI*(1.18+Math.min(1,v)*.64);
          c.strokeStyle="#34251a";c.lineWidth=6;c.beginPath();
          c.moveTo(x,700);c.lineTo(x+211*Math.cos(a),700+211*Math.sin(a));c.stroke();
          c.fillStyle="#201a15";c.beginPath();c.arc(x,700,14,0,Math.PI*2);c.fill();
        });
      },
    };
  },
};
