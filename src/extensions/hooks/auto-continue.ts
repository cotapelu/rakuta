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
import { AutoContinueController, type AutoContinueContext } from "./auto-continue-controller.js";
import { resolveIdleMessage } from "./auto-continue-reminder.js";

// Create logger for this hook
const logger = createLogger('AutoContinue');

/**
 * Reminder discovery (project-root walk → AUTO-CONTINUE.md read → default
 * fallback, never throwing) lives in `auto-continue-reminder.ts`, which is
 * unit-tested in isolation.
 *
 * Before Cycle 43 this file carried a second copy of that discovery inline and
 * the copy was the one actually running: the extracted module was imported by
 * nothing but its own suite, so a fix there could never reach the shipped hook
 * (§4.4 — the Cycle 32/36/41 duplicate pattern). One implementation, wired here.
 *
 * Both copies resolved identically (same project markers, same trim, same
 * fallback, both never throw), so the observable message is unchanged.
 */
const IDLE_MESSAGE = resolveIdleMessage(process.cwd());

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
		handler: async (args: string, ctx: unknown) => {
			await Promise.resolve();
			controller.applyCommand(args, ctx as AutoContinueContext);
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

export default function (pi: ExtensionAPI): void {
	logger.info('Extension loaded - registering gnpi command');
	const controller = createController(pi);
	registerGnpiCommand(pi, controller);
	registerLifecycleEvents(pi, controller);
}