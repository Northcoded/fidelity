// The chassis, scales and lettering are printed once. Only the moving parts
// are painted again. Coordinates are in the same 1920 x 1080 space as Record.
import { css } from "../palette.js";

const tau = 2 * Math.PI;
function deck(id, name, energy) {
  return {
    id, name, energy, height: 1080, card: true,
    create({ canvas, signal, palette, record }) {
      const tape = id !== "vu", small = id === "cassette";
      const print = document.createElement("canvas");
      print.width = canvas.width;
      print.height = canvas.height;
      let c = print.getContext("2d");
      const scale = canvas.width / 1920;
      c.scale(scale, scale);
      const ink = "#201f1d", paper = "#eee1be", red = "#c44b2d", metal = "#afa999";
      const accent = css(palette.accent);
      function box(x,y,w,h,r,fill) {
        c.fillStyle = fill;
        c.beginPath(); c.roundRect(x,y,w,h,r); c.fill();
      }
      function circle(x,y,r,fill) {
        c.fillStyle = fill;
        c.beginPath(); c.arc(x,y,r,0,tau); c.fill();
      }
      function line(x,y,u,v,w,color) {
        c.strokeStyle = color; c.lineWidth = w;
        c.beginPath(); c.moveTo(x,y); c.lineTo(u,v); c.stroke();
      }
      function text(label,x,y,size,color,limit=1500) {
        c.textAlign = "center";
        c.fillStyle = color;
        c.font = "bold " + size + "px monospace";
        c.fillText(label,x,y,limit);
      }
      function enamel(y,h,...colors) {
        const ramp = c.createLinearGradient(0,y,0,y+h);
        colors.forEach((color,i) => ramp.addColorStop(i/(colors.length-1),color));
        return ramp;
      }
      const brushed = enamel(122,820,"#d1cbbd","#918c80","#c5c1b2","#807f78");
      box(0,0,1920,1080,0,enamel(0,1080,"#282725","#0f0f0e"));
      box(156,123,1608,840,50,"#080808");
      box(160,120,1600,822,46,small ? "#343533" : brushed);
      for (const x of [206,1714]) for (const y of [166,893]) {
        circle(x,y,15,"#141512"); circle(x,y,11,metal);
        line(x-7,y+4,x+7,y-4,3,ink);
      }
      const centers = small ? [672,1248] : [582,1338], cy = small ? 498 : 477;
      const angle = f => (f-.5)*1.62;
      if (small) {
        box(270,185,1380,581,40,paper);
        for (let i=0;i<4;i++) box(270,576+i*36,1380,37,0,[accent,"#eca343",red,"#923626"][i]);
        text(record?.album || "FIDELITY",960,282,56,ink,960);
        line(335,310,1580,310,3,ink);
        box(333,224,70,68,7,ink); text("A",368,275,48,paper);
        text("C 90",1503,276,40,ink);
        box(485,348,950,300,146,ink);
        box(835,440,250,112,13,"#786149");
        for(let i=0;i<13;i++) box(847+i*18,470,3,i%3?22:46,0,paper);
        box(458,783,1004,155,25,"#242523");
        for(const x of [563,728,1192,1357]) circle(x,875,28,"#101010");
      } else if (tape) {
        for(const x of centers) {
          circle(x,cy,335,ink);
          circle(x,cy,326,"#494540");
        }
        box(771,778,378,91,8,ink);
        text("F I D E L I T Y",960,225,25,ink);
        text("STEREO   •   19 cm/s",960,909,21,ink);
      } else {
        text("F I D E L I T Y     /     L E V E L     M O N I T O R",960,232,29,ink);
        centers.forEach((x,i) => {
          box(x-355,302,710,456,28,ink);
          box(x-334,323,668,414,12,enamel(323,414,"#ba8444","#ffe9b4","#efbd70"));
          const ticks = ["−20","10","7","5","3","2","1","0","+1","2","3"];
          for(let j=0;j<=50;j++) {
            const a=angle(j/50), color=j>=35?red:ink;
            const dx=Math.sin(a),dy=-Math.cos(a),r=j%5?302:280;
            line(x+r*dx,714+r*dy,x+318*dx,714+318*dy,j%5?2:5,color);
            if(j%5===0) text(ticks[j/5],x+354*dx,723+354*dy,27,color);
          }
          text("VU",x,580,64,ink);
          text(i?"TREBLE":"BASS",x,623,22,ink);
        });
        box(796,818,328,12,5,ink);
      }
      c = canvas.getContext("2d", {alpha:false});
      c.scale(scale,scale);
      const levels = [0,0], turns = [0,0];
      let speed = 0, progress = .18;
      return {
        frame(t,dt) {
          c.drawImage(print,0,0,1920,1080);
          const volume = signal.level(), env = signal.env(0);
          speed += (Number(signal.music)-speed)*(1-Math.exp(-dt*4));
          progress = (progress + speed*dt/1800)%1;
          centers.forEach((x,i) => {
            if (!tape) {
              // Mono input: two different ballistics, not simulated stereo capture.
              const target = Math.min(1,volume + (i?env.hat:env.kick)*.22);
              levels[i] += (target-levels[i])*(1-Math.exp(-dt*(target>levels[i]?19:5)));
              const a=angle(levels[i]);
              line(x,714,x+320*Math.sin(a),714-320*Math.cos(a),5,ink);
              circle(x,710,24,ink);
              box(800+i*162,821,155*levels[i],6,2,accent);
              return;
            }
            const r = Math.sqrt(.13+.87*(i?progress:1-progress));
            turns[i] += dt*speed*(small?1.8:1.25)/r;
            if (!small) {
              circle(x,cy,303*r,"#271912");
              line(x,cy+303*r,960,830,6,"#31211c");
            }
            c.save(); c.translate(x,cy); c.rotate(turns[i]);
            const radius=small?97:311;
            c.strokeStyle=small?paper:metal; c.lineWidth=small?17:9;
            c.beginPath(); c.arc(0,0,radius,0,tau); c.stroke();
            for(let j=0;j<(small?6:3);j++) {
              c.rotate(tau/(small?6:3));
              if(small) box(-14,60,28,38,4,paper);
              else {
                box(-47,70,94,239,24,"#bdbbad");
                box(-23,211,46,80,20,"#5c5953");
              }
            }
            if(!small) {
              circle(0,0,129,"#bebdb3"); circle(0,0,101,ink);
              circle(0,-72,11,accent);
            }
            circle(0,0,small?39:43,"#101110");
            circle(0,0,15,metal);
            c.restore();
          });
          if (tape && !small) text(String(Math.floor(progress*1800)).padStart(4,"0"),960,842,54,accent);
        },
      };
    },
  };
}
export default [deck("reels","Reel to reel",.38), deck("cassette","Cassette",.57), deck("vu","VU meters",.68)];
