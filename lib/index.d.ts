import z from "@deepseek-ai/schemastery";
import { Context } from "@deepseek-ai/cordis";
import { Agent } from "@deepseek-ai/dsh-agent";
/**
 * Source recorded on the injected rules message.
 *
 * `MessageSourceMap` is merge-extensible: each producer declares its own
 * `kind` in its own module. This is the same seam the host's own
 * `dsh-agent-instructions` uses for its `'agent-instructions'` kind
 * (`dsh-agent-instructions/src/state.ts`). Declaring it here replaces a cast
 * and makes the source visible to any consumer that switches on `kind`.
 */
interface RulesContextSource {
  readonly kind: 'rules-context';
  readonly form: 'instructions';
}
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'rules-context': RulesContextSource;
  }
}
/**
 * The session working-directory service, as this plugin uses it.
 *
 * The session directory is the one the agent was opened on. `process.cwd()` is
 * the directory of the DSH host process and has nothing to do with the
 * workspace, so climbing from it finds no project marker and every
 * project-scoped rule is missed.
 *
 * Declared structurally instead of imported from
 * `@deepseek-ai/dsh-working-directory`: that package is a host peer this plugin
 * does not depend on, and `ensure` is the only member used. The host registers
 * the real service under the name listed in the entry's `inject`.
 */
declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Optional: the browser-transport service, absent in non-web compositions. */
    readonly connection?: {
      /**
       * Structural stand-in for the host's `ConnectionFetchRoute`. `requestBody`
       * is required there, and a registration that omits it is read as
       * `'streaming'`, which makes the carrier build a GET `Request` with a
       * stream body and answer a bare 400 - measured on the shipped web profile
       * 2026-12-04. Declared with the field required so a missing one fails
       * `tsc` instead of failing in the browser.
       */
      readonly fetch?: {
        register(route: {
          path: string;
          methods: readonly string[];
          requestBody: 'buffered' | 'streaming';
          fetch: (request?: Request) => Promise<Response>;
        }): () => Promise<void> | void;
      };
    };
    workingDirectory: {
      /** The session's absolute directory, restoring the original when it is gone. */
      ensure(agent: Agent, signal?: AbortSignal): Promise<string>;
    };
  }
}
/** The three rule states, matching CodeBuddy's RuleType semantics. */
type RuleType = 'always' | 'requested' | 'manual';
/** Which tier a rule was found in: the user's home, or the session's project. */
type RuleScope = 'user' | 'project';
interface Config {
  /**
   * Pins where state.json lives. Empty means **unpinned**, and the fallback
   * chain in `state.ts` decides: `DSH_RULES_MANAGER_HOME`, then
   * `<home>/.dsh/rules-manager`.
   *
   * Empty rather than the resolved home directory on purpose: schemastery
   * cannot tell a default from an explicit value (measured: `Config({})` and
   * `Config({ stateDir: <home> })` produce the same string). A computed default
   * would therefore make `apply`'s `setStateDir` fire on every run and pin the
   * directory, so `DSH_RULES_MANAGER_HOME` could never take effect.
   */
  stateDir: string;
  /**
   * Per-rule cap, in characters. At least 100: the truncation note is itself
   * about 35 characters, so a smaller cap would run past the cap it announces.
   * At most 2,000,000, which is already a megabyte of a single rule.
   */
  perRuleMax: number;
  /** Total cap for user-scope always-on rules, 0 to 2,000,000 characters. */
  userRulesTotal: number;
  /** Total cap for project-scope always-on rules, 0 to 2,000,000 characters. */
  projectRulesTotal: number;
  /** Total cap for one read_rules result, 1,000 to 4,000,000 characters. */
  readRulesOutput: number;
  /**
   * Recursion depth cap per source root. 0 reads the root only. At most 100:
   * the deepest layout any convention documents is four levels, so a pin past
   * this is a typo rather than a layout.
   */
  maxScanDepth: number;
  /** Inject the rules block at all. */
  injectRules: boolean;
}
declare const Config: z<Config>;
/**
 * One rule's override: the three states the user can pin.
 *
 * The panel offers four choices, and "follow the file" is the absence of an
 * entry rather than a fourth value — so clearing an override deletes the key,
 * and an old state.json with no overrides reads exactly like one whose user
 * never pinned anything.
 */
type RuleOverride = 'always' | 'requested' | 'off';
/**
 * Which side of the panel a diagnostic belongs to.
 *
 * `rule` means it is about one rule file and is shown inside that rule's row;
 * `scan` means it is about the walk itself — an unreadable directory, a cap
 * that was reached — and is published beside the rules instead.
 */
