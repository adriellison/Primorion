/** The pieces that a theme made by a person can wear. They take the colour of the theme, or the one chosen for the piece. Nothing here is information. */
import type { CSSProperties, ReactElement } from "react";
import type { Slot, Worn } from "../../../catalog/wear.ts";
import { Hat, Lights, SideScene, Snow, Snowmen, Air, calm, type Drawn } from "./season.tsx";
import { GoldLights, Party, PartyHat, Sparks, Town } from "./newyear.tsx";

type Draw = (props: Drawn) => ReactElement;
const at = (s: number, more: Record<string, string> = {}) => ({ "--at": `${s}s`, ...more }) as CSSProperties;

// --- Particles ---
type Dot = { x: number; y: number; r: number; v: number; turn: number; sway: number; kind: number };
const some = (width: number, height: number): Dot => ({ x: Math.random() * width, y: Math.random() * height, r: Math.random(), v: Math.random(), turn: Math.random() * 6.3, sway: 5 + Math.random() * 14, kind: Math.floor(Math.random() * 3) });
/** What goes past one edge comes back by the other. */
const wrap = (d: Dot, width: number, height: number, edge = 14) => { if (d.y > height + edge) { d.y = -edge; d.x = Math.random() * width; } if (d.y < -edge) { d.y = height + edge; d.x = Math.random() * width; } if (d.x > width + edge) d.x = -edge; if (d.x < -edge) d.x = width + edge; };
/** Now and then one of them falls. */
const Stars: Draw = p => <><span className="falls" aria-hidden="true" {...calm(p.still)}><i /><i /><i /></span><Air<Dot> {...p} className="snow worn" room={11_000} make={some} paint={(pen, s, t, w, h, [colour]) => {
  s.turn += t * (1 + s.v * 1.8); s.x += t * 3; wrap(s, w, h); const size = .9 + s.r * 1.9, glow = .16 + (Math.sin(s.turn) + 1) * .42;
  pen.fillStyle = colour!; pen.globalAlpha = glow; pen.beginPath();
  if (s.kind === 0 && s.r > .5) { const far = size * 2.6; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, d = i % 2 ? size * .7 : far; pen.lineTo(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d); } } else pen.arc(s.x, s.y, size, 0, 6.3);
  pen.fill();
}} /></>;
const Fireflies: Draw = p => <Air<Dot> {...p} className="snow worn" room={26_000} make={some} paint={(pen, s, t, w, h, [colour]) => {
  s.turn += t * (.35 + s.v * .5); s.x += Math.cos(s.turn) * 14 * t; s.y += Math.sin(s.turn * 1.3) * 12 * t; wrap(s, w, h);
  const on = Math.max(0, Math.sin(s.turn * 2.1 + s.kind)), r = 1.6 + s.r * 1.3; pen.fillStyle = colour!;
  pen.globalAlpha = .1 + on * .18; pen.beginPath(); pen.arc(s.x, s.y, r * 4, 0, 6.3); pen.fill(); pen.globalAlpha = .3 + on * .65; pen.beginPath(); pen.arc(s.x, s.y, r, 0, 6.3); pen.fill();
}} />;
const Bubbles: Draw = p => <Air<Dot> {...p} className="snow worn" room={24_000} make={some} paint={(pen, s, t, w, h, [colour]) => {
  s.y -= (10 + s.v * 20) * t; s.turn += t; wrap(s, w, h); const r = 2 + s.r * s.r * 9, x = s.x + Math.sin(s.turn) * s.sway * .5;
  pen.strokeStyle = colour!; pen.fillStyle = colour!; pen.lineWidth = 1.1; pen.globalAlpha = .5; pen.beginPath(); pen.arc(x, s.y, r, 0, 6.3); pen.stroke(); pen.globalAlpha = .09; pen.fill();
  pen.globalAlpha = .6; pen.beginPath(); pen.arc(x, s.y, r * .62, 3.5, 4.5); pen.stroke();
}} />;
/** A leaf and a petal fall alike: they turn, and show less when they are on their side. */
const falling = (room: number, shape: (pen: CanvasRenderingContext2D, size: number) => void, vein: boolean): Draw => p => <Air<Dot> {...p} className="snow worn" room={room} make={some} paint={(pen, s, t, w, h, [colour]) => {
  s.y += (13 + s.v * 17) * t; s.x += (4 + Math.sin(s.turn) * 12) * t; s.turn += t * (.5 + s.r * .7); wrap(s, w, h); const size = 4 + s.r * 4.5;
  pen.save(); pen.translate(s.x + Math.sin(s.turn) * s.sway, s.y); pen.rotate(s.turn * .8 + s.kind); pen.scale(1, .4 + Math.abs(Math.cos(s.turn * .9)) * .6); pen.fillStyle = colour!; pen.globalAlpha = .34 + s.r * .3;
  pen.beginPath(); shape(pen, size); pen.fill(); if (vein) { pen.strokeStyle = colour!; pen.lineWidth = .9; pen.globalAlpha = .75; pen.beginPath(); pen.moveTo(-size * 1.35, 0); pen.lineTo(size * .7, 0); pen.stroke(); } pen.restore();
}} />;
const Leaves = falling(30_000, (pen, s) => { pen.moveTo(-s, 0); pen.quadraticCurveTo(0, -s * .95, s, 0); pen.quadraticCurveTo(0, s * .95, -s, 0); }, true);
const Petals = falling(26_000, (pen, s) => { pen.moveTo(-s * .8, 0); pen.bezierCurveTo(-s * .4, -s, s * .9, -s * .8, s * .55, 0); pen.bezierCurveTo(s * .9, s * .8, -s * .4, s, -s * .8, 0); }, false);
const Rain: Draw = p => <Air<Dot> {...p} className="snow worn" room={15_000} make={some} paint={(pen, s, t, w, h, [colour]) => {
  s.y += (130 + s.v * 130) * t; s.x -= 16 * t; wrap(s, w, h, 18); const long = 7 + s.v * 9; pen.strokeStyle = colour!; pen.lineCap = "round"; pen.lineWidth = .9 + s.r * .6; pen.globalAlpha = .2 + s.r * .3; pen.beginPath(); pen.moveTo(s.x, s.y); pen.lineTo(s.x - long * .11, s.y + long); pen.stroke();
}} />;

