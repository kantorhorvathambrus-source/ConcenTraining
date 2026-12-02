// Focus sound: a mix of background sounds that plays during focus time (see "Focus sound" in the
// README). Built with the Web Audio API (the browser's built-in sound engine). When and whether it
// plays is decided in app.js (updateFocusSound); this file makes the sound, mixes it and fades it in
// and out.
//
// The mix: at most one noise and any number of Ambient sounds, each a layer with its own volume.
// - Noise (brown, pink, white, green): generated. Steady, so a few seconds are generated once into an
//   AudioBuffer (a block of samples kept in memory) and looped. The end of the buffer is crossfaded
//   into its start, so the loop point has no click.
// - Recorded Ambient sounds (rain, thunder, birds, … airplane; FOCUS_RECORDINGS): real recordings in
//   audio/, downloaded only when one is needed (its tile turned on, or Preview or a session starting
//   with it on), then kept in the browser's cache by sw.js. Each is decoded once, its end crossfaded
//   into its start, converted to 16-bit samples and handed to the worklet, which loops it without a
//   gap. Thunder is different: separate rolls, played now and then (see the thunder part below).
// - Fan and Vacuum: generated live, sample by sample, by an AudioWorklet (js/focus-sound-worklet.js,
//   which runs on the browser's audio thread).
//
// The chain: every layer has its own gain (its volume); Fan and Vacuum also send a little to one
// shared reverb (a ConvolverNode with a short room generated in code). The recordings have none: they
// already carry their real space. Everything meets in the master gain (the Volume slider), then a
// limiter (in the worklet) that keeps the sum from clipping, then the fade gain (fading the whole mix
// in and out), then the speakers. Every start, stop and change is a short gain ramp, never a jump.

const FOCUS_NOISES = ["brown", "pink", "white", "green"];
// In the order of the setup screen's tiles and volume rows. Adding a sound: see the README.
const FOCUS_AMBIENTS = [
  "rain", "thunder", "birds", "wind", "leaves", "fire", "waves", "stream", "crickets", "cafe", "study", "purr",
  "train", "airplane", "fan", "vacuum",
];
// The recordings (CC0, from freesound.org; see "Sound credits" in the README), in audio/. A new
// version of a file gets a new name (-v2), and the same name goes into AUDIO_FILES in sw.js.
//   loop: the loop's length in seconds. The file holds `crossfade` seconds more: what followed the
//         loop's end in the original, blended into the loop's start when it's built (loopSamples).
//   rolls (thunder): [start, length] of each roll in the file, in seconds.
const FOCUS_RECORDINGS = {
  rain: { file: "rain-v1.m4a", loop: 49.5, crossfade: 3 },
  thunder: { file: "thunder-v1.m4a", rolls: [[0.25, 6.5], [7.25, 6]] },
  birds: { file: "birds-v1.m4a", loop: 90, crossfade: 3 },
  wind: { file: "wind-v1.m4a", loop: 56, crossfade: 3 },
  leaves: { file: "leaves-v1.m4a", loop: 26, crossfade: 3 },
  fire: { file: "fire-v1.m4a", loop: 45, crossfade: 3 },
  waves: { file: "waves-v1.m4a", loop: 90, crossfade: 4 },
  stream: { file: "stream-v1.m4a", loop: 60, crossfade: 3 },
  crickets: { file: "crickets-v1.m4a", loop: 56, crossfade: 3 },
  cafe: { file: "cafe-v1.m4a", loop: 90, crossfade: 3 },
  study: { file: "study-v1.m4a", loop: 90, crossfade: 3 },
  purr: { file: "purr-v1.m4a", loop: 25.8, crossfade: 2 },
  train: { file: "train-v1.m4a", loop: 60.01, crossfade: 0.5 },
  airplane: { file: "airplane-v1.m4a", loop: 87, crossfade: 3 },
};
// The worklet next to this file, and the audio folder next to the js folder, wherever the page that
// loads this file is.
const FOCUS_WORKLET_URL = new URL("focus-sound-worklet.js", document.currentScript.src).href;
const FOCUS_AUDIO_URL = new URL("../audio/", document.currentScript.src).href;
const FOCUS_VOLUME_DEFAULT = 55; // the master (Volume slider), %
const FOCUS_LAYER_DEFAULT = 70; // a layer turned on for the first time, %
const FOCUS_VOLUME_MIN = 5;
const FOCUS_VOLUME_MAX = 100;
const FOCUS_VOLUME_STEP = 5;
const FOCUS_LAYER_FADE_S = 0.3; // a layer turned on or off, or a noise changed, while the mix plays
const FOCUS_LATE_FADE_S = 2; // a recording that finished loading while the mix plays fades in over this
const NOISE_SECONDS = 8; // the length of a noise's loop. Long enough that no pattern can be heard.
const NOISE_CROSSFADE_SECONDS = 0.5; // the end blends into the start over this long
const REVERB_SECONDS = 0.5; // the generated room's length (its tail is about 55 dB down by then)
const REVERB_RETURN = 0.6; // how much of the reverb comes back into the mix
// Thunder: the first roll 3–10 s after the layer starts, then one every 20–90 s. Each roll: a random
// gain (±3 dB), place (±0.5 between left and right) and speed (0.92–1.05: a little lower or higher,
// longer or shorter), and never the same roll twice in a row. Rolls are scheduled on the audio clock
// THUNDER_AHEAD_S ahead (a timer tops that up; browsers slow timers down in the background, the audio
// clock never), and every roll not yet heard is cancelled whenever the layer stops.
const THUNDER_FIRST_S = [3, 10];
const THUNDER_GAP_S = [20, 90];
const THUNDER_GAIN_DB = 3;
const THUNDER_PAN = 0.5;
const THUNDER_RATE = [0.92, 1.05];
const THUNDER_AHEAD_S = 600;
const THUNDER_REFILL_MS = 60000;
// The level of each layer at 100% (with the master at 100%): for a noise on a buffer at an RMS
// (average level) of 1, for a recording on its file, for Fan and Vacuum on the worklet's raw output,
// reverb included. The noises are about −22 LUFS at 100% (LUFS: loudness as ears hear it, the
// EBU R128 measure); every recording is set to −22 LUFS there, measured over its whole loop as it's
// played, through this player (a mono recording plays on both sides, so it counts twice), and
// Thunder over each roll (so the silence between rolls makes it quieter on average). Fan and Vacuum
// were matched to the noises by ear-weighted level. 100% stays a comfortable background, well under
// the end chime (CHIME_VOLUME in app.js). Levels above 1 are fine: the recordings are stored with
// their peaks at −1 dBFS, and the limiter catches the rare peak a loud mix would push over −3 dBFS.
// See the README.
const FOCUS_LEVELS = {
  brown: 0.072, pink: 0.055, white: 0.048, green: 0.047,
  rain: 0.9016, thunder: 1.2589, birds: 0.4786, wind: 0.6457, leaves: 1.6181, fire: 2.5119, waves: 1.1092,
  stream: 1.6032, crickets: 0.4571, cafe: 0.4555, study: 2.1355, purr: 1.3662, train: 0.8035, airplane: 0.4266,
  fan: 0.181, vacuum: 0.258,
};

