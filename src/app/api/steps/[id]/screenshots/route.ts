import { NextResponse } from "next/server";
import { getSessionContext } from "@/backend/auth/guards";
import { getTask } from "@/backend/data/tasks";
import { message } from "@/backend/i18n/message";
import { ProcessError } from "@/backend/process/access";
import { attachStepScreenshot } from "@/backend/process/screenshots";
import { SCREENSHOT_KINDS, type ScreenshotKind } from "@/shared/domain/process";

/**
 * Receives a screenshot for one step of a process.
 *
 * A Route Handler for the same reason the document upload is one: a Server
 * Function's body is capped at 1 MB, and a screenshot is routinely larger.
 *
 * The image and the row that ties it to the step are written together, and
 * the reply is the whole task, so the strip shows the new screenshot from the
 * same shape every other change to the task arrives in. The limits and the
 * rule about who may attach live in `backend/process/screenshots`, where the
 * MCP tool reaches them too.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const session = await getSessionContext();
  if (!session) {
    return NextResponse.json({ error: await message("errors.sessionExpired") }, { status: 401 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: await message("errors.upload.unreadable") }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: await message("errors.upload.noFile") }, { status: 400 });
  }

  const kindField = form.get("kind");
  const kind: ScreenshotKind = (SCREENSHOT_KINDS as readonly unknown[]).includes(kindField)
    ? (kindField as ScreenshotKind)
    : "REAL";
  const caption = form.get("caption");

  try {
    const { task } = await attachStepScreenshot({
      stepId: id,
      workspaceId: session.workspace.id,
      actorMemberId: session.member.id,
      bytes: new Uint8Array(await file.arrayBuffer()),
      filename: file.name,
      mimeType: file.type,
      caption: typeof caption === "string" ? caption : null,
      kind,
    });

    const view = await getTask(task.id, session.workspace.id);
    if (!view) {
      return NextResponse.json({ error: await message("errors.task.goneShort") }, { status: 404 });
    }
    return NextResponse.json(view, { status: 201 });
  } catch (error) {
    if (error instanceof ProcessError) {
      return NextResponse.json({ error: await message(error.key, error.vars) }, { status: 422 });
    }
    throw error;
  }
}
