type CaseTask = {
  id: string; number: string; employee: string; serve: boolean; action: string;
  ageDays: number; ageBasis: string; reminders: number; serviceDays: number | null;
  deadline: string | null;
};

type Report = {kind: 'weekly_report' | 'service_report'; day: string; cc: string; cases: CaseTask[]};
const noticeUrl = (id: string) => 'https://tnghris-omega.vercel.app/feedback/nte/' + encodeURIComponent(id);
const manila = new Intl.DateTimeFormat('en-PH', {timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short'});
const days = (count: number) => count + (count === 1 ? ' day' : ' days');

export function acknowledgmentReminder(p: {name: string; number: string; nteId: string}) {
  return {
    subject: '[TNG HRIS] Please acknowledge your Notice to Explain',
    text: [
      'Hello ' + (p.name || 'there') + ',',
      'Your Notice to Explain ' + (p.number || '') + ' is still awaiting receipt. Please sign in, read the notice, and select “Acknowledge receipt and reply.”',
      'Acknowledgment confirms receipt only. HRIS will then show the deadline for your written explanation.',
      noticeUrl(p.nteId)
    ].join('\n\n')
  };
}

function escapeHtml(value: string | number) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function caseCard(item: CaseTask) {
  const ref = item.number || item.id;
  const suffix = '(' + item.employee + ')';
  const number = ref.toLowerCase().endsWith(suffix.toLowerCase()) ? ref.slice(0, -suffix.length).trim() : ref;
  const status = item.serve
    ? (item.serviceDays == null ? 'Awaiting personal service' : 'Awaiting personal service · ' + days(item.serviceDays))
    : item.action;
  const deadline = item.deadline ? '<br>Explanation due <strong>' + escapeHtml(manila.format(new Date(item.deadline))) + ' (Manila)</strong>' : '';
  return `<div style="background:#ffffff;border:1px solid #d2d9df;border-left:4px solid ${item.serve ? '#bd7411' : '#387ead'};border-radius:8px;margin:0 0 12px;padding:14px;overflow-wrap:anywhere">
    <div style="font-size:13px;color:#475569">${escapeHtml(number)}</div>
    <strong style="font-size:17px">${escapeHtml(item.employee)}</strong>
    <div style="margin:7px 0;color:${item.serve ? '#754600' : '#185078'};font-weight:bold">${escapeHtml(status)}</div>
    <div style="font-size:14px;color:#334155">${escapeHtml(days(item.ageDays) + ' ' + item.ageBasis)}${item.serve ? ' · Prior reminder emails accepted: ' + escapeHtml(item.reminders) : ''}${deadline}</div>
    <a style="display:inline-block;margin-top:10px;padding:10px 15px;background:#184d53;border-radius:5px;color:white;text-decoration:none;font-weight:bold" href="${escapeHtml(noticeUrl(item.id))}">${item.serve ? 'Record personal service' : 'Open NTE'}</a>
  </div>`;
}

export function hrReport(p: Report) {
  const weekly = p.kind === 'weekly_report';
  const service = p.cases.filter(item => item.serve).sort((a, b) => (b.serviceDays ?? 0) - (a.serviceDays ?? 0) || b.ageDays - a.ageDays);
  const other = p.cases.filter(item => !item.serve);
  const subject = weekly ? 'Weekly NTE to-do list' : 'NTEs requiring personal service';
  function entry(item: CaseTask) {
    const lines = [item.number || item.id];
    if (item.employee && !(item.number || '').includes(item.employee)) lines.push(item.employee);
    lines.push(item.action + '.', days(item.ageDays) + ' ' + item.ageBasis + '.');
    if (item.serve) {
      lines.push('Personal service pending for ' + days(item.serviceDays ?? 0) + ' as of today. Employee reminder emails accepted before today: ' + item.reminders + '.');
    }
    if (item.deadline) lines.push('Written explanation due ' + manila.format(new Date(item.deadline)) + ' Philippine time.');
    lines.push(noticeUrl(item.id));
    return lines.join('\n');
  }
  const paragraphs = ['Jed,', 'NTE follow-up for ' + p.day + ' (Philippine time).'];
  if (service.length) {
    paragraphs.push('PERSONAL SERVICE REQUIRED (' + service.length + ')',
      'Please serve each employee personally. In the NTE, select “Record personal service”, enter the actual time and proof, then confirm. The response period starts from documented receipt.',
      ...service.map(entry));
  } else {
    paragraphs.push('No NTEs currently require personal service after reminders.');
  }
  if (weekly) {
    paragraphs.push('OTHER OPEN NTE TASKS (' + other.length + ')', ...other.map(entry));
  }
  const waiting = service.flatMap(item => item.serviceDays == null ? [] : [item.serviceDays]);
  const oldest = waiting.length ? 'Longest wait for personal service: ' + days(Math.max(...waiting)) : '';
  const overview = service.length + ' awaiting personal service' + (weekly ? ' · ' + other.length + (other.length === 1 ? ' other open task' : ' other open tasks') : '');
  paragraphs.splice(2, 0, [overview, oldest].filter(Boolean).join('\n'));
  const html = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
    <body style="margin:0;background:#f3f5f6;font:16px/1.45 Arial,sans-serif;color:#172d3b">
    <div style="max-width:600px;margin:auto;background:#ffffff">
      <div style="background:#203747;color:white;padding:22px 18px">
        <div style="font-size:13px;color:#d8e6ed">TNG HRIS · Human Resources</div>
        <h1 style="margin:4px 0;font-size:24px">${weekly ? 'Weekly NTE follow-up' : 'Personal service follow-up'}</h1>
        <div>${escapeHtml(p.day)} · Philippine time</div>
      </div>
      <div style="padding:16px">
        <div style="background:#e0f2ee;color:#174f47;padding:14px;border-radius:8px">
          <strong>Overview</strong><div style="font-size:19px">${escapeHtml(overview)}</div>${escapeHtml(oldest)}
        </div>
        ${service.length ? '<h2 style="font-size:19px">Personal service required</h2><p>Serve each employee personally. Open the NTE and select <strong>Record personal service</strong> to enter the actual time and proof. The response period starts from documented receipt.</p>' + service.map(caseCard).join('') : ''}
        ${weekly && other.length ? '<h2 style="font-size:19px">Other open tasks</h2>' + other.map(caseCard).join('') : ''}
      </div>
    </div></body></html>`;
  return {cc: [p.cc], html, subject: '[TNG HRIS] ' + subject + ' — ' + p.day, text: paragraphs.join('\n\n')};
}