/** Small lights that go up slowly and open and close. */
const Dust: Draw = p => <Air<Dot> {...p} className="snow worn" room={14_000} make={some} paint={(pen, s, t, w, h, [colour]) => {
  s.y -= (5 + s.v * 13) * t; s.turn += t * (1.2 + s.v * 1.6); wrap(s, w, h); const open = Math.max(0, Math.sin(s.turn)), size = (1.6 + s.r * 4.2) * (.35 + open * .65), x = s.x + Math.sin(s.turn * .5) * s.sway;
  pen.fillStyle = colour!; pen.globalAlpha = .18 + open * .65; pen.beginPath(); if (s.kind) for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, d = i % 2 ? size * .32 : size * 1.5; pen.lineTo(x + Math.cos(a) * d, s.y + Math.sin(a) * d); } else pen.arc(x, s.y, size * .5, 0, 6.3); pen.fill();
}} />;
/** Columns of signs, like an old terminal. Each sign stays in its place, and it is the light that goes down. */
const SIGNS = "01{}<>/;=$#*+[]%&01", CELL = 16;
const Code: Draw = p => <Air<Dot> {...p} className="snow worn" room={30_000} make={some} paint={(pen, s, t, w, h, [colour]) => {
  const long = 7 + Math.floor(s.r * 9), col = Math.round(s.x / CELL), head = Math.floor((s.y += (38 + s.v * 60) * t) / CELL); wrap(s, w, h, CELL * 16); s.turn += t;
  pen.fillStyle = colour!; pen.font = "600 13px Consolas, 'Cascadia Mono', monospace"; pen.textAlign = "center";
  for (let i = 0; i < long; i++) { const row = head - i; if (row < 0 || row * CELL > h + CELL) continue; pen.globalAlpha = i ? .42 * (1 - i / long) : .85; pen.fillText(SIGNS[Math.abs(col * 31 + row * 17 + (i ? 0 : Math.floor(s.turn * 6))) % SIGNS.length]!, col * CELL, row * CELL); }
}} />;

