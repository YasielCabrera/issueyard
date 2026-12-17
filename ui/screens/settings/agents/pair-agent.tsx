import {
  ExternalLink,
  KeyRound,
  Laptop,
  LoaderCircle,
  MonitorSmartphone,
  RefreshCw,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Failure } from "../../../components/failure.js";
import { Button } from "../../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog.js";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../../../components/ui/tabs.js";
import {
  bridgeCommandLine,
  pairArrivalFromSearch,
  type BridgeCommand,
  type DesktopAgents,
  type PairArrival,
} from "../../../lib/desktop-agents.js";
import { around, t } from "../../../strings/index.js";
import {
  AccessFields,
  accessErrors,
  chosenGrants,
  startingAccess,
  type AccessErrors,
} from "./access-fields.js";
import { onAgentRequest } from "./agent-request-events.js";
import type { AgentsApi, GrantableWorkspace, TailnetStatus } from "./api.js";
import { namesList } from "./grants.js";
import { PairCommand, PairingServer, setupCommand } from "./pair-command.js";
import {
  Choice,
  CodeField,
  FingerprintField,
  NameField,
  Waiting,
} from "./pair-parts.js";
import { usePairing, type How, type Step } from "./use-pairing.js";

type FormErrors = AccessErrors & { label?: string };

const SETUP_CLIENTS = [
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["cursor", "Cursor"],
] as const;

/** A server's origin, with localhost and 127.0.0.1 as one. */
const originOf = (url: string | undefined) => {
  try {
    const parsed = new URL(url ?? "");
    if (parsed.hostname === "localhost") parsed.hostname = "127.0.0.1";
    return parsed.origin;
  } catch {
    return url;
  }
};

/** Why another computer can't pair yet, or undefined when it can. */
function tailnetReason(status: TailnetStatus): string | undefined {
  if (status.state === "unavailable")
    return t("settings.myAgents.tailnet.unavailable");
  if (status.state === "stopped") return t("settings.myAgents.tailnet.stopped");
  if (!status.serving || status.missing.length > 0)
    return t("settings.myAgents.tailnet.notServed", {
      paths: namesList(status.missing),
    });
  return undefined;
}

export type PairAgentDialogProps = {
  api: AgentsApi;
  /** The Switchboard the bridge pairs with. */
  serverUrl: string | undefined;
  /** The desktop shell's agent functions; undefined in a browser. */
  desktop?: DesktopAgents | undefined;
  /** The app's bridge; null when it has none, undefined while the shell answers. */
  bridge: BridgeCommand | null | undefined;
  /** Null where this Switchboard serves no other computers. */
  tailnet: TailnetStatus | null;
  workspaces: GrantableWorkspace[];
  /** The open workspace, which Claude Code on this computer prefers. */
  workspaceSlug?: string | undefined;
  /** A pairing a terminal or an agent started, for the member to claim. */
  claim?: PairArrival | undefined;
  /** Loads the agents again. */
  onPaired: () => Promise<void>;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
};

/**
 * Pairs an agent (10 "Pairing"): where it runs, what it may do, then the
 * approval. Closing it before the approval rejects the pairing.
 */
