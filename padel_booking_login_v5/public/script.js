
const API = {
  login: '/api/login',
  me: '/api/me',
  slots: '/api/slots',
  reservar: '/api/reservas',
  cancelar: (id) => `/api/reservas/${id}`
};

const state = {
  token: localStorage.getItem('padel_token') || null,
  house: null,
  weatherCache: {},
};

const els = {
  mainContent: document.getElementById('mainContent'),
  loginModal: document.getElementById('loginModal'),
  houseBadge: document.getElementById('houseBadge'),
  houseInput: document.getElementById('houseInput'),
  pwdInput: document.getElementById('pwdInput'),
  deviceLabel: document.getElementById('deviceLabel'),
  loginBtn: document.getElementById('loginBtn'),
  loginError: document.getElementById('loginError'),
  datePicker: document.getElementById('datePicker'),
  refreshBtn: document.getElementById('refreshBtn'),
  slotsContainer: document.getElementById('slotsContainer'),
  slotTpl: document.getElementById('slotTpl')
};

function toast(msg){
  let n = document.createElement('div');
  n.textContent = msg;
  n.style.position='fixed'; n.style.bottom='16px'; n.style.right='16px';
  n.style.background='#0b1e19'; n.style.border='1px solid #145244';
  n.style.padding='10px 12px'; n.style.borderRadius='10px'; n.style.color='#eafff8';
  n.style.zIndex='9999'; n.style.boxShadow='0 10px 20px rgba(0,0,0,0.3)';
  document.body.appendChild(n);
  setTimeout(()=> n.remove(), 2500);
}

function setBadge() {
  if (state.house) {
    els.houseBadge.textContent = `Casa ${state.house}`;
    els.houseBadge.classList.remove('hidden');
  } else {
    els.houseBadge.classList.add('hidden');
  }
}

function showLogin() { els.loginModal.classList.remove('hidden'); els.mainContent.classList.add('hidden'); }
function hideLogin() { els.loginModal.classList.add('hidden'); els.mainContent.classList.remove('hidden'); }

async function fetchJSON(url, options={}){
  const headers = options.headers || {};
  if (state.token) headers['X-Device-Token'] = state.token;
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    let msg = 'Error';
    try { const j = await res.json(); msg = j.error || msg; } catch {}
    throw new Error(msg);
  }
  return res.json();
}

function initDatePicker() {
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth()+1).padStart(2,'0');
  const dd = String(today.getDate()).padStart(2,'0');
  const todayISO = `${yyyy}-${mm}-${dd}`;
  els.datePicker.value = todayISO;
  els.datePicker.min = todayISO;
  els.datePicker.addEventListener('change', loadSlots);
}

async function ensureAuth() {
  if (!state.token) { showLogin(); return false; }
  try {
    const me = await fetchJSON(API.me);
    state.house = me.house;
    setBadge();
    hideLogin();
    return true;
  } catch (e) {
    localStorage.removeItem('padel_token');
    state.token = null;
    showLogin();
    return false;
  }
}

async function doLogin() {
  els.loginError.textContent = '';
  const houseNumber = parseInt(els.houseInput.value, 10);
  const password = els.pwdInput.value.trim();
  const deviceLabel = els.deviceLabel.value.trim();
  if (!houseNumber || !password) {
    els.loginError.textContent = 'Introduce casa y contraseña';
    return;
  }
  try {
    const data = await fetchJSON(API.login, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ houseNumber, password, deviceLabel })
    });
    state.token = data.token;
    localStorage.setItem('padel_token', state.token);
    state.house = data.house;
    setBadge();
    hideLogin();
    loadSlots();
  } catch (e) {
    els.loginError.textContent = e.message;
  }
}

function wmoToEmoji(code){
  if ([0].includes(code)) return '☀️';
  if ([1,2,3].includes(code)) return '⛅️';
  if ([45,48].includes(code)) return '🌫️';
  if ([51,53,55,56,57].includes(code)) return '🌦️';
  if ([61,63,65,66,67,80,81,82].includes(code)) return '🌧️';
  if ([71,73,75,77,85,86].includes(code)) return '🌨️';
  if ([95,96,99].includes(code)) return '⛈️';
  return '☁️';
}

async function getWeatherFor(dateISO){
  const cache = state.weatherCache[dateISO];
  const now = Date.now();
  if (cache && (now - cache.t < 4.5*60*1000)) return cache.data;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=37.888&longitude=-4.779&hourly=temperature_2m,weathercode&current_weather=true&timezone=Europe%2FMadrid&start_date=${dateISO}&end_date=${dateISO}`;
  const data = await fetch(url).then(r=>r.json());
  state.weatherCache[dateISO] = { t: now, data };
  return data;
}

function renderSlots(payload, weather){
  const { slots, date } = payload;
  els.slotsContainer.innerHTML = '';

  let hourMap = {};
  try {
    const hours = weather?.hourly?.time || [];
    const temps = weather?.hourly?.temperature_2m || [];
    const codes = weather?.hourly?.weathercode || [];
    hours.forEach((iso, idx) => {
      const hh = iso.split('T')[1]?.slice(0,2);
      hourMap[hh] = { t: temps[idx], c: codes[idx] };
    });
  } catch {}

  for (const s of slots) {
    const node = els.slotTpl.content.cloneNode(true);
    node.querySelector('.hour').textContent = `${s.start} - ${s.end}`;

    const hh = s.start.slice(0,2);
    const info = hourMap[hh];
    const wEl = node.querySelector('.weather');
    if (info) wEl.textContent = `${wmoToEmoji(info.c)} ${Math.round(info.t)}°C`;
    else {
      const cw = weather?.current_weather;
      if (cw) wEl.textContent = `${wmoToEmoji(cw.weathercode)} ${Math.round(cw.temperature)}°C`;
      else wEl.textContent = '—';
    }

    const btn = node.querySelector('.action');
    if (s.available) {
      btn.textContent = 'Reservar';
      btn.classList.add('reserve');
      btn.onclick = async () => {
        try {
          await fetchJSON(API.reservar, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ date, startISO: s.id })
          });
          toast('✅ Reserva creada correctamente');
          await loadSlots();
        } catch (e) { toast(e.message); }
      };
    } else if (s.reservedByMe) {
      btn.textContent = 'Cancelar';
      btn.classList.add('cancel');
      btn.onclick = async () => {
        try {
          await fetchJSON(API.cancelar(s.reservationId), { method: 'DELETE' });
          toast('❌ Reserva cancelada correctamente');
          await loadSlots();
        } catch (e){ toast(e.message); }
      };
    } else {
      btn.classList.add('action','disabled');
      btn.disabled = true;
      if (s.past) btn.textContent = 'Pasada';
      else if (s.beyond48h) btn.textContent = '>48 h';
      else btn.textContent = s.house ? `Ocupado (Casa ${s.house})` : 'Ocupado';
    }

    els.slotsContainer.appendChild(node);
  }
}

async function loadSlots(){
  const ok = await ensureAuth();
  if (!ok) return;
  const date = els.datePicker.value;
  try {
    const [data, weather] = await Promise.all([
      fetchJSON(`${API.slots}?date=${date}`),
      getWeatherFor(date)
    ]);
    renderSlots(data, weather);
  } catch (e) { toast(e.message); }
}

els.loginBtn.addEventListener('click', doLogin);
els.refreshBtn.addEventListener('click', loadSlots);

initDatePicker();
ensureAuth().then(ok => { if (ok) loadSlots(); });

setInterval(() => {
  const val = els.datePicker.value;
  if (val) {
    delete state.weatherCache[val];
    loadSlots();
  }
}, 5*60*1000);
