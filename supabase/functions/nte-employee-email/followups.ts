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

export function hrReport(p: Report) {
  const weekly = p.kind === 'weekly_report';
  const service = p.cases.filter(item => item.serve);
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
  return {cc: [p.cc], subject: '[TNG HRIS] ' + subject + ' — ' + p.day, text: paragraphs.join('\n\n')};
}
