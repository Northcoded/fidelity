// The shape of a song: is this a part that holds back, or one that opens up? Loudness and busyness against what this
// song has been doing for the last half minute. No DOM in here, so it runs in tests.
const USUAL = 28, // seconds that count as "lately"
  STEP = 0.17, // this much more than a few seconds ago is a new part of the song
  APART = 12; // and there are never two of those closer together than this

export function rise() {
  let loud = null, // in dB
    usual = 0,
    before = 0.5, // where it was a few seconds ago
    known = 0,
    rest = APART,
    moment = null;
  const near = (dt, seconds) => 1 - Math.exp(-dt / seconds);
  return {
    lift: 0.5, // 0 holding back .. 1 wide open
    surge: 0, // 1 as it breaks open, gone two seconds later
    //   db       how loud it is now
    //   energy   the listener's: 0 quiet for this record .. 1 the most it has managed
    hear({ db, energy, music }, dt) {
      if (!music || !Number.isFinite(db)) {
        known = 0;
        loud = null;
      } else {
        if (loud === null) loud = usual = db;
        known += dt;
        loud += (db - loud) * near(dt, 2);
        // It needs a while to learn a new side, so at first it only follows.
        usual += (loud - usual) * near(dt, known < 10 ? 3 : USUAL);
      }
      const to = loud === null ? 0.35 : Math.min(1, Math.max(0, 0.5 + (loud - usual) / 7 + (energy - 0.75) * 0.6));
      this.lift += (to - this.lift) * near(dt, 1.4);
      before += (this.lift - before) * near(dt, 5);
      this.surge *= Math.exp(-dt / 0.9);
      rest += dt;
      if (known > 14 && rest > APART && Math.abs(this.lift - before) > STEP) {
        moment = this.lift > before ? "up" : "down";
        if (moment === "up") this.surge = 1;
        rest = 0;
      }
    },
    // Says it once.
    moment() {
      const m = moment;
      moment = null;
      return m;
    },
  };
}
