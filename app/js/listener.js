import {EDGES, WIDTH, RATE} from "./reference-core.js";
// Turns raw microphone samples into what the visuals need: level, bands, onsets,
// music or quiet, and tempo. Nothing is recorded. No DOM in here, so it runs in tests.
//
//   push(samples)   feed it audio
//   env(ago)        { kick, hat, horn, pad }, 0..1, as they were `ago` seconds back
//   level()         loudness for a meter, about 0.6 at the record's average
//   bands(n)        n spectrum bars, low to high, 0..1
//   wave(n)         the latest waveform as bytes, for MilkDrop
//   music, bpm      what it thinks is going on; bpm is 0 when unsure
//   energy          0 sparse and quiet for this record .. 1 busy and loud, over the last ten seconds or so
//   phase()         position inside the current beat, 0..1, or -1 when unsure
function FFT(n) {
  var c = new Float32Array(n / 2),
    s = new Float32Array(n / 2),
    r = new Uint16Array(n),
    b = Math.log2(n);
  for (var i = 0; i < n / 2; i++) {
    c[i] = Math.cos((6.283185307 * i) / n);
    s[i] = Math.sin((6.283185307 * i) / n);
  }
  for (i = 0; i < n; i++) {
    var x = i,
      y = 0;
    for (var k = 0; k < b; k++) {
      y = (y << 1) | (x & 1);
      x >>= 1;
    }
    r[i] = y;
  }
  return function (re, im) {
    for (var i = 0; i < n; i++) {
      var j = r[i];
      if (j > i) {
        var t = re[i];
        re[i] = re[j];
        re[j] = t;
      }
    }
    im.fill(0);
    for (var z = 2; z <= n; z <<= 1) {
      var h = z >> 1,
        st = n / z;
      for (i = 0; i < n; i += z)
        for (var k = 0; k < h; k++) {
          var w = k * st,
            a = i + k,
            q = a + h,
            xr = re[q] * c[w] + im[q] * s[w],
            xi = im[q] * c[w] - re[q] * s[w];
          re[q] = re[a] - xr;
          im[q] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
    }
  };
}
export function Listener(sr) {
  var N = 1024,
    H = 512,
    hz = sr / H,
    fft = FFT(N),
    win = new Float32Array(N),
    buf = new Float32Array(N),
    fill = 0,
    part = new Float32Array(H),
    re = new Float32Array(N),
    im = new Float32Array(N),
    prev = new Float32Array(N / 2),
    mag = new Float32Array(N / 2);
  for (var i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((6.283185307 * i) / (N - 1));
  var L = {
      hops: 0,
      music: false,
      db: -100,
      floor: -55,
      bpm: 0,
      conf: 0,
      period: 0,
      last: 0,
      active: 0,
      starts: 0,
      gaps: 0,
      energy: 0.5,
      name: "",
    },
    M = Math.ceil(hz * 6),
    hk = new Float32Array(M),
    hh = new Float32Array(M),
    hm = new Float32Array(M),
    hp = new Float32Array(M),
    OL = Math.ceil(hz * 8),
    on = new Float32Array(OL);
  var pw = 0,
    up = 0,
    down = 0,
    rb = 1e-3,
    rm = 1e-3,
    rh = 1e-3,
    rl = 1e-3,
    rs = 1e-3,
    nb = 0,
    nm = 0,
    nh = 0,
    kick = 0,
    loudest = 1e-4,
    busy = 0,
    busiest = 1e-3,
    hat = 0,
    pad = 0,
    mid = 0,
    flAvg = 0,
    flPk = 1e-3,
    cal = null,
    cand = 0,
    avg = 1e-3,
    smp = 1e-3;
  var bin = function (f) {
      return Math.max(1, Math.min(N / 2 - 1, Math.round((f * N) / sr)));
    },
    b0 = bin(35),
    b1 = bin(170),
    m0 = bin(250),
    m1 = bin(2200),
    h0 = bin(4500),
    h1 = bin(12000);
  function band(a, b) {
    var s = 0;
    for (var i = a; i <= b; i++) s += mag[i] * mag[i];
    return Math.sqrt(s);
  }
  const decay = Math.pow(0.5, 1 / (hz * 7));
  const weights = Float64Array.from({length:N/2}, (_,i) => Math.sqrt(i));
  function follow(r, v, min) {
    return Math.max(v, min, r * decay);
  }
  const referenceBins = EDGES.map(bin);
  const referenceSum = new Float32Array(WIDTH);
  let referenceCount = 0, referenceSlot = 0;
  function referenceHop() {
    if (!L.reference) { referenceCount = 0; referenceSum.fill(0); return; }
    const slot = Math.floor((L.hops+1)*RATE/hz);
    for (let b=0;b<WIDTH;b++) {
      let e=0;
      for(let i=referenceBins[b];i<referenceBins[b+1];i++) e+=mag[i]*mag[i];
      referenceSum[b]+=10*Math.log10(e+1e-11);
    }
    referenceCount++;
    if(slot===referenceSlot) return;
    referenceSlot=slot;
    const values=Float32Array.from(referenceSum,x=>x/referenceCount);
    referenceSum.fill(0); referenceCount=0;
    L.reference({values,at:performance.now()/1000});
  }
  function hop(x) {
    var e = 0,
      p = 0,
      i;
    for (i = 0; i < H; i++) {
      e += x[i] * x[i];
      p = Math.max(p, Math.abs(x[i]));
    }
    e /= H;
    buf.copyWithin(0, H);
    buf.set(x, N - H);
    for (i = 0; i < N; i++) re[i] = buf[i] * win[i];
    fft(re, im);
    var fl = 0,
      fb = 0;
    for (i = 1; i < N / 2; i++) {
      mag[i] = (Math.sqrt(re[i]*re[i] + im[i]*im[i]) * 4) / N;
      var l = Math.log(1 + 800 * mag[i]);
      if (i >= b0 && i <= h1) {
        var d = l - prev[i];
        if (d > 0) {
          fl += d / weights[i];
          if (i <= b1) fb += d;
        }
      }
      prev[i] = l;
    }
    referenceHop();
    fl += fb * 0.8;
    pw += (e - pw) * (1 - Math.exp(-1 / (hz * 0.12)));
    L.db = 10 * Math.log10(pw + 1e-12);
    var B = band(b0, b1),
      D = band(m0, m1),
      T = band(h0, h1),
      A = Math.sqrt(e);
    if (cal) {
      cal.n++;
      if (cal.n > hz * 0.4) {
        cal.d.push(L.db);
        cal.b += B;
        cal.m += D;
        cal.h += T;
        cal.k++;
      }
      if (cal.n >= hz * cal.s) {
        cal.d.sort(function (a, b) {
          return a - b;
        });
        L.floor = Math.max(-85, Math.min(-36, cal.d[Math.floor(cal.d.length * 0.4)]));
        var tooLoud = cal.d[Math.floor(cal.d.length * 0.4)] > -36;
        nb = tooLoud ? 0 : cal.b / cal.k;
        nm = tooLoud ? 0 : cal.m / cal.k;
        nh = tooLoud ? 0 : cal.h / cal.k;
        var f = cal.f;
        cal = null;
        if (f) f(L.floor);
      }
    } else if (L.db < L.floor) L.floor += (L.db - L.floor) * 0.02;
    else if (!L.music && L.db < L.floor + 9) L.floor += 0.5 / hz;
    // music or quiet: up quickly, down slowly so the gap between songs doesn't count
    if (L.db > L.floor + 10) {
      up++;
      if (L.music && down > hz * 0.6) L.gaps++; // a pause between songs
      down = 0;
    } else if (L.db < L.floor + 6) {
      down++;
      up = Math.max(0, up - 2);
    } else up = Math.max(0, up - 0.5);
    if (!cal) {
      if (!L.music && up > hz * 0.7) {
        L.music = true;
        L.starts++;
        loudest = 1e-4;
        busiest = 1e-3;
        busy = 0;
        L.energy = 0.5;
        L.since = L.hops;
      }
      if (L.music && down > hz * 5) {
        L.music = false;
        L.since = L.hops;
        L.bpm = L.conf = L.period = 0;
        cand = 0;
      }
    }
    L.active += ((L.music ? 1 : 0) - L.active) * (1 - Math.exp(-1 / (hz * (L.music ? 0.35 : 1.2))));
    var am = L.active;
    B = Math.max(0, B - nb * 1.3);
    D = Math.max(0, D - nm * 1.3);
    T = Math.max(0, T - nh * 1.3);
    if (L.music) {
      rb = follow(rb, B, 4e-4);
      rm = follow(rm, D, 3e-4);
      rh = follow(rh, T, 1.5e-4);
      rs = follow(rs, p, 2e-3);
      avg += (A - avg) * (1 - Math.exp(-1 / (hz * (L.hops - L.since < hz * 3 ? 0.6 : 6))));
    }
    flAvg += (fl - flAvg) * (1 - Math.exp(-1 / (hz * 0.45)));
    var o = Math.max(0, fl - flAvg);
    flPk = follow(flPk, o, 0.05);
    o /= flPk;
    if (L.music && L.hops - L.since > hz * 3) {
      // How loud, and how much is happening, against the most this side has managed so far.
      busy += (fl - busy) * (1 - Math.exp(-1 / (hz * 4)));
      loudest = Math.max(avg, loudest);
      busiest = Math.max(busy, busiest);
      var lively = 0.5 * Math.min(1, avg / loudest) + 0.5 * Math.min(1, busy / busiest);
      L.energy += (lively - L.energy) * (1 - Math.exp(-1 / (hz * 4)));
    }
    kick = Math.max(kick * Math.exp(-6.5 / hz), Math.min(1, (B / rb) * 0.55 + o * Math.min(1, (B / rb) * 1.6) * 0.6));
    hat = Math.max(hat * Math.exp(-14 / hz), Math.min(1, Math.pow(T / rh, 0.8)));
    mid += (Math.min(1, D / rm) - mid) * (D / rm > mid ? 0.4 : 0.09);
    pad += (Math.min(1, (A / avg) * 0.6) - pad) * 0.02;
    var c = L.hops % M;
    hk[c] = kick * am;
    hh[c] = hat * am;
    hm[c] = mid * am;
    hp[c] = pad * am;
    on[L.hops % OL] = o * am;
    smp += (A - smp) * 0.5;
    L.hops++;
    if (L.hops % Math.round(hz / 2) === 0 && L.music && L.hops - L.since > hz * 3) tempo();
  }
  function tempo() {
    var len = Math.min(OL, L.hops - (L.since || 0)),
      x = new Float32Array(len),
      i,
      mean = 0;
    for (i = 0; i < len; i++) {
      x[i] = on[(L.hops - len + i) % OL];
      mean += x[i];
    }
    mean /= len;
    for (i = 0; i < len; i++) x[i] -= mean;
    function ac(l) {
      var a = Math.floor(l),
        f = l - a,
        s = 0,
        n = len - a - 1;
      if (n < hz) return 0;
      for (var i = 0; i < n; i++) s += x[i] * (x[i + a] * (1 - f) + x[i + a + 1] * f);
      return s / n;
    }
    var z = ac(0) || 1e-9,
      best = 0,
      bl = 0;
    for (var l = (hz * 60) / 185; l <= (hz * 60) / 58; l += 0.5) {
      var q = (60 * hz) / l,
        pr = Math.exp(-0.5 * Math.pow(Math.log2(q / 108) / 0.75, 2)),
        s = ((ac(l) + 0.6 * ac(2 * l) + 0.3 * ac(3 * l)) / z) * pr;
      if (s > best) {
        best = s;
        bl = l;
      }
    }
    if (!bl) return;
    var bb = -1,
      fine = bl;
    for (l = bl * 0.97; l <= bl * 1.03; l += bl * 0.0025) {
      s = ac(l) + ac(2 * l) + ac(3 * l) + ac(4 * l);
      if (s > bb) {
        bb = s;
        fine = l;
      }
    }
    L.conf = Math.max(0, Math.min(1, (ac(fine) / z) * 1.8));
    if (cand && Math.abs(fine / cand - 1) < 0.04 && L.conf > 0.16) {
      L.period = L.period && Math.abs(fine / L.period - 1) < 0.04 ? L.period + (fine - L.period) * 0.3 : fine;
      L.bpm = (60 * hz) / L.period;
    } else if (L.conf < 0.08) {
      L.bpm = 0;
      L.period = 0;
    }
    cand = fine;
    if (L.period) {
      var P = L.period,
        bs = -1e9,
        bf = 0;
      for (var f = 0; f < P; f += 0.5) {
        s = 0;
        for (var k = 0; k < 9; k++) {
          var y = len - 1 - f - k * P;
          if (y < 1) break;
          var a = Math.floor(y);
          s += (x[a] * (1 - y + a) + (x[a + 1] || 0) * (y - a)) * Math.pow(0.93, k);
        }
        if (s > bs) {
          bs = s;
          bf = f;
        }
      }
      L.last = L.hops - 1 - bf;
    }
  }
  L.push = function (d) {
    var i = 0;
    while (i < d.length) {
      var n = Math.min(H - fill, d.length - i);
      part.set(d.subarray(i, i + n), fill);
      fill += n;
      i += n;
      if (fill === H) {
        fill = 0;
        hop(part);
      }
    }
  };
  L.calibrate = function (s, f) {
    cal = { n: 0, k: 0, s: s, d: [], b: 0, m: 0, h: 0, f: f };
  };
  L.room = function (r) {
    if (r) {
      L.floor = r.floor;
      nb = r.b;
      nm = r.m;
      nh = r.h;
    }
    return { floor: L.floor, b: nb, m: nm, h: nh };
  };
  L.calibrating = function () {
    return cal ? Math.min(1, cal.n / (hz * cal.s)) : 1;
  };
  L.phase = function () {
    return L.period ? ((((L.hops - 1 - L.last) / L.period) % 1) + 1) % 1 : -1;
  };
  L.hz = hz;
  function at(a, ago) {
    var i = L.hops - 1 - Math.round(ago * hz);
    if (i < 0 || ago * hz >= M) return 0;
    return a[i % M];
  }
  L.env = function (ago) {
    ago = Math.max(0, ago);
    return { kick: at(hk, ago), hat: at(hh, ago), horn: at(hm, ago), pad: at(hp, ago) };
  };
  L.level = function () {
    return Math.min(1.15, (smp / avg) * 0.58) * L.active;
  };
  L.wave = function (n) {
    var o = new Uint8Array(n),
      g = (0.8 / rs) * L.active;
    for (var i = 0; i < n; i++) o[i] = Math.max(0, Math.min(255, 128 + 127 * buf[Math.floor((i * N) / n)] * g));
    return o;
  };
  // Cache independently by bar count and update normalization only once per FFT hop.
  const barCache = new Map();
  let normalizedAt = -1;
  L.bands = function (n) {
    let row = barCache.get(n);
    if (!row) {
      const edges = Uint16Array.from({length:n+1}, (_,k) => bin(55 * Math.pow(230,k/n)));
      row={at:-1,values:new Float32Array(n),edges};
      barCache.set(n,row);
    }
    if(row.at===L.hops) return Array.from(row.values);
    const elapsed = row.at < 0 ? 1 : Math.max(1,(L.hops-row.at)/hz*30);
    row.at=L.hops;
    const bs=row.values;
    if(normalizedAt!==L.hops) {
      let top=1e-5;
      for (let i=b0;i<h1;i++) top=Math.max(top,mag[i]*weights[i]);
      const hops=normalizedAt<0?1:L.hops-normalizedAt;
      rl=Math.max(top,5e-4,rl*Math.pow(.5,hops/(hz*7)));
      normalizedAt=L.hops;
    }
    const fall = Math.pow(.86,elapsed);
    for (var k = 0; k < n; k++) {
      var a = row.edges[k],
        b = Math.max(a, row.edges[k+1]-1),
        m = 0;
      for (let i = a; i <= b; i++) m = Math.max(m, mag[i] * weights[i]);
      var v = Math.max(0, 1 + (20 * Math.log10(m / rl + 1e-6)) / 38) * L.active;
      bs[k] = Math.max(v, (bs[k] || 0) * fall);
    }
    return Array.from(bs);
  };
  return L;
}
