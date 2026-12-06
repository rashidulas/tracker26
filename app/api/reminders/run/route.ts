import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { forEachUser, prisma } from '@/lib/prisma';
import { todayInAppTimeZone } from '@/lib/dates';
import { runDueRecurring } from '@/lib/recurring';
import { loadUpcoming } from '@/lib/recurringQueries';
import { buildReminders, REMINDER_HORIZON_DAYS } from '@/lib/reminders';
import { pushConfig, runReminderNotifications } from '@/lib/push';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * The daily cron (vercel.json): for every person, posts auto-post entries
 * that are due, then sends a notification for every reminder that has not
 * been notified yet (to that person's devices).
 * Both steps are idempotent, so any schedule is safe.
 *
 * Requires CRON_SECRET, sent as `Authorization: Bearer <CRON_SECRET>` (what
 * Vercel Cron sends). Without CRON_SECRET configured the route is disabled.
 */
function authorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get('authorization') ?? '';
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function handle(request: NextRequest) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Set CRON_SECRET to enable this route.' }, { status: 503 });
  }
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const today = todayInAppTimeZone();
  const runs = await forEachUser(async () => {
    const posted = await runDueRecurring({ today });
    const reminders = buildReminders(await loadUpcoming(today, REMINDER_HORIZON_DAYS), today);
    const notified = pushConfig()
      ? await runReminderNotifications({ db: prisma, reminders })
      : { sent: 0, devices: 0, removed: 0 };
    return { posted: posted.posted, errors: posted.errors.length, reminders: reminders.length, ...notified };
  });
  const totals = { posted: 0, errors: 0, reminders: 0, sent: 0, devices: 0, removed: 0 };
  for (const run of runs) {
    if (!run.ok) {
      console.error(`Reminder cron run failed for ${run.userId}:`, run.error);
      continue;
    }
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += run.result[key];
  }
  const failed = runs.filter((r) => !r.ok).length;
  return NextResponse.json(
    {
      success: failed === 0,
      people: runs.length,
      failed,
      notificationsConfigured: pushConfig() !== null,
      ...totals,
    },
    { status: failed === runs.length ? 500 : 200 }
  );
}

export const GET = handle;
export const POST = handle;
