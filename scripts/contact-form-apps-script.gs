/**
 * Contact form backend — paste into the Google Sheet's Apps Script editor
 * (Extensions → Apps Script), then Deploy → New deployment → Web app
 * (Execute as: Me, Who has access: Anyone) and copy the /exec URL into
 * FORM_ENDPOINT in contact-form.js.
 */
const SHEET_NAME = 'Leads';
const NOTIFY_EMAIL = 'manoj.inamanamelluri123@gmail.com';
const HEADERS = ['Timestamp', 'Name', 'Email', 'Service', 'Budget', 'Timeline', 'Message', 'Page'];
const ALLOWED_HOSTS = ['www.craftbymanoj.in', 'craftbymanoj.in'];
// Set the Turnstile secret under Project Settings → Script properties as TURNSTILE_SECRET (never in code).
const LIMITS = { perEmailSeconds: 60, perMinute: 5, perHour: 20 };
const MAX = { name: 100, email: 150, service: 60, budget: 60, timeline: 60, message: 3000, page: 200 };

function doPost(e) {
  try {
    const raw = JSON.parse((e.postData && e.postData.contents) || '{}');
    if (raw.website) return reply({ ok: true }); // honeypot: pretend success

    if (!verifyTurnstile(raw.token)) {
      return reply({ ok: false, error: 'Verification failed. Please refresh and try again.' });
    }

    const d = {};
    Object.keys(MAX).forEach(k => { d[k] = String(raw[k] || '').trim().slice(0, MAX[k]); });

    if (!d.name || !d.message || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) {
      return reply({ ok: false, error: 'Please fill in your name, a valid email, and a message.' });
    }

    if ((d.message.match(/https?:\/\//gi) || []).length > 2) return reply({ ok: true }); // link spam: drop silently
    if (rateLimited(d.email)) {
      return reply({ ok: false, error: 'Too many messages right now. Please try again in a few minutes.' });
    }

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
      if (sheet.getLastRow() === 0) {
        sheet.appendRow(HEADERS);
        sheet.setFrozenRows(1);
      }
      sheet.appendRow([
        new Date(), safe(d.name), safe(d.email), safe(d.service),
        safe(d.budget), safe(d.timeline), safe(d.message), safe(d.page)
      ]);
    } finally {
      lock.releaseLock();
    }

    MailApp.sendEmail({
      to: NOTIFY_EMAIL,
      replyTo: d.email,
      subject: 'New enquiry: ' + (d.service || 'Contact form') + ' — ' + d.name,
      body: [
        'Name: ' + d.name,
        'Email: ' + d.email,
        'Service: ' + (d.service || '-'),
        'Budget: ' + (d.budget || '-'),
        'Timeline: ' + (d.timeline || '-'),
        '',
        d.message,
        '',
        'Sent from: ' + (d.page || '-')
      ].join('\n')
    });

    return reply({ ok: true });
  } catch (err) {
    return reply({ ok: false, error: 'Something went wrong. Please email me directly.' });
  }
}

// Verifies the Cloudflare Turnstile token. If no secret is configured the check is skipped.
function verifyTurnstile(token) {
  const secret = PropertiesService.getScriptProperties().getProperty('TURNSTILE_SECRET');
  if (!secret) return true;
  if (!token) return false;
  try {
    const res = UrlFetchApp.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'post',
      payload: { secret: secret, response: String(token) },
      muteHttpExceptions: true
    });
    const out = JSON.parse(res.getContentText());
    return out.success === true && (!out.hostname || ALLOWED_HOSTS.indexOf(out.hostname) !== -1);
  } catch (err) {
    return false;
  }
}

// Per-email, per-minute and per-hour caps (protects the sheet and the daily email quota).
function rateLimited(email) {
  const cache = CacheService.getScriptCache();
  const emailKey = 'em_' + email.toLowerCase();
  if (cache.get(emailKey)) return true;
  const minKey = 'min_' + Math.floor(Date.now() / 60000);
  const hourKey = 'hr_' + Math.floor(Date.now() / 3600000);
  const min = Number(cache.get(minKey) || 0);
  const hr = Number(cache.get(hourKey) || 0);
  if (min >= LIMITS.perMinute || hr >= LIMITS.perHour) return true;
  cache.put(emailKey, '1', LIMITS.perEmailSeconds);
  cache.put(minKey, String(min + 1), 120);
  cache.put(hourKey, String(hr + 1), 7200);
  return false;
}

// Stop spreadsheet formula injection from submitted text.
function safe(v) { return /^[=+\-@]/.test(v) ? "'" + v : v; }

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
