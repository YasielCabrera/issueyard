import { driveText } from "../../strings/drive.js";
import { useDriveSession } from "../../lib/drive-context.js";
import { useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { isImageIcon } from "../../../document-models/shared/rules.js";
import { LogoPicker, LogoPreview } from "../../components/logo-picker.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { Switch } from "../../components/ui/switch.js";
import { useTrustedTeam } from "../settings/use-trusted-team.js";
import { errorSentence } from "../../lib/errors.js";
import { errorCode, type IndexApi } from "../../lib/index-api.js";
import { t } from "../../strings/index.js";
import { keyFromName, keyProblem } from "./project-key.js";

/** The color project settings shows for a project without one. */
const DEFAULT_COLOR = "#6b7280";

/**
 * Create project (12 §5.9): name, key, icon or logo and color as in project
 * settings, and the Restricted switch, which trusted-team mode doesn't offer
 * (04 "Project restriction").
 */
export function CreateProjectDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  api: IndexApi | undefined;
  workspaceId: string;
  onCreated: (created: { projectId: string; key: string }) => void;
}) {
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [icon, setIcon] = useState("");
  const [color, setColor] = useState<string | null>(null);
  const [restricted, setRestricted] = useState(false);
  const trustedTeam = useTrustedTeam(props.api);
  const drive = useDriveSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{
    field: "name" | "key" | "form";
    code: string;
  }>();
  const shownKey = keyEdited ? key : keyFromName(name);
  const logo = isImageIcon(icon);
  const problem = shownKey === "" ? null : keyProblem(shownKey);
  const canSubmit =
    !!props.api &&
    name.trim() !== "" &&
    shownKey !== "" &&
    problem === null &&
    !busy;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit || !props.api) return;
    setBusy(true);
    setError(undefined);
    try {
      const created = await props.api.createProject({
        workspaceId: props.workspaceId,
        key: shownKey,
        name: name.trim(),
        ...(icon.trim() ? { icon: icon.trim() } : {}),
        ...(color ? { color } : {}),
        ...(restricted && !trustedTeam && !drive ? { restricted: true } : {}),
      });
      if (drive && created.driveId !== drive.owner.driveId)
        throw new Error(driveText("drive.project.wrongDrive"));
      setName("");
      setIcon("");
      setColor(null);
      setRestricted(false);
      setKey("");
      setKeyEdited(false);
      props.onCreated(created);
      props.onOpenChange(false);
    } catch (failure) {
      const code = errorCode(failure);
      setError({
        field: code.includes("KEY")
          ? "key"
          : code === "NAME_INVALID"
            ? "name"
            : "form",
        code,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
          <DialogHeader>
            <DialogTitle>{t("project.create.title")}</DialogTitle>
            <DialogDescription>
              {t("project.create.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="project-name">{t("project.create.name")}</Label>
            <Input
              id="project-name"
              autoFocus
              maxLength={80}
              value={name}
              aria-invalid={error?.field === "name" || undefined}
              onChange={(e) => setName(e.target.value)}
            />
            {error?.field === "name" && (
              <Problem text={errorSentence(error.code)} />
            )}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="project-key">{t("project.create.key")}</Label>
            <Input
              id="project-key"
              className="font-mono uppercase"
              maxLength={10}
              value={shownKey}
              spellCheck={false}
              aria-invalid={
                problem !== null || error?.field === "key" || undefined
              }
              onChange={(e) => {
                setKeyEdited(true);
                setKey(e.target.value.toUpperCase());
              }}
            />
            {problem === "reserved" ? (
              <Problem text={t("project.create.keyReserved")} />
            ) : error?.field === "key" ? (
              <Problem text={errorSentence(error.code)} />
            ) : (
              <p
                className={
                  problem === "pattern"
                    ? "text-xs text-destructive-text"
                    : "text-xs text-muted-foreground"
                }
              >
                {t("project.create.keyHint")}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="project-icon">
              {t("settings.project.appearance")}
            </Label>
            <div className="flex items-center gap-2">
              {logo ? (
                <LogoPreview icon={icon} color={color} />
              ) : (
                <Input
                  id="project-icon"
                  maxLength={2}
                  value={icon}
                  placeholder={shownKey.slice(0, 2)}
                  onChange={(e) => setIcon(e.target.value)}
                />
              )}
              <LogoPicker
                hasLogo={logo}
                onChange={(next) => setIcon(next ?? "")}
              />
              <input
                type="color"
                aria-label={t("settings.project.color")}
                value={color ?? DEFAULT_COLOR}
                className="size-7 shrink-0 cursor-pointer rounded-sm border bg-transparent p-0.5"
                onChange={(e) => setColor(e.target.value)}
              />
            </div>
          </div>
          {!trustedTeam && !drive && (
            <div className="flex items-start gap-3">
              <Switch
                id="project-restricted"
                checked={restricted}
                onCheckedChange={setRestricted}
              />
              <div className="flex flex-col gap-1">
                <Label htmlFor="project-restricted">
                  {t("project.create.restricted")}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {t("project.create.restricted.description")}
                </p>
              </div>
            </div>
          )}
          {error?.field === "form" && (
            <Problem text={errorSentence(error.code)} />
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => props.onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {busy ? t("project.create.creating") : t("project.create.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Problem(props: { text: string }) {
  return (
    <p role="alert" className="text-xs text-destructive-text">
      {props.text}
    </p>
  );
}
