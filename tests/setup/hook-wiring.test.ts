import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  loadWiringManifest,
  planHookWiring,
  applyHookWiring,
  type WiringEntry,
  type WiringPlan,
} from "../../src/setup/hook-wiring.js";

/**
 * Spin up an isolated temp dir per test so filesystem state never leaks
 * between cases. Returned path is gone after the next test starts.
 */
async function makeTempDir(label: string): Promise<string> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), `hook-wiring-${label}-`));
  return base;
}

describe("hook-wiring", () => {
  describe("loadWiringManifest", () => {
    it("returns an empty list when the manifest file is absent", async () => {
      const dir = await makeTempDir("absent");
      const entries = await loadWiringManifest(dir);
      expect(entries).toEqual([]);
    });

    it("parses a valid manifest with a single entry", async () => {
      const dir = await makeTempDir("valid");
      const yaml = [
        "version: 1",
        "hooks:",
        "  - file: lexicon-reminder.sh",
        "    event: UserPromptSubmit",
        "    targets: [claude-code, codex-cli]",
        "",
      ].join("\n");
      await fs.writeFile(path.join(dir, "wiring.yaml"), yaml, "utf-8");

      const entries = await loadWiringManifest(dir);
      expect(entries).toHaveLength(1);
      expect(entries[0].file).toBe("lexicon-reminder.sh");
      expect(entries[0].event).toBe("UserPromptSubmit");
      expect(entries[0].targets).toEqual(["claude-code", "codex-cli"]);
    });

    it("parses strategic compact PreToolUse wiring", async () => {
      const dir = await makeTempDir("strategic-compact");
      const yaml = [
        "version: 1",
        "hooks:",
        "  - file: strategic-compact.js",
        "    event: PreToolUse",
        '    matcher: "Edit|Write"',
        "    targets: [claude-code, codex-cli]",
        '    command: "node {hook}"',
        "",
      ].join("\n");
      await fs.writeFile(path.join(dir, "wiring.yaml"), yaml, "utf-8");

      const entries = await loadWiringManifest(dir);
      expect(entries).toEqual([
        {
          file: "strategic-compact.js",
          event: "PreToolUse",
          matcher: "Edit|Write",
          targets: ["claude-code", "codex-cli"],
          command: "node {hook}",
        },
      ]);
    });

    it("loads the repository strategic compact wiring entry", async () => {
      const entries = await loadWiringManifest(
        path.join(process.cwd(), "canonical", "hooks"),
      );

      expect(entries).toContainEqual({
        file: "strategic-compact.js",
        event: "PreToolUse",
        matcher: "Edit|Write",
        targets: ["claude-code", "codex-cli"],
      });
    });

    it("loads canonical sync as a project-scoped hook", async () => {
      const entries = await loadWiringManifest(
        path.join(process.cwd(), "canonical", "hooks"),
      );

      expect(entries).toContainEqual({
        file: "canonical-sync.js",
        event: "PostToolUse",
        matcher: "Edit|Write",
        targets: ["claude-code", "codex-cli"],
        scope: "project",
      });
    });

    it("keeps the repository communication-style reminder Claude-only", async () => {
      const entries = await loadWiringManifest(
        path.join(process.cwd(), "canonical", "hooks"),
      );

      expect(entries).toContainEqual({
        file: "communication-style-reminder.js",
        event: "UserPromptSubmit",
        targets: ["claude-code"],
      });
    });

    it("rejects a malformed manifest with a clear error mentioning the path", async () => {
      const dir = await makeTempDir("invalid");
      const yaml = ["version: 99", "hooks:", "  - notAField: bad", ""].join(
        "\n",
      );
      await fs.writeFile(path.join(dir, "wiring.yaml"), yaml, "utf-8");

      await expect(loadWiringManifest(dir)).rejects.toThrow(/wiring\.yaml/);
    });
  });

  describe("planHookWiring", () => {
    const entries: WiringEntry[] = [
      {
        file: "lexicon-reminder.js",
        event: "UserPromptSubmit",
        targets: ["claude-code", "codex-cli"],
      },
    ];

    it("produces a Claude Code plan with no feature-flag assertion", () => {
      const plans = planHookWiring(entries, {
        "claude-code": "/home/u/.claude",
      });

      expect(plans).toHaveLength(1);
      const claudePlan = plans[0];
      expect(claudePlan.target).toBe("claude-code");
      expect(claudePlan.settingsPath).toBe("/home/u/.claude/settings.json");
      expect(claudePlan.actions).toHaveLength(1);
      expect(claudePlan.actions[0].command).toBe(
        "node /home/u/.claude/hooks/lexicon-reminder.js",
      );
      expect(claudePlan.featureFlag).toBeUndefined();
    });

    it("produces a Codex plan with the hooks feature-flag assertion", () => {
      const plans = planHookWiring(entries, { "codex-cli": "/home/u/.codex" });

      expect(plans).toHaveLength(1);
      const codexPlan = plans[0];
      expect(codexPlan.settingsPath).toBe("/home/u/.codex/hooks.json");
      expect(codexPlan.featureFlag).toEqual({
        tomlPath: "/home/u/.codex/config.toml",
        section: "features",
        key: "hooks",
        value: true,
        deprecatedKeys: ["codex_hooks"],
      });
    });

    it("skips targets that are not in the home map", () => {
      const plans = planHookWiring(entries, {
        "claude-code": "/home/u/.claude",
      });
      // Codex was not provided as a home — it must not appear in the plans
      expect(plans.every((p) => p.target !== "codex-cli")).toBe(true);
    });

    it("honors a custom command template with {hook} substitution", () => {
      const customEntries: WiringEntry[] = [
        {
          file: "x.sh",
          event: "UserPromptSubmit",
          targets: ["claude-code"],
          command: "/usr/bin/env bash -lc 'exec {hook}'",
        },
      ];
      const plans = planHookWiring(customEntries, {
        "claude-code": "/home/u/.claude",
      });
      expect(plans[0].actions[0].command).toBe(
        "/usr/bin/env bash -lc 'exec /home/u/.claude/hooks/x.sh'",
      );
    });

    it("renders Windows hook command paths with shell-safe forward slashes", () => {
      // A Windows Assistant Home arrives with backslashes. The rendered command
      // must use forward slashes so `node C:/Users/.../hook.js` resolves instead
      // of the loader reading the backslash-mangled `C:Users...`.
      const plans = planHookWiring(entries, {
        "claude-code": "C:\\Users\\example\\.claude",
      });

      expect(plans[0].actions[0].command).toBe(
        "node C:/Users/example/.claude/hooks/lexicon-reminder.js",
      );
    });

    it("plans strategic compact wiring for both assistant targets", () => {
      const strategicCompactEntries: WiringEntry[] = [
        {
          file: "strategic-compact.js",
          event: "PreToolUse",
          matcher: "Edit|Write",
          targets: ["claude-code", "codex-cli"],
          command: "node {hook}",
        },
      ];

      const plans = planHookWiring(strategicCompactEntries, {
        "claude-code": "/home/u/.claude",
        "codex-cli": "/home/u/.codex",
      });

      const claudePlan = plans.find((p) => p.target === "claude-code");
      const codexPlan = plans.find((p) => p.target === "codex-cli");

      expect(claudePlan?.actions[0]).toMatchObject({
        event: "PreToolUse",
        matcher: "Edit|Write",
        command: "node /home/u/.claude/hooks/strategic-compact.js",
      });
      expect(codexPlan?.actions[0]).toMatchObject({
        event: "PreToolUse",
        matcher: "Edit|Write",
        command: "node /home/u/.codex/hooks/strategic-compact.js",
      });
    });

    it("keeps project-scoped canonical sync out of user-level Assistant Homes", () => {
      const mixedEntries: WiringEntry[] = [
        {
          file: "lexicon-reminder.js",
          event: "UserPromptSubmit",
          targets: ["claude-code", "codex-cli"],
        },
        {
          file: "canonical-sync.js",
          event: "PostToolUse",
          matcher: "Edit|Write",
          targets: ["claude-code", "codex-cli"],
          scope: "project",
        },
      ];

      const plans = planHookWiring(
        mixedEntries,
        {
          "claude-code": "/home/u/.claude",
          "codex-cli": "/home/u/.codex",
        },
        { projectRoot: "/repo/toolkit" },
      );

      const claudeHomePlan = plans.find(
        (p) => p.settingsPath === "/home/u/.claude/settings.json",
      );
      const claudeProjectPlan = plans.find(
        (p) => p.settingsPath === "/repo/toolkit/.claude/settings.json",
      );
      const codexHomePlan = plans.find(
        (p) => p.settingsPath === "/home/u/.codex/hooks.json",
      );
      const codexProjectPlan = plans.find(
        (p) => p.settingsPath === "/repo/toolkit/.codex/hooks.json",
      );

      expect(claudeHomePlan?.actions.map((a) => a.command)).toEqual([
        "node /home/u/.claude/hooks/lexicon-reminder.js",
      ]);
      expect(claudeProjectPlan?.actions).toMatchObject([
        {
          event: "PostToolUse",
          matcher: "Edit|Write",
          command: "node /repo/toolkit/canonical/hooks/canonical-sync.js",
        },
      ]);
      expect(codexHomePlan?.actions.map((a) => a.command)).toEqual([
        "node /home/u/.codex/hooks/lexicon-reminder.js",
      ]);
      expect(codexProjectPlan?.actions).toMatchObject([
        {
          event: "PostToolUse",
          matcher: "Edit|Write",
          command: "node /repo/toolkit/canonical/hooks/canonical-sync.js",
        },
      ]);
      expect(codexProjectPlan?.featureFlag).toEqual({
        tomlPath: "/repo/toolkit/.codex/config.toml",
        section: "features",
        key: "hooks",
        value: true,
        deprecatedKeys: ["codex_hooks"],
      });
    });

    it("requires a project root for project-scoped hook wiring", () => {
      const projectEntries: WiringEntry[] = [
        {
          file: "canonical-sync.sh",
          event: "PostToolUse",
          targets: ["claude-code"],
          scope: "project",
        },
      ];

      expect(() =>
        planHookWiring(projectEntries, { "claude-code": "/home/u/.claude" }),
      ).toThrow(/project root/i);
    });
  });

  describe("variant gating", () => {
    const gatedEntries: WiringEntry[] = [
      {
        file: "proxy-guard.js",
        event: "PreToolUse",
        matcher: "Bash",
        targets: ["claude-code"],
        variants: { machine: "work" },
      },
    ];

    it("parses a manifest entry with a variants gate", async () => {
      const dir = await makeTempDir("variants");
      const yaml = [
        "version: 1",
        "hooks:",
        "  - file: proxy-guard.js",
        "    event: PreToolUse",
        "    matcher: Bash",
        "    targets: [claude-code]",
        "    variants:",
        "      machine: work",
        "",
      ].join("\n");
      await fs.writeFile(path.join(dir, "wiring.yaml"), yaml, "utf-8");

      const entries = await loadWiringManifest(dir);
      expect(entries).toHaveLength(1);
      expect(entries[0].variants).toEqual({ machine: "work" });
    });

    it("wires a gated entry when the run's variants match", () => {
      const plans = planHookWiring(
        gatedEntries,
        { "claude-code": "/home/u/.claude" },
        { variants: { machine: "work", "visual-plans": "local-files" } },
      );
      expect(plans).toHaveLength(1);
      expect(plans[0].actions[0].command).toBe(
        "node /home/u/.claude/hooks/proxy-guard.js",
      );
    });

    it("skips a gated entry when the variant value differs", () => {
      const plans = planHookWiring(
        gatedEntries,
        { "claude-code": "/home/u/.claude" },
        { variants: { machine: "server" } },
      );
      expect(plans).toHaveLength(0);
    });

    it("skips a gated entry when the run has no variants at all", () => {
      const plans = planHookWiring(gatedEntries, {
        "claude-code": "/home/u/.claude",
      });
      expect(plans).toHaveLength(0);
    });

    it("requires every pair of a multi-key gate to match", () => {
      const multiGated: WiringEntry[] = [
        {
          ...gatedEntries[0],
          variants: { machine: "work", "visual-plans": "self-hosted" },
        },
      ];
      const plans = planHookWiring(
        multiGated,
        { "claude-code": "/home/u/.claude" },
        { variants: { machine: "work", "visual-plans": "local-files" } },
      );
      expect(plans).toHaveLength(0);
    });

    it("leaves ungated entries unaffected by the run's variants", () => {
      const ungated: WiringEntry[] = [
        {
          file: "lexicon-reminder.js",
          event: "UserPromptSubmit",
          targets: ["claude-code"],
        },
      ];
      const plans = planHookWiring(
        ungated,
        { "claude-code": "/home/u/.claude" },
        { variants: { machine: "server" } },
      );
      expect(plans).toHaveLength(1);
    });
  });

  describe("applyHookWiring", () => {
    let homeDir: string;
    let plan: WiringPlan;

    beforeEach(async () => {
      homeDir = await makeTempDir("apply");
      plan = {
        target: "claude-code",
        settingsPath: path.join(homeDir, "settings.json"),
        actions: [
          {
            target: "claude-code",
            settingsPath: path.join(homeDir, "settings.json"),
            event: "UserPromptSubmit",
            command: `bash ${homeDir}/hooks/lexicon-reminder.sh`,
          },
        ],
      };
    });

    it("creates a fresh settings.json when none exists", async () => {
      const result = await applyHookWiring(plan);
      expect(result.added).toBe(1);
      expect(result.alreadyPresent).toBe(0);

      const written = JSON.parse(
        await fs.readFile(plan.settingsPath, "utf-8"),
      );
      expect(written.hooks.UserPromptSubmit).toHaveLength(1);
      expect(written.hooks.UserPromptSubmit[0].hooks[0].command).toBe(
        plan.actions[0].command,
      );
    });

    it("is idempotent — running twice produces exactly one entry", async () => {
      await applyHookWiring(plan);
      const second = await applyHookWiring(plan);

      expect(second.added).toBe(0);
      expect(second.alreadyPresent).toBe(1);

      const written = JSON.parse(
        await fs.readFile(plan.settingsPath, "utf-8"),
      );
      expect(written.hooks.UserPromptSubmit).toHaveLength(1);
    });

    it("removes equivalent duplicate commands for the same event and matcher", async () => {
      const home = process.env.HOME ?? os.homedir();

      const codexPlan: WiringPlan = {
        target: "codex-cli",
        settingsPath: path.join(homeDir, "hooks.json"),
        actions: [
          {
            target: "codex-cli",
            settingsPath: path.join(homeDir, "hooks.json"),
            event: "UserPromptSubmit",
            command: `bash ${home}/.codex/hooks/lexicon-reminder.sh`,
          },
        ],
      };
      const initial = {
        hooks: {
          UserPromptSubmit: [
            {
              hooks: [
                {
                  type: "command",
                  command: "bash ~/.codex/hooks/lexicon-reminder.sh",
                },
              ],
            },
            {
              hooks: [
                {
                  type: "command",
                  command: `bash ${home}/.codex/hooks/lexicon-reminder.sh`,
                },
              ],
            },
          ],
        },
      };
      await fs.writeFile(
        codexPlan.settingsPath,
        JSON.stringify(initial, null, 2),
        "utf-8",
      );

      const result = await applyHookWiring(codexPlan);
      expect(result.added).toBe(0);
      expect(result.alreadyPresent).toBe(1);

      const written = JSON.parse(
        await fs.readFile(codexPlan.settingsPath, "utf-8"),
      );
      expect(written.hooks.UserPromptSubmit).toHaveLength(1);
      expect(written.hooks.UserPromptSubmit[0].hooks).toHaveLength(1);
      expect(written.hooks.UserPromptSubmit[0].hooks[0].command).toBe(
        "bash ~/.codex/hooks/lexicon-reminder.sh",
      );
    });

    it("preserves unrelated existing hooks", async () => {
      // Pre-populate settings.json with a different SessionStart hook
      const initial = {
        hooks: {
          SessionStart: [
            {
              hooks: [
                {
                  type: "command",
                  command: "bash ~/.claude/hooks/session-mode-loader.sh",
                },
              ],
            },
          ],
        },
      };
      await fs.writeFile(
        plan.settingsPath,
        JSON.stringify(initial, null, 2),
        "utf-8",
      );

      const result = await applyHookWiring(plan);
      expect(result.added).toBe(1);

      const written = JSON.parse(
        await fs.readFile(plan.settingsPath, "utf-8"),
      );
      expect(written.hooks.SessionStart).toHaveLength(1);
      expect(written.hooks.UserPromptSubmit).toHaveLength(1);
      // SessionStart hook untouched
      expect(written.hooks.SessionStart[0].hooks[0].command).toBe(
        "bash ~/.claude/hooks/session-mode-loader.sh",
      );
    });

    it("dryRun computes counts without touching the filesystem", async () => {
      const result = await applyHookWiring(plan, { dryRun: true });
      expect(result.added).toBe(1);

      // settings.json must not have been created
      await expect(fs.access(plan.settingsPath)).rejects.toThrow();
    });

    describe("TOML feature-flag assertion", () => {
      let codexPlan: WiringPlan;

      beforeEach(async () => {
        homeDir = await makeTempDir("toml");
        codexPlan = {
          target: "codex-cli",
          settingsPath: path.join(homeDir, "hooks.json"),
          actions: [
            {
              target: "codex-cli",
              settingsPath: path.join(homeDir, "hooks.json"),
              event: "UserPromptSubmit",
              command: `bash ${homeDir}/hooks/lexicon-reminder.sh`,
            },
          ],
          featureFlag: {
            tomlPath: path.join(homeDir, "config.toml"),
            section: "features",
            key: "hooks",
            value: true,
            deprecatedKeys: ["codex_hooks"],
          },
        };
      });

      it("appends a [features] block when config.toml is absent", async () => {
        const result = await applyHookWiring(codexPlan);
        expect(result.flagAdded).toBe(true);

        const toml = await fs.readFile(codexPlan.featureFlag!.tomlPath, "utf-8");
        expect(toml).toMatch(/^\[features\]$/m);
        expect(toml).toMatch(/^hooks\s*=\s*true$/m);
      });

      it("inserts under existing [features] without duplicating the section", async () => {
        const initial = [
          "model = \"gpt-5.5\"",
          "",
          "[features]",
          "some_other_flag = true",
          "",
        ].join("\n");
        await fs.writeFile(
          codexPlan.featureFlag!.tomlPath,
          initial,
          "utf-8",
        );

        const result = await applyHookWiring(codexPlan);
        expect(result.flagAdded).toBe(true);

        const toml = await fs.readFile(codexPlan.featureFlag!.tomlPath, "utf-8");
        const featuresHeaderCount = (toml.match(/^\[features\]$/gm) ?? [])
          .length;
        expect(featuresHeaderCount).toBe(1);
        expect(toml).toMatch(/^hooks\s*=\s*true$/m);
        expect(toml).toMatch(/^some_other_flag\s*=\s*true$/m);
      });

      it("is idempotent — running twice does not duplicate the flag", async () => {
        await applyHookWiring(codexPlan);
        const second = await applyHookWiring(codexPlan);

        expect(second.flagAdded).toBe(false);

        const toml = await fs.readFile(codexPlan.featureFlag!.tomlPath, "utf-8");
        const flagCount = (toml.match(/^hooks\s*=/gm) ?? []).length;
        expect(flagCount).toBe(1);
      });

      it("removes the deprecated codex_hooks alias when asserting hooks", async () => {
        const initial = [
          "model = \"gpt-5.5\"",
          "",
          "[features]",
          "codex_hooks = true",
          "memories = true",
          "",
        ].join("\n");
        await fs.writeFile(
          codexPlan.featureFlag!.tomlPath,
          initial,
          "utf-8",
        );

        const result = await applyHookWiring(codexPlan);
        expect(result.flagAdded).toBe(true);

        const toml = await fs.readFile(codexPlan.featureFlag!.tomlPath, "utf-8");
        expect(toml).toMatch(/^hooks\s*=\s*true$/m);
        expect(toml).not.toMatch(/^codex_hooks\s*=/m);
        expect(toml).toMatch(/^memories\s*=\s*true$/m);
      });
    });

    describe("stale entries for scripts the toolkit owns", () => {
      const seed = async (commands: string[]) => {
        await fs.writeFile(
          plan.settingsPath,
          JSON.stringify({
            hooks: {
              SessionStart: commands.map((command) => ({ hooks: [{ type: "command", command }] })),
            },
          }),
        );
      };
      const read = async () => JSON.parse(await fs.readFile(plan.settingsPath, "utf-8"));

      it("prune removes an entry whose owned script is no longer wired", async () => {
        const stale = `node ${homeDir}/hooks/retired.js`;
        await seed([stale]);

        const result = await applyHookWiring(plan, {
          ownedScripts: [`${homeDir}/hooks/retired.js`],
          prune: true,
        });

        expect(result.removed).toEqual([stale]);
        expect((await read()).hooks.SessionStart).toBeUndefined();
        expect((await read()).hooks.UserPromptSubmit).toHaveLength(1);
      });

      it("without prune it only names the stale entry and leaves settings alone", async () => {
        const stale = `node ${homeDir}/hooks/retired.js`;
        await seed([stale]);

        const result = await applyHookWiring(plan, {
          ownedScripts: [`${homeDir}/hooks/retired.js`],
        });

        expect(result.removed).toEqual([]);
        expect(result.stale).toEqual([stale]);
        expect((await read()).hooks.SessionStart[0].hooks[0].command).toBe(stale);
      });

      it("never touches an entry for a script the toolkit does not own", async () => {
        const handWired = `node ${homeDir}/hooks/my-own.js`;
        await seed([handWired]);

        const result = await applyHookWiring(plan, {
          ownedScripts: [`${homeDir}/hooks/retired.js`],
          prune: true,
        });

        expect(result.removed).toEqual([]);
        expect((await read()).hooks.SessionStart[0].hooks[0].command).toBe(handWired);
      });

      it("matches the owned script path exactly, not as a prefix of another script", async () => {
        const lookalike = `node ${homeDir}/hooks/retired.js.bak`;
        await seed([lookalike]);

        const result = await applyHookWiring(plan, {
          ownedScripts: [`${homeDir}/hooks/retired.js`],
          prune: true,
        });

        expect(result.removed).toEqual([]);
        expect((await read()).hooks.SessionStart[0].hooks[0].command).toBe(lookalike);
      });

      it("keeps an owned script that is still wired", async () => {
        const result = await applyHookWiring(plan, {
          ownedScripts: [`${homeDir}/hooks/lexicon-reminder.sh`],
          prune: true,
        });

        expect(result.removed).toEqual([]);
        expect((await read()).hooks.UserPromptSubmit).toHaveLength(1);
      });

      it("dry-run prune reports the removal without writing", async () => {
        const stale = `node ${homeDir}/hooks/retired.js`;
        await seed([stale]);

        const result = await applyHookWiring(plan, {
          ownedScripts: [`${homeDir}/hooks/retired.js`],
          prune: true,
          dryRun: true,
        });

        expect(result.removed).toEqual([stale]);
        expect((await read()).hooks.SessionStart[0].hooks[0].command).toBe(stale);
      });
    });
  });
});
