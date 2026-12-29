#!/bin/sh
# Migrates the Postgres stores when they are configured, then starts the host.
# The host file gives the port, so PORT never applies (15 "The hosted images").
set -e
if [ -f "${PH_USER_DATA_DIR:-/data}/.issueyard-restore" ]; then
  echo "Restore was interrupted. Rerun the restore command before starting Switchboard." >&2
  exit 1
fi
# Check the operator configuration before opening either store. This also
# prevents a malformed deployment from migrating an unintended database.
node --input-type=module -e '
  import { assertHostedEnvironment } from "issueyard/hosts/switchboard/plugins/hosted-guard.js";
  import { parseAttachmentStorageConfig } from "@powerhousedao/reactor-attachments";
  assertHostedEnvironment(process.env);
  parseAttachmentStorageConfig();
'
node_modules/.bin/ph-cli run switchboard migrate
exec node_modules/.bin/ph-cli run switchboard
