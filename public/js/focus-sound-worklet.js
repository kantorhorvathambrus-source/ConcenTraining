// The audio-thread part of Focus sound. This is an AudioWorklet module: it runs on the browser's
// audio thread, not on the page, and is loaded by focus-sound.js (audioWorklet.addModule). See
// "Focus sound" in the README. This file has no access to the page or its other scripts.
//
// Three things live here:
// - Fan and Vacuum, generated live, sample by sample ("focus-ambient"). Steady machine sounds, so
//   nothing needs to be kept in memory and nothing ever repeats. Every sound writes four values per
//   sample: dry left and right, and wet left and right (the small part that goes to the shared
//   reverb in focus-sound.js).
// - The recorded sounds' loops ("focus-loop", with the shared LOOPS store): focus-sound.js decodes a
//   recording, crossfades its end into its start and hands the samples over here as 16-bit integers
//   (half the memory of the browser's own 32-bit buffers). A loop node plays one of them round and
//   round, sample by sample, with no gap at the loop point.
// - The limiter that keeps the whole mix from clipping ("focus-limiter").
//
// Each sound's final level is set in focus-sound.js (FOCUS_LEVELS), matched to the noises.
//
// Adding a generated sound: a class with next(out) here, an entry in SOUNDS below, and the steps in
// the README. Adding a recording needs nothing here.

const TWO_PI = 2 * Math.PI;

function white() {
  return Math.random() * 2 - 1;
}

function rand(lo, hi) {
  return lo + Math.random() * (hi - lo);
}

// A sine table (4096 points, read with linear interpolation): far cheaper than Math.sin on every
// sample, and accurate to about 1e-7, so it sounds exactly the same. x in radians, any sign.
const SINE_SIZE = 4096;
const SINE = new Float64Array(SINE_SIZE + 1);
for (let i = 0; i <= SINE_SIZE; i++) SINE[i] = Math.sin((TWO_PI * i) / SINE_SIZE);

function fastSin(x) {
  const t = x * (SINE_SIZE / TWO_PI);
  const i = Math.floor(t);
  const j = i & (SINE_SIZE - 1);
  return SINE[j] + (SINE[j + 1] - SINE[j]) * (t - i);
}

function fastCos(x) {
  return fastSin(x + Math.PI / 2);
}

// Paul Kellet's pink filter (as in focus-sound.js). next(white) returns pink noise, RMS about 0.3.
class Pink {
  constructor() {
    this.b = [0, 0, 0, 0, 0, 0, 0];
  }

  next(w) {
    const b = this.b;
    b[0] = 0.99886 * b[0] + w * 0.0555179;
    b[1] = 0.99332 * b[1] + w * 0.0750759;
    b[2] = 0.969 * b[2] + w * 0.153852;
    b[3] = 0.8665 * b[3] + w * 0.3104856;
    b[4] = 0.55 * b[4] + w * 0.5329522;
    b[5] = -0.7616 * b[5] - w * 0.016898;
    const out = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362;
    b[6] = w * 0.115926;
    return out * 0.3;
  }
}

// White noise through a leaky integrator and a 20 Hz high-pass (as in focus-sound.js), RMS about 0.3.
class Brown {
  constructor() {
    this.leak = 0.02 * (44100 / sampleRate);
    this.hp = 1 - (TWO_PI * 20) / sampleRate;
    this.y = 0;
    this.lastIn = 0;
    this.lastOut = 0;
  }

  next(w) {
    this.y = (this.y + this.leak * w) / (1 + this.leak);
    const out = this.y - this.lastIn + this.hp * this.lastOut;
    this.lastIn = this.y;
    this.lastOut = out;
    return out * 2.4;
  }
}

// A two-pole filter (the RBJ "audio EQ cookbook" biquad): "lowpass", "highpass" or "bandpass" (the
// band-pass with 0 dB at its centre). set() can move it while playing.
class Biquad {
  constructor(kind, hz, q) {
    this.kind = kind;
    this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0;
    this.set(hz, q);
  }

