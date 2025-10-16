
async function fetchJSON(url, options={}){
  const res = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json' } });
  if (!res.ok) {
    let msg = 'Error';
    try { const j = await res.json(); msg = j.error || msg; } catch {}
    throw new Error(msg);
  }
  return res.json();
}

const els = {
  loginSection: document.getElementById('adminLoginSection'),
  adminApp: document.getElementById('adminApp'),
  adminUser: document.getElementById('adminUser'),
  adminPass: document.getElementById('adminPass'),
  adminLoginBtn: document.getElementById('adminLoginBtn'),
  adminLoginMsg: document.getElementById('adminLoginMsg'),
  tabReservas: document.getElementById('tabReservas'),
  tabDevices: document.getElementById('tabDevices'),
  viewReservas: document.getElementById('viewReservas'),
  viewDevices: document.getElementById('viewDevices'),
  reservasList: document.getElementById('reservasList'),
  devicesList: document.getElementById('devicesList'),
  adminWeather: document.getElementById('adminWeather')
};

async function adminLogin(){
  els.adminLoginMsg.textContent = '';
  try {
    await fetchJSON('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ user: els.adminUser.value.trim(), pass: els.adminPass.value.trim() })
    });
    els.loginSection.classList.add('hidden');
    els.adminApp.classList.remove('hidden');
    await refreshAll();
  } catch (e) {
    els.adminLoginMsg.textContent = e.message;
  }
}

async function refreshAll(){
  await Promise.all([loadReservas(), loadDevices(), loadAdminWeather()]);
}

function fmt(dtISO) {
  const d = new Date(dtISO);
  return d.toLocaleString('es-ES', { timeZone: 'Europe/Madrid' });
}

async function loadReservas(){
  const data = await fetchJSON('/api/admin/reservas');
  els.reservasList.innerHTML = '';
  data.reservations.sort((a,b)=> a.startISO.localeCompare(b.startISO));
  for (const r of data.reservations) {
    const div = document.createElement('div');
    div.className = 'item';
    div.innerHTML = `
      <div>
        <div><strong>Casa ${r.house}</strong> — ${r.date}</div>
        <div class="meta">Inicio: ${fmt(r.startISO)} · Creado: ${fmt(r.createdAt)}</div>
      </div>
      <div>
        <button class="danger" data-id="${r.id}">Eliminar</button>
      </div>
    `;
    div.querySelector('button.danger').onclick = async () => {
      if (!confirm('¿Eliminar reserva?')) return;
      try {
        await fetchJSON('/api/admin/reservas/' + r.id, { method: 'DELETE' });
        await loadReservas();
      } catch (e) { alert(e.message); }
    };
    els.reservasList.appendChild(div);
  }
  if (!data.reservations.length) {
    const empty = document.createElement('div');
    empty.className = 'item';
    empty.innerHTML = '<div class="meta">No hay reservas.</div>';
    els.reservasList.appendChild(empty);
  }
}

async function loadDevices(){
  const data = await fetchJSON('/api/admin/devices');
  els.devicesList.innerHTML = '';
  const entries = Object.entries(data.devices || {})
    .sort((a,b)=> (a[1].createdAt || '').localeCompare(b[1].createdAt || ''));
  for (const [token, d] of entries) {
    const div = document.createElement('div');
    div.className = 'item';
    const tokenShort = token.slice(0,8) + '…';
    div.innerHTML = `
      <div>
        <div><strong>Casa ${d.house}</strong> — ${d.deviceLabel || 'dispositivo'}</div>
        <div class="meta">Registrado: ${fmt(d.createdAt)} · Token: ${tokenShort}</div>
      </div>
    `;
    els.devicesList.appendChild(div);
  }
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'item';
    empty.innerHTML = '<div class="meta">No hay dispositivos registrados.</div>';
    els.devicesList.appendChild(empty);
  }
}

async function loadAdminWeather(){
  try {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=37.888&longitude=-4.779&current_weather=true&timezone=Europe%2FMadrid';
    const data = await fetch(url).then(r=>r.json());
    const cw = data.current_weather;
    const txt = cw ? `Meteo: ${Math.round(cw.temperature)}°C, ${cw.windspeed} km/h` : 'Meteo: —';
    els.adminWeather.textContent = txt;
  } catch {
    els.adminWeather.textContent = 'Meteo: —';
  }
}

function switchTab(which){
  if (which === 'reservas') {
    els.tabReservas.classList.add('active');
    els.tabDevices.classList.remove('active');
    els.viewReservas.classList.remove('hidden');
    els.viewDevices.classList.add('hidden');
  } else {
    els.tabDevices.classList.add('active');
    els.tabReservas.classList.remove('active');
    els.viewDevices.classList.remove('hidden');
    els.viewReservas.classList.add('hidden');
  }
}

els.adminLoginBtn.addEventListener('click', adminLogin);
els.tabReservas.addEventListener('click', () => switchTab('reservas'));
els.tabDevices.addEventListener('click', () => switchTab('devices'));

setInterval(() => {
  if (!els.adminApp.classList.contains('hidden')) {
    refreshAll();
  }
}, 60000);
