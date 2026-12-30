# Q22: several owners in one browser Connect

[13](../../specs/13-open-questions.md) Q22: can one browser Connect keep drives of two hosted Switchboards, take edits against each, and show both after a reload?

## Multi-owner rehearsal on 27 December 2026

The [two-owner test](../../../tests/connect/owner-selection.test.ts) passed on the compatible Powerhouse 6.3.0-dev.20 host. It used a non-admin account, two independent Switchboards, a workspace named `acme` on each and two distinct `APP-1` issues. The browser selected by drive ID and required a choice for an ambiguous old link. An offline edit survived a browser restart and reached the selected owner. The other issue history stayed intact and the account retained both memberships. A deliberately mismatched app key received no bearer credential.

Use the [operator workflow](../../operations/three-hosts.md) to run the packed editor in a separate Connect. Issueyard registers each authorized collection with Reactor after verifying the owner, drive and endpoint. This result is specific to that configuration. It does not establish compatibility with an unmodified Connect or every external package.
