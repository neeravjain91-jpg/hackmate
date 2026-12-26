import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUserFromRequest } from '@/lib/auth/session';
import { getDatabaseAdapter } from '@/lib/db';

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await getCurrentUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized. Please sign in.' }, { status: 401 });
    }

    const projectId = params.id?.trim();
    if (!projectId) {
      return NextResponse.json({ error: 'Invalid project ID.' }, { status: 400 });
    }
    const db = getDatabaseAdapter();

    const isMember = await db.isProjectMember(projectId, user.id);
    if (!isMember) {
      return NextResponse.json(
        { error: 'Forbidden. You are not a member of this project.' },
        { status: 403 }
      );
    }

    const members = await db.getProjectMembers(projectId);
    return NextResponse.json({ members });
  } catch (err) {
    console.error('Failed to list project members:', err);
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 });
  }
}
