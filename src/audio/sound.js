// Som posicional com WebAudio (contrato em docs/ARQUITETURA.md).
// Obs.: chamar playEvents todo quadro (mesmo com lista vazia) para atualizar os motores.
import { createBuffers } from './synth.js';

// prio: vozes mais importantes podem tomar as menos importantes; gap: intervalo mínimo entre disparos
const KINDS = {
  rifle: { gain: 0.22, prio: 1, gap: 0.05, rate: 0.14 },
  mg: { gain: 0.24, prio: 1, gap: 0.08, rate: 0.08 },
  impact: { gain: 0.16, prio: 0, gap: 0.09, rate: 0.3 },
  shell: { gain: 0.55, prio: 2, gap: 0.05, rate: 0.12 },
  cannon: { gain: 0.8, prio: 3, gap: 0.04, rate: 0.08 },
  explosion: { gain: 1.0, prio: 4, gap: 0.04, rate: 0.08 },
};
const VOICES = 16, ENGINES = 3;

export function createSound() {
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  let ctx = null, buffers = null, world = null, ui = null;
  let voices = [], engines = [];
  const last = {};
  let paused = false, lastEngines = 0;
  const ear = { x: 0, y: 1.6, z: 0 };
  let local = null, target = null; // vetores emprestados do three (clonados da posição do objeto)

  function makePanner() {
    const p = ctx.createPanner();
    // escala de maquete: o campo tem 1–2 m e o ouvinte fica a 0,5–2 m
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = 0.7;
    p.rolloffFactor = 1.1;
    p.maxDistance = 20;
    return p;
  }

  function init() {
    ctx = new Ctx({ latencyHint: 'interactive' });
    buffers = createBuffers(ctx);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    comp.connect(ctx.destination);
    world = ctx.createGain();
    world.gain.value = paused ? 0 : 0.9;
    world.connect(comp);
    ui = ctx.createGain();
    ui.gain.value = 0.35;
    ui.connect(comp);
    voices = Array.from({ length: VOICES }, (_, i) => {
      const gain = ctx.createGain(), filter = ctx.createBiquadFilter(), panner = makePanner();
      filter.type = 'lowpass';
      if (i < 3) panner.panningModel = 'HRTF'; // reservadas para canhão e explosão
      gain.connect(filter).connect(panner).connect(world);
      return { gain, filter, panner, source: null, end: 0, prio: -1, big: i < 3 };
    });
    engines = Array.from({ length: ENGINES }, () => {
      const source = ctx.createBufferSource(), gain = ctx.createGain(), panner = makePanner();
      source.buffer = buffers.engine;
      source.loop = true;
      gain.gain.value = 0;
      source.connect(gain).connect(panner).connect(world);
      source.start();
      return { source, gain, panner, id: null };
    });
  }

  function setPos(node, x, y, z) {
    if (node.positionX) {
      node.positionX.value = x; node.positionY.value = y; node.positionZ.value = z;
    } else node.setPosition(x, y, z);
  }

  function toWorld(obj, x, y, z) {
    if (!local) { local = obj.position.clone(); target = obj.position.clone(); }
    return target.copy(obj.localToWorld(local.set(x, y, z)));
  }

  function pick(prio, now) {
    const big = prio >= 3;
    let best = null;
    for (const v of voices) {
      if (v.big && !big) continue;
      if (v.end <= now) return v;
      if (v.prio <= prio && (!best || v.prio < best.prio || (v.prio === best.prio && v.end < best.end))) best = v;
    }
    return best;
  }

  function play(kind, obj, terrain, x, z, muffled) {
    const k = KINDS[kind], now = ctx.currentTime;
    if (now - (last[kind] || 0) < k.gap) return;
    const v = pick(k.prio, now);
    if (!v) return;
    last[kind] = now;
    if (v.source) { v.source.onended = null; v.source.stop(); v.source.disconnect(); }
    const list = buffers[kind];
    const source = ctx.createBufferSource();
    source.buffer = list[(Math.random() * list.length) | 0];
    source.playbackRate.value = 1 + (Math.random() - 0.5) * 2 * k.rate;
    source.connect(v.gain);
    v.source = source;
    v.prio = k.prio;
    v.end = now + source.buffer.duration / source.playbackRate.value;
    v.gain.gain.value = k.gain * (muffled ? 0.4 : 1);
    v.filter.frequency.value = muffled ? 420 : 16000;
    const w = toWorld(obj, x, terrain.heightAt(x, z) + 2, z);
    setPos(v.panner, w.x, w.y, w.z);
    source.start(now);
  }

  // Motores dos tanques visíveis mais próximos do ouvinte; o ganho decai sozinho se pararem as chamadas.
  function updateEngines(view, obj) {
    const now = ctx.currentTime;
    if (now - lastEngines < 0.12) return;
    lastEngines = now;
    let n = 0;
    for (const list of [view.own, view.enemies]) {
      for (const u of list) {
        if (u.type !== 'tank' || n >= ENGINES) continue;
        const e = engines[n++];
        const speed = Math.min(1, Math.abs(u.speedNow || 0) / 2.3);
        const w = toWorld(obj, u.x, view.terrain.heightAt(u.x, u.z) + 1.5, u.z);
        setPos(e.panner, w.x, w.y, w.z);
        e.source.playbackRate.setTargetAtTime(0.8 + speed * 0.55 + (u.id % 3) * 0.04, now, 0.25);
        e.gain.gain.cancelScheduledValues(now);
        e.gain.gain.setTargetAtTime(0.035 + speed * 0.09, now, 0.2);
        e.gain.gain.setTargetAtTime(0, now + 0.6, 0.25);
      }
    }
    for (; n < ENGINES; n++) engines[n].gain.gain.setTargetAtTime(0, now, 0.2);
  }

  function tone(type, f0, f1, start, dur, peak) {
    const osc = ctx.createOscillator(), g = ctx.createGain();
    const t = ctx.currentTime + start;
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(ui);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  const UI = {
    select: () => tone('sine', 880, 1320, 0, 0.09, 0.5),
    order: () => { tone('triangle', 520, 520, 0, 0.08, 0.6); tone('triangle', 780, 780, 0.07, 0.12, 0.6); },
    click: () => tone('square', 420, 280, 0, 0.05, 0.25),
    win: () => [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, f, i * 0.17, i === 3 ? 1.1 : 0.3, 0.8)),
    lose: () => [392, 370, 311, 196].forEach((f, i) => tone('sawtooth', f, f * 0.97, i * 0.28, i === 3 ? 1.2 : 0.35, 0.3)),
  };

  return {
    resume() {
      if (!Ctx) return;
      if (!ctx) init();
      if (ctx.state === 'suspended') ctx.resume();
    },
    setListener(camera) {
      if (!ctx) return;
      const e = camera.matrixWorld.elements;
      ear.x = e[12]; ear.y = e[13]; ear.z = e[14];
      const l = ctx.listener;
      const fl = 1 / (Math.hypot(e[8], e[9], e[10]) || 1), ul = 1 / (Math.hypot(e[4], e[5], e[6]) || 1);
      if (l.positionX) {
        l.positionX.value = ear.x; l.positionY.value = ear.y; l.positionZ.value = ear.z;
        l.forwardX.value = -e[8] * fl; l.forwardY.value = -e[9] * fl; l.forwardZ.value = -e[10] * fl;
        l.upX.value = e[4] * ul; l.upY.value = e[5] * ul; l.upZ.value = e[6] * ul;
      } else {
        l.setPosition(ear.x, ear.y, ear.z);
        l.setOrientation(-e[8] * fl, -e[9] * fl, -e[10] * fl, e[4] * ul, e[5] * ul, e[6] * ul);
      }
    },
    playEvents(events, view, fieldObject) {
      if (!ctx || paused) return;
      const terrain = view.terrain;
      fieldObject.updateWorldMatrix(true, false);
      for (const e of events) {
        if (e.type === 'shot') {
          const seen = e.team === 'blue' || view.isVisible(e.from.x, e.from.z);
          // fora da visão só o canhão é audível, abafado
          if (seen || e.weapon === 'cannon') play(e.weapon, fieldObject, terrain, e.from.x, e.from.z, !seen);
        } else if (e.type === 'impact') {
          const seen = view.isVisible(e.x, e.z);
          if (e.weapon === 'cannon') play('shell', fieldObject, terrain, e.x, e.z, !seen);
          else if (seen) play('impact', fieldObject, terrain, e.x, e.z, false);
        } else if (e.type === 'death' && e.unitType === 'tank') {
          play('explosion', fieldObject, terrain, e.x, e.z, e.team !== 'blue' && !view.isVisible(e.x, e.z));
        }
      }
      updateEngines(view, fieldObject);
    },
    ui(name) {
      if (ctx && UI[name]) UI[name]();
    },
    setPaused(value) {
      paused = !!value;
      if (ctx) world.gain.setTargetAtTime(paused ? 0 : 0.9, ctx.currentTime, 0.05);
    },
  };
}
