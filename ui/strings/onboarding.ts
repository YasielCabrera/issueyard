// The first run after sign-in: the account and the first workspace (04 "First run", 12 §5.10).
export const onboardingStrings = {
  "onboarding.account.loading": "Setting up your account…",
  "onboarding.account.failed.title": "Your account couldn't be set up",
  "onboarding.workspace.title": "Create your workspace",
  "onboarding.workspace.body":
    "A workspace holds your projects and their tickets.",
  "onboarding.workspace.name": "Workspace name",
  "onboarding.workspace.namePlaceholder": "Acme",
  "onboarding.workspace.slug": "Slug",
  "onboarding.workspace.slugHint":
    "Used in links, like /acme/TL. 2 to 40 lowercase letters, digits or dashes, starting with a letter.",
  "onboarding.workspace.slugReserved":
    "This word is reserved by the app. Choose another.",
  "onboarding.workspace.create": "Create workspace",
  "onboarding.workspace.creating": "Creating your workspace…",
  "onboarding.workspace.opening": "Opening your workspace…",
  "onboarding.home.title": "Connect to a home Switchboard",
  "onboarding.home.body": "A home Switchboard is one you or your team run.",
  "onboarding.home.url": "Home Switchboard URL",
  "onboarding.home.invalid": "Use an https address, or one on this computer.",
  "onboarding.home.checking": "Checking the Switchboard…",
  "onboarding.home.tooOld.title": "Update required",
  "onboarding.home.tooOld.body":
    "This Switchboard needs ticket-landia {minimum} or later. You have {current}.",
  "onboarding.home.notAllowed.title": "This Switchboard doesn't accept you",
  "onboarding.home.notAllowed.body":
    "This Switchboard doesn't accept new accounts. Ask its operator to add your address.",
  "onboarding.home.change": "Choose another home",
  "error.denied": "This change was refused because your role doesn't allow it.",
  "error.unknown": "Something went wrong. Try again.",
  "error.network":
    "The Switchboard can't be reached. Check that the app is running and try again.",
} as const;
