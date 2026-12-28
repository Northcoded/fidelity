// Static surfaces are painted once. The frame loop only moves the label, glint,
// pickup and signal lamp, leaving the grooves in a cached layer.
function grain(canvas, metal) {
  let seed = 17;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const c = canvas.getContext("2d");
  const {width, height} = canvas;
  for (let i = 0; i < 320; i++) {
    const y = random() * height, x = random() * width;
    c.beginPath();
    c.strokeStyle = random() > .5 ? "#fff2" : "#19070026";
    c.lineWidth = .35 + random() * 1.2;
    c.moveTo(0,y);
    for (let j = 0; j <= width; j += 20) {
      const knot = Math.exp(-(((j - 630) / 170) ** 2)) * Math.sin(y / 40);
      const dy = metal ? 0 : 11*knot + 3*Math.sin(y*.07+j*.012) + 1.3*Math.sin(j*.043+y*.04);
      if (!metal || Math.abs(j-x)<180) c.lineTo(j, y + dy + random()*.6);
    }
    c.stroke();
  }
}

export function motion(rpm, playing, dt) {
  return rpm + ((playing ? 100/3 : 0) - rpm) * (1 - Math.exp(-dt * (playing ? 3 : 1.6)));
}

export default {
  id: "turntable", name: "Turntable", energy: .4, height: 1080, resizes: true, card: true,
  create({stage, canvas, signal, saved, record, playhead}) {
    canvas.hidden = true;
    const room = document.createElement("div");
    room.className = "turntable";
    room.innerHTML = `
      <div class="jacket"><div>Fidelity</div><img alt="" hidden></div>
      <div class="plinth">
        <canvas width="1100" height="780"></canvas>
        <div class="platter"><div class="wax"><div class="glint"></div>
          <div class="label"><b>Fidelity</b><img alt="" hidden><i></i></div>
        </div></div>
        <div class="pivot"></div><div class="pickup2"><span></span></div>
        <div class="side"></div><div class="speed">33 ⅓ <i></i> 45</div>
        <div class="imprint">Fidelity<small>DIRECT DRIVE &nbsp; / &nbsp; 04</small></div>
        <div class="dial"></div>
      </div>`;
    stage.append(room);
    const $ = q => room.querySelector(q);
    function side(album) {
      $(".side").textContent = album?.side || "";
    }
    function artwork(album) {
      side(album);
      for (const image of room.querySelectorAll("img")) {
        if (album?.image) image.src = album.cover;
        image.hidden = !album?.image;
      }
    }
    artwork(record);
    const options = { Plinth: ["Walnut","Aluminium","Ebony"], Pressing: ["Black","Amber","Jade","Ruby"] };
    function finish(key, by = 0) {
      const list = options[key], i = Math.max(0,list.indexOf(saved.get(key)));
      const choice = list[(i + by + list.length) % list.length];
      room.dataset[key.toLowerCase()] = choice;
      if (by) saved.set(key,choice);
      if (key === "Plinth") {
        const surface = $("canvas");
        surface.getContext("2d").clearRect(0,0,surface.width,surface.height);
        grain(surface, choice === "Aluminium");
      }
    }
    Object.keys(options).forEach(key => finish(key));
    const label = $(".label"), glint = $(".glint"), arm = $(".pickup2"), lamp = $(".speed i");
    let lastHeight, lastArm, lastLamp, rpm = 0, angle = 0, travel = 78, elapsed = 0, playing = false;
    return {
      artwork, side, drop: artwork,
      options: () => Object.keys(options).map(name => ({
        name, value: room.dataset[name.toLowerCase()], change: by => finish(name,by),
      })),
      frame(t,dt) {
        if (lastHeight !== canvas.height) {
          lastHeight = canvas.height;
          // Render the deck at the chosen scale. The host card and menu stay full-size.
          const scale = Math.min(1, lastHeight/1080);
          room.style.zoom = scale;
          room.style.transform = 'scale(' + 1/scale + ')';
          room.classList.toggle("light", lastHeight <= 540);
        }
        if (playing !== signal.music) {
          playing = signal.music;
          room.classList.toggle("playing",playing);
          if (playing) elapsed = 0;
        }
        rpm = motion(rpm, playing, dt);
        angle = (angle + rpm * dt * 6) % 360;
        if (lastArm != null && !playing && rpm < .01 && Math.abs(travel-78)<.01) return;
        label.style.transform = `rotate(${angle}deg)`;
        if (lastHeight > 540) glint.style.transform = `rotate(${Math.sin(angle*Math.PI/180)*2 + Math.sin(t*.32)*4}deg)`;
        const light = playing ? Math.round((.55 + .4*signal.level())*20)/20 : .14;
        if (lastLamp !== light) lamp.style.opacity = lastLamp = light;
        if (playing) elapsed += dt;
        const fraction = playhead?.() ?? Math.min(1, elapsed / 1200);
        const target = playing && rpm > 27 ? 125 + fraction*20 : 78;
        travel += (target - travel) * (1 - Math.exp(-dt*3));
        const pose = travel.toFixed(2);
        if (lastArm !== pose) arm.style.transform = 'rotate(' + (lastArm=pose) + 'deg)';
      },
    };
  },
};
