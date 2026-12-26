import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUserFromRequest } from '@/lib/auth/session';
import { getDatabaseAdapter } from '@/lib/db';

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string; contribId: string } }
) {
  try {
    const user = await getCurrentUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized. Please sign in.' }, { status: 401 });
    }

    const projectId = params.id?.trim();
    const contribId = params.contribId?.trim();
    if (!projectId || !contribId) {
      return NextResponse.json({ error: 'Invalid project or contribution ID.' }, { status: 400 });
    }
    const db = getDatabaseAdapter();

    const isMember = await db.isProjectMember(projectId, user.id);
    if (!isMember) {
      return NextResponse.json(
        { error: 'Forbidden. You are not a member of this project.' },
        { status: 403 }
      );
    }

    const contribution = await db.getContributionById(contribId);
    if (!contribution || contribution.project_id !== projectId) {
      return NextResponse.json({ error: 'Contribution not found.' }, { status: 404 });
    }

    return NextResponse.json({ contribution });
  } catch (err) {
    console.error('Failed to fetch contribution:', err);
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 });
  }
}
