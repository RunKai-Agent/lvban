function dueReminders(rows, now = Date.now()) {
  return rows.filter(r => r.status === 'pending').flatMap(r => {
    if (r.snoozeUntil) {
      if(now < Date.parse(r.snoozeUntil))return [];
      if(!(r.notified & 4))return [{ reminder:r, phase:'snooze' }];
    }
    const due = Date.parse(r.dueAt);
    if (!Number.isFinite(due)) return [];
    if (now >= due && !(r.notified & 2)) return [{ reminder: r, phase: 'due' }];
    if (r.leadMinutes > 0 && now >= due - r.leadMinutes * 60000 && now < due && !(r.notified & 1)) return [{ reminder: r, phase: 'advance' }];
    return [];
  });
}
function icsEscape(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,'); }
function stamp(s) { return new Date(s).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z'); }
function fold(line) {
  const lines = []; let part = '';
  for (const char of line) {
    if (Buffer.byteLength(part + char) > 73) { lines.push(part); part = ' '; }
    part += char;
  }
  lines.push(part); return lines.join('\r\n');
}
function calendar(rows) {
  const list = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lvban//Lawyer Desktop//CN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const r of rows.filter(x => x.status === 'pending')) {
    list.push('BEGIN:VEVENT', `UID:${r.id}@lvban.local`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(r.dueAt)}`, `DTEND:${stamp(Date.parse(r.dueAt) + 30 * 60000)}`, `SUMMARY:${icsEscape(r.title)}`, `DESCRIPTION:${icsEscape(r.notes)}`);
    list.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(r.title)}`, `TRIGGER:-PT${r.leadMinutes || 0}M`, 'END:VALARM', 'END:VEVENT');
  }
  list.push('END:VCALENDAR');
  return list.map(fold).join('\r\n') + '\r\n';
}
module.exports = { dueReminders, calendar };
