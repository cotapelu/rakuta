#!/usr/bin/env node
/**
 * Auto-continue hook — Pi wiring only.
 *
 * The `/gnpi` state machine (enabled flag, idle timeout, pending timer, command
 * parsing) lives in `AutoContinueController` (auto-continue-controller.ts),
 * which depends on nothing from the Pi API surface and is unit-tested in
 * isolation. This module owns the discovery of the reminder message and the
 * event/command registration — nothing else.
 *
 * Before Cycle 36 this file carried its own copy of that state machine
 * (parseGnpiCommand + four handle*Command helpers + startIdleTimer + the state
 * interface + DEFAULT_IDLE_TIMEOUT_MS) next to the extracted one; the copy was
 * the one actually running. One implementation, wired here.
 */

import { createLogger } from "../utils/logger.js";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { AutoContinueController } from "./auto-continue-controller.js";

const DEFAULT_IDLE_MESSAGE = "Continue next task in docs/TODO.md, remember update done and git commit.";
const REMINDER_FILE = "AUTO-CONTINUE.md";

// Create logger for this hook
const logger = createLogger('AutoContinue');

function findProjectRoot(startPath: string): string {
	let current = startPath;
	const root = path.parse(current).root;
	while (current && current !== root) {
		if (
			existsSync(path.join(current, "package.json")) ||
			existsSync(path.join(current, ".git")) ||
			existsSync(path.join(current, "pi.config.json"))
		) {
			return current;
		}
		const parent = path.dirname(current);
		if (parent === current) break;
		current = parent;
	}
	return startPath;
}

function loadReminderMessage(): string {
	try {
		const projectRoot = findProjectRoot(process.cwd());
		const filePath = path.join(projectRoot, REMINDER_FILE);
		if (existsSync(filePath)) {
			const content = readFileSync(filePath, "utf-8");
			const trimmed = content.trim();
			if (trimmed) {
				// stderr, level-gated: `logger.log` is the stdout channel reserved for
				// user-facing output, and a startup diagnostic there pollutes --mode json.
				logger.info(`[AutoContinue] Loaded reminder from ${filePath}`);
				return trimmed;
			}
		}
	} catch (error) {
		logger.error("[AutoContinue] Failed to load reminder file", { error });
	}
	logger.info("[AutoContinue] Using default message");
	return DEFAULT_IDLE_MESSAGE;
}

const IDLE_MESSAGE = loadReminderMessage();

/**
 * Build the controller with this module's reminder message injected: the
 * controller sends a follow-up turn, and the message is the discovery result
 * above, so it is passed in rather than imported.
 */
function createController(pi: ExtensionAPI): AutoContinueController {
	return new AutoContinueController(
		{ sendMessage: (message, options) => pi.sendMessage(message, options) },
		{ getMessage: () => IDLE_MESSAGE },
	);
}

/** Register the `/gnpi` command that drives the controller. */
function registerGnpiCommand(pi: ExtensionAPI, controller: AutoContinueController): void {
	pi.registerCommand('gnpi', {
		description: 'Toggle auto-continue: /gnpi [on|off|seconds]',
		handler: async (args: string, ctx: any) => {
			controller.applyCommand(args, ctx);
		},
	});
}

/**
 * An agent turn (or a compaction) ending is the idle signal that arms the timer
 * — but only while auto-continue is enabled; shutdown cancels the pending one.
 */
function registerLifecycleEvents(pi: ExtensionAPI, controller: AutoContinueController): void {
	pi.on('session_shutdown', () => controller.handleShutdown());
	pi.on('agent_end', () => controller.handleIdleSignal());
	pi.on('session_compact', () => controller.handleIdleSignal());
}

export default function (pi: ExtensionAPI): any {
	logger.info('Extension loaded - registering gnpi command');
	const controller = createController(pi);
	registerGnpiCommand(pi, controller);
	registerLifecycleEvents(pi, controller);

	// Return empty object to satisfy extension discovery
	return {};
}