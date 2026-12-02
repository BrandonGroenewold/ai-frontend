/* link.js: the live WebSocket link to the backend. Each message type updates the shared data
   (data.js), the state machine, the ticker or the conversation, then the render loop shows it. */
import { $ } from './core.js';
import { LIVE, M, PERF, WX, GIT, EV } from './data.js';
import { PRE, setState } from './state.js';
import { pushLog, notice } from './instruments.js';
import { renderGit } from './readouts.js';
import { clearCaptions, youSaid, jarvisSaid, jarvisReply, showSources, showKey, loadHotkey, showQuiet, loadQuiet, showRole, loadRoles, setRoleBusy, showReasoning, showUsed, showFiles, dimPics, showImageStatus, addImage, setImageKept, imagesGone } from './ui.js';
import { onArtifact } from './art.js';
import { resetPics, takeUsed } from './pictures.js';
import { syncFiles, filesExpired, resetFiles, setFilesBusy } from './files.js';

const WS_URL = new URLSearchParams(location.search).get('ws') || 'ws://localhost:8000/ws/hud';
let ws, retryTimer;
export function send(msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }

function onMsg(m) {
  switch (m.type) {
    case 'state':
      if (!PRE[m.value]) break;
      if (m.value === 'listening' && !m.followup) clearCaptions();
      setState(m.value, m.brain === 'claude' ? 'claude' : 'local');
      setRoleBusy(m.value !== 'idle');
      setFilesBusy(m.value !== 'idle');
      break;
    case 'transcript':
      if (m.role === 'you') youSaid(m.text); else jarvisSaid(m.text);
      break;
    case 'reply':
      jarvisReply(m.text, m.append);
      break;
    case 'model':
      PERF.model = m.value || ''; if (m.name) PERF.name = m.name;
      break;
    case 'perf':
      if (typeof m.ttft === 'number') PERF.ttft = m.ttft;
      if (typeof m.tps === 'number') PERF.tps = m.tps;
      break;
    case 'weather':
      $('wxLine').textContent = m.line || '';
      $('wxWind').textContent = m.wind || '';
      WX.items = m.ticker || [];
      WX.alerts = m.alerts || [];
      for (const a of WX.alerts) if (!WX.alertKeys.has(a[0] + '|' + a[1])) notice(a);  // new alert: show it right away
      WX.alertKeys = new Set(WX.alerts.map(a => a[0] + '|' + a[1]));
      break;
    case 'git':
      GIT.splice(0, GIT.length, ...(m.repos || []));
      renderGit();
      break;
case 'hotkey': showKey(m.value); break;
    case 'sources': showSources(m.items); break;
    case 'pictures_used': showUsed(takeUsed(m.ids || [])); break;
    case 'pictures_expired': dimPics(m.ids || []); break;
    case 'files_used': showFiles(m.files || []); break;
    case 'files': syncFiles(m.files || []); break;
    case 'files_expired': filesExpired(m.ids || []); break;
    case 'image_status': showImageStatus(m.text || ''); break;
    case 'image_done': addImage(m.name || ''); break;
    case 'image_kept': setImageKept(m.name || '', !!m.kept); break;
    case 'image_gone': imagesGone(m.names || []); break;
    case 'quiet': showQuiet(m.value); break;
    case 'role': showRole(m); break;
    case 'reasoning': showReasoning(m.text); break;
    case 'artifact_open': case 'artifact_chunk': case 'artifact_done':
    case 'artifact_error': case 'artifact_close':
      onArtifact(m); break;
    case 'calendar':
      EV.splice(0, EV.length, ...(m.events || []).filter(e => !e.allDay));
      break;
    case 'log': pushLog(m.label || 'Event', m.detail || ''); break;
    case 'metrics':
      for (const k of ['vram', 'vramMax', 'ram', 'ramMax', 'cpu', 'temp', 'ctx']) if (typeof m[k] === 'number') M[k] = m[k];
      if (typeof m.ctxMax === 'number') PERF.ctxMax = m.ctxMax;
      break;
  }
}

export function connect() {
  try { ws = new WebSocket(WS_URL); } catch (e) { return; }
  ws.onopen = () => { LIVE.on = true; setState('idle'); pushLog('Link', 'backend connected'); resetPics(); resetFiles(); loadHotkey(); loadQuiet(); loadRoles(); };
  ws.onmessage = e => { try { onMsg(JSON.parse(e.data)); } catch (_) {} };
  ws.onclose = () => { LIVE.on = false; clearTimeout(retryTimer); retryTimer = setTimeout(connect, 3000); };
  ws.onerror = () => ws.close();
}