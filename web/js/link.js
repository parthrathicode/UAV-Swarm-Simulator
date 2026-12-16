/* Mission transport: the WebSocket session with the simulation engine. */
import {$, api, clamp, emit, state, toast} from './store.js';
import {clear, record, timeline} from './timeline.js';

let socket = null, waited = false;
const open = () => socket?.readyState === WebSocket.OPEN;
const send = message => { if (open()) socket.send(JSON.stringify(message)); };
export const linkState = () => ['connecting', 'open', 'closing', 'closed'][socket?.readyState] || 'closed';

export function connect() {
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws/simulation`);
  socket.addEventListener('open', () => {
    emit('link', 'open');
    if (waited) toast('Connection to the simulation engine restored.');
    waited = false;
  });
  socket.addEventListener('message', ({data}) => receive(JSON.parse(data)));
  socket.addEventListener('close', () => {
    emit('link', 'closed');
    if (state.running || state.starting) {
      state.interrupted = true;
      finish();
      toast('Lost the connection to the simulation engine. Frames recorded so far are kept.', {kind: 'critical', seconds: 9});
      waited = true;
    }
    setTimeout(connect, 1500);
  });
}

function finish() {
  Object.assign(state, {running: false, paused: false, starting: false, stopping: false});
  emit('mission');
}

function receive(message) {
  if (message.type === 'world') {
    state.world = message.world; state.params = message.params; state.names = message.config_names;
    emit('world', {animate: true, launch: true});
  } else if (message.type === 'frame') {
    if (!state.running && !state.starting) return;
    if (state.starting) { state.starting = false; state.running = true; emit('mission'); }
    record(message.frame);
    const end = message.frame.baseline.t;
    if ($('auto-stop').checked && !state.stopping && end >= state.config.duration_s - 0.11) stop();
  } else if (message.type === 'completed') {
    state.final = message.metrics;
    state.experimentIds = {baseline: message.baseline_experiment_id, tuned: message.tuned_experiment_id};
    finish();
    emit('completed', message);
  } else if (message.type === 'error') {
    finish();
    toast(`The engine reported a problem: ${message.message}`, {kind: 'critical', seconds: 10});
  }
}

const stress = () => ({
  sensor_noise_multiplier: Number($('noise-slider').value),
  packet_loss_extra_pct: Number($('packet-slider').value),
  gps_dropout_prob: state.gps ? 0.4 : 0,
  forced_failure_uav_ids: [...state.failures]
});

export function seedInput() {
  const text = $('lab-seed').value;
  return text === '' ? null : Math.floor(clamp(text, 0, 999999999));
}

/* With no seed typed, the next one is drawn in advance so the preview shows the
   scene that will actually be flown. */
let drawn = Math.floor(Math.random() * 100000);
export const nextSeed = () => seedInput() ?? drawn;
export function shuffle() { $('lab-seed').value = ''; drawn = Math.floor(Math.random() * 100000); }

export async function start() {
  if (state.running || state.starting) return;
  const seed = nextSeed();
  drawn = Math.floor(Math.random() * 100000);
  const config = {
    n_uavs: Number($('swarm-slider').value), n_pois: Number($('targets-slider').value),
    duration_s: Number($('sel-dur').value), seed, stress: {...stress(), motor_failure_prob: 0}
  };
  Object.assign(state, {starting: true, stopping: false, paused: false, seed, config, final: null, experimentIds: null, imported: false, interrupted: false});
  clear();
  emit('mission');
  try {
    if (!open()) await new Promise((resolve, reject) => {
      const limit = setTimeout(() => { clearInterval(check); reject(new Error('No connection to the simulation engine. Check that main.py is running.')); }, 8000);
      const check = setInterval(() => { if (open()) { clearInterval(check); clearTimeout(limit); resolve(); } }, 100);
    });
    send({action: 'start', compare: true, continuous: true, config, tuned_params: state.custom, time_scale: state.speed});
  } catch (error) {
    finish();
    toast(error.message, {kind: 'critical', seconds: 9});
  }
}
export function stop() {
  if (!state.running || state.stopping) return;
  state.stopping = true;
  send({action: 'stop'});
  emit('mission');
}
export function pause() {
  if (!state.running) return;
  state.paused = !state.paused;
  send({action: state.paused ? 'pause' : 'resume'});
  emit('mission');
}
export function sendLive(extra = {}) {
  if (!state.running) return;
  const settings = stress();
  Object.assign(state.config.stress, settings);
  send({action: 'update', settings: {...settings, time_scale: state.speed, ...extra}});
}

/* Scene for the chosen seed, shown before launch. */
let request = 0, warned = false;
export async function preview({animate = false} = {}) {
  if (state.running || state.starting || timeline.samples.length) return;
  const ticket = ++request, seed = nextSeed();
  try {
    const world = await api(`/api/simulation/world?seed=${seed}&n_uavs=${$('swarm-slider').value}&n_pois=${$('targets-slider').value}`);
    if (ticket !== request || state.running || state.starting) return;
    const moved = state.world?.seed !== world.seed;
    state.world = world;
    emit('world', {animate: animate || moved, launch: false});
  } catch (error) {
    if (error.status === 404 && !warned) {
      warned = true;
      toast('The running server is older than this interface. Stop it and start main.py again.', {kind: 'critical', seconds: 30});
    }
  }
}
