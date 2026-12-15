"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { fetchNotifications, readNotifications } from "@/backend/actions/notifications";
import type { NotificationView } from "@/backend/notifications/discussion";
import type { Translate } from "@/shared/i18n";
import { useI18n } from "@/frontend/i18n";

/**
 * The messages said to this person that they have not read yet.
 *
 * Held above the page rather than in the header, because two places need it:
 * the bell shows it, and an open discussion both clears it (reading the thread
 * is reading the notification) and listens to it (a notification about the
 * thread on screen means the thread on screen is out of date).
 *
 * The list arrives with every page render and is checked again in between, so
 * a mention reaches someone who is sitting on one page without them touching
 * anything.
 */

type Notifications = {
  items: NotificationView[];
  /** Marks everything about one task's discussion read, here and on the server. */
  markTaskRead: (taskId: string) => void;
  markAllRead: () => void;
};

const NotificationsContext = createContext<Notifications>({
  items: [],
  markTaskRead: () => {},
  markAllRead: () => {},
});

export function useNotifications(): Notifications {
  return useContext(NotificationsContext);
}

/** How often the bell checks back while the tab is on screen. */
const CHECK_EVERY_MS = 45_000;
/** Coming back to the tab fires two events at once; one check is enough. */
const CHECK_GAP_MS = 5_000;

export function NotificationsProvider({
  initial,
  children,
}: {
  initial: NotificationView[];
  children: ReactNode;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [items, setItems] = useState(initial);

  // A new render of the shell carries the server's own list; it replaces
  // whatever was patched locally since the last one.
  const [rendered, setRendered] = useState(initial);
  if (initial !== rendered) {
    setRendered(initial);
    setItems((current) => (sameIds(current, initial) ? current : initial));
  }

  // Between renders, ask.
  useEffect(() => {
    let cancelled = false;
    let lastCheck = Date.now();

    function check() {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastCheck < CHECK_GAP_MS) return;
      lastCheck = Date.now();
      void fetchNotifications().then((result) => {
        if (cancelled || !result.ok) return;
        setItems((current) => (sameIds(current, result.data) ? current : result.data));
      });
    }

    const timer = setInterval(check, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, []);

  // Anything that was not there before is announced once. What was already
  // unread when the page opened is not — the bell is glowing for it.
  const announced = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (announced.current === null) {
      announced.current = new Set(items.map((item) => item.id));
      return;
    }
    for (const item of items) {
      if (announced.current.has(item.id)) continue;
      announced.current.add(item.id);
      toast(notificationTitle(item, t), {
        description: notificationDetail(item, t),
        action: {
          label: t("notifications.open"),
          onClick: () => router.push(notificationHref(item)),
        },
      });
    }
  }, [items, router, t]);

  const markTaskRead = useCallback((taskId: string) => {
    setItems((current) =>
      current.some((item) => item.taskId === taskId)
        ? current.filter((item) => item.taskId !== taskId)
        : current,
    );
    void readNotifications({ taskId });
  }, []);

  const markAllRead = useCallback(() => {
    setItems((current) => (current.length === 0 ? current : []));
    void readNotifications({});
  }, []);

  const value = useMemo(
    () => ({ items, markTaskRead, markAllRead }),
    [items, markTaskRead, markAllRead],
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

function sameIds(a: NotificationView[], b: NotificationView[]): boolean {
  return a.length === b.length && a.every((item, index) => item.id === b[index]?.id);
}

/** Opens the task the message was posted on, with its discussion. */
export function notificationHref(item: NotificationView): string {
  return `/all-tasks?task=${encodeURIComponent(item.taskId)}`;
}

/** "Maya Chen mentioned you" — who did what. */
export function notificationTitle(item: NotificationView, t: Translate): string {
  if (item.fromAi) return t("notifications.aiAnswered");
  const name = item.actorName ?? t("activity.someone");
  return t(item.kind === "MENTION" ? "notifications.mentioned" : "notifications.replied", { name });
}

/** What was said, or that it was a picture when nothing was. */
export function notificationDetail(item: NotificationView, t: Translate): string {
  return item.excerpt || (item.hasImage ? t("doc.image") : "");
}