  set(hz, q) {
    const w0 = (TWO_PI * hz) / sampleRate;
    const alpha = Math.sin(w0) / (2 * q);
    const cos = Math.cos(w0);
    let b0, b1, b2;
    if (this.kind === "lowpass") {
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0;
    } else if (this.kind === "highpass") {
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0;
    } else {
      b0 = alpha; b1 = 0; b2 = -alpha;
    }
    const a0 = 1 + alpha;
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
    this.a1 = (-2 * cos) / a0; this.a2 = (1 - alpha) / a0;
  }

  next(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

// A value that wanders slowly and smoothly between lo and hi: a new random target every minS–maxS
// seconds, glided to with a cosine curve (no corners, so it never sounds like a step).
class Drift {
  constructor(lo, hi, minS, maxS) {
    Object.assign(this, { lo, hi, minS, maxS });
    this.from = rand(lo, hi);
    this.to = this.from;
    this.left = 0;
    this.length = 1;
    this.value = this.from;
  }

  next() {
    if (this.left <= 0) {
      this.from = this.value;
      this.to = rand(this.lo, this.hi);
      this.length = Math.round(rand(this.minS, this.maxS) * sampleRate);
      this.left = this.length;
    }
    this.left--;
    const p = 1 - this.left / this.length;
    this.value = this.from + (this.to - this.from) * (0.5 - 0.5 * fastCos(Math.PI * p));
    return this.value;
  }
}

// ---------- Fan, Vacuum ----------

// Fan: airy noise (pink and a little brown, low-passed, as from a fan or an air conditioner) with a
// soft motor hum at 100 Hz and its first harmonic, and a barely noticeable slow drift.
class Fan {
  constructor() {
    this.pink = [new Pink(), new Pink()];
    this.brown = [new Brown(), new Brown()];
    this.lp = [new Biquad("lowpass", 1400, 0.55), new Biquad("lowpass", 1400, 0.55)];
    this.drift = new Drift(0.92, 1, 3, 9);
    this.phase = 0;
    this.inc = (TWO_PI * 100) / sampleRate;
  }

  next(out) {
    const d = this.drift.next();
    this.phase = (this.phase + this.inc) % TWO_PI;
    const hum = (fastSin(this.phase) * 0.05 + fastSin(2 * this.phase) * 0.02) * d;
    for (let c = 0; c < 2; c++) {
      const air = this.lp[c].next(this.pink[c].next(white()) + this.brown[c].next(white()) * 0.35);
      const y = air * 1.3 * d + hum;
      out[c] = y * 0.95;
      out[c + 2] = y * 0.05;
    }
  }
}

// Vacuum: a motor's whirr. Band-passed air noise, plus a motor tone (about 140 Hz with harmonics
// that get quieter) whose speed wobbles slightly and irregularly, and a soft high whine.
class Vacuum {
  constructor() {
    this.pink = [new Pink(), new Pink()];
    this.air = [new Biquad("bandpass", 1100, 0.6), new Biquad("bandpass", 1100, 0.6)];
    this.body = [new Biquad("lowpass", 500, 0.7), new Biquad("lowpass", 500, 0.7)];
    this.wobble = new Drift(-1, 1, 0.4, 1.6);
    this.phase = 0;
    this.whinePhase = 0;
    this.harmonics = [1, 0.5, 0.33, 0.22, 0.14, 0.09].map((a) => a * 0.1);
  }

  next(out) {
    const speed = 1 + 0.006 * this.wobble.next();
    this.phase = (this.phase + (TWO_PI * 140 * speed) / sampleRate) % TWO_PI;
    this.whinePhase = (this.whinePhase + (TWO_PI * 1180 * speed) / sampleRate) % TWO_PI;
    let motor = 0;
    // The harmonics from one sine and cosine: sin((k+1)x) = 2 cos(x) sin(kx) − sin((k−1)x).
    const c2 = 2 * fastCos(this.phase);
    let prev = 0;
    let cur = fastSin(this.phase);
    for (let k = 0; k < this.harmonics.length; k++) {
      motor += cur * this.harmonics[k];
      const next = c2 * cur - prev;
      prev = cur;
      cur = next;
    }
    motor += fastSin(this.whinePhase) * 0.012;
    for (let c = 0; c < 2; c++) {
      const p = this.pink[c].next(white());
      const y = this.air[c].next(white()) * 0.55 + this.body[c].next(p) * 0.9 + motor;
      out[c] = y * 0.94;
      out[c + 2] = y * 0.06;
    }
  }
}

// The generated sounds, by the id focus-sound.js uses.
const SOUNDS = {
  fan: () => new Fan(),
  vacuum: () => new Vacuum(),
};

// One node plays one sound (processorOptions.type). Two stereo outputs:
// 0 is dry, 1 goes to the reverb. A "stopAt" message (an audio clock time, sent with the fade-out)
// ends it once the fade is over: it then tells the page ("ended") and stops running, so nothing keeps
// working in silence.
class FocusAmbientProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options.processorOptions || {};
    const make = SOUNDS[opts.type] || SOUNDS.fan;
    this.sound = make();
    this.stopAt = Infinity;
    this.frame = [0, 0, 0, 0];
    this.port.onmessage = (event) => {
      if (event.data && typeof event.data.stopAt === "number") this.stopAt = event.data.stopAt;
    };
  }

