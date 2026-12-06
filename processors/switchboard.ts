/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import type { ProcessorFactoryBuilder } from "@powerhousedao/reactor-browser";
import { agentGatewayFactoryBuilder } from "./agent-gateway/index.js";
import { allocatorFactoryBuilder } from "./allocator/index.js";
import { automationFactoryBuilder } from "./automation/index.js";
import { githubSyncFactoryBuilder } from "./github-sync/index.js";
import { notifierFactoryBuilder } from "./notifier/index.js";
import { sharingFactoryBuilder } from "./sharing/index.js";
import { ticketIndexFactoryBuilder } from "./ticket-index/index.js";

export const processorFactoryBuilders: ProcessorFactoryBuilder[] = [
  ticketIndexFactoryBuilder,
  allocatorFactoryBuilder,
  automationFactoryBuilder,
  agentGatewayFactoryBuilder,
  githubSyncFactoryBuilder,
  notifierFactoryBuilder,
  sharingFactoryBuilder,
];
