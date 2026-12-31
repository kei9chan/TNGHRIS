// Run against a disposable test database with pgcrypto in extensions.
// node tests/rsvpDatabase.mjs | psql -X -v ON_ERROR_STOP=1 test_db
import { readFileSync } from 'node:fs';
const load=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const migration=(load('../supabase/migrations/20261231030500_announcement_rsvp.sql')
 .split('select cron.schedule')[0]+load('../supabase/migrations/20261231061200_rsvp_presentation.sql')).replace(/\b(private|public|telegram_private|vault)\./g,'rsvp_test.');
const suite=[load('rsvpFixtures.sql'),migration,load('rsvpCases.sql')].join('\n');
if(/\b(public|private|telegram_private|vault|cron)\./.test(suite))throw Error('Unexpected test schema');
console.log('begin;\nset local plpgsql.check_asserts=on;\n'+suite+'\nrollback;');