// --- On the symbol ---
const top = (name: string, view: string, inside: ReactElement): Draw => () => <svg className={`topper ${name}`} viewBox={view} aria-hidden="true">{inside}</svg>;
const Crown = top("coroa", "0 0 34 26", <><path className="t" d="M3 21L1 7l8 5 8-10 8 10 8-5-2 14z" /><path className="t deep" d="M3 21h28v4H3z" /><g fill="#fff" opacity=".85"><circle cx="9" cy="17" r="1.500" /><circle cx="17" cy="16" r="2" /><circle cx="25" cy="17" r="1.500" /></g></>);
const Sprout = top("broto", "0 0 34 30", <><path d="M17 30q-1-9 0-15" fill="none" className="s" strokeWidth="2.200" strokeLinecap="round" /><path className="t" d="M17 17C5 18 2 10 2 4c9-1 15 4 15 13z" /><path className="t deep" d="M17 14c0-8 6-12 15-11 0 7-5 12-15 11z" /></>);
const Bow = top("laco", "0 0 38 24", <><path className="t" d="M18 12L3 3q-3 9 0 18zM20 12l15-9q3 9 0 18z" /><path className="t deep" d="M18 12L7 8q-1 4 0 8zM20 12l11-4q1 4 0 8z" /><rect className="t" x="14.500" y="7.500" width="9" height="9" rx="3" /></>);
const Moon = top("lua", "0 0 34 32", <><path className="t" d="M20 3a13 13 0 1011 17A11 11 0 0120 3z" /><path className="t deep" d="M28 4l1.500 3.500L33 9l-3.500 1.500L28 14l-1.500-3.500L23 9l3.500-1.500z" /></>);

const Wand = top("varinha", "0 0 34 34", <><path d="M6 31L18 15" fill="none" className="s" strokeWidth="3" strokeLinecap="round" /><path className="t" d="M21 2l2.800 6.200 6.800.700-5 4.600 1.400 6.700-6-3.400-6 3.400 1.400-6.700-5-4.600 6.800-.700z" /><path className="t pale" d="M5 8l1 2.500L8.500 11.500 6 12.500 5 15l-1-2.500L1.500 11.500 4 10.500zM30 22l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" /></>);

// --- Across the menu ---
const STRING = "M0 4 Q14 9 28 11 T76 14 T138 6 T200 14 L214 11", KNOTS = [[14, 7.500], [45, 13], [76, 14], [107, 10], [138, 6], [169, 11], [200, 14]] as const;
const across = (name: string, one: (i: number) => ReactElement): Draw => ({ still }) => <svg className={`lights worn-line ${name}`} {...calm(still)} viewBox="0 0 214 34" aria-hidden="true"><path d={STRING} />{KNOTS.map(([x, y], i) => <g key={x} transform={`translate(${x} ${y})`}><g className="hangs" style={at(i * -.6)}>{one(i)}</g></g>)}</svg>;
const Flags = across("bandeirinhas", i => <path className={`t ${["", "deep", "pale"][i % 3]}`} d="M-7.500-.500h15v16l-7.500-5-7.500 5z" />);
const Vine = across("ramos", i => <><path className="t" d="M0 0q-9 1-10 9 9 1 10-9z" /><path className="t deep" d="M0 0q9 2 9 11-9-1-9-11z" />{i % 2 === 0 && <circle className="t pale" cy="3" r="2.600" />}</>);
const Lanterns = across("lanternas", i => <><path className="s" fill="none" d="M0 0v3" /><ellipse className="halo" cy="10" rx="11" ry="10" /><ellipse className={`t ${i % 2 ? "deep" : ""}`} cy="10" rx="6.500" ry="6" /><path className="line" d="M-3-0v0M0 4v12M-3.400 5q-2 5 0 10M3.400 5q2 5 0 10" /><path className="t deep" d="M-3 3h6v1.800h-6zM-3 15.300h6V17h-6z" /></>);

