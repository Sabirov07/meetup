"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { createTask, updateTask } from "@/backend/actions/tasks";
import {
  TASK_CATEGORIES,
  TASK_PRIORITIES,
  type MemberSummary,
  type SpaceSummary,
  type TaskView,
  type TaskStatusDef,
} from "@/shared/domain/types";
import type { TranslationKey } from "@/shared/i18n";
import { isProcessStatus } from "@/shared/domain/process";
import { useT } from "@/frontend/i18n";
import { useStatusPresentation } from "./status-meta";
import { toDateInputValue } from "@/frontend/i18n/format";
import { Button } from "@/frontend/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/frontend/components/ui/dialog";
import { AvatarStack } from "@/frontend/components/ui/avatar";
import { Menu, MenuContent, MenuTrigger } from "@/frontend/components/ui/menu";
import { CreateModeSwitch } from "./create-mode-switch";
import { PeopleMenuItems } from "./task-people";
import { SubtaskDraftList, type DraftStep } from "./subtask-draft-list";
import {
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@/frontend/components/ui/field";

/**
 * Validation messages are translation keys, resolved where they are rendered.
 * The schema is built once at module scope, long before anyone has picked a
 * language, so it cannot hold finished sentences.
 */
const schema = z.object({
  title: z.string().trim().min(3, "form.field.titleTooShort"),
  description: z.string().trim().optional(),
  ownerMemberId: z.string(),
  assigneeMemberIds: z.array(z.string()),
  spaceId: z.string(),
  status: z.string().min(1),
  priority: z.enum(TASK_PRIORITIES),
  category: z.enum(TASK_CATEGORIES),
  dueDate: z.string(),
  labels: z.string(),
  estimateHours: z.string(),
});

type FormValues = z.infer<typeof schema>;

const UNASSIGNED = "__unassigned__";
/**
 * Radix's Select treats "" as "nothing chosen" and will not render a item
 * with an empty value, so "no section" needs a sentinel of its own.
 */
const NO_SECTION = "__no_section__";

export function TaskFormDialog({
  open,
  onOpenChange,
  members,
  spaces = [],
  statuses,
  task,
  defaultOwnerId,
  defaultSpaceId,
  defaultStatus,
  defaultPriority,
  onSaved,
  onDescribeTasks,
  quiet,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: MemberSummary[];
  /** The workspace's sections. Empty hides the picker rather than showing one choice. */
  spaces?: SpaceSummary[];
  /** The workspace's statuses, in order, for the picker. */
  statuses: TaskStatusDef[];
  /** Present means edit; absent means create. */
  task?: TaskView | null;
  defaultOwnerId?: string | null;
  /** Pre-selected section, e.g. when creating from a section's own board. */
  defaultSpaceId?: string | null;
  defaultStatus?: TaskView["status"];
  defaultPriority?: TaskView["priority"];
  onSaved?: (task: TaskView) => void;
  /**
   * Hands over to the "describe the work" dialog. Offered only when creating:
   * someone editing one task does not want a batch of new ones.
   */
  onDescribeTasks?: () => void;
  /** This dialog took over from the describe-the-work dialog a frame ago. */
  quiet?: boolean;
}) {
  const editing = Boolean(task);
  const showSwitch = !editing && Boolean(onDescribeTasks);
  const router = useRouter();
  const t = useT();
  // The picker offers the workspace's own flow. A process's stages are not
  // chosen from a list: see the note where the field is drawn.
  const plainStatuses = useMemo(
    () => statuses.filter((status) => !isProcessStatus(status.key)),
    [statuses],
  );
  const { all: allStatuses } = useStatusPresentation(statuses, plainStatuses);
  /**
   * Steps typed before the task exists. Kept outside the form: they are a
   * list, not a field, and they are sent only on create.
   */
  const [steps, setSteps] = useState<DraftStep[]>([]);

  /** Closing forgets the typed steps, so a reopened dialog starts clean. */
  function setOpen(next: boolean) {
    if (!next) setSteps([]);
    onOpenChange(next);
  }

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: "",
      description: "",
      ownerMemberId: UNASSIGNED,
      assigneeMemberIds: [],
      spaceId: NO_SECTION,
      status: "TODO",
      priority: "MEDIUM",
      category: "GENERAL",
      dueDate: "",
      labels: "",
      estimateHours: "",
    },
  });

  // Watched so the "also on it" list can drop whoever becomes the owner.
  const ownerId = useWatch({ control: form.control, name: "ownerMemberId" });
  const chosenSpaceId = useWatch({ control: form.control, name: "spaceId" });
  const inProcessSection = spaces.some((space) => space.id === chosenSpaceId && space.isProcess);

  // Re-seed whenever the dialog opens, so a reused instance never shows the
  // previous task's values.
  useEffect(() => {
    if (!open) return;
    form.reset({
      title: task?.title ?? "",
      description: task?.description ?? "",
      ownerMemberId: task?.owner?.id ?? defaultOwnerId ?? UNASSIGNED,
      assigneeMemberIds: task?.assignees.map((m) => m.id) ?? [],
      spaceId: task?.space?.id ?? defaultSpaceId ?? NO_SECTION,
      status: task?.status ?? defaultStatus ?? "TODO",
      priority: task?.priority ?? defaultPriority ?? "MEDIUM",
      category: task?.category ?? "GENERAL",
      dueDate: toDateInputValue(task?.dueDate),
      labels: task?.labels.join(", ") ?? "",
      estimateHours:
        task?.estimateMinutes != null
          ? String(Math.round((task.estimateMinutes / 60) * 10) / 10)
          : "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id, defaultSpaceId]);

  async function onSubmit(values: FormValues) {
    const labels = values.labels
      .split(",")
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 10);

    const hours = Number.parseFloat(values.estimateHours);
    const estimateMinutes =
      Number.isFinite(hours) && hours > 0 ? Math.round(hours * 60) : null;

    const payload = {
      title: values.title,
      description: values.description?.trim()
        ? values.description.trim()
        : null,
      ownerMemberId:
        values.ownerMemberId === UNASSIGNED ? null : values.ownerMemberId,
      assigneeMemberIds: values.assigneeMemberIds.filter(
        (id) => id !== values.ownerMemberId,
      ),
      spaceId: values.spaceId === NO_SECTION ? null : values.spaceId,
      status: values.status,
      priority: values.priority,
      category: values.category,
      labels,
      dueDate: values.dueDate || null,
      estimateMinutes,
    };

    const subtasks = steps.map((step) => step.title.trim()).filter(Boolean);

    const result = task
      ? await updateTask({ id: task.id, ...payload })
      : await createTask({ ...payload, subtasks });

    if (!result.ok) {
      toast.error(t(editing ? "form.saveFailed" : "form.createFailed"), {
        description: result.error,
      });
      return;
    }

    toast.success(t(editing ? "form.saved" : "form.created"), {
      description: result.data.title,
    });

    // `onSaved` updates the board instantly when this dialog is rendered inside
    // a task store. The header's global "New task" button is not — it lives in
    // the shell, above any provider — so the router refresh is what makes the
    // new task appear there.
    onSaved?.(result.data);
    if (!onSaved) router.refresh();

    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* The two ways of creating work share a size while both are on offer,
          so switching between them moves nothing but the fields themselves. */}
      <DialogContent
        className={showSwitch ? "h-[min(90vh,43.5rem)] max-w-2xl" : "max-w-xl"}
        quiet={quiet}
      >
        <form
          onSubmit={form.handleSubmit(onSubmit)}
          className="flex min-h-0 flex-col"
        >
          {/* Centred over the title; see the same header in the intake dialog. */}
          <DialogHeader className={showSwitch ? "pr-5" : undefined}>
            {showSwitch && (
              <CreateModeSwitch
                value="FORM"
                onChange={(mode) => {
                  if (mode === "FORM") return;
                  setOpen(false);
                  onDescribeTasks?.();
                }}
                className="mx-auto mb-4 w-fit"
              />
            )}
            <DialogTitle>{t(editing ? "form.title.edit" : "form.title.create")}</DialogTitle>
            <DialogDescription>
              {t(editing ? "form.description.edit" : "form.description.create")}
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-4">
            <Field
              label={t("form.field.title")}
              htmlFor="task-title"
              error={
                form.formState.errors.title?.message
                  ? t(form.formState.errors.title.message as TranslationKey)
                  : undefined
              }
            >
              <Input
                id="task-title"
                autoFocus
                placeholder={t("form.field.titlePlaceholder")}
                {...form.register("title")}
              />
            </Field>

            <Field
              label={t("form.field.description")}
              htmlFor="task-description"
              hint={t("form.field.descriptionHint")}
            >
              <Textarea
                id="task-description"
                placeholder={t("form.field.descriptionPlaceholder")}
                {...form.register("description")}
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("tasks.facet.assignee")}>
                <Controller
                  control={form.control}
                  name="ownerMemberId"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={UNASSIGNED}>{t("common.unassigned")}</SelectItem>
                        {members.map((m) => (
                          <SelectItem key={m.id} value={m.id}>
                            {m.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </Field>

              {members.length > 1 && (
                <Field label={t("tasks.facet.alsoOn")}>
                  <Controller
                    control={form.control}
                    name="assigneeMemberIds"
                    render={({ field }) => {
                      const chosen = members.filter(
                        (m) => m.id !== ownerId && field.value.includes(m.id),
                      );
                      return (
                        <Menu>
                          <MenuTrigger asChild>
                            <button
                              type="button"
                              className="flex h-9 w-full min-w-0 items-center gap-2 rounded-md border border-line bg-surface px-3 text-left text-sm text-text transition-colors hover:bg-raised data-[state=open]:bg-raised"
                            >
                              {chosen.length > 0 ? (
                                <>
                                  <AvatarStack members={chosen} size="sm" max={3} />
                                  <span className="min-w-0 truncate">
                                    {chosen.map((m) => m.name).join(", ")}
                                  </span>
                                </>
                              ) : (
                                <span className="text-text-faint">
                                  {t("tasks.people.nobodyElse")}
                                </span>
                              )}
                            </button>
                          </MenuTrigger>
                          <MenuContent align="start">
                            <PeopleMenuItems
                              members={members}
                              ownerId={ownerId === UNASSIGNED ? null : ownerId}
                              assigneeIds={field.value}
                              onOwnerChange={(id) =>
                                form.setValue("ownerMemberId", id ?? UNASSIGNED)
                              }
                              onAssigneesChange={field.onChange}
                            />
                          </MenuContent>
                        </Menu>
                      );
                    }}
                  />
                </Field>
              )}

              {spaces.length > 0 && (
                <Field label={t("spaces.field")} hint={t("spaces.fieldHint")}>
                  <Controller
                    control={form.control}
                    name="spaceId"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_SECTION}>{t("spaces.unfiled")}</SelectItem>
                          {spaces.map((space) => (
                            <SelectItem key={space.id} value={space.id}>
                              {space.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </Field>
              )}

              {inProcessSection ? (
                // A process is not given a status: it starts as a draft and
                // moves when its reviewers open each gate.
                <Field label={t("tasks.facet.status")}>
                  <p className="flex h-8 items-center rounded-md border border-dashed border-line px-2.5 text-xs text-text-muted">
                    {t(editing ? "process.form.statusLocked" : "process.form.startsAsDraft")}
                  </p>
                </Field>
              ) : (
                <Field label={t("tasks.facet.status")}>
                  <Controller
                    control={form.control}
                    name="status"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {allStatuses.map((s) => (
                            <SelectItem key={s.key} value={s.key}>
                              {s.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </Field>
              )}

              <Field label={t("tasks.facet.priority")}>
                <Controller
                  control={form.control}
                  name="priority"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TASK_PRIORITIES.map((p) => (
                          <SelectItem key={p} value={p}>
                            {t(`priority.${p}.label`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </Field>

              <Field label={t("tasks.facet.category")}>
                <Controller
                  control={form.control}
                  name="category"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TASK_CATEGORIES.map((c) => (
                          <SelectItem key={c} value={c}>
                            {t(`category.${c}.label`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </Field>

              <Field
                label={t("form.field.dueDate")}
                htmlFor="task-due"
                hint={t("common.optional")}
              >
                <Input
                  id="task-due"
                  type="date"
                  {...form.register("dueDate")}
                />
              </Field>

              <Field
                label={t("form.field.estimate")}
                htmlFor="task-estimate"
                hint={t("form.field.estimateHint")}
              >
                <Input
                  id="task-estimate"
                  type="number"
                  min="0"
                  step="0.5"
                  placeholder={t("form.field.estimatePlaceholder")}
                  {...form.register("estimateHours")}
                />
              </Field>
            </div>

            <Field
              label={t("form.field.labels")}
              htmlFor="task-labels"
              hint={t("form.field.labelsHint")}
            >
              <Input
                id="task-labels"
                placeholder={t("form.field.labelsPlaceholder")}
                {...form.register("labels")}
              />
            </Field>

            {!editing && (
              <SubtaskDraftList
                value={steps}
                onChange={setSteps}
                disabled={form.formState.isSubmitting}
              />
            )}
          </DialogBody>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={form.formState.isSubmitting}
              loadingLabel={t("common.saving")}
            >
              {t(editing ? "form.submit.edit" : "form.submit.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
