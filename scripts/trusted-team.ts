/**
 * The trusted-team build of 14 §3 "What trusted-team mode sets": the
 * fallback the product ships if Q2, Q3 or Q20 fails. It changes two rows of
 * the settings table and nothing else, so it is a function of the desktop
 * build's own settings rather than a second copy of them that could drift.
 */

export type FeatureFlags = {
  documentDecisions: boolean;
  authEnforcement: boolean;
  authGroups: boolean;
  authConditions: boolean;
};

export type BuildSettings<Auth extends object> = {
  /** `connect.reactor.featureFlags`, which both hosts read as `protocol`. */
  featureFlags: FeatureFlags;
  /** The Switchboard's `auth` section of the desktop host. */
  auth: Auth & { attachmentReadsFollowDocumentPolicy?: boolean };
};

export function trustedTeam<Auth extends object>(
  build: BuildSettings<Auth>,
): BuildSettings<Auth> {
  // `ATTACHMENT_READS_FOLLOW_DOCUMENT_POLICY` needs `authEnforcement`, and
  // the Switchboard refuses to start with it set and the flag off, so it is
  // left unset rather than set to false.
  const { attachmentReadsFollowDocumentPolicy: _unset, ...auth } = build.auth;
  return {
    featureFlags: {
      documentDecisions: false,
      authEnforcement: false,
      authGroups: false,
      authConditions: false,
    },
    auth: auth as BuildSettings<Auth>["auth"],
  };
}