// --- The free space of the menu ---
const place = (name: string, inside: ReactElement): Draw => ({ still }) => <div className={`side-scene worn-scene ${name}`} aria-hidden="true" {...calm(still)}><svg viewBox="0 0 212 150" preserveAspectRatio="xMidYMax meet">{inside}</svg></div>;
const tree = (x: number, y: number, s: number, deep = false) => <g key={x} transform={`translate(${x} ${y}) scale(${s})`}><g className="leans" style={at(x * -.05)}><path className="trunk" d="M-2 0h4v7h-4z" /><path className={`t ${deep ? "deep" : ""}`} d="M0-40l10 17h-5l9 13h-5l7 11h-32l7-11h-5l9-13h-5z" /></g></g>;
const cloud = (x: number, y: number, s: number, late: number) => <g key={x} transform={`translate(${x} ${y}) scale(${s})`}><path className="cloud" style={at(late)} d="M-16 6a6 6 0 011-12 9 9 0 0117-3 7 7 0 0112 5 5 5 0 011 10z" /></g>;
const Mountains = place("montanhas", <>{[[26, 30], [92, 14], [184, 22]].map(([x, y], i) => <path key={x} className="star" style={at(i * -1.1)} d={`M${x} ${y! - 4}l1.200 2.800 2.800 1.200-2.800 1.200-1.200 2.800-1.200-2.800L${x! - 4} ${y}l2.800-1.200z`} />)}<circle className="halo big" cx="146" cy="42" r="30" /><circle className="t pale" cx="146" cy="42" r="17" />{cloud(50, 40, 1, 0)}{cloud(160, 60, .7, -5)}
  <path className="t faint" d="M4 118l40-52 24 30 34-46 42 54 22-26 42 46z" /><path className="t" d="M8 126l46-46 30 30 30-40 48 48 22-18 22 28z" /><path className="snowcap" d="M54 80l11 11-6 2-6-4-6 4-4-2zM114 70l12 12-6 3-7-5-7 5-4-1z" /><path className="t deep" d="M4 122q34-14 74-5t74-1 56 8q6 8-10 12-86 13-176 1-20-4-18-15z" />{tree(26, 122, .62, true)}{tree(44, 126, .5)}{tree(176, 124, .66, true)}{tree(192, 127, .46)}</>);
const fish = (y: number, s: number, late: number, slow: number, deep: boolean) => <g key={y} className="swims" style={at(late, { "--for": `${slow}s` })}><g transform={`translate(0 ${y}) scale(${s})`}><path className={`t ${deep ? "deep" : "pale"}`} d="M16 0q-10-9-22-1l-8-6v14l8-6q12 8 22-1z" /><circle cx="9" cy="-1.500" r="1.500" fill="#1b2638" /></g></g>;
const weed = (x: number, high: number, deep: boolean, late: number) => <path key={x} className={`weed ${deep ? "deep" : ""}`} style={{ ...at(late), transformOrigin: `${x}px 128px` }} d={`M${x} 130q-7-${high * .25} 0-${high * .5}t0-${high * .5}`} />;
const Sea = place("mar", <>{fish(38, 1, 0, 15, false)}{fish(66, .7, -6, 19, true)}{fish(90, .85, -11, 17, false)}{[[40, -1], [96, -3.500], [150, -5]].map(([x, late]) => <circle key={x} className="bubble" cx={x} cy="116" r={2.500 + x! % 3} style={at(late!)} />)}
  {weed(26, 50, false, 0)}{weed(36, 34, true, -1)}{weed(170, 58, true, -.6)}{weed(182, 40, false, -1.600)}{weed(118, 26, false, -2)}<path className="t deep" d="M76 128q-2-16-12-20m12 12q2-14 12-20m-12 18q-8-2-14-1m14-7q9-1 13-5" fill="none" style={{ fill: "none", stroke: "currentColor", strokeWidth: 5, strokeLinecap: "round" }} /><path className="sand" d="M4 130q40-14 84-6t70-3 50 7q6 9-12 13-90 9-180 0-14-4-12-11z" /><path className="t pale" d="M140 122l3.200 6.300 7 1-5 5 1.200 7-6.400-3.300-6.300 3.300 1.200-7-5-5 7-1z" transform="translate(28 31) scale(.8)" /></>);
