import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUserFromRequest } from '@/lib/auth/session';
import { getDatabaseAdapter } from '@/lib/db';
import { getJoinErrorStatus, parseJsonObject, parseNonEmptyString } from '@/lib/api/validation';

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await getCurrentUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized. Please sign in.' }, { status: 401 });
    }

    const projectId = params.id;
    const body = await parseJsonObject(request);
    if (!body) {
      return NextResponse.json({ error: 'Invalid request payload.' }, { status: 400 });
    }

    const inviteCode = parseNonEmptyString(body.inviteCode);
    if (!inviteCode) {
      return NextResponse.json({ error: 'Invite code is required.' }, { status: 400 });
    }

    const db = getDatabaseAdapter();
    const project = await db.getProjectById(projectId);
    if (!project) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    }

    if (project.invite_code.toUpperCase() !== inviteCode.toUpperCase()) {
      return NextResponse.json({ error: 'Invalid invitation code.' }, { status: 400 });
    }

    const membership = await db.joinProject(projectId, user.id, 'member');

    return NextResponse.json({
      success: true,
      projectId,
      membership,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to join project.' },
      { status: getJoinErrorStatus(err) }
    );
  }
}
