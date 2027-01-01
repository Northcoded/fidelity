// Works out what's playing and keeps up with it.
//
// Soon after the music starts it sends a short clip to be named. Every new occurrence needs two independent matching clips.
// Album lookup can run in parallel; a remembered album cannot bypass confirmation.
// If a later song isn't the next on that album, compare the confirmed sequence on other releases (greatest hits, etc).
// Once it knows the track list, so it changes to the next song as it begins, and only checks now and then.
//
//   onalbum(album, song, others)   a new record; song is what's playing, others are albums it could also be
//   ontrack(song)                  the next song on the same record
//   onsoon(song)                   the song after this one, early enough to fetch its lyrics
//   position()                     seconds into the song, or null when unsure
const FIRST = 3,
  AGAIN = 4,
  CLOSE = 15, // a pause this near the end of a song is the end of it
  UNDERWAY = 6, // into the next song, so a long clip hasn't much of the last one in it
  RESYNC = 75,
  RECORD_GAP = 45,
  PATIENCE = [3, 4, 8, 12, 20, 40, 60]; // seconds

export const plain = (s) =>
  (s || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[([].*?[)\]]/g, " ")
    .replace(/\b(feat|ft|featuring)\b.*/, " ")
    .replace(/-/g, " ")
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^the /, "") || (s || "").toLowerCase();
// Catalogue matching is deliberately forgiving; recording identity is not.
const same = (a, b) => a && b && plain(a.title) === plain(b.title) && plain(a.artist) === plain(b.artist);
const identity = s => (s || "").normalize("NFKC").toLowerCase()
  .replace(/\s*[([][^)\]]*remaster[^)\]]*[)\]]/gi, "").replace(/\s+/g, " ").trim();
export function sameRecording(a, b) {
  if (!a || !b) return false;
  if (a.provider_id && b.provider_id) return a.provider_id === b.provider_id;
  return identity(a.recording_title || a.title) === identity(b.recording_title || b.title)
    && identity(a.artist) === identity(b.artist);
}
const offset = s => Number.isFinite(s?.offset) && s.offset >= 0 ? s.offset : null;
const anchor = clip => offset(clip.found) == null ? null : clip.at - offset(clip.found);
function continuous(a, b) {
  if (!sameRecording(a.found, b.found)) return false;
  const x = anchor(a), y = anchor(b);
  return x == null || y == null || Math.abs(x-y) <= 3 + Math.abs(b.at-a.at)*.035;
}

