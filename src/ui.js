// HUD: click-to-start overlay with controls, trust indicator floating over the
// nearest cat, toasts, clock, and the journal (J) of cats met and befriended.
import * as THREE from 'three';
import { FRIEND_AT, PERSONALITY } from './npc.js';

const CSS = `
#ui { position: fixed; inset: 0; pointer-events: none; font: 14px/1.35 Georgia, 'Times New Roman', serif; color: #f6f1e6; }
#overlay { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: auto;
  background: radial-gradient(ellipse at center, rgba(10,14,20,0.35), rgba(5,8,12,0.75)); cursor: pointer; }
#overlay .card { text-align: center; max-width: 460px; padding: 28px 36px; border-radius: 14px;
  background: rgba(20,24,28,0.55); backdrop-filter: blur(6px); box-shadow: 0 10px 40px rgba(0,0,0,0.4); }
#overlay h1 { margin: 0 0 6px; font-size: 34px; font-weight: normal; letter-spacing: 1px; }
#overlay p { margin: 6px 0; opacity: 0.9; }
#overlay .keys { margin: 14px 0; display: grid; grid-template-columns: auto auto; gap: 4px 16px; text-align: left; justify-content: center; }
#overlay .keys b { font-family: ui-monospace, Menlo, monospace; font-weight: normal; background: rgba(255,255,255,0.12);
  padding: 0 6px; border-radius: 4px; }
#tag { position: absolute; transform: translate(-50%, -100%); text-align: center; transition: opacity 0.3s; opacity: 0;
  text-shadow: 0 1px 3px rgba(0,0,0,0.8); white-space: nowrap; }
#tag .bar { width: 70px; height: 5px; margin: 3px auto 0; background: rgba(0,0,0,0.4); border-radius: 3px; overflow: hidden; }
#tag .fill { height: 100%; background: linear-gradient(90deg, #e0a050, #f0d070); border-radius: 3px; }
#tag.friend .fill { background: linear-gradient(90deg, #f07090, #ffb0c0); }
#toasts { position: absolute; left: 50%; top: 18px; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 6px; }
.toast { background: rgba(15,18,22,0.6); padding: 6px 14px; border-radius: 16px; backdrop-filter: blur(4px); transition: opacity 0.8s; }
.toast.big { background: rgba(120,40,70,0.6); font-size: 16px; }
#hud { position: absolute; left: 16px; bottom: 14px; opacity: 0.85; text-shadow: 0 1px 3px rgba(0,0,0,0.8); }
#journal { position: absolute; right: 24px; top: 50%; transform: translateY(-50%); width: 320px; padding: 16px 20px;
  background: rgba(30,26,20,0.82); border-radius: 10px; box-shadow: 0 8px 30px rgba(0,0,0,0.5); display: none;
  border: 1px solid rgba(240,220,180,0.25); }
#journal h2 { margin: 0 0 8px; font-weight: normal; font-size: 20px; }
#journal .row { display: flex; justify-content: space-between; padding: 4px 0; border-bottom: 1px solid rgba(255,255,255,0.08); }
#journal .row small { opacity: 0.7; display: block; }
#journal .unknown { opacity: 0.45; }
`;