type DiagnosticKind = 'rule' | 'scan';
/** One diagnostic attached to a rule, as the panel shows it. */
interface RuleDiagnosticRow {
  readonly code: string;
  readonly detail: string;
  /**
   * 1-based line in the rule file, when the diagnostic knows one.
   *
   * Optional because half of them are about a file or a directory rather than a
   * line; the panel shows it only when the host sent it.
   */
  readonly line?: number;
  /**
   * Whether this came from parsing a rule file or from the scan itself — an
   * unreadable directory, or a cap that was reached part-way.
   *
   * Always present: the host states it at each call site rather than deriving it
   * from the code, because the same code can be raised on either side and only
   * the caller knows which list the row is going into.
   */
  readonly kind: DiagnosticKind;
  /**
   * The rule's absolute path, or the source's scope-qualified key for a scan
   * diagnostic that has no single file to point at.
   *
   * Carried so the cost report can list these rows beside the real ones without
   * mistaking two sources' diagnostics for each other.
   */
  readonly key?: string;
  /**
   * Absolute path of the file this was parsed out of, when there is one.
   *
   * A rule-level code reaches the panel twice: attached to its rule row, and
   * again in the walk-level list, where it is the only trace left when the file
   * was rejected and produced no row at all. That second appearance needs the
   * path to say which file it is about — and to be recognisable as the same
   * finding the rule row already shows, rather than a second problem.
   */
  readonly path?: string;
}
/**
 * One rule as the browser panel renders it.
 *
 * The panel groups by source and scope, so it needs to know where each rule
 * came from — not just what it says. Every field the panel does not strictly
 * need to *render* is still here because a row is the only handle the UI has:
 * a missing `sourceKey` makes grouping impossible, and a missing `enabled`
 * distinction makes a disabled rule look active.
 */
interface RuleRow {
  readonly path: string;
  readonly name: string;
  /** What the file itself declares, for "the file says X" beside the switch. */
  readonly type: RuleType;
  /**
   * The override the user pinned, or null when the file's own state decides.
   *
   * The panel needs both halves to offer "restore": `override` is what the user
   * chose (and what a reset clears), `type` is what the file says, and neither
   * can be recovered from {@link RuleRow.effective}, which is only their result.
   */
  readonly override: RuleOverride | null;
  /**
   * What is in effect right now, which is what a four-state control displays.
   *
   * `off` is a state of its own rather than "no rule": this row still exists for
   * a rule switched off from the panel, and the UI has to render the choice that
   * switched it off.
   */
  readonly effective: RuleType | 'off';
  readonly description: string;
  readonly descriptionTokens: number;
  readonly bodyTokens: number;
  /**
   * Characters in the body, the unit the injection budget charges.
   *
   * Published beside `bodyTokens` because the two answer different questions:
   * the budget is spent in characters (8000 per rule, 6000/12000 per tier) and
   * the panel cannot reproduce that arithmetic from a token estimate.
   */
  readonly bodyLength: number;
  /**
   * Whether the file itself is enabled — the frontmatter's own `enabled: false`.
   *
   * This is a property of the *file*, not of whether the rule is in effect. Use
   * {@link RuleRow.active} for that: a rule disabled from the panel keeps
   * `enabled: true` here and reports `active: false`.
   */
  readonly enabled: boolean;
  /**
   * Whether this rule actually takes effect right now.
   *
   * True only when the file is enabled, its source is switched on, and the rule
   * has not been disabled from the panel. This is what a UI filters on, and it
   * is the reason every scanned rule stays in the payload: a rule that simply
   * vanished could never be re-enabled.
   */
  readonly active: boolean;
  /**
   * Which layer switched the rule off, or null when it is active.
   *
   * Distinguishes \`'frontmatter'\` (written in the file, not toggleable here)
   * from \`'state'\` (this panel turned it off), and \`'source'\` (its whole
   * source is off).
   */
  readonly disabledBy: 'frontmatter' | 'state' | 'source' | null;
  /** The convention's stable key: codebuddy, cursor, claude, agents. */
  readonly sourceKey: string;
  /** Human-readable source name, for a group heading. */
  readonly sourceLabel: string;
  /** Which tier it came from: the user's home, or the session's project. */
  readonly scope: 'user' | 'project';
  /** Which convention family the file follows. */
  readonly family: string;
  /** Glob/path patterns the rule declares. */
  readonly patterns: readonly string[];
  /**
   * Whether the rule's body is resident because this *session* touched a file
   * its patterns match.
   *
   * A view of the current session, not a property of the file: the rule is still
   * written as on-demand and stays on-demand in a session that never touches a
   * matching file. True only for an active `requested` rule; the host decides it
   * in `src/attach.ts`.
   */
  readonly attached: boolean;
  /** Non-fatal problems found while reading it. */
  readonly diagnostics: readonly RuleDiagnosticRow[];
}
/** One scanned root, with the real directory it resolved to. */
interface RuleSourceRow {
  readonly key: string;
  readonly label: string;
  readonly scope: 'user' | 'project';
  /** Absolute path on disk — the directory the user asked to see. */
  readonly path: string;
  /** Whether this source is switched on in state.json. */
  readonly enabled: boolean;
  /** How many rules this root contributed, switched off or not. */
  readonly ruleCount: number;
  /** How many of them are in effect (see {@link RuleRow.active}). */
  readonly activeRuleCount: number;
}
/**
 * The published document.
 *
 * An object rather than a bare array so it can grow; `rules` stays the first
 * field so a reader written against the original shape keeps working.
 */