// Does this browser have Web Audio at all? Without it the Focus sound setting isn't shown.
function focusSoundSupported() {
  return Boolean(window.AudioContext || window.webkitAudioContext);
}

// Can this browser play the Ambient sounds? They need AudioWorklet (Chrome 66+, Safari 14.1+,
// Firefox 76+), which only works on HTTPS (or localhost). Without it the Ambient group isn't shown.
function focusAmbientSupported() {
  return focusSoundSupported() && typeof window.AudioWorkletNode === "function" && window.isSecureContext !== false;
}

// Is this Ambient sound a recording (downloaded) rather than generated?
function focusIsRecording(id) {
  return Object.prototype.hasOwnProperty.call(FOCUS_RECORDINGS, id);
}

// A saved noise from ct_prefs_v1: anything unknown is "off".
function cleanFocusNoise(value) {
  return FOCUS_NOISES.includes(value) ? value : "off";
}

// A saved volume (%): a whole step between the limits, `fallback` if it isn't a number.
function cleanFocusVolume(value, fallback = FOCUS_VOLUME_DEFAULT) {
  const n = Number(value);
  if (value === null || value === undefined || value === "" || !Number.isFinite(n)) return fallback;
  const stepped = Math.round(n / FOCUS_VOLUME_STEP) * FOCUS_VOLUME_STEP;
  return Math.min(FOCUS_VOLUME_MAX, Math.max(FOCUS_VOLUME_MIN, stepped));
}

// The saved mixer (focusMix in ct_prefs_v1): { rain: { on: true, volume: 40 }, … }. A sound is in it
// once it has been turned on; turned off, it keeps its volume for next time. Unknown sounds and bad
// values are dropped.
function cleanFocusMix(value) {
  const mix = {};
  if (!value || typeof value !== "object") return mix;
  for (const id of FOCUS_AMBIENTS) {
    const entry = value[id];
    if (!entry || typeof entry !== "object") continue;
    mix[id] = { on: entry.on === true, volume: cleanFocusVolume(entry.volume, FOCUS_LAYER_DEFAULT) };
  }
  return mix;
}

