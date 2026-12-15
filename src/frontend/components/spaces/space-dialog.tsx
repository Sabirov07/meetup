"use client";

import { useState } from "react";
import { toast } from "sonner";
import { createSpace, deleteSpace, updateSpace } from "@/backend/actions/spaces";
import { ACCENT_TOKENS, type MemberSummary, type SpaceSummary } from "@/shared/domain/types";
import { useI18n } from "@/frontend/i18n";
import { cn } from "@/frontend/lib/utils";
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
import { Switch } from "@/frontend/components/ui/feedback";
import {
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/frontend/components/ui/field";
import { spaceDot } from "./space-color";

const NOBODY = "__nobody__";

/**
 * Creating and editing a section.
 *
 * One dialog for both, because they are the same three fields and a section
 * is a small enough thing that a separate "settings" screen for it would be
 * ceremony. `space` present means edit; absent means create.
 *
 * Deliberately not a form library: three controls, one of which is a colour
 * swatch row, is below the weight at which react-hook-form earns its import.
 *
 * The one setting with consequences is "process section". It is what makes the
 * tasks filed here show a goal, a flow, screenshots and review gates, and it
 * names the two people who hold those gates — so the dialog says what the
 * switch does to the tasks already inside, in both directions.
 */
export function SpaceDialog({
  open,
  onOpenChange,
  space,
  members = [],
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present means edit, absent means create. */
  space?: SpaceSummary | null;
  /** The workspace's people, to choose a process section's reviewers from. */
  members?: MemberSummary[];
  onSaved?: (space: SpaceSummary) => void;
}) {
  const { t } = useI18n();
  const editing = Boolean(space);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [colorToken, setColorToken] = useState<string>("violet");
  const [isProcess, setIsProcess] = useState(false);
  const [pmReviewerId, setPmReviewerId] = useState<string>(NOBODY);
  const [ceoId, setCeoId] = useState<string>(NOBODY);
  const [saving, setSaving] = useState(false);

  // Re-seed whenever the dialog opens, or opens on a different section, so a
  // reused instance never shows the last one's values.
  //
  // Adjusting state during render rather than in an effect is React's
  // documented way to sync state with a changed prop: it re-renders before
  // anything is painted, instead of cascading a second time afterwards.
  const seed = open ? `${space?.id ?? "new"}\u0000${space?.name ?? ""}` : null;
  const [seededFrom, setSeededFrom] = useState<string | null>(seed);
  if (seededFrom !== seed) {
    setSeededFrom(seed);
    setName(space?.name ?? "");
    setDescription(space?.description ?? "");
    setColorToken(space?.colorToken ?? "violet");
    setIsProcess(space?.isProcess ?? false);
    setPmReviewerId(space?.pmReviewerMemberId ?? NOBODY);
    setCeoId(space?.ceoMemberId ?? NOBODY);
    setSaving(false);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;

    setSaving(true);
    // The process settings are sent only when they differ from what is
    // stored: they are an administrator's to change, and an untouched switch
    // must not turn renaming a section into a refused request for someone
    // who is not one.
    const pmReviewerMemberId = pmReviewerId === NOBODY ? null : pmReviewerId;
    const ceoMemberId = ceoId === NOBODY ? null : ceoId;
    const payload = {
      name: trimmed,
      colorToken: colorToken as (typeof ACCENT_TOKENS)[number],
      description: description.trim() || null,
      ...(isProcess !== (space?.isProcess ?? false) ? { isProcess } : {}),
      ...(isProcess && pmReviewerMemberId !== (space?.pmReviewerMemberId ?? null)
        ? { pmReviewerMemberId }
        : {}),
      ...(isProcess && ceoMemberId !== (space?.ceoMemberId ?? null) ? { ceoMemberId } : {}),
    };
    const result = space
      ? await updateSpace({ id: space.id, ...payload })
      : await createSpace(payload);
    setSaving(false);

    if (!result.ok) {
      toast.error(t(editing ? "spaces.saveFailed" : "spaces.createFailed"), {
        description: result.error,
      });
      return;
    }

    toast.success(t(editing ? "spaces.saved" : "spaces.created"), {
      description: result.data.name,
    });
    onSaved?.(result.data);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form onSubmit={submit} className="flex min-h-0 flex-col">
          <DialogHeader>
            <DialogTitle>
              {t(editing ? "spaces.edit.title" : "spaces.create.title")}
            </DialogTitle>
            <DialogDescription>
              {t(editing ? "spaces.edit.description" : "spaces.create.description")}
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-4">
            <Field label={t("spaces.field.name")} htmlFor="space-name">
              <Input
                id="space-name"
                autoFocus
                maxLength={60}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t("spaces.field.namePlaceholder")}
              />
            </Field>

            <Field
              label={t("spaces.field.description")}
              htmlFor="space-description"
              hint={t("common.optional")}
            >
              <Input
                id="space-description"
                maxLength={200}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={t("spaces.field.descriptionPlaceholder")}
              />
            </Field>

            <Field label={t("spaces.field.colour")}>
              <div className="flex items-center gap-2">
                {ACCENT_TOKENS.map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() => setColorToken(token)}
                    aria-label={token}
                    aria-pressed={colorToken === token}
                    className={cn(
                      "flex h-7 w-7 items-center justify-center rounded-full border transition-colors",
                      colorToken === token
                        ? "border-accent-bright"
                        : "border-transparent hover:border-line-strong",
                    )}
                  >
                    <span className={cn("h-3.5 w-3.5 rounded-full", spaceDot(token))} />
                  </button>
                ))}
              </div>
            </Field>

            <div className="rounded-lg border border-line px-3 py-2.5">
              <label className="flex cursor-pointer items-start gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-text">
                    {t("spaces.process.label")}
                  </span>
                  <span className="mt-0.5 block text-2xs leading-4 text-text-muted">
                    {t("spaces.process.hint")}
                  </span>
                </span>
                <Switch
                  checked={isProcess}
                  onCheckedChange={setIsProcess}
                  aria-label={t("spaces.process.label")}
                  className="mt-0.5"
                />
              </label>

              {isProcess && (
                <div className="mt-3 space-y-3 border-t border-line pt-3">
                  <Field label={t("spaces.process.pm")}>
                    <ReviewerSelect
                      value={pmReviewerId}
                      onChange={setPmReviewerId}
                      members={members}
                      label={t("spaces.process.pm")}
                    />
                    <p className="text-2xs leading-4 text-text-faint">{t("spaces.process.pmHint")}</p>
                  </Field>
                  <Field label={t("spaces.process.ceo")}>
                    <ReviewerSelect
                      value={ceoId}
                      onChange={setCeoId}
                      members={members}
                      label={t("spaces.process.ceo")}
                    />
                    <p className="text-2xs leading-4 text-text-faint">{t("spaces.process.ceoHint")}</p>
                  </Field>
                </div>
              )}

              {/* What the switch does to the work already filed here. */}
              {space && space.totalTasks > 0 && isProcess !== space.isProcess && (
                <p className="mt-2.5 text-2xs leading-4 text-warning">
                  {t(isProcess ? "spaces.process.turningOn" : "spaces.process.turningOff")}
                </p>
              )}
            </div>
          </DialogBody>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={!name.trim()}
              loading={saving}
              loadingLabel={t("common.saving")}
            >
              {t(editing ? "common.save" : "spaces.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ReviewerSelect({
  value,
  onChange,
  members,
  label,
}: {
  value: string;
  onChange: (next: string) => void;
  members: MemberSummary[];
  label: string;
}) {
  const { t } = useI18n();
  const chosen = members.find((member) => member.id === value);

  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <span className={chosen ? undefined : "text-text-faint"}>
          {chosen?.name ?? t("spaces.process.nobody")}
        </span>
      </SelectTrigger>
      <SelectContent>
        {members.map((member) => (
          <SelectItem key={member.id} value={member.id}>
            {member.name}
          </SelectItem>
        ))}
        <SelectItem value={NOBODY}>{t("spaces.process.nobody")}</SelectItem>
      </SelectContent>
    </Select>
  );
}