const Space = place("espaco", <>{[[20, 30], [52, 14], [84, 44], [120, 18], [186, 34], [198, 82], [14, 84], [150, 96]].map(([x, y], i) => <path key={x} className="star" style={at(i * -.7)} d={`M${x} ${y! - 4}l1.200 2.800 2.800 1.200-2.800 1.200-1.200 2.800-1.200-2.800L${x! - 4} ${y}l2.800-1.200z`} />)}
  <g className="drifts"><circle className="halo big" cx="146" cy="58" r="34" /><circle className="t" cx="146" cy="58" r="23" /><path className="t deep" d="M125 49q20 8 42 0a23 23 0 012 10q-22 9-46 1a23 23 0 012-11z" /><path className="ring" d="M116 68q-10 9 8 5 34-8 52-25 8-9-8-6" /></g>
  <g transform="translate(62 82) rotate(24)"><g className="cruises"><path className="flame-t" d="M-5 22q5 18 10 0z" /><path className="t deep" d="M-9 8l-8 13 9-1zM9 8l8 13-9-1z" /><path className="hull" d="M0-28q15 14 11 40l-3 10H-8l-3-10q-4-26 11-40z" /><path className="t" d="M0-28q7 7 9.800 17h-19.600Q-7-21 0-28z" /><circle className="t deep" r="5" cy="-1" /><circle r="2.800" cy="-1" fill="#dff1ff" /></g></g>
  <path className="t deep" d="M6 140q50-22 100-22t100 22q-100 14-200 0z" /><g className="t faint" opacity=".8"><ellipse cx="70" cy="130" rx="9" ry="2.600" /><ellipse cx="128" cy="127" rx="13" ry="3.200" /><ellipse cx="104" cy="137" rx="7" ry="2" /></g></>);
const flower = (x: number, y: number, s: number, tone: string, late: number) => <g key={x} transform={`translate(${x} ${y}) scale(${s})`}><g className="leans" style={at(late)}><path className="stem" d="M0 0q-2-16 0-32M0-10q-8-1-11-8M0-15q7-1 10-7" /><g transform="translate(0 -36)">{[0, 72, 144, 216, 288].map(a => <ellipse key={a} className={`t ${tone}`} cy="-6" rx="4.200" ry="6.200" transform={`rotate(${a})`} />)}<circle r="3.600" fill="#ffd561" /></g></g></g>;
const Garden = place("jardim", <><circle className="halo big" cx="40" cy="36" r="26" /><circle className="t pale" cx="40" cy="36" r="14" />{cloud(120, 30, .9, -4)}<g className="flutters"><g transform="translate(120 62)"><path className="t deep wing" d="M0 0q-12-12-14-2t14 8z" /><path className="t wing" d="M0 0q12-12 14-2T0 6z" /><path d="M0-4v13" stroke="#2b3446" strokeWidth="1.600" strokeLinecap="round" /></g></g>
  <path className="t faint" d="M4 116q48-22 104-8t100-4v24H4z" /><path className="grass" d="M4 124q40-14 90-6t114-4q6 12-6 18-94 12-188 1-14-3-10-9z" />{flower(28, 126, .8, "", 0)}{flower(58, 130, 1, "deep", -1)}{flower(90, 128, .74, "pale", -2)}{flower(136, 130, .95, "", -.6)}{flower(166, 128, .8, "deep", -1.600)}{flower(190, 125, .66, "", -2.400)}</>);

const tower = (x: number, y: number, wide: number, tall: number, late: number) => <g key={x}><rect className="wall" x={x - wide / 2} y={y - tall} width={wide} height={tall} rx="2" /><path className="t" d={`M${x - wide / 2 - 4} ${y - tall + 1}L${x} ${y - tall - wide * 1.45}L${x + wide / 2 + 4} ${y - tall + 1}z`} /><path className="s" d={`M${x} ${y - tall - wide * 1.4}v-11`} fill="none" /><path className="t pale flag" style={{ ...at(late), transformOrigin: `${x}px 0` }} d={`M${x} ${y - tall - wide * 1.4 - 11}l12 3.500-12 3.500z`} /><path className="lit" style={at(late)} d={`M${x - 3.500} ${y - tall + 19}v-6a3.500 3.500 0 017 0v6z`} /></g>;
const Castle = place("castelo", <>{[[22, 34], [54, 16], [160, 20], [194, 44]].map(([x, y], i) => <path key={x} className="star" style={at(i * -.8)} d={`M${x} ${y! - 5}l1.500 3.500 3.500 1.500-3.500 1.500-1.500 3.500-1.500-3.500L${x! - 5} ${y}l3.500-1.500z`} />)}<ellipse className="halo big" cx="106" cy="76" rx="74" ry="56" />{cloud(38, 66, .9, 0)}{cloud(176, 74, .8, -5)}
  <path className="t faint" d="M4 134q50-26 102-24t102 22q-100 14-204 2z" />{tower(106, 118, 26, 62, 0)}{tower(74, 120, 20, 42, -1)}{tower(138, 120, 20, 42, -2)}<path className="wall" d="M62 122V96h6v5h7v-5h7v5h7v-5h7v5h7v-5h7v5h7v-5h7v5h7v-5h7v5h7v-5h6v26z" /><path className="t deep" d="M96 122v-9a10 10 0 0120 0v9z" /><path className="t pale" d="M98 122q-12 8-30 14h56q-10-6-10-14z" opacity=".8" />
  <path className="grass" d="M6 132q44-10 88-4 20 5 40 0 40-6 74 3 2 7-8 9-90 9-186 0-12-3-8-8z" />{flower(24, 134, .5, "", 0)}{flower(44, 137, .42, "pale", -1)}{flower(166, 136, .46, "deep", -.6)}{flower(188, 134, .54, "", -1.700)}</>);
