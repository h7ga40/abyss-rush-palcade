"use strict";

const pitchHz = midi => 440 * 2 ** ((midi - 69) / 12);

// Find contact anywhere along this frame's swept path within the beat window.
function meetsTarget(note, from, to, window) {
  const start = Math.max(from.time, note.time - window);
  const end = Math.min(to.time, note.time + window);
  if (start > end || from.time === to.time) return false;
  const duration = to.time - from.time;
  const dx = (from.x - note.x) / note.hitRadiusX;
  const dy = (from.y - note.y) / note.hitRadiusY;
  const vx = (to.x - from.x) / note.hitRadiusX;
  const vy = (to.y - from.y) / note.hitRadiusY;
  const speedSquared = vx * vx + vy * vy;
  const closest = speedSquared ? -(dx * vx + dy * vy) / speedSquared : 0;
  const fraction = Math.max((start - from.time) / duration, Math.min((end - from.time) / duration, closest));
  return (dx + vx * fraction) ** 2 + (dy + vy * fraction) ** 2 <= 1;
}

class VoyageAudio {
  constructor() {
    this.music = document.createElement("audio");
    this.music.crossOrigin = "anonymous";
    this.music.src = "assets/current.mp3";
    this.music.loop = true;
    this.whale = document.createElement("audio");
    this.whale.crossOrigin = "anonymous";
    this.whale.src = "assets/whale-call.mp3";
    this.whale.preload = "auto";
    this.whaleActive = false;
    this.muted = false;
  }

  unlock() {
    if (!this.context && window.AudioContext) {
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.master.gain.value = this.muted ? 0 : 0.6;
      this.master.connect(this.context.destination);
      const ambientGain = this.context.createGain();
      ambientGain.gain.value = 1.3;
      this.context.createMediaElementSource(this.music).connect(ambientGain).connect(this.master);
      this.context.createMediaElementSource(this.whale).connect(this.master);
    }
    this.context?.resume().catch(console.error);
  }

  mute(muted) {
    this.muted = this.music.muted = this.whale.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.6;
  }

  playMusic() {
    this.music.play().catch(error => {
      if (error.name !== "AbortError") console.error(error);
    });
  }

  updateWhale(offset) {
    if (offset < 0 || offset >= (this.whale.duration || 8.83)) return;
    if (this.whaleActive) return;
    this.whaleActive = true;
    this.whale.currentTime = offset;
    this.whale.play().catch(error => {
      if (error.name !== "AbortError") console.error(error);
    });
  }

  stopWhale() {
    this.whale.pause();
    this.whaleActive = false;
  }

  tone(frequency, when, duration, volume, type = "sine", output = this.master, end = frequency) {
    const context = this.context;
    if (!context) return;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, when);
    oscillator.frequency.exponentialRampToValueAtTime(end, when + duration);
    envelope.gain.setValueAtTime(0.0001, when);
    envelope.gain.exponentialRampToValueAtTime(volume, when + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(when);
    oscillator.stop(when + duration);
    if (output === this.chartBus) this.chartOscillators.add(oscillator);
    oscillator.onended = () => {
      this.chartOscillators?.delete(oscillator);
      oscillator.disconnect();
      envelope.disconnect();
    };
  }

  finish() {
    if (!this.context) return;
    const start = this.context.currentTime;
    const pitches = [392, 494, 587];
    pitches.forEach((pitch, index) => this.tone(pitch, start + index * 0.07, 0.24, 0.19));
  }

  stopChart() {
    this.chartBus?.disconnect();
    if (this.chartBus) {
      for (const oscillator of this.chartOscillators) oscillator.stop();
      this.chartOscillators.clear();
      for (const [note, when] of this.scheduledNotes) {
        if (when > this.context.currentTime) note.sounded = false;
      }
      this.scheduledNotes.clear();
    }
    this.chartBus = null;
  }

  playNote(note) {
    if (!this.chartBus || note.sounded) return;
    const now = this.context.currentTime;
    const when = Math.max(now, this.chartOrigin + note.time);
    const pitch = pitchHz(note.pitch);
    this.tone(pitch, when, 0.34, 0.27, "sine", this.chartBus);
    this.tone(pitch * 2, when, 0.22, 0.075, "sine", this.chartBus);
    this.tone(pitch * 3, when, 0.10, 0.025, "sine", this.chartBus);
    note.sounded = true;
    if (when > now) this.scheduledNotes.set(note, when);
  }

  startChart(notes, offset) {
    this.stopChart();
    const context = this.context?.state === "running" ? this.context : null;
    if (!context) {
      const origin = performance.now() / 1000 - offset;
      return () => performance.now() / 1000 - origin;
    }

    this.chartOscillators = new Set();
    this.scheduledNotes = new Map();
    this.chartBus = context.createGain();
    this.chartBus.gain.value = 1.15;
    this.chartBus.connect(this.master);
    const start = context.currentTime + 0.07;
    this.chartOrigin = start - offset;
    for (const note of notes) {
      if (note.judged && note.contact && !note.sounded) this.playNote(note);
    }
    return () => context.currentTime - start + offset;
  }
}
