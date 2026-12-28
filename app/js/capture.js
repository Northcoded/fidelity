// Keep at most eight outstanding blocks if the page is busy compiling a shader.
// A gap invalidates the recognition buffer. Never join unrelated bits of audio.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.pending = this.offset = this.sequence = 0;
    this.block = new Float32Array(1024);
    this.port.onmessage = () => this.pending--;
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (let at=0; at<channel.length;) {
      const count = Math.min(channel.length-at, this.block.length-this.offset);
      this.block.set(channel.subarray(at,at+count),this.offset);
      this.offset += count;
      at += count;
      if (this.offset === this.block.length) {
        this.sequence++;
        if (this.pending < 8) {
          const samples = this.block;
          this.port.postMessage({samples, sequence:this.sequence, time:currentTime}, [samples.buffer]);
          this.block = new Float32Array(1024);
          this.pending++;
        }
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("fidelity-capture", Capture);