const typed = (x: number, y: number, long: number, n: number, tone = "") => <rect key={n} className={`t types ${tone}`} x={x} y={y} width={long} height="4" rx="2" style={{ ...at(n * .7), transformOrigin: `${x}px 0` }} />;
const Terminal = place("terminal", <><ellipse className="halo big" cx="106" cy="78" rx="96" ry="58" /><path className="t deep" d="M8 134q48-8 98-8t98 8q-98 12-196 0z" opacity=".5" />
  <rect x="42" y="28" width="128" height="84" rx="9" fill="#1d2420" /><rect x="47" y="33" width="118" height="74" rx="5" fill="#070d09" /><g><circle cx="55" cy="40" r="2.200" fill="#e2596b" /><circle cx="62" cy="40" r="2.200" fill="#f0bf45" /><circle cx="69" cy="40" r="2.200" className="t" /></g>
  <path d="M54 52l4 3.500-4 3.500M54 88l4 3.500-4 3.500" className="s" fill="none" strokeLinecap="round" />{typed(63, 53.500, 46, 0)}{typed(63, 62.500, 74, 1, "deep")}{typed(63, 71.500, 34, 2, "deep")}{typed(63, 80.500, 60, 3, "pale")}<rect className="t cursor" x="63" y="87" width="6" height="9" rx="1" />
  <path d="M30 118q2-6 8-6h136q6 0 8 6l3 10q0 4-5 4H32q-5 0-5-4z" fill="#2a332d" /><path d="M42 118h128M40 123h132" stroke="#0b120d" strokeWidth="2.400" strokeDasharray="7 3" /><g><path d="M186 108h14v13q0 5-5 5h-4q-5 0-5-5z" className="t" /><path d="M200 111q7 0 6 5t-7 4" className="s" fill="none" strokeWidth="2" /><path className="steam" d="M191 104q-3-4 0-7t0-7" fill="none" stroke="currentColor" strokeWidth="1.600" strokeLinecap="round" /></g></>);

