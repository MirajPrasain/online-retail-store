// Small helpers shared by routes and views.

const ICONS = { AUD: '🎧', ACC: '⌨️', KIT: '☕', BOK: '📘' };

function money(v) {
  const n = Number(v);
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function icon(sku) {
  return ICONS[String(sku).slice(0, 3)] || '📦';
}

// "2026-12-08" -> "Dec 8, 2026" (string maths only, so no time-zone surprises)
function date(v) {
  if (!v) return '';
  const [y, m, d] = String(v).slice(0, 10).split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[m - 1]} ${d}, ${y}`;
}

function stars(avg) {
  const n = Math.round(Number(avg) || 0);
  return '★'.repeat(n) + '☆'.repeat(5 - n);
}

// Strict positive integer from form/query input, or null.
function toInt(v) {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim();
  return /^\d{1,9}$/.test(s) ? Number(s) : null;
}

// Only allow redirects back into this site.
function safeNext(v) {
  return typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') ? v : '/';
}

function flash(req, type, message) {
  req.session.flash = { type, message };
}

module.exports = { money, icon, date, stars, toInt, safeNext, flash };
