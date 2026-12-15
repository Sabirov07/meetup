"use server";

import { requireSessionForAction } from "@/backend/auth/guards";
import {
  listUnreadNotifications,
  markNotificationsRead,
  type NotificationView,
} from "@/backend/notifications/discussion";
import { guarded, ok, type ActionResult } from "./shared";

/**
 * What the bell asks for between page loads.
 *
 * The shell is rendered once per navigation, and someone reading a document
 * for twenty minutes navigates nowhere — so the bell checks back on its own,
 * or a mention would wait for the next click to be seen.
 */
export async function fetchNotifications(): Promise<ActionResult<NotificationView[]>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    return ok(await listUnreadNotifications(session.member.id, session.workspace.id));
  });
}

/** Marks the caller's own notifications read: one task's, or all of them. */
export async function readNotifications(input: {
  taskId?: string;
}): Promise<ActionResult<NotificationView[]>> {
  return guarded(async () => {
    const session = await requireSessionForAction();
    await markNotificationsRead(session.member.id, session.workspace.id, input.taskId);
    return ok(await listUnreadNotifications(session.member.id, session.workspace.id));
  });
}