// --- The floor of the first page ---
const floor = (name: string, inside: ReactElement): Draw => ({ still }) => <div className={`snowmen worn-floor ${name}`} aria-hidden="true" {...calm(still)}>{inside}</div>;
/** Twice as wide as the page, with the same drawing at each half, so that it goes on without a jump. */
const wave = (n: number, d: string) => <svg className={`wave w${n}`} viewBox="0 0 2400 120" preserveAspectRatio="none"><path d={d} /></svg>;
const swell = (y: number, high: number, half: number) => `M0 ${y}${Array.from({ length: 2400 / half }, (_, i) => `q${half / 2} ${i % 2 ? high : -high} ${half} 0`).join("")}V120H0z`;
const Waves = floor("ondas", <>{wave(1, swell(48, 40, 300))}{wave(2, swell(66, 32, 200))}{wave(3, swell(86, 26, 240))}</>);
const Meadow = floor("flores", <><svg className="ground" viewBox="0 0 1200 60" preserveAspectRatio="none"><path d="M0 26Q160 4 330 22T660 18T960 24T1200 12V60H0z" /></svg>{Array.from({ length: 11 }, (_, i) => <svg key={i} className="bloom" viewBox="-20 -52 40 56" style={{ height: `${66 + (i * 37) % 52}px` }}>{flower(0, 2, 1, ["", "deep", "pale"][i % 3]!, i * -.7)}</svg>)}</>);
const ROBOT = [["M44 26v-9", 0], ["M52 27l-5-9M68 27l5-9", -1.300], ["M60 26v-11", -2.200]] as const;
const Robot = ({ n }: { n: 0 | 1 | 2 }) => <svg className="snowman robot" viewBox="0 0 120 136"><ellipse cx="60" cy="132" rx="28" ry="3.500" className="shade" /><g className={["sways", "hops", "dances"][n]} style={at(ROBOT[n][1])}>
  <path className="limb" d="M50 108v18h-7M70 108v18h7" /><path className="limb waves" style={{ transformOrigin: "86px 80px" }} d="M84 80q12-2 13-18" /><path className="limb" d="M36 80q-12 4-12 16" /><path className="metal" d={ROBOT[n][0]} /><circle className="t blink-light" cx={n === 1 ? 47 : n ? 60 : 44} cy="15" r="4" />{n === 1 && <circle className="t blink-light" cx="73" cy="15" r="4" />}
  <rect className={`t ${["", "deep", "pale"][n]}`} x="36" y="66" width="48" height="44" rx="12" /><rect className="t" x="32" y="26" width="56" height="40" rx={n === 2 ? 20 : 13} /><rect x="39" y="34" width="42" height="24" rx="10" fill="#1c2536" /><g className="eyes" fill="#8ff0e0" style={{ transformOrigin: "60px 44px" }}><circle cx="51" cy="44" r="3.200" /><circle cx="69" cy="44" r="3.200" /></g><path d="M55 51q5 4 10 0" fill="none" stroke="#8ff0e0" strokeWidth="1.800" strokeLinecap="round" />
  <rect x="47" y="76" width="26" height="16" rx="5" fill="#fff" opacity=".85" />{n === 0 ? <path d="M52 84l5 4 11-9" fill="none" stroke="#1c2536" strokeWidth="2.200" strokeLinecap="round" /> : n === 1 ? <path d="M55 80l-4 4 4 4M65 80l4 4-4 4" fill="none" stroke="#1c2536" strokeWidth="2" strokeLinecap="round" /> : <path d="M60 89q-8-5-5-8t5 1q2-4 5-1t-5 8z" fill="#e2596b" />}</g></svg>;
const Robots = floor("robos", <><svg className="ground" viewBox="0 0 1200 60" preserveAspectRatio="none"><path d="M0 26Q160 4 330 22T660 18T960 24T1200 12V60H0z" /></svg><Robot n={0} /><Robot n={1} /><Robot n={2} /></>);

