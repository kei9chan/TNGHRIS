// Run from the HRIS root with Node 24. Fixtures only, no production credentials.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const read = name => readFileSync(new URL('../'+name,import.meta.url),'utf8');
const html = read('index.html');
const uploads = ['services/careerResume.ts','components/recruitment/CareerApplicationPage.tsx',
  'components/recruitment/AddApplicantModal.tsx','pages/recruitment/Applicants.tsx',
  'components/recruitment/ApplicantDocuments.tsx','services/applicantDocuments.ts'];
for (const file of uploads) {
  assert.doesNotMatch(read(file), /getPublicUrl\s*\(|\/object\/public\/recruitment-uploads|\/storage\/v1\/object\/public\//i, file);
}
assert.match(read(uploads[0]), /resumes\/intake\//);
assert.match(read(uploads[1]), /upload_proof/);
assert.match(read(uploads[3]), /resume_file_path:\s*filePath/);
assert.match(read(uploads[4]), /await signedResumeUrl\(/);
assert.match(read(uploads[5]), /createSignedUrl\(path, resumeLinkSeconds\)/);
assert.doesNotMatch(html, /<script[^>]+src=["']https?:[^"']*(?:html2canvas|jspdf)/i);
for (const file of ['index.html','index.tsx','App.tsx','modules/nte/memo/pdf.ts',...uploads]) {
  assert.doesNotMatch(read(file), /fonts\.(?:googleapis|gstatic)\.com|hotjar\.com|clarity\.ms|fullstory\.com|rrweb\.record|logrocket\.init|replayIntegration\s*\(/i, file);
}
const fonts = [...read('modules/nte/memo/pdf.ts').matchAll(/from '(@fontsource\/crimson-text\/files\/[^']+\.woff)\?url'/g)];
assert.equal(new Set(fonts.map(m=>m[1])).size,4);
for (const [,font] of fonts) assert.equal(readFileSync('node_modules/'+font).subarray(0,4).toString(),'wOFF');
for (const test of ['recruitmentReaderTest','privateCareerIntakeTest','recruitmentStorageIsolationTest','registrationFeedbackPrivacyTest']) {
  execFileSync(process.execPath,['--experimental-strip-types','tests/'+test+'.mjs'],{stdio:'inherit'});
}
console.log('PASS upload writers, historical and scoped reads, private intake, local fonts and telemetry');