export class UI {
  constructor() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const root = this.root = document.createElement('div'); root.id = 'ui';
    root.innerHTML = `
      <div id="tag"><div class="name"></div><div class="bar"><div class="fill"></div></div></div>
      <div id="toasts"></div>
      <div id="hud"></div>
      <div id="journal"></div>
      <div id="overlay"><div class="card">
        <h1>The Long Grass</h1>
        <p>You are a cat. Somewhere in these meadows ten others are living their lives.</p>
        <p>Earn their trust: move gently, sit near them, speak softly. Never charge.</p>
        <div class="keys">
          <b>W A S D</b><span>walk</span><b>Shift</b><span>run</span><b>Mouse</b><span>look (wheel zooms)</span>
          <b>M</b><span>meow</span><b>C</b><span>sit / stand</span><b>J</b><span>journal</span><b>Esc</b><span>pause</span>
        </div>
        <p><i>Click to begin</i></p>
      </div></div>`;
    document.body.appendChild(root);
    this.tag = root.querySelector('#tag');
    this.tagName = this.tag.querySelector('.name');
    this.tagFill = this.tag.querySelector('.fill');
    this.toasts = root.querySelector('#toasts');
    this.hud = root.querySelector('#hud');
    this.journal = root.querySelector('#journal');
    this.overlay = root.querySelector('#overlay');
    this.journalOpen = false;
    this.log = [];
  }

  showOverlay(on) { this.overlay.style.display = on ? 'flex' : 'none'; }

  toast(text, big = false) {
    this.log.push(text);
    const el = document.createElement('div');
    el.className = 'toast' + (big ? ' big' : '');
    el.textContent = text;
    this.toasts.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; }, big ? 4500 : 3200);
    setTimeout(() => el.remove(), big ? 5400 : 4100);
    while (this.toasts.children.length > 4) this.toasts.firstChild.remove();
  }

  toggleJournal(npcs) {
    this.journalOpen = !this.journalOpen;
    this.journal.style.display = this.journalOpen ? 'block' : 'none';
    if (this.journalOpen) this.renderJournal(npcs);
  }

  renderJournal(npcs) {
    const met = npcs.filter((n) => n.met).length, fr = npcs.filter((n) => n.befriended).length;
    let html = `<h2>Journal</h2><div style="opacity:.8;margin-bottom:6px">Met ${met} of 10, befriended ${fr}</div>`;
    for (const n of npcs) {
      if (!n.met) { html += `<div class="row unknown"><span>???<small>not yet met</small></span><span></span></div>`; continue; }
      const status = n.befriended ? '&#9829; friend' : n.trust >= 30 ? 'warming to you' : 'wary';
      html += `<div class="row"><span>${n.name}<small>${n.type} ${n.coatName}: ${PERSONALITY[n.type].blurb}</small></span>
        <span style="text-align:right">${Math.round(n.trust)}<small>${status}</small></span></div>`;
    }
    this.journal.innerHTML = html;
  }

  update(dt, { camera, npcs, nearest, clock, player }) {
    // Floating trust indicator over the nearest cat within range.
    const { npc, dist } = nearest;
    const show = npc && dist < 9 && !npc.body.sleeping;
    if (npc && dist < 9) {
      const p = npc.body.rig.head.getWorldPosition(_v);
      p.y += 0.22 * npc.body.size;
      p.project(camera);
      const visible = p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1;
      if (visible) {
        this.tag.style.left = `${(p.x * 0.5 + 0.5) * innerWidth}px`;
        this.tag.style.top = `${(-p.y * 0.5 + 0.5) * innerHeight}px`;
      }
      this.tag.style.opacity = visible ? (show ? '1' : '0.55') : '0';
      const heart = npc.befriended ? ' &#9829;' : '';
      const st = npc.body.sleeping ? ' (asleep)' : npc.state === 'flee' ? ' (startled)' : '';
      this.tagName.innerHTML = `${npc.met ? npc.name : '?'}${heart}${st}`;
      this.tagFill.style.width = `${npc.trust}%`;
      this.tag.classList.toggle('friend', npc.befriended || npc.trust >= FRIEND_AT);
    } else this.tag.style.opacity = '0';
    const fr = npcs.filter((n) => n.befriended).length;
    this.hud.innerHTML = `${clock} &middot; friends ${fr}/10${player.sitting ? ' &middot; sitting' : ''}`;
    if (this.journalOpen) {
      this.jt = (this.jt || 0) + dt;
      if (this.jt > 0.5) { this.jt = 0; this.renderJournal(npcs); }
    }
  }
}
const _v = new THREE.Vector3();
