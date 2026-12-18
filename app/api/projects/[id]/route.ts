import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUserFromRequest } from '@/lib/auth/session';
import { getDatabaseAdapter } from '@/lib/db';
import { parseJsonObject, parseNonEmptyString } from '@/lib/api/validation';

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await getCurrentUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized. Please sign in.' }, { status: 401 });
    }

    const projectId = params.id;
    const db = getDatabaseAdapter();

    // Access control: Must be project member
    const isMember = await db.isProjectMember(projectId, user.id);
    if (!isMember) {
      return NextResponse.json(
        { error: 'Forbidden. You are not a member of this project.' },
        { status: 403 }
      );
    }

    const project = await db.getProjectById(projectId);
    if (!project) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    }

    const isLeader = await db.isProjectLeader(projectId, user.id);

    return NextResponse.json({
      project: {
        ...project,
        currentUserRole: isLeader ? 'leader' : 'member',
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await getCurrentUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized. Please sign in.' }, { status: 401 });
    }

    const projectId = params.id;
    const db = getDatabaseAdapter();

    const isLeader = await db.isProjectLeader(projectId, user.id);
    if (!isLeader) {
      return NextResponse.json(
        { error: 'Forbidden. Only the team leader can modify project settings.' },
        { status: 403 }
      );
    }

    const body = await parseJsonObject(request);
    if (!body) {
      return NextResponse.json({ error: 'Invalid request payload.' }, { status: 400 });
    }

    const updates: { name?: string; description?: string; hackathon_name?: string | null } = {};

    if (body.name !== undefined) {
      const validName = parseNonEmptyString(body.name);
      if (!validName) {
        return NextResponse.json({ error: 'Project name must be a non-empty string.' }, { status: 400 });
      }
      updates.name = validName;
    }

    if (body.description !== undefined) {
      if (typeof body.description !== 'string') {
        return NextResponse.json({ error: 'Project description must be a string.' }, { status: 400 });
      }
      updates.description = body.description;
    }

    if (body.hackathon_name !== undefined) {
      if (body.hackathon_name !== null && typeof body.hackathon_name !== 'string') {
        return NextResponse.json({ error: 'Hackathon name must be a string or null.' }, { status: 400 });
      }
      updates.hackathon_name = body.hackathon_name;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { error: 'At least one updatable field (name, description, hackathon_name) is required.' },
        { status: 400 }
      );
    }

    const updated = await db.updateProject(projectId, user.id, updates);

    return NextResponse.json({ project: updated });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to update project.' }, { status: 500 });
  }
}