/** Creatures of our own: one of cloud, one that carries its lamp and one of the woods. */
const Critter = ({ n }: { n: 0 | 1 | 2 }) => <svg className="snowman critter" viewBox="0 0 120 136"><ellipse cx="60" cy="131" rx="34" ry="3.500" className="shade" /><g className={["hops", "sways", "dances"][n]} style={at(n * -1.200)}>
  {n === 0 ? <><path d="M44 112v15M56 116v12M70 116v12M82 112v15" stroke="#4a5568" strokeWidth="5" strokeLinecap="round" /><path d="M32 112a16 16 0 01-5-30 17 17 0 0121-20 20 20 0 0134 2 17 17 0 0117 22 14 14 0 01-9 26q-10 8-22 4-10 6-20 0-9 3-16-4z" fill="#f6f8ff" stroke="#c9d4ea" strokeWidth="1.500" /><path className="s" d="M52 62q-4-14-13-15M66 60q3-14 12-16" fill="none" strokeWidth="2.600" strokeLinecap="round" /><circle className="t blink-light" cx="38" cy="46" r="4.500" /><circle className="t blink-light" cx="79" cy="43" r="4.500" /></>
    : n === 1 ? <><path d="M18 127q-3-12 9-14 14-1 16-20 0-16 13-19 14-1 16 12 1 9-5 16 20 12 38 14 5 11-6 11z" fill="#f2d2a2" transform="translate(120 0) scale(-1 1)" /><path d="M53 80l-7-17M66 76l3-18" stroke="#d9ae74" strokeWidth="3" strokeLinecap="round" /><circle cx="45" cy="61" r="3.600" fill="#d9ae74" /><circle cx="70" cy="56" r="3.600" fill="#d9ae74" /><circle className="halo" cx="82" cy="94" r="35" /><circle className="t" cx="82" cy="96" r="25" /><path className="t deep" d="M57 96a25 25 0 0050 0q-25 9-50 0z" /><circle cx="82" cy="94" r="10" fill="#ffe9a3" className="lamp" /></>
    : <><path d="M50 122v6h-8M70 122v6h8" stroke="#7a5a3c" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" /><path d="M36 84q-14 4-16 18M84 84q14 4 16 18" stroke="#d8bd98" strokeWidth="6" fill="none" strokeLinecap="round" /><path d="M36 76h48q6 24 0 38-8 10-24 10t-24-10q-6-14 0-38z" fill="#f4e4cb" /><path className="t" d="M16 78q0-34 26-42l-6-16 17 12q8-2 15 0l16-13-5 17q26 9 25 42-44 10-88 0z" /><path className="t deep" d="M16 78q44 10 88 0 0 5-3 7-41 8-82 0-3-2-3-7z" /><path className="t pale" d="M34 62q5-10 13-11-1 10-13 11zM60 50q8 1 11 8-9 3-11-8zM82 66q3-8 10-7 0 8-10 7z" /></>}
  <g className="eyes" fill="#26313f" style={{ transformOrigin: "60px 92px" }}>{n === 1 ? <><circle cx="50" cy="88" r="3" /><circle cx="62" cy="88" r="3" /></> : <><circle cx="51" cy={n ? 96 : 86} r="3.400" /><circle cx="69" cy={n ? 96 : 86} r="3.400" /></>}</g><path d={n === 1 ? "M52 96q4 4 8 0" : n ? "M55 103q5 5 10 0" : "M55 93q5 5 10 0"} fill="none" stroke="#26313f" strokeWidth="1.900" strokeLinecap="round" /><g fill="#f29aa8" opacity=".7">{n === 1 ? <circle cx="44" cy="95" r="3.200" /> : <><circle cx="43" cy={n ? 103 : 93} r="4" /><circle cx="77" cy={n ? 103 : 93} r="4" /></>}</g></g></svg>;
const Critters = floor("bichinhos", <><svg className="ground" viewBox="0 0 1200 60" preserveAspectRatio="none"><path d="M0 26Q160 4 330 22T660 18T960 24T1200 12V60H0z" /></svg><Critter n={0} /><Critter n={1} /><Critter n={2} /></>);

/** The edge of the card is drawn by the style, with its name in a class. */
const Edge: Draw = () => <></>;
export const DRAWN: Readonly<Record<Slot, Readonly<Record<string, Draw>>>> = {
  air: { estrelas: Stars, vagalumes: Fireflies, bolhas: Bubbles, folhas: Leaves, petalas: Petals, chuva: Rain, neve: Snow, brilhos: Dust, codigo: Code, faiscas: Sparks },
  logo: { coroa: Crown, broto: Sprout, laco: Bow, lua: Moon, varinha: Wand, gorro: Hat, chapeu: PartyHat },
  garland: { bandeirinhas: Flags, ramos: Vine, lanternas: Lanterns, luzes: Lights, douradas: GoldLights },
  side: { montanhas: Mountains, mar: Sea, espaco: Space, jardim: Garden, castelo: Castle, terminal: Terminal, cidade: Town, vila: SideScene },
  card: { brilho: Edge, folhagem: Edge, ondinhas: Edge, neve: Edge, serpentina: Edge },
  crowd: { ondas: Waves, flores: Meadow, robos: Robots, bichinhos: Critters, bonecos: Snowmen, festa: Party },
};
/** One piece, in its colour. The wrapper has no box of its own, so each piece stays where its place puts it. */
export const Piece = ({ slot, worn, still }: { slot: Slot; worn: Worn; still: boolean }) => { const Draw = DRAWN[slot][worn.piece]; return Draw ? <span className="tinted" style={worn.colour ? { "--tint": worn.colour } as CSSProperties : undefined}><Draw key={worn.piece} still={still || worn.still} much={worn.much} pace={worn.pace} {...(worn.colour ? { colour: worn.colour } : {})} /></span> : null; };
