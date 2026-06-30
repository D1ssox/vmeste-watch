const $ = s => document.querySelector(s);
const clientId = crypto.randomUUID();
let roomId = location.pathname.split('/').filter(Boolean)[0];
if (!roomId) { roomId = crypto.getRandomValues(new Uint32Array(1))[0].toString(16); history.replaceState({}, '', `/${roomId}`); }
$('#roomId').textContent = roomId;
let userName = localStorage.vmesteName || prompt('Как вас зовут?', 'Гость') || 'Гость';
localStorage.vmesteName = userName;
let media = null, player = null, suppress = false;
const post = (path, data) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
const sync = data => post(`/api/rooms/${roomId}/sync`, { ...data, sender: clientId });

function youtubeId(value) {
  try { const u = new URL(value); return u.hostname.includes('youtu.be') ? u.pathname.slice(1) : u.searchParams.get('v') || u.pathname.split('/').filter(Boolean).pop(); }
  catch { return ''; }
}
function parseMedia(value) {
  try {
    const u = new URL(value), host = u.hostname.replace(/^www\./, '');
    if (host === 'youtu.be' || host.endsWith('youtube.com')) return { type: 'youtube', url: value, provider: 'YouTube' };
    if (host.endsWith('vimeo.com')) {
      const id = u.pathname.match(/(?:video\/)?(\d+)/)?.[1];
      if (id) return { type: 'embed', url: `https://player.vimeo.com/video/${id}?autoplay=0`, provider: 'Vimeo' };
    }
    if (host.endsWith('rutube.ru')) {
      const id = u.pathname.match(/\/(?:video|play\/embed)\/([a-zA-Z0-9]+)/)?.[1];
      if (id) return { type: 'embed', url: `https://rutube.ru/play/embed/${id}`, provider: 'Rutube' };
    }
    if (host.endsWith('dailymotion.com') || host === 'dai.ly') {
      const id = host === 'dai.ly' ? u.pathname.split('/')[1] : u.pathname.match(/\/video\/([^_/?]+)/)?.[1];
      if (id) return { type: 'embed', url: `https://www.dailymotion.com/embed/video/${id}`, provider: 'Dailymotion' };
    }
    if (/\.(mp4|webm|ogg|mov|m4v)(?:$|\?)/i.test(u.href)) return { type: 'video', url: value, provider: 'Прямая ссылка' };
  } catch {}
  return null;
}
function loadMedia(next, remote = false) {
  if (!next) return;
  media = next; $('#empty').hidden = true; $('#video').hidden = true; $('#youtube').hidden = true; $('#embed').hidden = true;
  if (next.type === 'youtube') {
    $('#youtube').hidden = false; const id = youtubeId(next.url);
    if (player && player.loadVideoById) player.loadVideoById(id);
    else player = new YT.Player('youtube', { videoId: id, playerVars: { rel: 0 }, events: { onStateChange: onYoutubeState } });
  } else if (next.type === 'embed') {
    const frame = $('#embed'); frame.hidden = false; frame.src = next.url;
    $('#connection').textContent = `${next.provider}: выбор синхронизирован`;
  } else {
    const video = $('#video'); video.hidden = false;
    if (video.src !== new URL(next.url, location.origin).href) video.src = next.url;
  }
  if (!remote) sync({ action: 'media', media: next, time: 0, playing: false });
  $('#picker').close();
}
function onYoutubeState(e) {
  if (suppress) return;
  if (e.data === YT.PlayerState.PLAYING) sync({ time: player.getCurrentTime(), playing: true });
  if (e.data === YT.PlayerState.PAUSED) sync({ time: player.getCurrentTime(), playing: false });
}
function applyState(state) {
  if (state.media && JSON.stringify(state.media) !== JSON.stringify(media)) loadMedia(state.media, true);
  if (!media) return;
  suppress = true;
  if (media.type === 'youtube' && player?.seekTo) {
    if (Math.abs(player.getCurrentTime() - state.time) > 1.5) player.seekTo(state.time, true);
    state.playing ? player.playVideo() : player.pauseVideo();
  } else if (media.type === 'video') {
    const video = $('#video');
    if (Math.abs(video.currentTime - state.time) > 1.5) video.currentTime = state.time;
    state.playing ? video.play().catch(() => {}) : video.pause();
  }
  setTimeout(() => suppress = false, 350);
}

const video = $('#video');
video.addEventListener('play', () => { if (!suppress) sync({ time: video.currentTime, playing: true }); });
video.addEventListener('pause', () => { if (!suppress) sync({ time: video.currentTime, playing: false }); });
video.addEventListener('seeked', () => { if (!suppress) sync({ time: video.currentTime, playing: !video.paused }); });

const seen = new Set();
function addMessage(message) {
  if (seen.has(message.id)) return; seen.add(message.id);
  const item = document.createElement('div'); item.className = 'msg'; item.innerHTML = '<b></b><time></time><p></p>';
  item.querySelector('b').textContent = message.name;
  item.querySelector('time').textContent = new Date(message.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  item.querySelector('p').textContent = message.text;
  $('#messages').append(item); $('#messages').scrollTop = $('#messages').scrollHeight;
}
const events = new EventSource(`/api/rooms/${roomId}/events`);
events.addEventListener('open', () => $('#connection').textContent = 'Синхронизация активна');
events.addEventListener('state', e => { const state = JSON.parse(e.data); applyState(state); state.chat.forEach(addMessage); });
events.addEventListener('sync', e => { const state = JSON.parse(e.data); if (state.sender !== clientId) applyState(state); });
events.addEventListener('chat', e => addMessage(JSON.parse(e.data)));
events.onerror = () => $('#connection').textContent = 'Переподключение…';

$('#chat').onsubmit = e => { e.preventDefault(); const text = $('#message').value.trim(); if (text) { post(`/api/rooms/${roomId}/chat`, { name: userName, text }); $('#message').value = ''; } };
document.querySelectorAll('.choose').forEach(button => button.onclick = () => $('#picker').showModal());
$('#close').onclick = () => $('#picker').close();
$('#copy').onclick = async () => { await navigator.clipboard.writeText(location.href); $('#copy').textContent = 'Ссылка скопирована'; setTimeout(() => $('#copy').textContent = 'Скопировать ссылку', 1500); };
$('#openUrl').onclick = () => {
  const value = $('#url').value.trim(); if (!value) return;
  const parsed = parseMedia(value); $('#urlError').textContent = '';
  if (parsed) loadMedia(parsed); else $('#urlError').textContent = 'Не удалось распознать ссылку или платформа запрещает встраивание.';
};
$('#file').onchange = async e => {
  const file = e.target.files[0]; if (!file) return; $('#progress').textContent = 'Загрузка…';
  const response = await fetch('/api/upload', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' }, body: file });
  const result = await response.json();
  if (response.ok) { $('#progress').textContent = 'Готово'; loadMedia({ type: 'video', url: result.url, name: file.name }); }
  else $('#progress').textContent = result.error || 'Ошибка загрузки';
};
