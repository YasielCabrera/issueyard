#!/bin/sh
# Migrates the Postgres stores when they are configured, then starts the host.
# The host file gives the port, so PORT never applies (15 "The hosted images").
set -e
node_modules/.bin/ph-cli run switchboard migrate
exec node_modules/.bin/ph-cli run switchboard
