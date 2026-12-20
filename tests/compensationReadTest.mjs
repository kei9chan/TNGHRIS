import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
const bundle = await build({
  entryPoints: ['modules/compensation/model.ts'],
  platform: 'node',
  bundle: true,
  format: 'esm',
  write: false,
});
const { offerProjection, offerText } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);
const offer = { basePay: 150000, startDate: new Date('2026-07-01') };
const terms = { annualView: 'confirmed', grossMonthlySalary: 150000 };
const illustration = offerProjection(offer, terms);
assert.equal(illustration.annual, 1950000);
assert.equal(illustration.average, 162500);
assert.match(offerText(offer, terms), /₱975,000 including ₱75,000/);
assert.match(offerText({ ...offer, startDate: new Date('2026-07-13') }, terms), /actual paid days/);
assert.match(offerText(offer, { ...terms, regularizationSalary: 170000 }), /Pay changes/);
assert.equal(offerText(offer, {}), ''); // Historical offers
assert.equal(offerText(offer, { ...terms, annualView: 'off' }), '');
assert.equal(
  offerProjection(offer, {
    ...terms,
    allowances: [
      { name: 'phone', guaranteed: true, amount: 2000 },
      { name: 'incentive', guaranteed: false, amount: 3000 },
    ],
    benefits: [{ name: 'medical', included: true, monthlyAmount: 5000 }],
  }).annual,
  1974000,
);
assert.equal(offerProjection(offer, { ...terms, compensationEntered: false }), null);
assert.equal(offerProjection({ ...offer, basePay: 0 }, { annualView: 'confirmed' }), null);
const db = new PGlite();
const source = readFileSync('supabase/migrations/20260906043821_payroll_net_phase5.sql', 'utf8');
const fn = (n) => {
  const start = source.indexOf('create function private.' + n + '(');
  assert.ok(start > 0);
  return source.slice(start, source.indexOf('$$;', start) + 3);
};
const migration = readFileSync('supabase/migrations/20261221073000_compensation_read.sql', 'utf8');
assert.doesNotMatch(migration, /\b(insert into|update |delete from|truncate |alter table|create trigger)\b/i);
try {
  await db.exec('create schema private;' + fn('payroll_net_money') + fn('payroll_contributions_2026'));
  await db.exec(`
create role anon;
create role authenticated;
create table public.hris_users(id uuid,full_name text,business_unit text,end_date date);
create table public.payroll_pay_packages(employee_id uuid,scope_id uuid,stream text default 'employee_payroll',status text default 'approved',effective_from date default '2025-01-01',created_at timestamptz default now(),rate_type text default 'Monthly',base_amount numeric,components jsonb default '[]',treatment jsonb default '{"payBasis":"gross","thirteenthMonth":"included"}');
create table public.payroll_approval_runs(id uuid,scope_id uuid,mode text,special_run_id uuid);
create table public.payroll_released_payslips(id uuid,employee_id uuid,run_id uuid,payload jsonb);
create table public.payroll_payment_batches(id uuid,run_id uuid);
create table public.payroll_disbursements(run_id uuid);
create table public.payroll_employee_issues(id uuid,payslip_id uuid);
create table public.payroll_issue_corrections(issue_id uuid,corrected_payslip_id uuid,correction_kind text);
create function public.current_hris_user_id() returns uuid language sql as $$select current_setting('test.emp')::uuid$$;
create function private.confirmed_slip_visible(uuid) returns boolean language sql as $$select true$$;
create function private.payroll_employee_payment(uuid,uuid,numeric) returns jsonb language sql as $$select '{"complete":false}'::jsonb$$;
create function private.payroll_package_scope_permission(uuid,uuid,text,text) returns boolean language sql as $$select $2=current_setting('test.scope')::uuid$$;
create function private.workflow_user_has_role(uuid,text) returns boolean language sql as $$select false$$;
create function private.payroll_has_access(text,uuid) returns boolean language sql as $$select current_setting('test.management')='yes'$$;
`);
  await db.exec(migration);
  const emp = '00000000-0000-4000-8000-000000000001',
    outside = '00000000-0000-4000-8000-000000000002';
  const sample = {
    rate_type: 'Monthly',
    base_amount: 150000,
    components: [],
    treatment: { payBasis: 'gross', thirteenthMonth: 'included' },
  };
  const read = async (sql, params = []) => (await db.query('select ' + sql + ' as v', params)).rows[0].v;
  const forecast = (changes = {}, days = null) =>
    read("private.tng_pay_projection($1,$2,true,'2026-09-30')", [
      JSON.stringify({ ...sample, ...changes }),
      days,
    ]);
  const { budget, forecast: pay } = await forecast();
  assert.deepEqual(
    [pay.annual, pay.average, budget.monthly, budget.annual, budget.sss, budget.phil, budget.pag],
    [1950000, 162500, 168730, 2024760, 3530, 2500, 200],
  );
  assert.equal((await forecast({ rate_type: 'Daily' })).forecast, undefined);
  assert.equal((await forecast({ rate_type: 'Daily', base_amount: 1000 }, 240)).forecast.annual, 260000);
  assert.equal((await forecast({ treatment: { payBasis: 'net_tax' } })).budget, undefined);
  assert.equal(
    (await forecast({ treatment: { payBasis: 'gross', thirteenthMonth: 'excluded' } })).forecast.annual,
    1800000,
  );
  const extras = await forecast({
    components: [
      { category: 'de_minimis', amount: '1000', frequency: 'Per cutoff', thirteenthMonth: 'excluded' },
      { category: 'fixed_allowance', amount: '2500', thirteenthMonth: 'included' },
      { category: 'employer_paid_benefit', amount: '500' },
      { category: 'reimbursable_allowance', amount: '5000' },
      { category: 'service_charge', amount: '1500' },
      { category: 'employee_deduction', amount: '800' },
      { category: 'employer_contribution', amount: '3530' },
      { category: 'fixed_allowance', amount: '500', status: 'rejected' },
    ],
  });
  assert.equal(extras.forecast.annual, 1950000 + 4500 * 12 + 2500);
  assert.equal(extras.budget.annual, 2024760 + 5000 * 12 + 2500);
  await db.exec(`set test.emp='${emp}';set test.scope='${emp}';set test.management='no';
 insert into hris_users values ('${emp}','Sample','Unit A',null),('${outside}','Outside','Unit B',null);
 insert into payroll_pay_packages(employee_id,scope_id,base_amount) values ('${emp}','${emp}',150000),('${outside}','${outside}',100000);
 insert into payroll_approval_runs values ('${emp}','${emp}','live',null),('${outside}','${emp}','shadow',null);
`);
  const me = () => read("tng_my_pay('2026-09-30',null)");
  assert.equal((await me()).history.cost, undefined);
  assert.equal((await me()).budget, undefined);
  assert.equal((await me()).history.earned, null);
  assert.equal(await read('tng_can_view_costs()'), false);
  assert.deepEqual(await read('tng_employer_costs()'), []);
  assert.equal(
    await read("has_function_privilege('anon','public.tng_employer_costs(uuid,integer)','execute')"),
    false,
  );
  assert.equal(
    await read(
      "has_function_privilege('authenticated','private.tng_released_summary(uuid,date,boolean)','execute')",
    ),
    false,
  );
  const slip = async (id, to, amount, run = emp, overrides = {}) =>
    db.query('insert into payroll_released_payslips values ($1,$2,$3,$4)', [
      id,
      emp,
      run,
      JSON.stringify({
        to,
        gross: amount + 1000,
        employer: 200,
        lines: [
          { label: 'Calendar-prorated semi-monthly basic', amount },
          { label: 'Approved actual overtime', amount: 1000 },
        ],
        ...overrides,
      }),
    ]);
  const uid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  for (let i = 1; i <= 9; i++) await slip(uid(i), '2026-0' + i + '-15', 150000);
  await slip(uid(10), '2026-09-16', 99999, outside);
  await slip(uid(11), '2025-12-15', 99999);
  await slip(uid(12), '2026-10-15', 99999);
  const history = () => read("private.tng_released_summary($1,'2026-09-30',false)", [emp]);
  let h = await history();
  assert.deepEqual([h.earned, h.basic, h.latest, h.count, h.periods.length], [112500, 1350000, 12500, 9, 9]);
  await slip(uid(13), '2026-09-15', 162000, emp, {
    lines: [
      { label: 'Regular base / approved paid leave / grace', amount: 162000 },
      { label: 'Reviewed unpaid minutes', amount: -1200 },
    ],
  });
  await db.exec(
    `insert into payroll_employee_issues values ('${uid(14)}','${uid(9)}');insert into payroll_issue_corrections values ('${uid(14)}','${uid(13)}','revised');`,
  );
  assert.equal((await history()).earned, 113400);
  await db.exec(`insert into payroll_approval_runs values ('${uid(15)}','${emp}','live','${uid(16)}');`);
  await slip(uid(17), '2026-09-30', 20000, uid(15), {
    gross: 20000,
    employer: 0,
    lines: [{ sourceKey: '13th:2026', amount: 50000, settled: 30000, remaining: 20000 }],
  });
  assert.equal((await history()).paid, 0);
  await db.exec(
    `insert into payroll_disbursements values ('${uid(15)}');set test.management='yes';set role authenticated;`,
  );
  assert.equal((await me()).budget, undefined);
  assert.equal(await read('tng_can_view_costs()'), true);
  assert.deepEqual(await read('tng_employer_costs($1)', [outside]), []);
  const costs = await read('tng_employer_costs()');
  assert.equal(costs.length, 1);
  assert.equal(costs[0].name, 'Sample');
  await db.exec('reset role;');
  const internal = await read("private.tng_released_summary($1,'2026-09-30',true)", [emp]);
  assert.equal(internal.paid, 20000);
  assert.equal(internal.cost, 8 * 151200 + 163200 + 20000);
  assert.equal(internal.earned, 113400);
  console.log(
    'Passed offer, forecast, scope, privacy, release, revision, shadow, payment and employer-cost cases.',
  );
} catch (e) {
  console.error(e.message, e.where || '', e.stack?.slice(0, 450));
  process.exitCode = 1;
} finally {
  await db.close();
}