interface RulesPayload {
  readonly rules: readonly RuleRow[];
  readonly sources: readonly RuleSourceRow[];
  /** When the scan behind this document ran, in epoch milliseconds. */
  readonly scannedAt: number;
  /**
   * Problems the scan hit that belong to no single rule.
   *
   * A directory it could not read, or a cap it reached part-way. They are the
   * diagnostics that decide whether the rule list is *complete*, so they have
   * to travel outside the rows: without them the panel presents a truncated
   * walk as the whole truth.
   *
   * Optional: a host built before this field sends none, which reads as "no
   * scan-level problem" — the same thing an old host meant by being silent.
   */
  readonly diagnostics?: readonly RuleDiagnosticRow[];
  /**
   * True when the scan stopped at one of its directory or entry caps.
   *
   * Distinct from `diagnostics` because it is the one condition the panel must
   * word most carefully: everything listed is real, but it may not be all.
   */
  readonly truncated?: boolean;
  /**
   * Which directory the document describes, and how it was chosen.
   *
   * `null` means no workspace could be resolved at all, which the panel must
   * word differently from "this workspace has no rules" — the two look
   * identical to a user staring at an empty list.
   */
  readonly workspace: RuleWorkspaceInfo;
  /**
   * Where the user asked the entry to appear.
   *
   * The panel registers into every slot and then retires the ones this value
   * excludes, so a host built before the field sends none and reads as `both` —
   * the layout every earlier build already had.
   */
  readonly entryLocation: RulesEntryLocation;
  /**
   * The conventions the new-rule wizard may generate for, in scan order.
   *
   * Computed by the host from `writeSources()` (src/rule-spec.ts), never by the
   * panel: the browser half cannot import the generation module, which pulls
   * `node:os` and `node:path` in through the scan table. Optional for the same
   * reason the fields above are: a host built before the wizard sends none, and
   * an absent list must read as "no wizard", not as an error.
   */
  readonly writeSources?: readonly RuleWriteSource[];
  /**
   * Every directory a new rule file could go in, both tiers, host-resolved.
   *
   * Each row carries the states that directory's family can express, so the
   * panel offers choices the host would accept rather than a second copy of the
   * family table. Project rows exist only when a project root was found
   * (`findProjectRoot`, src/scan.ts:714-732); a null root means the tier is
   * empty, exactly as it is for the scan.
   */
  readonly writeTargets?: readonly RuleWriteTargetRow[];
  /**
   * The project root every project-tier path was resolved against, or null.
   *
   * Null is the one case the panel has to word: with no `.git` above the
   * workspace there is no project tier at all, and the wizard says so instead
   * of offering a scope whose list would come back empty.
   */
  readonly projectRoot?: string | null;
  /**
   * The answer to the `previewRule` action this response was asked for.
   *
   * Present only on the response to that action: a preview changes nothing, so
   * its result rides back on the document the panel already reconciles rather
   * than opening a second channel for it.
   */
  readonly preview?: RulePreviewResult;
  /**
   * The files the `createRules` action just created, in the same answer.
   *
   * Present only on a successful create: the panel lists each path so the user
   * can open it, and the rescan that follows the write is already reflected in
   * the rules above. Absent on every other response, so a client that never
   * creates anything never sees it.
   */
  readonly created?: readonly RuleCreatedFile[];
  /**
   * Why the `createRules` action wrote nothing, in its own answer.
   *
   * A refusal is deliberate, not a failure: the batch was refused as a whole
   * before any file was opened, and `path` names the destination that caused it
   * when one did. The two fields cannot both be present - a batch either created
   * its files or refused - which is why they are not one union: each answer only
   * has to say which half it is.
   */
  readonly refusal?: RuleCreateRefusal;
}
/**
 * The three layouts the entry can take.
 *
 * `both` is the default and the fallback: a state file written before the
 * setting existed, or a host that cannot answer the entry route, keeps the
 * layout it always had rather than silently losing one of its two doors.
 */
