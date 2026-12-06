import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { runDueRecurring } from '@/lib/recurring';
import { forEachUser } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Cron entry point for the recurring due check (the app also runs it when
 * opened). Posts auto-post entries that are due, in every person's database;
 * idempotent, so any schedule is safe.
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
    return NextResponse.json(
      { error: 'Set CRON_SECRET to enable this route.' },
      { status: 503 }
    );
  }
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const runs = await forEachUser(() => runDueRecurring());
  let posted = 0;
  let errors = 0;
  for (const run of runs) {
    if (run.ok) {
      posted += run.result.posted;
      errors += run.result.errors.length;
    } else {
      console.error(`Recurring cron run failed for ${run.userId}:`, run.error);
    }
  }
  const failed = runs.filter((r) => !r.ok).length;
  return NextResponse.json(
    { success: failed === 0, people: runs.length, failed, posted, errors },
    { status: failed === runs.length ? 500 : 200 }
  );
}

export const GET = handle;
export const POST = handle;
