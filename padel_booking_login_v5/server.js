
import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import cookieParser from 'cookie-parser';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import { DateTime } from 'luxon';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(bodyParser.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

const CONFIG_PATH = path.join(__dirname, 'config.json');
const HOUSES_PATH = path.join(__dirname, 'data', 'houses.json');
const DB_PATH = path.join(__dirname, 'data', 'reservations.json');

function loadJson(p) { return JSON.parse(fs.readFileSync(p, 'utf-8')); }
function saveJson(p, d) { fs.writeFileSync(p, JSON.stringify(d, null, 2)); }

let CONFIG = loadJson(CONFIG_PATH);
let HOUSES = loadJson(HOUSES_PATH);

function nowTZ() { return DateTime.now().setZone(CONFIG.timezone); }

function getDB() {
  if (!fs.existsSync(DB_PATH)) saveJson(DB_PATH, { reservations: [], devices: {} });
  return loadJson(DB_PATH);
}
function commitDB(db){ saveJson(DB_PATH, db); }

// ---- Auth by device token (neighbors) ----
function authenticate(req, res, next){
  const token = req.headers['x-device-token'];
  if (!token) return res.status(401).json({ error: 'Falta token' });
  const db = getDB();
  const device = db.devices[token];
  if (!device) return res.status(401).json({ error: 'Token inválido' });
  req.house = device.house;
  req.deviceId = token;
  next();
}

// ---- Admin auth (cookie token) ----
const ADMIN_USER = 'admin';
const ADMIN_PASS = 'Padel.Manzana-4';

function adminAuth(req, res, next){
  const t = req.cookies['admin_token'];
  if (!t) return res.status(401).json({ error: 'No autorizado' });
  const db = getDB();
  if (db.adminToken && db.adminToken === t) return next();
  return res.status(401).json({ error: 'Token inválido' });
}

// ---- Seasonal schedule helpers ----
function lastSunday(year, month){
  let d = DateTime.local(year, month, 1).endOf('month').setZone(CONFIG.timezone);
  while (d.weekday !== 7) d = d.minus({ days: 1 });
  return d.startOf('day');
}

function isSummer(date) {
  const y = date.year;
  const summerStart = lastSunday(y, 3);
  const winterStart = lastSunday(y, 10);
  return date >= summerStart && date < winterStart;
}

// Build slot list for a given date
function getSlotsForDate(dt) {
  const isFriOrSat = (dt.weekday === 5 || dt.weekday === 6);
  const summer = isSummer(dt);

  // NEW: Inverted ranges
  // - Summer: up to 23:00 (like old winter)
  // - Winter: up to 22:30 (like old summer)
  const base_summer = [  // ends 23:00
    ['10:00','11:30'],
    ['11:30','13:00'],
    ['13:00','14:00'],
    ['14:00','15:00'],
    ['17:00','18:00'],
    ['18:00','19:00'],
    ['19:00','20:00'],
    ['20:00','21:30'],
    ['21:30','23:00']
  ];
  const base_winter = [  // ends 22:30
    ['10:00','11:30'],
    ['11:30','13:00'],
    ['13:00','14:00'],
    ['14:00','15:00'],
    ['17:00','18:00'],
    ['18:00','19:00'],
    ['19:00','20:00'],
    ['20:00','21:15'],
    ['21:15','22:30']
  ];

  let template = summer ? base_summer : base_winter;

  // Fridays/Saturdays always to 23:00:
  // - Summer already ends 23:00 by default -> no change.
  // - Winter default ends 22:30 -> extend last slot to 23:00.
  if (!summer && isFriOrSat) {
    template = base_winter.slice(0, -1).concat([['21:15','23:00']]);
  }

  return template.map(([s, e]) => {
    const [sh, sm] = s.split(':').map(Number);
    const [eh, em] = e.split(':').map(Number);
    const start = dt.set({ hour: sh, minute: sm, second: 0, millisecond: 0 });
    const end = dt.set({ hour: eh, minute: em, second: 0, millisecond: 0 });
    return { start, end };
  });
}

// ---- Routes ----

// Login neighbors
app.post('/api/login', (req, res) => {
  const { houseNumber, password, deviceLabel } = req.body || {};
  if (!houseNumber || !password) return res.status(400).json({ error: 'Datos incompletos' });
  const house = String(houseNumber);
  if (!HOUSES[house]) return res.status(400).json({ error: 'Casa no válida' });
  if (HOUSES[house].password !== password) return res.status(401).json({ error: 'Contraseña incorrecta' });

  const db = getDB();
  const token = uuidv4();
  db.devices[token] = {
    house, deviceLabel: deviceLabel || 'dispositivo', createdAt: nowTZ().toISO()
  };
  commitDB(db);
  res.json({ token, house });
});

// Admin login
app.post('/api/admin/login', (req, res) => {
  const { user, pass } = req.body || {};
  if (user !== ADMIN_USER || pass !== ADMIN_PASS) return res.status(401).json({ error: 'Credenciales inválidas' });
  const db = getDB();
  const t = uuidv4();
  db.adminToken = t;
  commitDB(db);
  res.cookie('admin_token', t, { httpOnly: true, sameSite: 'lax' });
  res.json({ ok: true });
});

// Me
app.get('/api/me', authenticate, (req, res) => {
  res.json({ house: req.house });
});

// List slots
app.get('/api/slots', authenticate, (req, res) => {
  const dateStr = req.query.date;
  if (!dateStr) return res.status(400).json({ error: 'Falta date' });
  const reqDate = DateTime.fromISO(dateStr, { zone: CONFIG.timezone }).startOf('day');
  const now = nowTZ();

  const limit = now.plus({ hours: CONFIG.max_hours_ahead });

  const db = getDB();
  const raw = getSlotsForDate(reqDate);
  const items = raw.map(({start, end}) => {
    const existing = db.reservations.find(r => r.startISO === start.toISO());
    // Past only when the slot has ENDED
    const past = end <= now;
    const beyond48h = start > limit;
    const available = !existing && !past && !beyond48h;
    return {
      id: start.toISO(),
      date: reqDate.toISODate(),
      start: start.toFormat('HH:mm'),
      end: end.toFormat('HH:mm'),
      available,
      past,
      beyond48h,
      reservedByMe: existing ? (existing.house === req.house) : false,
      reservationId: existing ? existing.id : null,
      house: existing ? existing.house : null
    };
  });

  res.json({ date: reqDate.toISODate(), slots: items, now: now.toISO(), limit: limit.toISO(), summer: isSummer(reqDate) });
});

// Create reservation (allow booking if started but NOT ended)
app.post('/api/reservas', authenticate, (req, res) => {
  const { date, startISO } = req.body || {};
  if (!date || !startISO) return res.status(400).json({ error: 'Datos incompletos' });
  const now = nowTZ();
  const start = DateTime.fromISO(startISO, { zone: CONFIG.timezone });

  // find slot end based on schedule for that date
  const day = start.startOf('day');
  const slots = getSlotsForDate(day);
  const match = slots.find(s => s.start.toISO() === startISO);
  if (!match) return res.status(400).json({ error: 'Franja no válida' });
  const end = match.end;

  // Only block if the slot already ENDED
  if (end <= now) return res.status(400).json({ error: 'La franja ya ha pasado' });
  if (start > now.plus({ hours: CONFIG.max_hours_ahead })) return res.status(400).json({ error: 'Fuera de ventana (48h exactas)' });

  const db = getDB();

  const already = db.reservations.find(r => r.date === date && r.house === req.house);
  if (already) return res.status(409).json({ error: 'Ya tienes una reserva ese día' });

  const exists = db.reservations.find(r => r.startISO === startISO);
  if (exists) return res.status(409).json({ error: 'Ese horario ya está reservado' });

  const id = uuidv4();
  db.reservations.push({ id, house: req.house, date, startISO, createdAt: now.toISO() });
  commitDB(db);
  res.json({ ok: true, id });
});

// Cancel reservation
app.delete('/api/reservas/:id', authenticate, (req, res) => {
  const id = req.params.id;
  const db = getDB();
  const idx = db.reservations.findIndex(r => r.id === id);
  if (idx === -1) return res.status(404).json({ error: 'No existe' });
  const r = db.reservations[idx];
  if (r.house !== req.house) return res.status(403).json({ error: 'No puedes cancelar reservas de otra casa' });
  db.reservations.splice(idx, 1);
  commitDB(db);
  res.json({ ok: true });
});

// ---- Admin endpoints ----
app.get('/api/admin/reservas', adminAuth, (req, res) => {
  const db = getDB();
  res.json({ reservations: db.reservations });
});
app.delete('/api/admin/reservas/:id', adminAuth, (req, res) => {
  const id = req.params.id;
  const db = getDB();
  const idx = db.reservations.findIndex(r => r.id === id);
  if (idx === -1) return res.status(404).json({ error: 'No existe' });
  db.reservations.splice(idx, 1);
  commitDB(db);
  res.json({ ok: true });
});
app.get('/api/admin/devices', adminAuth, (req, res) => {
  const db = getDB();
  res.json({ devices: db.devices });
});
app.get('/api/admin/export', adminAuth, (req, res) => {
  const db = getDB();
  res.setHeader('Content-Disposition', 'attachment; filename="reservas.json"');
  res.json(db);
});

app.get('/api/health', (req,res)=> res.json({ ok: true }));

app.get('/admin', (req,res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.get('/', (req,res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Servidor en puerto ' + PORT));
