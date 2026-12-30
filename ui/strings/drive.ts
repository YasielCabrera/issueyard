import { createTranslator } from "./format.js";

// Shared by standalone and the installed editor. Keep this entry independent of the shell.
export const driveStrings = {
  "drive.disconnected": "Not syncing",
  "drive.reload": "Reload",
  "drive.reload.hint":
    "This browser lost its connection to the server. Your changes are saved here and sync after a reload.",
  "drive.opening": "Opening Issueyard…",
  "drive.loading": "Loading Issueyard…",
  "drive.setup.signInHint": "Sign in to Connect to open your workspaces.",
  "drive.setup.signIn": "Sign in",
  "drive.setup.unavailable":
    "The server can’t be reached. Check the address and your connection, then try again.",
  "drive.setup.syncing": "Syncing {name}…",
  "drive.setup.open": "Open a workspace",
  "drive.setup.connect": "Connect to Issueyard",
  "drive.setup.verifying": "Checking server…",
  "drive.setup.instructions":
    "Paste the address from Settings → General in your workspace. Sign in with the same Renown account.",
  "drive.setup.returning":
    "Find the workspaces that your Renown account can open on this server.",
  "drive.setup.address": "Workspace or server address",
  "drive.setup.example": "https://issues.example.org",
  "drive.setup.key": "Server key",
  "drive.setup.manual": "Check the server’s key (advanced)",
  "drive.setup.approval": "Connect to this server?",
  "drive.setup.confirm":
    "Connect only if you recognize the address. Issueyard uses your Renown sign-in to find your workspaces and remembers this server on this device.",
  "drive.setup.account": "Renown account",
  "drive.setup.approve": "Approve connection",
  "drive.setup.unopened": "This workspace can’t be opened",
  "drive.setup.retry": "Try again",
  "drive.setup.detached":
    "This workspace could not reach its server. Check your connection, then try again.",
  "drive.setup.sync": "Sync on another device",
  "drive.setup.driveAddress": "Workspace address",
  "drive.setup.copy": "Copy address",
  "drive.setup.useAddress":
    "In Connect, choose Add drive and paste this address. On desktop, paste it in Join workspace. Sign in with the same Renown account.",
  "drive.setup.scanAddress":
    "In Issueyard on your phone, choose Scan QR code. Sign in with the same Renown account.",
  "drive.setup.qr": "QR code with this workspace’s address",
  "drive.scan.open": "Scan QR code",
  "drive.scan.title": "Scan QR code",
  "drive.scan.body":
    "On your other device, open Settings → General and find Sync on another device.",
  "drive.scan.viewfinder": "Camera view",
  "drive.scan.noCamera":
    "Issueyard can’t use the camera. Allow it in your phone’s settings, or enter the address.",
  "drive.scan.wrongCode":
    "This isn’t an Issueyard code. Scan the one under Sync on another device.",
  "drive.tailnet.unavailable":
    "To sync your phone with this computer, install Tailscale on both and sign in.",
  "drive.tailnet.stopped":
    "Tailscale is stopped on this computer. Start it to sync your phone.",
  "drive.tailnet.share":
    "Share Issueyard with your own Tailscale devices to sync your phone with this computer.",
  "drive.tailnet.shareAction": "Share through Tailscale",
  "drive.tailnet.sharing": "Sharing…",
  "drive.tailnet.enable":
    "Your tailnet doesn’t allow sharing over HTTPS yet. Turn it on in Tailscale, then try again.",
  "drive.tailnet.enableAction": "Open Tailscale",
  "drive.tailnet.conflict":
    "Another app already uses {paths} in Tailscale Serve. Remove it there, then try again.",
  "drive.tailnet.failed":
    "Tailscale didn’t share Issueyard. Check Tailscale on this computer, then try again.",
  "drive.tailnet.reach":
    "Your phone reaches this computer through Tailscale while both are connected and Issueyard is open here. Changes made in between sync later.",
  "drive.setup.driveId": "Drive ID",
  "drive.setup.details": "Server details",
  "drive.setup.find": "Find workspaces",
  "drive.setup.change": "Change server",
  "drive.setup.invite":
    "This account isn’t in any workspace on this server. Ask a workspace admin to invite you.",
  "drive.setup.checking": "Checking your access…",
  "drive.setup.new": "Create a workspace",
  "drive.setup.creating": "Creating workspace…",
  "drive.setup.name": "Workspace name",
  "drive.setup.slug": "Slug",
  "drive.setup.separate":
    "Used in links. 2 to 40 lowercase letters, digits or dashes, starting with a letter.",
  "drive.setup.create": "Create and open",
  "drive.setup.match": "Choose a workspace to open.",
  "drive.setup.confirmDrive":
    "This workspace is on the server below. Connect only if you recognize the address. If you don’t, delete the drive from Connect.",
  "drive.membership.missing":
    "We couldn’t confirm that you’re a member. Try again, or ask a workspace admin.",
  "drive.membership.conflict":
    "This workspace doesn’t match its server. Nothing was changed.",
  "drive.save.signIn": "Sign in again before saving. Your draft has been kept.",
  "drive.project.wrongDrive": "This project belongs to another workspace.",
  "drive.offline": "Offline",
  "drive.owner.apiUnavailable": "Can’t reach the server",
  "drive.owner.retry": "Retry connection",
  "drive.owner.hint":
    "Your changes are saved here and sync when the server is back.",
  "drive.pending.count":
    "{count, plural, one {# change} other {# changes}} not synced yet",
  "drive.pending.keep":
    "Don’t clear this browser’s data until these have synced.",
  "drive.pending.refused": "The server didn’t accept a change.",
  "drive.pending.review": "Review",
  "drive.pending.dismissHint":
    "Copy any text you need before you dismiss this.",
  "drive.pending.original": "Text of the change",
  "drive.pending.dismiss": "Dismiss",
  "drive.pending.retry": "Retry sync",
  "drive.pending.on": "{change} on {issue}",
  "drive.change.SET_STATUS": "Status change",
  "drive.change.SET_TITLE": "Title change",
  "drive.change.SET_DESCRIPTION": "Description change",
  "drive.change.ADD_COMMENT": "Comment",
  "drive.change.other": "Edit",
  "drive.project.offline":
    "Creating a project needs a connection to the server.",
  "drive.view.offline": "This view needs a connection to the server.",
  "drive.recovery.copy": "Copy text",
  "drive.recovery.discard": "Discard",
  "drive.recovery.confirm": "Discard {title}? Its text will be lost.",
  "drive.recovery.keep": "Keep",
  "drive.firstPage.syncing":
    "Syncing this workspace. You can edit when it finishes.",
  "drive.firstPage.count": "Showing the first {count} issues.",
  "drive.recovery.title": "Unfinished issues",
  "drive.recovery.body": "These issues weren’t fully created.",
  "drive.recovery.busy": "Resuming {title}",
  "drive.recovery.resume": "Resume {title}",
  "drive.access.removed":
    "You no longer have access to this workspace. Changes that didn’t sync are kept on this device.",
  "drive.access.changed":
    "This server’s identity changed, so the workspace was closed to protect your data. Ask your admin before you connect again.",
  "drive.access.reopen": "Connect to the server again to open this workspace.",
  "drive.pairing.https": "Use an address that starts with https://.",
  "drive.pairing.origin":
    "Use the server’s address without anything after its name.",
  "drive.pairing.session":
    "The signed-in account changed. Open the workspace again.",
  "drive.pairing.unreachable":
    "The server can’t be reached. Check the address and your connection. If others can open it, ask your admin to allow this site.",
  "drive.pairing.unavailable":
    "The server is temporarily unavailable. Try again in a moment.",
  "drive.pairing.noAnswer":
    "No Issueyard server was found at this address. Copy the address again from Settings → General in your workspace.",
  "drive.pairing.noIdentity":
    "This server isn’t ready for Issueyard yet. Ask your admin to finish setting it up.",
  "drive.pairing.version":
    "Update Issueyard before you connect to this server.",
  "drive.pairing.changed":
    "This server’s key isn’t the one this device knows. Ask your admin before you connect.",
  "drive.pairing.incomplete":
    "This device’s record of the workspace is incomplete. Connect to the server again.",
  "drive.pairing.linked":
    "This drive is already linked to another workspace or server. Nothing was changed.",
  "drive.pairing.originChanged": "The server’s address changed.",
  "drive.pairing.wrongKey":
    "This server’s key isn’t the one you entered or expected. Ask your admin before you connect.",
  "drive.pairing.upgrade":
    "This server needs a newer Issueyard to open workspaces in a browser. Ask your admin to update it.",
  "drive.pairing.enforcement":
    "This server doesn’t protect workspaces by role, so it can’t be opened in a browser. Ask your admin.",
  "drive.pairing.signIn": "Sign in to connect to this server.",
  "drive.pairing.membership":
    "The server couldn’t confirm that you can open this workspace. Ask a workspace admin to check your access, then try again.",
  "drive.pairing.homeSignIn": "Sign in to your Issueyard account home first.",
  "drive.pairing.conflict":
    "Your account already has a different server for this workspace. Nothing was changed.",
  "drive.pairing.registration":
    "The workspace was created, but it isn’t in your account’s list yet. Try again.",
  "drive.scope.mismatch":
    "This device’s copy doesn’t match your account and server. Connect to the server again.",
  "drive.scope.outside": "This issue is outside the open workspace.",
  "drive.scope.edit": "You can’t edit this issue.",
  "drive.scope.change": "You can’t make this change to this issue.",
  "drive.attach.invalid": "This drive’s ID isn’t valid.",
  "drive.attach.signIn": "Sign in before you open a workspace.",
  "drive.attach.unavailable":
    "This workspace is unavailable. Check your access, then try again.",
  "drive.attach.endpoint":
    "The server’s answer didn’t match this workspace. Nothing was changed.",
  "drive.attach.conflict":
    "Another server is being connected to this drive. Try again in a moment.",
  "drive.attach.identity":
    "This server’s identity or access settings changed. Ask your admin before you connect.",
  "drive.attach.worker":
    "This Connect can’t keep workspaces offline. Ask its admin to turn on sync.",
  "drive.attach.account":
    "The signed-in account changed while connecting. Try again.",
  "drive.attach.otherOwner":
    "Another server already syncs this drive. Nothing was changed.",
  "drive.attach.local":
    "This drive isn’t connected to a server. Nothing was changed.",
  "drive.attach.unexpected":
    "The server answered with a different workspace. Nothing was changed.",
  "drive.attach.retry":
    "The workspace is still unavailable. Check your access, or try again after it finishes syncing.",
  "drive.attach.missing":
    "The workspace is here, but it isn’t connected to its server.",
  "drive.creation.changed":
    "This issue changed since you started it. Copy your text and create the issue again.",
  "drive.creation.locks":
    "This browser is too old to finish this issue. Update it, or use another one.",
  "drive.creation.signIn": "Sign in again before creating an issue.",
  "drive.creation.unreadable": "Unreadable draft",
  "drive.creation.resume": "Sign in again to resume your draft.",
  "drive.receipts.check": "Your changes couldn’t be checked on the server.",
  "drive.receipts.waiting": "The server hasn’t confirmed this change.",
  "drive.receipts.incomplete":
    "The server’s history of this change is incomplete.",
  "drive.authorization.join":
    "Connect to this server from Join workspace first.",
  "drive.authorization.verify":
    "This server’s identity or access settings changed. Ask your admin before you connect.",
  "drive.authorization.signIn": "Sign in again to reconnect to Issueyard.",
  "drive.authorization.account": "The signed-in account changed.",
  "drive.home.unreachable": "Your account’s server can’t be reached.",
  "drive.home.load": "Your account’s server settings couldn’t be loaded.",
  "drive.home.invalid":
    "This site’s Issueyard server address isn’t valid. Ask its admin.",
  "drive.creation.otherEditor":
    "This issue draft belongs to another window. Open that window to continue.",
  "drive.recovery.failed":
    "This issue couldn’t be finished. Try again, or copy your text and create it again.",
  "drive.preferences.local": "These preferences apply only in this browser.",
  "drive.draft.recovered": "Unsent drafts from an earlier version",
  "drive.draft.review":
    "Copy the text you want to keep. These drafts are only on this device.",
  "drive.draft.description": "Description",
  "drive.draft.plan-title": "Plan title",
  "drive.draft.plan-body": "Plan text",
  "drive.draft.plan": "Plan",
  "drive.draft.issue": "New issue",
  "drive.draft.project": "New project",
  "drive.draft.discard": "Discard draft",
  "drive.draft.confirm": "Confirm discard",
  "drive.draft.temporary":
    "This draft is only in this tab. Another tab changed it or browser storage is full. Copy your text before leaving.",
} as const;

const authored = new Set<string>(Object.values(driveStrings));
/** Whether an error's text is one of the sentences above, so it can be shown. */
export const isDriveText = (text: string) => authored.has(text);

export const driveText = createTranslator(driveStrings);