export function follow({identify, expect, albumFor, listener, onalbum, ontrack, onsoon, confirm,
  now = () => performance.now()/1000}) {
  let album = null, song = null, others = [], heard = [], guessed = false,
    candidate = null, verified = null, previous = null, sequence = 0,
    lastRequest = -Infinity, took = 0, started = 0, next = Infinity,
    misses = 0, failures = 0, busy = false, problem = "", wasMusic = false,
    gaps = 0, visit = 0, quietAt = -Infinity, resume = null;
  const alike = (a,b) => ((a=plain(a)),(b=plain(b)), !!a && !!b && (a.includes(b)||b.includes(a)));
  const trackOf = s => album?.tracks.find(t => plain(t.title) === plain(s.title) && alike(t.artist || album.artist, s.artist));
  const fitsSequence = found => {
    const here = trackOf(found);
    if (!here) return false;
    if (!heard.length || same(heard.at(-1),found)) return true;
    const previous = trackOf(heard.at(-1));
    return Boolean(previous && album.tracks.indexOf(here) === album.tracks.indexOf(previous)+1);
  };
  const later = seconds => next = now()+seconds;
  const nextTrack = () => {
    const here = song && trackOf(song);
    return here ? album.tracks[album.tracks.indexOf(here)+1] : null;
  };
  const ends = () => song?.seconds && song.began != null ? song.began+song.seconds : Infinity;
  function soon() {
    const track = nextTrack();
    if (track) onsoon?.({title:track.title, artist:track.artist||song.artist, seconds:track.seconds});
  }
  function turnTo(track, began, newRecord=false) {
    visit++; busy=false; verified=null; candidate=null;
    song={title:track.title, artist:track.artist||song.artist, seconds:track.seconds, began, guess:true};
    started=began; misses=0;
    later(UNDERWAY);
    if(newRecord) onalbum(album,song,others); else ontrack(song);
    soon();
  }
  function settle(clip, occurrence) {
    const {found,at,end} = clip, track = trackOf(found);
    song={...found, title:track?.title||found.title, seconds:track?.seconds||0, began:anchor(clip), guess:false};
    if (!same(heard.at(-1),song)) heard=[...heard,{title:song.title,artist:song.artist}].slice(-12);
    misses=failures=0; candidate=null; problem="";
    const left=ends()-now();
    song.longer=left<=0;
    const id=occurrence?.id ?? ++sequence;
    verified=previous={id, song, clip, began:occurrence?.began ?? anchor(clip), verifiedAt:end};
    later(Math.min(RESYNC,left>0?left+UNDERWAY:AGAIN*3));
  }
  async function ask() {
    busy=true;
    const mine=visit, asking=now(), about=song;
    lastRequest=asking;
    if (candidate && asking-candidate.end>45) candidate=null;
    const seconds=Math.min(10, asking-Math.max(started,candidate?.end??-Infinity));
    if (seconds<3) {busy=false; return later(3-seconds);}
    let answer;
    try {answer=await identify(seconds);}
    catch(e) {answer={problem:e.message||String(e)};}
    if(mine!==visit) return;
    busy=false;
    if(answer.off||answer.wait||answer.problem) {
      if(answer.problem) {
        problem=answer.problem;
        return later(Math.min(60,Math.max(Number(answer.retry_after)||0,[5,10,20,40,60][Math.min(failures++,4)])));
      }
      return later(answer.off?45:5);
    }
    failures=0; problem="";
    const found=answer.song, at=answer.at, end=at+(answer.duration??seconds);
    if(!found?.title||!found.artist||!Number.isFinite(at)||end-at<2.8||end>asking+1||now()-end>45||at<started-.5) {
      candidate=null;
      return later(PATIENCE[Math.min(misses++,PATIENCE.length-1)]);
    }
    const clip={found,at,end};
    if(verified && continuous(verified.clip,clip) && end>verified.verifiedAt) {
      settle(clip,verified);
      return;
    }
    // A conflicting match interrupts credit immediately, without changing displayed art
    // until a fresh, non-overlapping clip agrees.
    verified=null;
    if(!candidate||!continuous(candidate,clip)||at<candidate.end-.25||end<=candidate.end+2) {
      candidate=clip;
      expect?.(found,heard);
      next=Math.max(now(),end+AGAIN);
      return;
    }
    const old=previous, continuing=old && continuous(old.clip,clip) &&
      (anchor(clip)!=null || end-old.verifiedAt<90);
    const before=album?.id;
    // Commit identity before catalogue work; metadata service failure must not erase a match.
    const matched=fitsSequence(found);
    busy=true;
    try {
      if(!matched) {
        let result;
        try { result=await albumFor(found,heard,guessed?before:null); }
        catch { result={album:{id:"match-"+(found.album_id||identity(found.artist)+"-"+identity(found.album||found.title)),
          album:found.album||found.title,artist:found.artist,genre:found.genre,tracks:[],cover:null},others:[]}; }
        if(mine!==visit) return;
        ({album,others}=result);
        guessed=!result.known;
      }
      if(mine!==visit) return;
      if(now()-end>45) {candidate=null; return later(FIRST);}
      settle(clip,continuing?old:null);
      if(!continuing) Promise.resolve(confirm?.({...found, title:found.recording_title||found.title})).catch(()=>{});
      if(before!==album.id) {took=now()-started; onalbum(album,song,others);}
      else if(!same(about,song)) ontrack(song);
      soon();
    } finally {
      if(mine===visit) busy=false;
    }
  }
  return {
    tick() {
      if(listener.music!==wasMusic) {
        if(!listener.music){
          const upcoming=nextTrack();
          resume=upcoming && this.sequenceMatches>=2 && song && !song.guess && Math.abs(ends()-now())<CLOSE
            ? {album,others,song,upcoming,guessed} : null;
        }
        wasMusic=listener.music; visit++; busy=false;
        album=song=candidate=verified=previous=null;
        others=[]; guessed=false; misses=failures=0; problem="";
        if(wasMusic){
          if(now()-quietAt>RECORD_GAP) heard=[];
          started=now(); later(FIRST);
          if(resume && now()-quietAt<=RECORD_GAP){
            ({album,others,song,guessed}=resume);
            turnTo(resume.upcoming,started,true);
          }
          resume=null;
        } else {quietAt=now(); next=Infinity;}
      }
      if(listener.gaps!==gaps) {
        gaps=listener.gaps;
        if(wasMusic) {
          visit++; busy=false; candidate=verified=null; started=now();
          next=Math.max(started+FIRST,lastRequest+AGAIN);
          if(problem||misses>2) next=Math.max(next,lastRequest+12);
          if(album&&song) {
            const track=nextTrack();
            if(track&&Math.abs(ends()-now())<CLOSE) turnTo(track,now());
            else if(song.guess) song.began=now();
          }
        }
      }
      const silent=listener.db<listener.floor+6;
      if(wasMusic&&now()>ends()+1&&!silent&&!song.longer&&nextTrack()) turnTo(nextTrack(),ends());
      if(wasMusic&&!silent&&!busy&&now()>=next) ask();
    },
    correct(right,rest) {
      album=right; others=rest; guessed=false;
      if(song) {song={...song,seconds:trackOf(song)?.seconds||0}; if(verified) verified.song=song;}
    },
    retry:()=>wasMusic&&!busy&&later(0),
    position:()=>song?.began==null?null:now()-song.began,
    get nextSong(){return nextTrack() || null;},
    get sequenceMatches(){
      let count=0, last=null;
      for(const s of [...heard].reverse()){
        const track=trackOf(s);
        if(!track) break;
        const at=album.tracks.indexOf(track);
        if(last!==null && at!==last-1) break;
        count++; last=at;
      }
      return count;
    },
    get album(){return album;},
    get index(){return album&&song?album.tracks.indexOf(trackOf(song)):-1;},
    get song(){return song;},
    get others(){return others;},
    get took(){return took;},
    get problem(){return problem;},
    get verified(){return verified&&now()-verified.verifiedAt<=90?verified:null;},
    get state(){
      if(problem) return problem;
      if(song) return `${song.artist}, ${song.title}${this.verified?"":" (checking)"}`;
      return candidate?`Is it ${candidate.found.artist}?`:wasMusic?(misses>2?"Not recognised yet":"Finding out what this is"):"";
    },
  };
}