  process(inputs, outputs) {
    if (currentTime >= this.stopAt) {
      // Said once: a node with an input (the limiter) can still be called after it has ended.
      if (!this.ended) this.port.postMessage("ended");
      this.ended = true;
      return false;
    }
    const dry = outputs[0];
    const wet = outputs[1];
    const frame = this.frame;
    const n = dry[0].length;
    for (let i = 0; i < n; i++) {
      this.sound.next(frame);
      dry[0][i] = frame[0];
      dry[1][i] = frame[1];
      if (wet) {
        wet[0][i] = frame[2];
        wet[1][i] = frame[3];
      }
    }
    return true;
  }
}

registerProcessor("focus-ambient", FocusAmbientProcessor);

// ---------- recordings: the loop store and the loop player ----------

// The recorded sounds' loops, by id: { channels: [Int16Array, …], length } (one or two channels, each
// already crossfaded so its last sample runs straight into its first). Kept here, on the audio thread,
// so a layer can stop (pause, Preview's Stop) and start again without the page sending it again. Every
// processor of this AudioContext runs in the same scope, so they all see the same store. focus-sound.js
// fills and empties it through a "focus-store" node: { store: id, channels } (the arrays are handed
// over, not copied) and { free: id } (when the sound's tile is turned off).
const LOOPS = new Map();
const INT16_SCALE = 1 / 32768;

// Only a mailbox for the store: it never makes sound, so it stops being processed at once. Its port
// keeps receiving messages for as long as the page keeps the node.
class FocusStoreProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.port.onmessage = (event) => {
      const data = event.data || {};
      if (typeof data.store === "string" && Array.isArray(data.channels) && data.channels.length) {
        LOOPS.set(data.store, { channels: data.channels, length: data.channels[0].length });
        this.port.postMessage({ stored: data.store });
      } else if (typeof data.free === "string") {
        LOOPS.delete(data.free);
      }
    };
  }

  process() {
    return false;
  }
}

registerProcessor("focus-store", FocusStoreProcessor);

// One node plays one recording's loop (processorOptions.id), from processorOptions.offset (0–1 of the
// loop: a random place, so every start sounds fresh), as one stereo output (a mono loop on both
// sides). If the loop isn't in the store (freed while this node was still fading out) it plays
// silence. Stops like the generated sounds: a "stopAt" message, then "ended".
class FocusLoopProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options.processorOptions || {};
    this.id = opts.id;
    this.offset = Math.min(1, Math.max(0, Number(opts.offset) || 0));
    this.pos = -1; // set on the first block, once the loop's length is known
    this.stopAt = Infinity;
    this.port.onmessage = (event) => {
      if (event.data && typeof event.data.stopAt === "number") this.stopAt = event.data.stopAt;
    };
  }

  process(inputs, outputs) {
    if (currentTime >= this.stopAt) {
      if (!this.ended) this.port.postMessage("ended");
      this.ended = true;
      return false;
    }
    const loop = LOOPS.get(this.id);
    if (!loop) return true; // the output stays silent
    const out = outputs[0];
    const left = loop.channels[0];
    const right = loop.channels[1] || left;
    const length = loop.length;
    if (this.pos < 0 || this.pos >= length) this.pos = Math.floor(this.offset * length) % length;
    let pos = this.pos;
    const outL = out[0];
    const outR = out[1] || out[0];
    for (let i = 0; i < outL.length; i++) {
      outL[i] = left[pos] * INT16_SCALE;
      outR[i] = right[pos] * INT16_SCALE;
      if (++pos === length) pos = 0;
    }
    this.pos = pos;
    return true;
  }
}