/**
 * Deleting a section.
 *
 * The confirmation says what survives, not just what goes: the single
 * question someone has before clicking is "does this take my tasks with it?",
 * and the answer is no.
 */
export function DeleteSpaceDialog({
  open,
  onOpenChange,
  space,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  space: SpaceSummary | null;
  onDeleted?: (spaceId: string) => void;
}) {
  const { t } = useI18n();
  const [working, setWorking] = useState(false);

  async function confirm() {
    if (!space || working) return;
    setWorking(true);
    const result = await deleteSpace(space.id);
    setWorking(false);

    if (!result.ok) {
      toast.error(t("spaces.deleteFailed"), { description: result.error });
      return;
    }

    toast.success(t("spaces.deleted"), {
      description:
        result.data.freedTasks > 0
          ? t("spaces.deletedFreed", { count: result.data.freedTasks })
          : undefined,
    });
    onDeleted?.(space.id);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("spaces.delete.title", { name: space?.name ?? "" })}</DialogTitle>
          <DialogDescription>{t("spaces.delete.body")}</DialogDescription>
        </DialogHeader>

        {space && space.totalTasks > 0 && (
          <DialogBody>
            <p className="text-[13px] leading-5 text-text-secondary">
              {t("spaces.delete.holding", { count: space.totalTasks })}
            </p>
          </DialogBody>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="danger"
            onClick={confirm}
            loading={working}
            loadingLabel={t("common.saving")}
          >
            {t("spaces.delete.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
