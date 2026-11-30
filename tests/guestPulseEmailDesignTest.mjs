import assert from 'node:assert/strict';import fs from 'node:fs';import ts from 'typescript';
const dir=new URL('../node_modules/.guest-pulse-design-tests/',import.meta.url);fs.mkdirSync(dir,{recursive:true});
fs.writeFileSync(new URL('guestPulseEmail.js',dir),ts.transpileModule(fs.readFileSync(new URL('../server/guestPulseEmail.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText);
const {guestPulseEmailHtml,parseGuestPulseReport,ratingBand}=await import(new URL('guestPulseEmail.js',dir));
const report=`Reporting period: 2026-11-23 to 2026-11-29 (Philippine time)
Based on feedback submitted during the reporting week.

Inflatable Island Beach Club · Balay Balay Restaurant
21 responses · 1 manager requests
Ratings (out of 5):
Food & drinks: 4.67 (21 ratings)
Staff friendliness: 4.52 (21 ratings)
Speed of service: 4.48 (21 ratings)
Value for money: 3.95 (21 ratings)
Guest choices:
Would you eat here again? — Maybe: 4
Would you eat here again? — No: 1
Would you eat here again? — Yes: 16
Selected feedback themes:
What did you love? — Friendly staff: 14
What did you love? — Beach atmosphere: 12
What did you love? — Favorite dish: 9
What did you love? — Quick service: 8
What did you love? — Good value: 3
What’s one thing we could do better? — More choices: 8
What’s one thing we could do better? — Faster service: 5
What’s one thing we could do better? — Portion size: 5
What’s one thing we could do better? — Food temperature: 3
What’s one thing we could do better? — Table cleanliness: 1

Manager requests count requests made during visits; it does not indicate whether follow-up is still outstanding. Guest comments and contact details remain in HRIS.`;
const url='https://hris.thenextperience.com/operations?view=Guest+Pulse&pulseWeek=2026-11-23';
const withResults=report.replace('\n\nManager requests count', '\nManager request follow-up:\nAwaiting acknowledgment: 0\nIn progress: 0\nResolved: 1\nClosed without resolution: 0\n\nManager requests count');
const outcomeHtml=guestPulseEmailHtml(withResults,url);assert.match(outcomeHtml,/Manager request follow-up/);assert.match(outcomeHtml,/Resolved/);assert.doesNotMatch(outcomeHtml,/check follow-up status/);
const html=guestPulseEmailHtml(report,url);assert.equal(parseGuestPulseReport(report).length,1);
assert.match(html,/76%/);assert.match(html,/16 of 21/);assert.match(html,/Value for money needs review · <span[^>]+>3.95/);
assert.match(html,/Table cleanliness/);assert.match(html,/Good value/);assert.match(html,/check follow-up status/);assert.match(html,/pulseWeek=2026-11-23/);
assert.doesNotMatch(html,/Proposed|Option 3|unresolved|overdue/);
assert.equal(ratingBand(4.5),'green');assert.equal(ratingBand(4.49),'amber');assert.equal(ratingBand(4),'amber');assert.equal(ratingBand(3.99),'red');
assert.equal(guestPulseEmailHtml('A differently formatted report',url),undefined,'unknown format uses original text email fallback');
assert.equal(guestPulseEmailHtml(report,'javascript:alert(1)'),undefined);
assert.equal(guestPulseEmailHtml(report.replace('4.67 (21 ratings)','99.00 (21 ratings)'),url),undefined);
const escaped=guestPulseEmailHtml(report.replace('Balay Balay Restaurant','<script>alert(1)</script>').replace('More choices','<img src=x>'),url);assert.doesNotMatch(escaped,/<script>|<img src=x>/);assert.match(escaped,/&lt;script&gt;/);
const zero='Test BU · Quiet venue\n0 responses · 0 manager requests\nNo feedback received. Check QR placement and whether guests are being invited.';
const zeroHtml=guestPulseEmailHtml(zero,url);assert.match(zeroHtml,/No feedback received/);assert.doesNotMatch(zeroHtml,/would return|>0%</);
const multi=guestPulseEmailHtml(report+'\n\n'+zero,url);assert.match(multi,/Balay Balay/);assert.match(multi,/Quiet venue/);
const other=guestPulseEmailHtml(report.replace('Would you eat here again?','How was parking?'),url);assert.match(other,/Other guest feedback/);
fs.writeFileSync(new URL('preview.html',dir),html);
console.log('Guest Pulse design: thresholds, counts, themes, confidentiality wording, escaping, empty reports, multiple venues and fallback passed.');