registerProcessor("focus-loop", FocusLoopProcessor);

// The limiter on the whole mix (focus-sound.js puts it after the master volume). It looks 3 ms ahead:
// for every sample it knows the loudest peak about to come and turns the volume down just enough,
// just in time, so the output never goes over CEILING (about −3 dBFS). Below that it changes nothing
// at all, so at normal settings it can't be heard; with many loud layers it only shaves the peaks.
// Releases over about 120 ms. Stops like the sounds ("stopAt").
const LIMITER_CEILING = 0.7;
const LIMITER_LOOKAHEAD_S = 0.003;

class FocusLimiterProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.look = Math.max(1, Math.round(LIMITER_LOOKAHEAD_S * sampleRate));
    this.delay = [new Float32Array(this.look), new Float32Array(this.look)];
    this.pos = 0;
    // The smallest gain needed over the next `look` samples: a queue of (sample number, gain) that
    // only keeps gains smaller than everything after them, so the front is always the minimum.
    const size = this.look + 2;
    this.qGain = new Float64Array(size);
    this.qAt = new Float64Array(size);
    this.qHead = 0;
    this.qTail = 0;
    this.size = size;
    this.n = 0;
    this.gain = 1;
    this.attack = 1 - Math.exp(-1 / (0.0008 * sampleRate));
    this.release = 1 - Math.exp(-1 / (0.12 * sampleRate));
    this.stopAt = Infinity;
    this.port.onmessage = (event) => {
      if (event.data && typeof event.data.stopAt === "number") this.stopAt = event.data.stopAt;
    };
  }

  process(inputs, outputs) {
    if (currentTime >= this.stopAt) {
      // Said once: a node with an input (the limiter) can still be called after it has ended.
      if (!this.ended) this.port.postMessage("ended");
      this.ended = true;
      return false;
    }
    const input = inputs[0];
    const output = outputs[0];
    const inL = input[0];
    const inR = input[1] || input[0];
    const outL = output[0];
    const outR = output[1] || output[0];
    const frames = outL.length;
    const { size, look } = this;
    for (let i = 0; i < frames; i++) {
      const l = inL ? inL[i] : 0;
      const r = inR ? inR[i] : 0;
      const peak = Math.max(Math.abs(l), Math.abs(r));
      const needed = peak > LIMITER_CEILING ? LIMITER_CEILING / peak : 1;
      const n = this.n++;
      while (this.qTail > this.qHead && this.qGain[(this.qTail - 1) % size] >= needed) this.qTail--;
      this.qGain[this.qTail % size] = needed;
      this.qAt[this.qTail % size] = n;
      this.qTail++;
      while (this.qAt[this.qHead % size] <= n - look) this.qHead++;
      const target = this.qGain[this.qHead % size];
      this.gain += (target - this.gain) * (target < this.gain ? this.attack : this.release);
      const dl = this.delay[0][this.pos];
      const dr = this.delay[1][this.pos];
      this.delay[0][this.pos] = l;
      this.delay[1][this.pos] = r;
      this.pos = (this.pos + 1) % look;
      // A last guard for the tiny overshoot while the gain is still catching up.
      outL[i] = Math.max(-0.98, Math.min(0.98, dl * this.gain));
      outR[i] = Math.max(-0.98, Math.min(0.98, dr * this.gain));
    }
    return true;
  }
}

registerProcessor("focus-limiter", FocusLimiterProcessor);
