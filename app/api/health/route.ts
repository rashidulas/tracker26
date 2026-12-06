import { NextResponse } from 'next/server';
import { forEachUser, prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  // Every person's database answers a simple query.
  const runs = await forEachUser(() => prisma.category.count());
  const failed = runs.filter((r) => !r.ok);
  for (const run of failed) console.error(`Health check failed for ${run.userId}:`, 'error' in run ? run.error : '');

  // Public (no login), so it reports status only: no counts, names or error text.
  return NextResponse.json(
    {
      status: failed.length === 0 ? 'ok' : 'error',
      database: failed.length === 0 ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    },
    { status: failed.length === 0 ? 200 : 500 }
  );
}
