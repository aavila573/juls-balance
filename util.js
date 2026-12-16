// Utilidades puras (sin red ni pantalla): pesos, fechas de Bogotá, modelos, IMEI.

const fmtNum = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
export const pesos = (n) => {
  const v = Math.round(Number(n) || 0);
  return (v < 0 ? '-$' : '$') + fmtNum.format(Math.abs(v)).replace(/,/g, '.').replace(/ /g, '.');
};
// "4.600.000" / "$ 4600000" / "4,6" -> número
export const leerPesos = (txt) => {
  if (typeof txt === 'number') return txt;
  const limpio = String(txt || '').replace(/[^\d-]/g, '');
  return limpio === '' || limpio === '-' ? null : Number(limpio);
};

const TZ = 'America/Bogota';
export const hoyBogota = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
export const sumarDias = (iso, d) => {
  const f = new Date(iso + 'T12:00:00Z'); f.setUTCDate(f.getUTCDate() + d); return f.toISOString().slice(0, 10);
};
export const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000);
export const horaBogota = (ts) => new Intl.DateTimeFormat('es-CO', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ts));
export const fechaLarga = (iso) => new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso + 'T12:00:00Z'));
export const fechaCorta = (iso) => iso ? new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(iso + 'T12:00:00Z')) : '';

// ---------- Modelos de iPhone ----------
// Convierte lo que se escriba a formato corto. Devuelve {modelo, capacidad, falta_capacidad, reconocido}
const SUFIJOS = [
  [/pro\s*max|promax|\bpm\b/, 'PM'], [/\bpro\b|\bp\b/, 'P'], [/\bplus\b|\+/, 'PLUS'],
  [/\bair\b/, 'AIR'], [/\bmini\b/, 'MINI'], [/\be\b/, 'E'],
];
export function normalizarModelo(entrada) {
  let t = ' ' + String(entrada || '').toLowerCase().replace(/iphone|ipone|iphne/g, ' ').trim() + ' ';
  let capacidad = '';
  const cap = t.match(/(\d+)\s*(tb|t|gb|g)?\b(?!.*\d)/);
  // capacidad: número >= 32 o 1/2 seguido de t/tb
  const capT = t.match(/\b([12])\s*(tb|t)\b/);
  const capG = t.match(/\b(32|64|128|256|512)\s*(gb|g)?\b/);
  if (capT) { capacidad = capT[1] + 'T'; t = t.replace(capT[0], ' '); }
  else if (/\b1000\s*(gb|g)?\b/.test(t)) { capacidad = '1T'; t = t.replace(/\b1000\s*(gb|g)?\b/, ' '); }
  else if (capG) { capacidad = capG[1] + 'G'; t = t.replace(capG[0], ' '); }
  void cap;
  // pegados: "15pm", "16e", "15p"
  t = t.replace(/\b(\d{1,2})(pm|promax|pro|plus|air|mini|e|p)\b/g, '$1 $2');
  const num = t.match(/\b(\d{1,2}|xr|xs|x|se)\b/);
  if (!num) return { modelo: String(entrada || '').trim().toUpperCase(), capacidad, falta_capacidad: !capacidad, reconocido: false };
  let resto = t.replace(num[0], ' ');
  let suf = '';
  if (/xs\s*max/.test(t)) { suf = ' MAX'; resto = resto.replace(/max/, ' '); }
  for (const [re, s] of SUFIJOS) { if (re.test(resto)) { suf = s; break; } }
  const base = num[1].toUpperCase();
  return { modelo: base + suf, capacidad, falta_capacidad: !capacidad, reconocido: true };
}

const NOMBRES = { PM: ' Pro Max', P: ' Pro', PLUS: ' Plus', AIR: ' Air', MINI: ' mini', E: 'e', ' MAX': ' Max' };
export function nombreCompleto(modelo, capacidad) {
  const m = String(modelo || '').match(/^(\d{1,2}|XR|XS|X|SE)(PM|P|PLUS|AIR|MINI|E| MAX)?$/);
  if (!m) return [modelo, capacidad].filter(Boolean).join(' ');
  return `iPhone ${m[1]}${m[2] ? NOMBRES[m[2]] : ''}${capacidad ? ' ' + capacidad : ''}`;
}
export const nombreCorto = (modelo, capacidad) => [modelo, capacidad].filter(Boolean).join(' ');

// ---------- IMEI (15 dígitos con dígito de control Luhn) ----------
export function imeiValido(imei) {
  const s = String(imei || '').replace(/\D/g, '');
  if (s.length !== 15) return false;
  let suma = 0;
  for (let i = 0; i < 15; i++) {
    let d = +s[i];
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    suma += d;
  }
  return suma % 10 === 0;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
