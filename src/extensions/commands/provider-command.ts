#!/usr/bin/env node

/**
 * Provider Management Command
 *
 * /providers list|add|remove|test
 */

import type { ExtensionAPI, ExtensionContext, ModelRegistry, Theme, ProviderConfig } from "@earendil-works/pi-coding-agent";
import { Container, Text, Spacer } from "@earendil-works/pi-tui";
import { parseArgs } from "../utils/command-args.js";
import { createLogger } from '../utils/logger.js';

/** One registered provider, as the command reports it. */
interface ProviderReport {
  name: string;
  displayName: string;
  modelCount: number;
  baseUrl: string | undefined;
}

/** The model list as the registry hands it over. */
type RegistryModel = ReturnType<ModelRegistry["getAll"]>[number];

function buildProviderMap(models: RegistryModel[]): Map<string, { name: string; baseUrl: string | undefined; models: string[] }> {
  const map = new Map<string, { name: string; baseUrl: string | undefined; models: string[] }>();
  for (const m of models) {
    const provider = m.provider;
    const entry = map.get(provider) ?? { name: provider, baseUrl: undefined as string | undefined, models: [] };
    entry.baseUrl = (m as { baseUrl?: string }).baseUrl ?? entry.baseUrl;
    entry.models.push(m.id);
    map.set(provider, entry);
  }
  return map;
}

function mapProviderInfo(providers: Map<string, { name: string; baseUrl: string | undefined; models: string[] }>): ProviderReport[] {
  return Array.from(providers.values()).map(p => ({
    name: p.name,
    displayName: p.name,
    modelCount: p.models.length,
    baseUrl: p.baseUrl,
  }));
}

/** The command context: the registry is the host's own. */
interface ProviderCommandContext extends ExtensionContext {
  modelRegistry: ModelRegistry;
}

function getProviderInfo(ctx: ProviderCommandContext): ProviderReport[] {
  const providers = buildProviderMap(ctx.modelRegistry.getAll());
  return mapProviderInfo(providers);
}

function buildProvidersComponent(theme: Theme, infos: ProviderReport[]): Container {
  const container = new Container();
  container.addChild(new Text(theme.fg("accent", theme.bold("📦 Registered Providers")), 1, 0));
  container.addChild(new Spacer(1));
  for (const info of infos) {
    const line = `• ${info.displayName} (${info.name}) - ${info.modelCount} models`;
    if (info.baseUrl) {
      container.addChild(new Text(`${theme.fg("text", line)} ${theme.fg("dim", `[${info.baseUrl}]`)}`, 0, 0));
    } else {
      container.addChild(new Text(theme.fg("text", line), 0, 0));
    }
  }
  return container;
}

async function handleList(ctx: ProviderCommandContext): Promise<void> {
  const infos = getProviderInfo(ctx);
  if (infos.length === 0) {
    ctx.ui.notify("No providers registered", "info");
    return;
  }
  await ctx.ui.custom((_tui, theme: Theme, _kb, done) => {
    const container = buildProvidersComponent(theme, infos);
    const component = {
      render(w: number) { return container.render(w); },
      invalidate() { container.invalidate(); },
      handleInput(_: string) { done(undefined); },
    };
    return component;
  });
}

function handleAdd(ctx: ProviderCommandContext, args: string[]): void {
  const providerName = args[0];
  const baseUrl = args[1];
  const apiKey = args[2];
  if (!providerName || !baseUrl || !apiKey) {
    ctx.ui.notify("Usage: /providers add <name> <baseUrl> <apiKey>", "error");
    return;
  }
  registerProvider(ctx, providerName, baseUrl, apiKey).catch((e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    const safeMsg = msg.split(apiKey).join("[REDACTED]");
    ctx.ui.notify(`Failed to add provider ${providerName}: ${safeMsg}`, "error");
    log.error(`Failed to add provider ${providerName}`);
  });
}

async function registerProvider(ctx: ProviderCommandContext, providerName: string, baseUrl: string, apiKey: string): Promise<void> {
  const config: ProviderConfig = { name: providerName, baseUrl, apiKey } as unknown as ProviderConfig;
  ctx.modelRegistry.registerProvider(providerName, config);
  ctx.ui.notify(`Added provider ${providerName}`, "info");
}

function handleRemove(ctx: ProviderCommandContext, args: string[]): void {
  const providerName = args[0];
  if (!providerName) {
    ctx.ui.notify("Usage: /providers remove <name>", "error");
    return;
  }
  ctx.modelRegistry.unregisterProvider(providerName);
  ctx.ui.notify(`Removed provider ${providerName}`, "info");
}

function handleTest(ctx: ProviderCommandContext, args: string[]): void {
  const providerName = args[0];
  if (!providerName) {
    ctx.ui.notify("Usage: /providers test <name>", "error");
    return;
  }
  try {
    const available = ctx.modelRegistry.getAvailable();
    const count = available.filter((m) => m.provider === providerName).length;
    if (count === 0) {
      ctx.ui.notify(`No available models for ${providerName} (auth required)`, "warning");
    } else {
      ctx.ui.notify(`${providerName} OK: ${count} models available`, "info");
    }
  } catch (e: unknown) {
    ctx.ui.notify(`Test failed: ${e instanceof Error ? e.message : String(e)}`, "error");
  }
}

async function providerCommandHandler(args: string, ctx: ProviderCommandContext): Promise<void> {
  const parsed = parseArgs(args);
  const action = parsed.action || "list";
  switch (action) {
    case "list":
      await handleList(ctx);
      break;
    case "add":
      handleAdd(ctx, parsed.args);
      break;
    case "remove":
      handleRemove(ctx, parsed.args);
      break;
    case "test":
      handleTest(ctx, parsed.args);
      break;
    default:
      ctx.ui.notify(`Unknown action: ${action}`, "error");
  }
}

export function registerProviderCommand(api: ExtensionAPI): void {
  api.registerCommand("providers", {
    description: "Manage LLM providers: list, add, remove, test",
    handler: providerCommandHandler,
  });
}


const log = createLogger('provider-command');
