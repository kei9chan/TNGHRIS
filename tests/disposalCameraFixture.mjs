import fs from 'node:fs';
import { createOperationsFixture, id } from './operationsFixture.mjs';
export { id };
export async function cameraFixture() {
  const db = await createOperationsFixture();
  await db.exec(`create table public.notifications(user_id text,type text,title text,message text,link text,related_entity_id text,dedupe_key text unique);
 create function private.business_unit_operating(uuid,date default current_date) returns boolean language sql as $$select true$$;
 update public.business_units set name='The Fun Roof' where id='${id(1)}';`);
  for (const suffix of [
    '_disposal_checks.sql',
    '_disposal_camera_runs.sql',
    '_disposal_run_review_queue.sql'
  ]) {
    const file = fs.readdirSync('supabase/migrations').find((n) => n.endsWith(suffix));
    try {
      await db.exec(fs.readFileSync('supabase/migrations/' + file, 'utf8'));
    } catch (e) {
      await db.close();
      throw Error([file, e.message, e.where, 'position', e.position].join(' '));
    }
  }
  return db;
}