export function PairAgentDialog(props: PairAgentDialogProps) {
  const { desktop, bridge, tailnet, workspaces, serverUrl, onClose } = props;
  const connector = desktop?.connector;
  const connectLabel =
    connector && bridge && serverUrl
      ? t("settings.agents.connectLabel", { hostname: bridge.hostname })
      : undefined;
  const choosesWhere = connectLabel !== undefined || tailnet !== null;

  const { step, setStep, problem, starting, offline, go, ...pairing } =
    usePairing({
      api: props.api,
      serverUrl,
      connector,
      workspaces,
      workspaceSlug: props.workspaceSlug,
      first: props.claim
        ? { kind: "access", how: "claim" }
        : { kind: choosesWhere ? "where" : "code" },
      onPaired: props.onPaired,
    });
  const [label, setLabel] = useState(props.claim?.label ?? "");
  const [access, setAccess] = useState(() => startingAccess(workspaces));
  const [code, setCode] = useState("");
  const [codeWrong, setCodeWrong] = useState(false);
  const [errors, setErrors] = useState<FormErrors>();
  const [typed, setTyped] = useState("");
  const [typedShort, setTypedShort] = useState(false);

  // The request of the computer that ran the command has its own prompt.
  const waitsForPrompt = step.kind === "other";
  useEffect(
    () =>
      waitsForPrompt
        ? onAgentRequest((event) => event === "opened" && onClose())
        : undefined,
    [waitsForPrompt, onClose],
  );

  const typedError = typedShort
    ? t("settings.agents.fingerprintShort")
    : step.kind === "request"
      ? step.refused
      : undefined;
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (errors || codeWrong || typedError)
      content.current
        ?.querySelector<HTMLElement>("[aria-invalid=true]")
        ?.focus();
  }, [errors, codeWrong, typedError]);

  const typedClaim = pairArrivalFromSearch({
    pairAgent: code.replace(/[\s-]/g, ""),
  })?.code;
  const claimCode = props.claim?.code ?? typedClaim;
  const grants = chosenGrants(access, workspaces);
  const names = grants.flatMap(
    (grant) =>
      workspaces.find((workspace) => workspace.id === grant.workspaceId)
        ?.name ?? [],
  );
  const name = label.trim();
  const agent =
    access.days === null
      ? undefined
      : { label: name, grants, days: access.days, code: claimCode };

  function choose(how: How) {
    setErrors(undefined);
    // The name this computer suggests belongs to this computer's agent only.
    if (how === "here" && !name) setLabel(connectLabel ?? "");
    else if (how !== "here" && label === connectLabel) setLabel("");
    go({ kind: "access", how });
  }

  function submit(how: How) {
    const found: FormErrors = {
      ...(name ? {} : { label: t("settings.agents.labelMissing") }),
      ...accessErrors(access),
    };
    if (Object.keys(found).length > 0 || !agent) return setErrors(found);
    setErrors(undefined);
    setTyped("");
    setTypedShort(false);
    void (how === "here" ? pairing.connect(agent) : pairing.pair(how, agent));
  }

  const cancel = (
    <Button type="button" variant="ghost" onClick={onClose}>
      {t("settings.agents.cancel")}
    </Button>
  );
  const backTo = (to: Step) => (
    <Button
      type="button"
      variant="ghost"
      onClick={() => {
        setCodeWrong(false);
        go(to);
      }}
    >
      {t("settings.agents.back")}
    </Button>
  );
  const start: Step | undefined = choosesWhere ? { kind: "where" } : undefined;
  const beforeAccess = (how: How) =>
    how === "here"
      ? start
      : props.claim
        ? undefined
        : ({ kind: "code" } as const);

  const wrongServer =
    props.claim?.server !== undefined &&
    originOf(props.claim.server) !== originOf(serverUrl)
      ? t("settings.agents.claimServer", {
          server: props.claim.server,
          here: serverUrl ?? "",
        })
      : undefined;

  /** The step's title, the line under it, its content and its buttons. */
  function view(): {
    title: string;
    text?: ReactNode;
    body?: ReactNode;
    footer?: ReactNode;
    onSubmit?: () => void;
  } {
    if (wrongServer)
      return {
        title: t("settings.agents.pairFailed"),
        body: (
          <p role="alert" className="text-sm wrap-anywhere">
            {wrongServer}
          </p>
        ),
        footer: cancel,
      };
    switch (step.kind) {
      case "where": {
        const reason = tailnet ? tailnetReason(tailnet) : undefined;
        return {
          title: t("settings.agents.pairWhere"),
          body: (
            <div className="-mx-3 -mb-2 flex flex-col">
              {connectLabel && (
                <Choice
                  icon={Laptop}
                  title={t("settings.agents.pairHere")}
                  text={t("settings.agents.pairHereHint")}
                  onChoose={() => choose("here")}
                />
              )}
              {tailnet && (
                <Choice
                  icon={MonitorSmartphone}
                  title={t("settings.agents.pairOther")}
                  text={reason ?? t("settings.agents.pairOtherHint")}
                  disabled={reason !== undefined}
                  onChoose={() => setStep({ kind: "other" })}
                />
              )}
              <Choice
                icon={KeyRound}
                title={t("settings.agents.pairCode")}
                text={t("settings.agents.pairCodeHint")}
                onChoose={() => setStep({ kind: "code" })}
              />
            </div>
          ),
        };
      }
      case "other":
        return {
          title: t("settings.agents.pairOtherTitle"),
          text: t("settings.agents.pairOtherText"),
          body: (
            <>
              <Tabs defaultValue="claude" className="min-w-0 gap-4">
                <TabsList
                  aria-label={t("settings.agents.pairClient")}
                  className="w-full"
                >
                  {SETUP_CLIENTS.map(([client, title]) => (
                    <TabsTrigger key={client} value={client}>
                      {title}
                    </TabsTrigger>
                  ))}
                </TabsList>
                {SETUP_CLIENTS.map(([client]) => (
                  <TabsContent key={client} value={client} className="min-w-0">
                    <PairCommand
                      command={setupCommand(tailnet?.serving ?? "", client)}
                    />
                  </TabsContent>
                ))}
              </Tabs>
              <Waiting text={t("settings.agents.pairOtherWaiting")} />
            </>
          ),
          footer: start ? backTo(start) : cancel,
        };
      case "code": {
        const [before, after] = around("settings.agents.pairNoCode", "create");
        return {
          title: t("settings.agents.pairCode"),
          onSubmit: () => (typedClaim ? choose("claim") : setCodeWrong(true)),
          body: (
            <>
              <CodeField
                value={code}
                error={
                  codeWrong ? t("settings.agents.typedCodeWrong") : undefined
                }
                onChange={(value) => {
                  setCode(value);
                  setCodeWrong(false);
                }}
              />
              <p className="text-sm text-muted-foreground">
                {before}
                <button
                  type="button"
                  className="rounded-xs font-medium text-foreground underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  onClick={() => choose("new")}
                >
                  {t("settings.agents.pairNoCode.create")}
                </button>
                {after}
              </p>
              {serverUrl && <PairingServer url={serverUrl} />}
            </>
          ),
          footer: (
            <>
              {start ? backTo(start) : cancel}
              <Button type="submit">{t("settings.agents.continue")}</Button>
            </>
          ),
        };
      }
      case "access": {
        const { how } = step;
        const before = beforeAccess(how);
        if (workspaces.length === 0)
          return {
            title: t("settings.agents.pairAccess"),
            body: (
              <p className="text-sm text-muted-foreground">
                {t("settings.myAgents.noWorkspaces")}
              </p>
            ),
            footer: before ? backTo(before) : cancel,
          };
        return {
          title: t("settings.agents.pairAccess"),
          text: props.claim
            ? t("settings.agents.claim", { code: props.claim.code })
            : undefined,
          onSubmit: () => submit(how),
          body: (
            <>
              <NameField
                value={label}
                error={errors?.label}
                onChange={(value) => {
                  setLabel(value);
                  setErrors(undefined);
                }}
              />
              <AccessFields
                workspaces={workspaces}
                value={access}
                onChange={(value) => {
                  setAccess(value);
                  setErrors(undefined);
                }}
                errors={errors}
              />
              {problem && (
                <Failure title={t("settings.agents.pairFailed")} {...problem} />
              )}
            </>
          ),
          footer: (
            <>
              {before ? backTo(before) : cancel}
              <Button type="submit" disabled={starting}>
                {starting && (
                  <LoaderCircle aria-hidden className="animate-spin" />
                )}
                {how === "here"
                  ? t("settings.agents.connect")
                  : t("settings.agents.continue")}
              </Button>
            </>
          ),
        };
      }
      case "waiting": {
        const toForm: Step = { kind: "access", how: step.how };
        const waiting = offline
          ? t("settings.agents.offline")
          : step.code === null
            ? t("settings.agents.claimWaiting")
            : t("settings.agents.waiting");
        if (step.code === null)
          return {
            title: t("settings.agents.pairClaimed"),
            body: <Waiting text={waiting} />,
            footer: backTo(toForm),
          };
        return {
          title: t("settings.agents.pairRun"),
          body: (
            <>
              <code
                data-testid="pairing-code"
                className="font-mono text-2xl tracking-widest"
              >
                {step.code}
              </code>
              {(!desktop || bridge !== undefined) && (
                <PairCommand
                  command={t("settings.agents.pairCommand", {
                    command: bridgeCommandLine(bridge ?? null),
                    server: serverUrl ?? "",
                    code: step.code,
                  })}
                />
              )}
              {!bridge && (
                <p className="text-xs text-muted-foreground">
                  {t("settings.agents.bridgeHint")}
                </p>
              )}
              <Waiting text={waiting} />
            </>
          ),
          footer: backTo(toForm),
        };
      }
      case "request":
        return {
          title: t("settings.agents.pairCheck"),
          text: t("settings.agents.request", {
            label: name,
            fingerprint: step.fingerprint,
            workspaces: namesList(names),
          }),
          onSubmit: () => {
            if (typed.trim().length !== 8) return setTypedShort(true);
            if (agent) void pairing.approve(step, typed.trim(), agent);
          },
          body: (
            <>
              <FingerprintField
                value={typed}
                error={typedError}
                onChange={(value) => {
                  setTyped(value);
                  setTypedShort(false);
                  if (step.refused) setStep({ ...step, refused: undefined });
                }}
              />
              {problem && (
                <Failure title={t("settings.agents.pairFailed")} {...problem} />
              )}
            </>
          ),
          footer: (
            <>
              <Button type="button" variant="ghost" onClick={onClose}>
                {t("settings.agents.reject")}
              </Button>
              <Button type="submit">{t("settings.agents.approve")}</Button>
            </>
          ),
        };
      case "approving":
        return {
          title: step.title,
          body: (
            <>
              <Waiting text={step.text} />
              {step.fingerprint && (
                <p className="font-mono text-xs text-muted-foreground">
                  {t("settings.myAgents.key", {
                    fingerprint: step.fingerprint,
                  })}
                </p>
              )}
            </>
          ),
          footer: !step.approved && (
            <>
              {cancel}
              {step.page && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={step.page.reopen}
                >
                  <ExternalLink aria-hidden />
                  {t("settings.agents.openRenown")}
                </Button>
              )}
            </>
          ),
        };
      case "done":
        return {
          title: t("settings.agents.pairDone"),
          body: (
            <p role="status" className="text-sm wrap-anywhere">
              {step.text}
            </p>
          ),
          footer: (
            <Button type="button" onClick={onClose}>
              {t("settings.agents.renewDone")}
            </Button>
          ),
        };
      case "failed":
        return {
          title: t("settings.agents.pair"),
          body: <Failure title={step.title} {...step.problem} />,
          footer: (
            <>
              {step.retry ? backTo({ kind: "access", how: step.how }) : cancel}
              {step.retry && (
                <Button type="button" onClick={step.retry.run}>
                  <RefreshCw aria-hidden />
                  {step.retry.label}
                </Button>
              )}
            </>
          ),
        };
    }
  }

  const { title, text, body, footer, onSubmit } = view();
  const inner = (
    <>
      <div ref={content} className="flex min-w-0 flex-col gap-4">
        {body}
      </div>
      {footer && <DialogFooter>{footer}</DialogFooter>}
    </>
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto sm:max-w-[480px]"
        onCloseAutoFocus={props.onCloseAutoFocus}
        // A stray click must not throw away a form or a pairing under way.
        onInteractOutside={(event) => {
          if (step.kind !== "where") event.preventDefault();
        }}
        {...(text ? {} : { "aria-describedby": undefined })}
      >
        <DialogHeader>
          <DialogTitle className="pe-6 leading-snug">{title}</DialogTitle>
          {text && (
            <DialogDescription className="text-pretty wrap-anywhere">
              {text}
            </DialogDescription>
          )}
        </DialogHeader>
        {onSubmit ? (
          <form
            noValidate
            className="flex min-w-0 flex-col gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            {inner}
          </form>
        ) : (
          inner
        )}
      </DialogContent>
    </Dialog>
  );
}