// A layer's gain at a volume in %. Squared, because ears hear loudness that way: 40% then sounds about
// halfway, not nearly as loud as 100%. The master is squared the same way (focusMasterGain).
function focusLayerGain(id, volume) {
  const v = cleanFocusVolume(volume, FOCUS_LAYER_DEFAULT) / 100;
  return (FOCUS_LEVELS[id] || 0) * v * v;
}

function focusMasterGain(volume) {
  const v = cleanFocusVolume(volume) / 100;
  return v * v;
}

function focusRandom([lo, hi]) {
  return lo + Math.random() * (hi - lo);
}

// A two-pole filter (the RBJ "audio EQ cookbook" biquad), "lowpass" or "highpass", as a function
// that takes one sample and returns one.
function biquad(kind, hz, q, sampleRate) {
  const w0 = (2 * Math.PI * hz) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const cos = Math.cos(w0);
  const a0 = 1 + alpha;
  const b0 = (kind === "lowpass" ? (1 - cos) / 2 : (1 + cos) / 2) / a0;
  const b1 = (kind === "lowpass" ? 1 - cos : -(1 + cos)) / a0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => {
    const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

// One channel of noise, `length` samples long (normalised later, in generateNoise).
//   white: every sample random, all frequencies equally strong (the brightest).
//   pink:  Paul Kellet's filter on white noise: each octave equally strong (softer, like rain).
//   brown: white noise run through a leaky integrator, so low frequencies dominate (the deepest,
//          like a distant waterfall), with a 20 Hz high-pass so no inaudible rumble eats headroom.
//   green: pink noise through a gentle band (a 180 Hz high-pass and a 1400 Hz low-pass, both soft),
//          so the middle frequencies around 500 Hz dominate: softer than pink, like a forest.
// The extra samples past the loop length are what the start is crossfaded with (see generateNoise).
function noiseChannel(type, sampleRate, length) {
  const out = new Float32Array(length);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0; // pink filter state
  let brown = 0; // the leaky integrator
  let lastIn = 0, lastOut = 0; // the high-pass
  const leak = 0.02 * (44100 / sampleRate); // the same deep sound at 44.1 and 48 kHz
  const hp = 1 - (2 * Math.PI * 20) / sampleRate;
  const greenHp = biquad("highpass", 180, 0.6, sampleRate);
  const greenLp = biquad("lowpass", 1400, 0.6, sampleRate);
  // A few seconds run first and are thrown away, so the filters have settled when the loop starts.
  const warmup = Math.round(sampleRate * 2);
  for (let i = -warmup; i < length; i++) {
    const white = Math.random() * 2 - 1;
    let x = white;
    if (type === "pink" || type === "green") {
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      x = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
      b6 = white * 0.115926;
      if (type === "green") x = greenLp(greenHp(x));
    } else if (type === "brown") {
      brown = (brown + leak * white) / (1 + leak);
      const y = brown - lastIn + hp * lastOut;
      lastIn = brown;
      lastOut = y;
      x = y;
    }
    if (i >= 0) out[i] = x;
  }
  return out;
}

// The loop: `channels` channels of NOISE_SECONDS each, every channel its own random noise (stereo
// sounds wider and calmer on headphones), normalised to an RMS of 1. The first
// NOISE_CROSSFADE_SECONDS fade from the samples that follow the loop's end into the loop's own,
// with an equal-power curve (no dip in loudness). So when the loop jumps from its last sample back
// to its first, the sound carries on as if it had never jumped.
function generateNoise(type, sampleRate, channels) {
  const length = Math.round(sampleRate * NOISE_SECONDS);
  const fade = Math.round(sampleRate * NOISE_CROSSFADE_SECONDS);
  const data = [];
  for (let c = 0; c < channels; c++) {
    const raw = noiseChannel(type, sampleRate, length + fade);
    const loop = raw.subarray(0, length);
    for (let i = 0; i < fade; i++) {
      const w = (i / fade) * (Math.PI / 2);
      loop[i] = raw[i] * Math.sin(w) + raw[length + i] * Math.cos(w);
    }
    let sum = 0;
    for (let i = 0; i < length; i++) sum += loop[i] * loop[i];
    const scale = 1 / Math.sqrt(sum / length || 1);
    for (let i = 0; i < length; i++) loop[i] *= scale;
    data.push(loop);
  }
  return data;
}

// A decoded recording (an AudioBuffer: the loop plus `crossfadeSeconds` of what followed it) as the
// loop the worklet plays: one Int16Array per channel, `loopSeconds` long, whose first
// `crossfadeSeconds` blend from what followed the loop's end into the loop's own start (equal power,
// as in generateNoise). Built from the decoded samples themselves and the loop's length in seconds,
// so it's seamless whatever the browser's decoder does with the few silent samples an AAC file
// carries at its start and end. The files peak at −1 dBFS at most, crossfade included, so the
// clamp to 16 bits never has anything to cut (it's only a guard).
function loopSamples(buffer, loopSeconds, crossfadeSeconds) {
  const sr = buffer.sampleRate;
  const length = Math.min(buffer.length, Math.round(loopSeconds * sr));
  const fade = Math.max(0, Math.min(Math.round(crossfadeSeconds * sr), buffer.length - length));
  const channels = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    const out = new Int16Array(length);
    for (let i = 0; i < length; i++) {
      let v = data[i];
      if (i < fade) {
        const w = ((i + 0.5) / fade) * (Math.PI / 2);
        v = data[i] * Math.sin(w) + data[length + i] * Math.cos(w);
      }
      out[i] = Math.max(-32768, Math.min(32767, Math.round(v * 32768)));
    }
    channels.push(out);
  }
  return channels;
}

// decodeAudioData as a promise, also in browsers that only have the callback form.
function decodeAudio(ctx, bytes) {
  return new Promise((resolve, reject) => {
    const result = ctx.decodeAudioData(bytes, resolve, reject);
    if (result && typeof result.then === "function") result.then(resolve, reject);
  });
}

// The reverb's room, generated once per AudioContext: a few early reflections (5–60 ms, like nearby
// walls), then a dense tail that dies away in about 0.5 s, its highs dying faster than its lows, as in
// a real space. Each ear gets its own random room, so it sounds wide.
function makeRoomImpulse(ctx) {
  const sr = ctx.sampleRate;
  const length = Math.round(sr * REVERB_SECONDS);
  const buffer = ctx.createBuffer(2, length, sr);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    for (let k = 0; k < 8; k++) {
      const t = 0.005 + Math.random() * 0.055;
      data[Math.round(t * sr)] += (Math.random() < 0.5 ? -1 : 1) * 0.6 * (1 - t / 0.08);
    }
    let lp = 0;
    for (let i = Math.round(0.01 * sr); i < length; i++) {
      const t = i / sr;
      const a = 0.85 - 0.7 * (t / REVERB_SECONDS); // the low-pass closes as the tail dies
      lp += a * (Math.random() * 2 - 1 - lp);
      const fadeIn = Math.min(1, (t - 0.01) / 0.02);
      data[i] += lp * Math.exp(-t / 0.08) * 0.5 * fadeIn;
    }
  }
  return buffer;
}