type RulesEntryLocation = 'settings' | 'sidebar' | 'both';
/** The directory a document describes, and where it came from. */
interface RuleWorkspaceInfo {
  readonly path: string | null;
  /**
   * `selected` means the panel asked for this directory explicitly, through the
   * route's `?workspace=` parameter, rather than the host picking one for it.
   */
  readonly source: 'last-scan' | 'workspace-registry' | 'sessions' | 'selected' | 'none';
  /**
   * Every directory the host could describe, in its own precedence order, so a
   * panel sitting in a workspace with more than one project can offer a switch.
   *
   * Optional: a host built before this field existed sends none, and an empty
   * or absent list must simply mean "one workspace, no switch".
   */
  readonly options?: readonly string[];
}
/**
 * The generation families the new-rule wizard renders through.
 *
 * Nine families cover all 22 conventions: the members of one family share a
 * frontmatter vocabulary and the same three state spellings, so one renderer
 * serves them all (docs/work/new-rule-wizard/spec.md:37-46). The scan table
 * records where a source lives, not which family it renders through, so
 * src/rule-spec.ts keeps a separate key-to-family map.
 */
type RuleWriteFamily = 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7' | 'S8' | 'S9';
/** One convention the wizard can generate for, as the panel lists it. */
interface RuleWriteSource {
  readonly key: string;
  readonly label: string;
  readonly family: RuleWriteFamily;
  /** Whether the convention has any home-directory location. */
  readonly userScoped: boolean;
  /** Whether the convention has any project location. */
  readonly projectScoped: boolean;
}
/**
 * One directory a generated rule file could go in.
 *
 * Only directories are targets. A single-file root — the one named file a
 * convention reads whole, like `AGENTS.md` — is deliberately out of scope: the
 * wizard creates several independent rules, each with its own state, and such a
 * root can only ever hold one shared rule
 * (docs/work/new-rule-wizard/spec.md, "为什么不支持单文件根").
 */
interface RuleWriteTarget {
  readonly sourceKey: string;
  readonly label: string;
  readonly family: RuleWriteFamily;
  readonly scope: RuleScope;
  /** Absolute directory the new rule file goes in. */
  readonly path: string;
  /**
   * The tail appended when the user gives no extension: `.md`, Cursor's
   * `.mdc` (src/scan.ts:62-71), or Copilot's `.instructions.md`
   * (src/scan.ts:213-233).
   */
  readonly extension: string;
  /** A filename suffix the convention additionally requires, if it has one. */
  readonly suffix?: string;
  /** Extensions the source accepts, read straight from `SOURCES`. */
  readonly extensions: readonly string[];
}
/**
 * One target as the panel receives it: the directory plus what may be said there.
 *
 * `states` is `availableStates()` (src/rule-spec.ts) for this exact directory,
 * computed on the host. The split exists because the generation module builds
 * `RuleWriteTarget` itself and knows nothing about the panel: the wizard's map
 * from a target to its choices is added on the way out, so the family table has
 * one home instead of one per half.
 */
interface RuleWriteTargetRow extends RuleWriteTarget {
  readonly states: RuleWriteStates;
}
/**
 * The state a rule is created in: always-on, on demand, or never.
 *
 * These are the three of the panel's four states a freshly written file can
 * carry; `manual` (readable only when the agent asks for it by name) is not
 * offered at creation. `off` is written as `enabled: false` in the file's own
 * frontmatter, the key this plugin's parser reads
 * (src/parse.ts:311), so the file says what it is on its own.
 */