// ---------- the server's side of it

async function post(path, body, seconds=55) {
  const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),seconds*1000);
  try {
    const reply=await fetch(path,{method:"POST",body,signal:controller.signal});
    const result=await reply.json();
    if(path==="/api/identify" && result.error && result.retry_after)
      return {problem:result.error, retry_after:result.retry_after};
    if(!reply.ok||result.error) throw new Error(result.error||"Request failed");
    return result;
  } catch(e) {
    if(e.name==="AbortError") throw new Error("Recognition request timed out");
    if(path==="/api/identify" && e instanceof TypeError) throw new Error("Cannot reach Fidelity recognition server");
    throw e;
  } finally {clearTimeout(timer);}
}

export const fromServer = (input) => ({
  async identify(seconds) {
    const clip = await input.clip(seconds);
    return { ...(await post("/api/identify", clip.wav, 72)), at: clip.from, duration:clip.duration };
  },
  confirm: song=>post("/api/confirmed",JSON.stringify({song}),10),
  listen: event=>post("/api/listens",JSON.stringify(event),10),
  // Probably this one: look its album up now, to have it ready.
  expect: (song, heard) => post("/api/album", JSON.stringify({ song, heard, maybe: true })).catch(() => {}),
  albumFor: (song, heard, wrong) => post("/api/album", JSON.stringify({ song, heard, wrong }), 12),
  others: (song) => post("/api/album", JSON.stringify({ song, others: true })).then((r) => r.others),
  correct: (song, wrong, right) => post("/api/album", JSON.stringify({ song, wrong, right })).then((r) => r.album),
  async lyrics(album, song) {
    const q = new URLSearchParams({
      artist: song.artist,
      title: song.title,
      album: album.album,
      seconds: song.seconds || 0,
    });
    const r = await (await fetch("/api/lyrics?" + q)).json();
    if (r.error) throw new Error(r.error);
    return r;
  },
});

// Mono, 16 kHz: all a fingerprint needs, and a tenth of the size.
export async function toWav(samples, rate) {
  const RATE = 16000,
    offline = new OfflineAudioContext(1, Math.floor((samples.length * RATE) / rate), RATE),
    buffer = offline.createBuffer(1, samples.length, rate);
  buffer.copyToChannel(samples, 0);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start();
  const out = (await offline.startRendering()).getChannelData(0);
  const loudest = out.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-4),
    gain = Math.min(30, 0.9 / loudest); // cheap microphones are quiet
  const view = new DataView(new ArrayBuffer(44 + out.length * 2)),
    text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + out.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, out.length * 2, true);
  out.forEach((v, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v * gain)) * 32767, true));
  return view.buffer;
}