// The player. getContext returns the page's AudioContext (made and unlocked by a tap in app.js), or
// null when there's none yet. setMix() says what the mix is; start() fades it in and stop() fades it
// out. While it plays, setMix() and setMaster() change it at once: a layer turned on fades in, one
// turned off fades out, the others play on undisturbed. Stopped, every node is stopped and
// disconnected, so nothing runs while it's silent.
// onLoadState(id, state) tells app.js how a recording's download is going: "loading", "ready",
// "failed" (download or decoding failed: app.js turns the tile off and says so) or "idle" (freed).
// If the worklet module can't be loaded (an old browser, or a failed download), the noise still plays
// (straight to the master, without the limiter: one noise alone can't clip) and Ambient layers stay
// silent.
function createFocusSoundPlayer(getContext, { onLoadState = () => {} } = {}) {
  // The noise buffer of the noise picked now, "type|sampleRate" → AudioBuffer. Only one is kept:
  // building another drops the old one (a layer that's still fading out keeps its own until it stops).
  const buffers = new Map();
  const modules = new WeakMap(); // ctx → promise: true once the worklet is loaded, false if it can't be
  const rooms = new WeakMap(); // ctx → the reverb's impulse (AudioBuffer)
  const stores = new WeakMap(); // ctx → the "focus-store" node that fills and empties the worklet's loops
  // The recordings that are loading or loaded: id → { ctx, state: "loading" | "ready", promise,
  // cancelled, buffer (thunder only: its rolls stay an AudioBuffer) }. A loop's samples live in the
  // worklet once loaded, not here.
  const recordings = new Map();
  const storeWaits = new Map(); // id → resolve, until the worklet confirms it has stored the loop
  let decodeQueue = Promise.resolve(); // one decoding at a time, so memory never peaks for several
  // noise: "off" or a noise; ambients: { id: volume } of the Ambient layers that are on.
  let mix = { noise: "off", noiseVolume: FOCUS_LAYER_DEFAULT, ambients: {} };
  let master = FOCUS_VOLUME_DEFAULT;
  let want = false; // start() was called, and stop() not since
  let pending = null; // a start waiting for the worklet module
  let chain = null; // the mix that's playing (or fading out)

  const loadModule = (ctx) => {
    if (!focusAmbientSupported() || !ctx.audioWorklet) return Promise.resolve(false);
    if (!modules.has(ctx)) {
      const loading = ctx.audioWorklet.addModule(FOCUS_WORKLET_URL).then(
        () => true,
        () => {
          modules.delete(ctx); // tried again next time
          return false;
        },
      );
      modules.set(ctx, loading);
    }
    return modules.get(ctx);
  };

  // From the param's value right now to target, in a straight line over seconds. The ramp needs a
  // starting point at "now": without one it would start from the end of the last ramp, so a fade
  // that begins long after the previous one ended would jump halfway down at once.
  const rampTo = (param, ctx, target, seconds) => {
    const now = ctx.currentTime;
    const current = param.value; // read before cancelling: it's where a ramp under way has got to
    if (typeof param.cancelAndHoldAtTime === "function") param.cancelAndHoldAtTime(now);
    else param.cancelScheduledValues(now);
    param.setValueAtTime(current, now);
    param.linearRampToValueAtTime(target, now + Math.max(0.01, seconds));
  };

  // Calls fn once the audio clock reaches `when`, by a silent one-sample source connected to `node`
  // (the audio clock runs on in the background, where timers are slowed down).
  const atAudioTime = (ctx, node, when, fn) => {
    const clock = ctx.createBufferSource();
    clock.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    clock.connect(node);
    clock.onended = () => {
      clock.disconnect();
      fn();
    };
    clock.start(Math.max(ctx.currentTime, when));
  };

  const bufferFor = (ctx, type) => {
    const key = `${type}|${ctx.sampleRate}`;
    if (!buffers.has(key)) {
      buffers.clear();
      const data = generateNoise(type, ctx.sampleRate, 2);
      const buffer = ctx.createBuffer(data.length, data[0].length, ctx.sampleRate);
      data.forEach((channel, c) => buffer.getChannelData(c).set(channel));
      buffers.set(key, buffer);
    }
    return buffers.get(key);
  };

  // ---------- recordings: download, decode, hand over, free ----------

  const storeFor = (ctx) => {
    if (!stores.has(ctx)) {
      const node = new AudioWorkletNode(ctx, "focus-store", { numberOfInputs: 0, numberOfOutputs: 1 });
      node.port.onmessage = (event) => {
        const id = event.data && event.data.stored;
        if (storeWaits.has(id)) {
          storeWaits.get(id)();
          storeWaits.delete(id);
        }
      };
      stores.set(ctx, node);
    }
    return stores.get(ctx);
  };

  // Downloads and decodes one recording (in decodeQueue), then puts a loop into the worklet's store
  // or keeps Thunder's rolls. Nothing is kept if it was freed meanwhile (rec.cancelled).
  const loadRecording = async (ctx, id, rec) => {
    const info = FOCUS_RECORDINGS[id];
    const response = await fetch(FOCUS_AUDIO_URL + info.file);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = await response.arrayBuffer();
    if (rec.cancelled) return;
    const decoded = await decodeAudio(ctx, bytes);
    if (rec.cancelled) return;
    if (info.rolls) {
      rec.buffer = decoded;
      return;
    }
    const channels = loopSamples(decoded, info.loop, info.crossfade);
    const stored = new Promise((resolve) => storeWaits.set(id, resolve));
    storeFor(ctx).port.postMessage({ store: id, channels }, channels.map((c) => c.buffer));
    await stored;
  };

  // The recording, loading it if it isn't loaded (or loading) for this context yet. Resolves true
  // once it's ready, false if it failed or was freed meanwhile.
  const ensureRecording = (ctx, id) => {
    const known = recordings.get(id);
    if (known && known.ctx === ctx) return known.promise;
    if (known) freeRecording(id); // made for another AudioContext: start again
    const rec = { ctx, state: "loading", cancelled: false, buffer: null };
    recordings.set(id, rec);
    onLoadState(id, "loading");
    rec.promise = loadModule(ctx)
      .then((ok) => {
        if (!ok) throw new Error("no worklet");
        const job = decodeQueue.then(() => (rec.cancelled ? undefined : loadRecording(ctx, id, rec)));
        decodeQueue = job.catch(() => {});
        return job;
      })
      .then(
        () => {
          if (rec.cancelled) return false;
          rec.state = "ready";
          onLoadState(id, "ready");
          return true;
        },
        () => {
          if (rec.cancelled) return false;
          recordings.delete(id);
          storeWaits.delete(id);
          onLoadState(id, "failed");
          return false;
        },
      );
    return rec.promise;
  };

  // Frees a recording: the worklet drops the loop (a layer still fading out on it goes silent), and
  // a download or decoding under way is thrown away when it finishes.
  const freeRecording = (id) => {
    const rec = recordings.get(id);
    if (!rec) return;
    rec.cancelled = true;
    recordings.delete(id);
    storeWaits.delete(id);
    if (rec.state === "ready" && !rec.buffer && stores.has(rec.ctx)) stores.get(rec.ctx).port.postMessage({ free: id });
    rec.buffer = null;
    onLoadState(id, "idle");
  };

  const readyRecording = (ctx, id) => {
    const rec = recordings.get(id);
    return rec && rec.ctx === ctx && rec.state === "ready" ? rec : null;
  };

  // ---------- the chain and its layers ----------

  // The shared reverb, made when Fan or Vacuum first joins: their wet outputs → wetBus → convolver →
  // master.
  const ensureReverb = (c) => {
    if (c.wetBus) return;
    if (!rooms.has(c.ctx)) rooms.set(c.ctx, makeRoomImpulse(c.ctx));
    c.convolver = c.ctx.createConvolver();
    c.convolver.buffer = rooms.get(c.ctx);
    c.wetBus = c.ctx.createGain();
    c.wetBus.gain.value = REVERB_RETURN;
    c.wetBus.connect(c.convolver);
    c.convolver.connect(c.master);
  };

  const buildChain = (ctx, withWorklet) => {
    const c = { ctx, withWorklet, layers: new Map(), stopping: false, limiter: null, wetBus: null, convolver: null };
    c.fade = ctx.createGain();
    c.fade.gain.value = 0;
    c.fade.connect(ctx.destination);
    c.master = ctx.createGain();
    c.master.gain.value = focusMasterGain(master);
    if (withWorklet) {
      try {
        c.limiter = new AudioWorkletNode(ctx, "focus-limiter", {
          numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit",
        });
        c.master.connect(c.limiter);
        c.limiter.connect(c.fade);
      } catch {
        c.limiter = null;
        c.withWorklet = false;
      }
    }
    if (!c.limiter) c.master.connect(c.fade);
    return c;
  };

  // Thunder: schedules rolls on the audio clock up to THUNDER_AHEAD_S ahead, from a first roll
  // 3–10 s from now. layer.rolls: every roll not finished yet (source → its start time), so stopping
  // the layer can cancel them all.
  const startThunder = (c, layer, buffer) => {
    const { ctx } = c;
    const rolls = FOCUS_RECORDINGS.thunder.rolls;
    layer.rolls = new Map();
    let last = -1;
    let next = ctx.currentTime + focusRandom(THUNDER_FIRST_S);
    const scheduleRoll = (when) => {
      let k = Math.floor(Math.random() * rolls.length);
      if (rolls.length > 1 && k === last) k = (k + 1 + Math.floor(Math.random() * (rolls.length - 1))) % rolls.length;
      last = k;
      const [offset, duration] = rolls[k];
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = focusRandom(THUNDER_RATE);
      const gain = ctx.createGain();
      gain.gain.value = 10 ** (focusRandom([-THUNDER_GAIN_DB, THUNDER_GAIN_DB]) / 20);
      source.connect(gain);
      let out = gain;
      if (typeof ctx.createStereoPanner === "function") {
        const panner = ctx.createStereoPanner();
        panner.pan.value = focusRandom([-THUNDER_PAN, THUNDER_PAN]);
        gain.connect(panner);
        out = panner;
      }
      out.connect(layer.gains[0]);
      source.onended = () => {
        layer.rolls.delete(source);
        source.disconnect();
        gain.disconnect();
        if (out !== gain) out.disconnect();
      };
      source.start(when, offset, duration);
      layer.rolls.set(source, when);
    };
    const fill = () => {
      if (layer.stopping) return;
      while (next < ctx.currentTime + THUNDER_AHEAD_S) {
        scheduleRoll(next);
        next += focusRandom(THUNDER_GAP_S);
      }
      layer.timer = setTimeout(fill, THUNDER_REFILL_MS);
    };
    fill();
  };

  // A recorded layer's sound, once its recording is ready: a loop node (or Thunder's rolls) into the
  // layer's gain, which then ramps up to its volume over fadeSeconds.
  const attachRecording = (c, layer, rec, fadeSeconds) => {
    const { ctx } = c;
    layer.pending = false;
    try {
      if (rec.buffer) {
        startThunder(c, layer, rec.buffer);
      } else {
        layer.node = new AudioWorkletNode(ctx, "focus-loop", {
          numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
          processorOptions: { id: layer.id, offset: Math.random() }, // a random place in the loop
        });
        layer.node.connect(layer.gains[0]);
      }
    } catch {
      return; // no sound for this layer: the app works the same
    }
    rampTo(layer.gains[0].gain, ctx, focusLayerGain(layer.id, layer.volume), fadeSeconds);
  };

  // A new layer, its gain ramping from 0 to its volume over fadeSeconds. A recording that isn't
  // loaded yet starts silent, loads, and fades in over FOCUS_LATE_FADE_S once it's ready.
  const startLayer = (c, id, volume, fadeSeconds) => {
    const { ctx } = c;
    const layer = { id, volume, stopping: false, pending: false, gains: [] };
    try {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(c.master);
      layer.gains.push(gain);
      if (FOCUS_NOISES.includes(id)) {
        const source = ctx.createBufferSource();
        source.buffer = bufferFor(ctx, id);
        source.loop = true;
        source.connect(gain);
        source.start(0, Math.random() * NOISE_SECONDS); // a random place in the loop: every start sounds fresh
        layer.source = source;
      } else if (!c.withWorklet) {
        gain.disconnect();
        return null; // no worklet: this layer stays silent
      } else if (focusIsRecording(id)) {
        const rec = readyRecording(ctx, id);
        if (rec) {
          attachRecording(c, layer, rec, fadeSeconds);
        } else {
          layer.pending = true;
          ensureRecording(ctx, id).then((ok) => {
            const ready = ok && readyRecording(ctx, id);
            if (!ready || layer.stopping || c.stopping || c.layers.get(id) !== layer) return;
            attachRecording(c, layer, ready, FOCUS_LATE_FADE_S);
          });
        }
        return layer;
      } else {
        ensureReverb(c);
        const node = new AudioWorkletNode(ctx, "focus-ambient", {
          numberOfInputs: 0, numberOfOutputs: 2, outputChannelCount: [2, 2],
          processorOptions: { type: id },
        });
        const wetGain = ctx.createGain();
        wetGain.gain.value = 0;
        wetGain.connect(c.wetBus);
        node.connect(gain, 0);
        node.connect(wetGain, 1);
        layer.gains.push(wetGain);
        layer.node = node;
      }
    } catch {
      layer.gains.forEach((g) => g.disconnect());
      return null; // no sound for this layer: the app works the same
    }
    const target = focusLayerGain(id, volume);
    layer.gains.forEach((g) => rampTo(g.gain, ctx, target, fadeSeconds));
    return layer;
  };

  // Stops a layer at the audio clock time `end` (its gain already fading, or the whole mix fading),
  // then disconnects it. Thunder: every roll that hasn't started yet is cancelled now (it will never
  // play), one that's sounding stops with the fade.
  const endLayer = (c, layer, end) => {
    layer.stopping = true;
    const disconnect = () => layer.gains.forEach((g) => g.disconnect());
    if (layer.timer) clearTimeout(layer.timer);
    if (layer.source) {
      try {
        layer.source.stop(end);
      } catch {
        // already stopped
      }
      layer.source.onended = disconnect;
    } else if (layer.node) {
      layer.node.port.onmessage = () => {
        layer.node.disconnect();
        disconnect();
      };
      layer.node.port.postMessage({ stopAt: end });
    } else if (layer.rolls) {
      const now = c.ctx.currentTime;
      for (const [source, when] of layer.rolls) {
        try {
          source.stop(when > now ? now : end);
        } catch {
          // already stopped
        }
      }
      atAudioTime(c.ctx, layer.gains[0], end, disconnect);
    } else {
      disconnect(); // still loading: nothing sounds yet
    }
  };

  const fadeOutLayer = (c, layer, fadeSeconds) => {
    layer.gains.forEach((g) => rampTo(g.gain, c.ctx, 0, fadeSeconds));
    endLayer(c, layer, c.ctx.currentTime + fadeSeconds + 0.05);
  };

  // Makes the chain's layers match the mix: new ones fade in, removed ones fade out, a changed volume
  // follows within a moment. A noise changed to another noise crossfades.
  const applyMix = (c, fadeSeconds) => {
    const wanted = new Map();
    if (mix.noise !== "off") wanted.set(mix.noise, mix.noiseVolume);
    for (const id of FOCUS_AMBIENTS) if (id in mix.ambients) wanted.set(id, mix.ambients[id]);
    for (const [id, layer] of c.layers) {
      if (!wanted.has(id)) {
        fadeOutLayer(c, layer, fadeSeconds);
        c.layers.delete(id);
      }
    }
    for (const [id, volume] of wanted) {
      const layer = c.layers.get(id);
      if (!layer) {
        const added = startLayer(c, id, volume, fadeSeconds);
        if (added) c.layers.set(id, added);
      } else if (layer.volume !== volume) {
        layer.volume = volume;
        if (!layer.pending) layer.gains.forEach((g) => rampTo(g.gain, c.ctx, focusLayerGain(id, volume), 0.08));
      }
    }
  };

  // The whole mix fades out, then every node stops and is disconnected. A silent one-sample clock
  // tells when the fade is over.
  const stopChain = (c, fadeSeconds) => {
    c.stopping = true;
    const { ctx } = c;
    rampTo(c.fade.gain, ctx, 0, fadeSeconds);
    const end = ctx.currentTime + fadeSeconds + 0.05;
    for (const layer of c.layers.values()) endLayer(c, layer, end);
    if (c.limiter) c.limiter.port.postMessage({ stopAt: end + 0.02 });
    atAudioTime(ctx, c.fade, end + 0.03, () => {
      // The limiter's own "ended" comes a moment later; disconnecting it now is fine either way.
      [c.wetBus, c.convolver, c.master, c.limiter, c.fade].forEach((node) => node && node.disconnect());
    });
  };

  // A recording whose tile was turned off is freed once its fade-out is over (if it's still off).
  const releaseLater = (id) => {
    setTimeout(() => {
      if (!(id in mix.ambients)) freeRecording(id);
    }, (FOCUS_LAYER_FADE_S + 0.7) * 1000);
  };

  return {
    // What the mix is: { noise: "off" | a noise, noiseVolume, ambients: { id: volume } }.
    // Applied at once if it's playing. A recording that's no longer in it is freed.
    setMix(next) {
      const before = mix.ambients;
      mix = {
        noise: cleanFocusNoise(next.noise),
        noiseVolume: cleanFocusVolume(next.noiseVolume, FOCUS_LAYER_DEFAULT),
        ambients: {},
      };
      for (const id of FOCUS_AMBIENTS) {
        if (next.ambients && id in next.ambients) mix.ambients[id] = cleanFocusVolume(next.ambients[id], FOCUS_LAYER_DEFAULT);
      }
      for (const id of Object.keys(before)) {
        if (focusIsRecording(id) && !(id in mix.ambients) && recordings.has(id)) releaseLater(id);
      }
      if (chain && !chain.stopping) applyMix(chain, FOCUS_LAYER_FADE_S);
    },
    // Starts downloading a recording that's in the mix (its tile was just turned on), so it's ready
    // by the time it's heard. Needs the AudioContext (the tap that turned it on makes one).
    prepare(id) {
      const ctx = getContext();
      if (ctx && focusIsRecording(id) && id in mix.ambients) ensureRecording(ctx, id);
    },
    // "loading", "ready" or null.
    loadState(id) {
      const rec = recordings.get(id);
      return rec ? rec.state : null;
    },
    // The master volume (%), followed within a moment if it's playing.
    setMaster(percent) {
      master = cleanFocusVolume(percent);
      if (chain && !chain.stopping) rampTo(chain.master.gain, chain.ctx, focusMasterGain(master), 0.08);
    },
    // Fades the whole mix in over fadeSeconds (or back in, if it was fading out). Already playing:
    // nothing changes. The first start waits a moment for the worklet module to load. A recording
    // that isn't loaded yet doesn't hold anything up: it fades in once it's ready.
    start(fadeSeconds) {
      const ctx = getContext();
      if (!ctx) return;
      want = true;
      if (chain && !chain.stopping && chain.ctx === ctx) {
        rampTo(chain.fade.gain, ctx, 1, fadeSeconds);
        return;
      }
      if (pending) return;
      const token = {};
      pending = token;
      loadModule(ctx).then((ok) => {
        if (pending !== token) return; // stopped (or started again) meanwhile
        pending = null;
        if (!want) return;
        // A mix that's still fading out finishes on its own; the new one fades in over it.
        chain = buildChain(ctx, ok);
        applyMix(chain, 0);
        rampTo(chain.fade.gain, ctx, 1, fadeSeconds);
      });
    },
    // Fades the whole mix out over fadeSeconds, then stops everything. Not playing: nothing happens.
    stop(fadeSeconds) {
      want = false;
      pending = null;
      if (chain && !chain.stopping) stopChain(chain, fadeSeconds);
    },
    // Playing (or fading in, or about to), not fading out or stopped.
    playing() {
      return want && Boolean(pending || (chain && !chain.stopping));
    },
  };
}