type RuleDraftState = 'always' | 'requested' | 'off';
/** The states a target can express, in the order the panel offers them. */
type RuleWriteStates = readonly RuleDraftState[];
/** What the wizard form holds while a rule is being composed. */
interface RuleDraft {
  /** The rule title; also the default file name. */
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly state: RuleDraftState;
  /** The glob for the families whose state is carried by a pattern. */
  readonly glob?: string;
  /** The edited file name; when absent the draft's name is normalized. */
  readonly fileName?: string;
}
/** Why a proposed file name was refused. */
type RuleFileNameError = 'empty' | 'separator' | 'hidden-name' | 'parent-directory' | 'reserved-name' | 'too-long' | 'extension';
/** What the wizard asks the host to compose. */
interface RulePreviewRequest {
  readonly sourceKey: string;
  readonly scope: RuleScope;
  readonly draft: RuleDraft;
}
/** One file the wizard would write, at the byte level. */
interface RulePreviewFile {
  /** Absolute path of the file, directory and normalized name joined. */
  readonly path: string;
  /** The directory that would hold it; what "show in the file manager" opens. */
  readonly directory: string;
  /** The exact bytes `renderRuleFile` produced for this target. */
  readonly content: string;
}
/**
 * Why a preview was refused.
 *
 * The file-name codes come straight from `fileNameFor`; `no-target` means the
 * convention has no directory in this tier (most often: no project root was
 * found), and `render` carries whatever the family renderer refused, such as a
 * blank description on a state that cannot be expressed without one.
 */
type RulePreviewFailure = RuleFileNameError | 'no-target' | 'render';
/**
 * The host's answer to one `previewRule` action.
 *
 * A refusal is a normal answer rather than a transport error: the wizard shows
 * the reason beside the field that caused it, and nothing was written.
 */
type RulePreviewResult = {
  readonly ok: true;
  readonly fileName: string;
  readonly files: readonly RulePreviewFile[];
} | {
  readonly ok: false;
  readonly code: RulePreviewFailure;
  readonly message: string;
};
/** A file the host created, reported back so the user can find it on disk. */
interface RuleCreatedFile {
  readonly sourceKey: string;
  readonly scope: RuleScope;
  /** The absolute path that now exists. */
  readonly path: string;
  readonly fileName: string;
  /** The exact byte count written, so the panel can show the file's own size. */
  readonly bytes: number;
}
/**
 * Why a create batch wrote nothing.
 *
 * `code` is whatever `createRules` refused with - the file-name codes from
 * `fileNameFor`, `no-target`/`no-project-root` for a tier with nowhere to
 * land, `exists` when the target is already there, `not-writable` for an
 * ancestor the user cannot write, `duplicate`/`too-many` for the batch
 * itself, `render` for a family that refused the draft, `empty` for an empty
 * batch and `write-failed` when a write was attempted and undone. `path` is
 * the destination that caused it when one did, and null for batch-wide refusals.
 */
interface RuleCreateRefusal {
  readonly sourceKey: string;
  readonly scope: RuleScope;
  readonly path: string | null;
  readonly code: string;
  readonly message: string;
}
/** Cordis entry id; matches `cordis.patch.yml` and stays short by convention. */
declare const name = "rules-manager";
declare const inject: string[];
/**
 * The wizard's table: the conventions it may create for, and where they write.
 *
 * Built on the host because the browser half cannot reach the generation module
 * (src/rule-spec.ts pulls `node:os` and `node:path` in through the scan table,
 * and lib/client.js is a browser bundle). Each target row carries the states its
 * directory can express, so the family table keeps exactly one home.
 *
 * `projectRoot` is the directory `findProjectRoot` returned. A null root leaves
 * the project tier empty rather than resolving it against the process's own
 * directory, which is what the scan does as well (src/scan.ts:482-488).
 */
declare function wizardSection(projectRoot: string | null, env?: NodeJS.ProcessEnv): Pick<RulesPayload, 'writeSources' | 'writeTargets' | 'projectRoot'>;
/**
 * Compose one rule and return its exact bytes, or the reason it cannot be written.
 *
 * This is the whole of the wizard's host half, and it writes nothing: the
 * plugin's promise is that only `state.json` is ever written, and here there is
 * no write call to make. A refused file name, a convention with no directory in
 * this tier, and a family renderer refusing a blank value it cannot express are
 * all ordinary answers - the wizard shows each one beside the field that caused
 * it rather than writing something the convention would not read back.
 */
declare function previewRule(request: RulePreviewRequest, projectRoot: string | null, env?: NodeJS.ProcessEnv): RulePreviewResult;
declare function apply(ctx: Context, config: Config): void;
export { Config, apply, inject, name, previewRule, wizardSection };