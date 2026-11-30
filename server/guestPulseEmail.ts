// The mail outbox stores a frozen, human-readable report. Parse that versioned
// format at delivery so queued reports also receive the current email design.
type Metric={label:string;value:number;count?:number};
type Choice={label:string;value:string;count:number};
type Feedback={label:string;value:string;count:number};
type Report={unit:string;title:string;responses:number;manager:number;ratings:Metric[];choices:Choice[];themes:Feedback[];followup?:Record<string,number>};
const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const palette={green:{bg:'#e5f6ed',ink:'#167238',tag:'Strong',symbol:'✓'},amber:{bg:'#fff4df',ink:'#915400',tag:'Watch',symbol:'–'},red:{bg:'#fdebec',ink:'#b52c32',tag:'Needs review',symbol:'!'}};
export const ratingBand=(score:number)=>score>=4.5?'green':score>=4?'amber':'red';
export function parseGuestPulseReport(message:string):Report[]{
 const reports:Report[]=[];
 for(const block of message.split(/\n\s*\n/)){
  const lines=block.split('\n');const counts=lines[1]?.match(/^(\d+) responses · (\d+) manager requests$/);
  if(!counts)continue;
  const split=lines[0].lastIndexOf(' · ');if(split<0)continue;
  const report:Report={unit:lines[0].slice(0,split),title:lines[0].slice(split+3),responses:Number(counts[1]),manager:Number(counts[2]),ratings:[],choices:[],themes:[]};
  let section='';
  for(const line of lines.slice(2)){
   if(line==='Manager request follow-up:'){section='followup';report.followup={};continue;}
   if(line==='Ratings (out of 5):'){section='ratings';continue;}
   if(line==='Guest choices:'){section='choices';continue;}
   if(line==='Selected feedback themes:'){section='themes';continue;}
   if(line.startsWith('No feedback received.'))continue;
   if(section==='followup'){const m=line.match(/^(.+): (\d+)$/);if(!m)return [];report.followup![m[1]]=Number(m[2]);}
   else if(section==='ratings'){
    const m=line.match(/^(.+): (\d+(?:\.\d+)?) \((\d+) ratings\)$/);
    if(!m||Number(m[2])<1||Number(m[2])>5)return [];
    report.ratings.push({label:m[1],value:Number(m[2]),count:Number(m[3])});
   }else if(section==='choices'||section==='themes'){
    const m=line.match(/^(.+) — (.+): (\d+)$/);if(!m)return [];
    report[section].push({label:m[1],value:m[2],count:Number(m[3])});
   }else if(line.trim())return [];
  }
  reports.push(report);
 }
 return reports;
}
const table=(content:string,style='')=>`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;${style}">${content}</table>`;
const badge=(label:string,count:number,band:'green'|'amber'|'red')=>`<span style="display:inline-block;margin:4px 6px 0 0;padding:9px 13px;border-radius:24px;background:${palette[band].bg};color:${palette[band].ink};font-size:16px"><strong>${count}</strong> ${esc(label)}</span>`;
function ratingCards(ratings:Metric[]){
 let rows='';
 for(let i=0;i<ratings.length;i+=2){rows+='<tr>'+ratings.slice(i,i+2).map(r=>{
  const p=palette[ratingBand(r.value)];
  return `<td class="rating-cell" width="50%" valign="top" style="padding:5px">${table(`<tr><td style="padding:16px"><div style="font-size:14px;font-weight:700;color:#162d31">${esc(r.label)}</div><div style="margin:7px 0;color:${p.ink}"><strong style="font-size:32px;line-height:1.2">${r.value.toFixed(2)}</strong><span style="font-size:18px"> / 5</span></div><div style="font-size:12px;color:${p.ink};font-weight:700">${p.symbol} ${p.tag} <span style="font-weight:400">· ${r.count} ratings</span></div></td></tr>`,`background:${p.bg};border-radius:12px;`)}</td>`;
 }).join('')+(ratings.length===i+1?'<td class="stack" width="50%"></td>':'')+'</tr>';}
 return table(rows);
}
function themesCard(title:string,items:Feedback[],band:'green'|'amber'){
 const p=palette[band];
 return table(`<tr><td style="padding:16px 16px 10px;font-size:19px;font-weight:800;color:${p.ink}">${esc(title)}</td></tr><tr><td style="padding:0 16px 14px">${items.length?table([...items].sort((a,b)=>b.count-a.count).map(t=>`<tr><td style="padding:9px 0;border-bottom:1px solid #dce6df;font-size:14px;color:#172f32">${esc(t.value)}</td><td align="right" style="padding:9px 0 9px 8px;border-bottom:1px solid #dce6df;font-size:16px;font-weight:700;color:${p.ink}">${t.count}</td></tr>`).join('')):'<p style="font-size:14px;color:#52666a">No themes selected.</p>'}</td></tr>`,`background:${p.bg};border-radius:12px;`);
}
function reportSection(r:Report,dates:string,url:string){
 const returns=r.choices.filter(c=>/would you.*again|would.*return|visit again|come back/i.test(c.label));
 const returnLabel=returns[0]?.label;
 const choices=returns.filter(c=>c.label===returnLabel);const yes=choices.find(c=>/^yes$/i.test(c.value))?.count||0;
 const maybe=choices.find(c=>/^maybe$/i.test(c.value))?.count||0,no=choices.find(c=>/^no$/i.test(c.value))?.count||0;
 const total=choices.reduce((n,c)=>n+c.count,0);
 const loved=r.themes.filter(t=>/love|liked|enjoy|best|praise/i.test(t.label));
 const improvements=r.themes.filter(t=>/better|improv|change|request/i.test(t.label));
 const other=r.themes.filter(t=>!loved.includes(t)&&!improvements.includes(t));
 const low=r.ratings.filter(t=>t.value<4);
 const otherChoices=r.choices.filter(c=>c.label!==returnLabel);
 let body=`<h1 style="font-size:25px;line-height:1.2;margin:0 0 5px;color:#073e42">${esc(r.title)}</h1><p style="font-size:15px;color:#536569;margin:0 0 18px">${esc(r.unit)}</p><p style="font-size:14px;color:#164e52;margin:0 0 22px"><strong>${esc(dates)}</strong> &nbsp; · &nbsp; <strong>${r.responses}</strong> guest responses</p>`;
 if(total>0)body+=table(`<tr><td class="stack hero-cell" width="43%" style="padding:22px;color:#075457"><strong style="font-size:58px;line-height:1;letter-spacing:-3px">${Math.round(yes/total*100)}%</strong><div style="font-size:23px;font-weight:800;margin-top:4px">would return</div></td><td class="stack hero-cell" style="padding:22px;color:#164e52"><strong style="font-size:19px;line-height:1.4">${yes} of ${total} guests said yes</strong><div style="margin-top:10px">${badge('Maybe',maybe,'amber')}${badge('No',no,'red')}</div></td></tr>`,'background:#e1f5ec;border-radius:14px;margin-bottom:22px;');
 if(!r.responses)body+='<div style="padding:18px;background:#fff4df;border-radius:12px;color:#915400;margin-bottom:22px"><strong>No feedback received this week</strong><p style="margin:8px 0 0;font-size:14px;line-height:1.5">Check QR placement and whether guests are being invited to leave feedback.</p></div>';
 if(r.ratings.length)body+=`<h2 style="font-size:22px;margin:0 0 8px;color:#075457">Guest ratings <span style="font-weight:400">(/5)</span></h2>${ratingCards(r.ratings)}`;
 if(low.length)body+=`<div style="margin:16px 0 20px;border-left:5px solid #d84148;border-radius:10px;background:#fde6e6;padding:16px;color:#a52b32;font-size:17px;line-height:1.5;font-weight:700">! ${low.map(x=>`${esc(x.label)} needs review · <span style="white-space:nowrap">${x.value.toFixed(2)} / 5</span>`).join('<br>')}</div>`;
 if(loved.length||improvements.length)body+=table(`<tr><td class="stack theme-cell" width="50%" valign="top" style="padding:5px">${themesCard('Guests loved',loved,'green')}</td><td class="stack theme-cell" width="50%" valign="top" style="padding:5px">${themesCard('Guests asked for',improvements,'amber')}</td></tr>`,'margin:12px 0;');
 if(other.length||otherChoices.length)body+=`<h2 style="font-size:19px;color:#075457">Other guest feedback</h2>${table([...otherChoices,...other].map(x=>`<tr><td style="padding:8px 0;font-size:14px;border-bottom:1px solid #e4ece9">${esc(x.label)} — ${esc(x.value)}</td><td align="right" style="font-weight:700">${x.count}</td></tr>`).join(''))}`;
 if(r.followup)body+=`<div style="padding:16px;margin:18px 0;background:#eaf5f0;border-radius:12px;color:#164e52"><strong>Manager request follow-up</strong>${table(Object.entries(r.followup).map(([label,n])=>`<tr><td style="padding:8px 0;color:${label==='Awaiting acknowledgment'&&n?'#b52c32':'#164e52'}">${esc(label)}</td><td align="right" style="font-weight:700">${n}</td></tr>`).join(''))}<p style="font-size:12px;margin-bottom:0">Status when the report was prepared. Open HRIS for the manager’s recorded concern, action and result.</p></div>`;
 else if(r.manager>0)body+=`<div style="padding:16px;margin:18px 0;background:#fff0d6;border-radius:12px;color:#855000;font-size:16px;line-height:1.5"><strong>${r.manager} manager request${r.manager===1?'':'s'}</strong> — check follow-up status<div style="font-size:12px;margin-top:5px">Requests made during visits; this does not mean follow-up is still outstanding.</div></div>`;
 body+=table(`<tr><td align="center" bgcolor="#086468" style="border-radius:10px"><a href="${esc(url)}" style="display:block;padding:17px 12px;color:#ffffff;font-size:18px;font-weight:700;text-decoration:none">View full report in HRIS &rarr;</a></td></tr>`,'margin-top:20px;');
 return `<tr><td class="content" style="padding:28px 24px;border-bottom:1px solid #dce9e5">${body}</td></tr>`;
}
export function guestPulseEmailHtml(message:string,url:string):string|undefined{
 const reports=parseGuestPulseReport(message);if(!reports.length)return undefined;
 // Only the server constructs the CTA. Reject non-HTTPS and credentialed URLs.
 try{const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password)return undefined;}catch{return undefined;}
 const period=message.match(/^Reporting period: (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/);
 const fmt=(d:string)=>new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(d+'T00:00:00Z'));
 const dates=period?`${fmt(period[1])} – ${fmt(period[2])}`:'Weekly report';
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Guest Pulse · Weekly guest feedback</title><style>@media only screen and (max-width:480px){.outer{padding:12px 5px!important}.content{padding:22px 15px!important}.stack{display:block!important;width:auto!important}.hero-cell{padding:18px 20px!important}.rating-cell{padding:4px!important}.theme-cell{padding:5px 0!important}.brand{font-size:19px!important}.report-title{font-size:23px!important}}</style></head><body style="margin:0;background:#f1eeeb;font-family:Arial,Helvetica,sans-serif;color:#172f32"><div style="display:none;max-height:0;overflow:hidden">Guest Pulse · ${esc(dates)} · ${reports.reduce((n,r)=>n+r.responses,0)} responses. Ratings, guest highlights and areas to review.</div>${table(`<tr><td class="outer" align="center" style="padding:28px 12px">${table(`<tr><td bgcolor="#075c60" style="padding:26px 24px;color:#ffffff;border-radius:16px 16px 0 0">${table('<tr><td class="brand" width="36%" valign="top" style="font-size:23px;line-height:1.3;font-weight:800;padding-right:16px;border-right:1px solid #70aca5">TNG HRIS</td><td style="padding-left:20px"><div class="report-title" style="font-size:27px;line-height:1.15;font-weight:800;letter-spacing:1px">GUEST PULSE</div><div style="font-size:14px;line-height:1.5;margin-top:6px;color:#d2f0e7">Weekly guest feedback</div></td></tr>')}</td></tr>${reports.map(r=>reportSection(r,dates,url)).join('')}<tr><td style="padding:18px 24px 22px"><p style="margin:0;padding:12px;background:#e8f5ef;border-radius:9px;font-size:12px;line-height:1.8;text-align:center;color:#355952"><strong>Rating guide:</strong> <span style="color:#167238">Green ≥4.50</span> · <span style="color:#915400">Amber 4.00–4.49</span> · <span style="color:#b52c32">Red &lt;4.00</span></p><p style="font-size:12px;line-height:1.6;text-align:center;color:#697975;margin:14px 0 0">Theme counts are guest selections; guests may select more than one.<br>Guest comments and contact details stay in HRIS.<br>Based on feedback submitted during the reporting week. Philippine time.</p></td></tr>`,'max-width:640px;background:#ffffff;border-radius:16px;overflow:hidden;')}</td></tr>`)}</body></html>`;
}
