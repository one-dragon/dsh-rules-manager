import { describe, expect, it } from 'vitest'
import { attachedNow } from '../src/rule-layout.ts'
import { applyOverride, demandedPaths, overrideFor, withOverride, withoutDemanded, type RuleOverride } from '../src/rule-state.ts'
import { defaultState, overrideKey, type ManagerState } from '../src/state.ts'
import type { Rule } from '../src/types.ts'

/**
 * The override layer on its own: no host, no panel.
 *
 * Every case below builds a real `Rule` and a real `ManagerState` and asserts
 * what the four-state control will actually do, so the host and the panel read
 * one verdict instead of each keeping its own copy of these rules.
 */

function rule(over: Partial<Rule> = {}): Rule {
  return {
    path: '/p/a.mdc',
    name: 'a',
    type: 'always',
    enabled: true,
    description: 'd',
    body: 'B',
    family: 'codebuddy',
    sourceKey: 'codebuddy',
    scope: 'project',
    patterns: [],
    descriptionTokens: 1,
    bodyTokens: 1,
    diagnostics: [],
    ...over,
  }
}

describe('overrideFor', () => {
  it('reads the scoped map when the tier has one, never the bare key', () => {
    const s: ManagerState = {
      ...defaultState(),
      overrides: { codebuddy: { '/p/a.mdc': 'off' }, 'project:codebuddy': { '/p/b.mdc': 'always' } },
    }
    expect(overrideFor(s, 'codebuddy', '/p/b.mdc', 'project')).toBe('always')
    // The scoped map decides on its own: a path only the bare key knows is not
    // inherited, which is what keeps one tier's switches out of the other.
    expect(overrideFor(s, 'codebuddy', '/p/a.mdc', 'project')).toBeNull()
    // The other tier has no map of its own and still follows the bare key.
    expect(overrideFor(s, 'codebuddy', '/p/a.mdc', 'user')).toBe('off')
  })

  it('treats an empty scoped map as a decision, not as a fallback', () => {
    // This is the shape clearing an override leaves behind, and the difference
    // between "restore the file's own state" and "turn the rule off again".
    const s: ManagerState = {
      ...defaultState(),
      overrides: { codebuddy: { '/p/a.mdc': 'off' }, 'project:codebuddy': {} },
    }
    expect(overrideFor(s, 'codebuddy', '/p/a.mdc', 'project')).toBeNull()
  })

  it('reads the bare key when no scope is named, and null otherwise', () => {
    const s: ManagerState = { ...defaultState(), overrides: { codebuddy: { '/p/a.mdc': 'requested' } } }
    expect(overrideFor(s, 'codebuddy', '/p/a.mdc')).toBe('requested')
    expect(overrideFor(s, 'codebuddy', '/p/z.mdc')).toBeNull()
    expect(overrideFor(s, 'cursor', '/p/a.mdc')).toBeNull()
  })
})

describe('applyOverride — four states against three file states', () => {
  const files: Array<{ label: string; file: Partial<Rule> }> = [
    { label: 'always in the file', file: { type: 'always' } },
    { label: 'requested in the file', file: { type: 'requested' } },
    { label: 'disabled in its own frontmatter', file: { type: 'always', enabled: false } },
  ]
  const pins: Array<RuleOverride | null> = [null, 'always', 'requested', 'off']

  for (const { label, file } of files) {
    for (const pin of pins) {
      it(label + ' x pin ' + String(pin), () => {
        const base = rule({ path: '/p/' + label.replace(/\s+/g, '-') + '.mdc', ...file })
        const state = pin === null
          ? defaultState()
          : withOverride(defaultState(), 'codebuddy', base.path, pin)
        const applied = applyOverride(base, state)
        if (pin === null) {
          // No pin: the very same rule, so a frontmatter-disabled file is still
          // left for the renderer to skip.
          expect(applied).toBe(base)
        } else if (pin === 'off') {
          expect(applied).toBeNull()
        } else {
          expect(applied?.type).toBe(pin)
          // The pin beats the frontmatter: that is the whole point of being able
          // to switch a file-disabled rule back on from the panel.
          expect(applied?.enabled).toBe(true)
        }
      })
    }
  }

  it("reads the pin for the rule's own tier", () => {
    const base = rule({ scope: 'project' })
    const bare: ManagerState = { ...defaultState(), overrides: { codebuddy: { [base.path]: 'off' } } }
    expect(applyOverride(base, bare)).toBeNull()
    const tiered: ManagerState = {
      ...defaultState(),
      overrides: { 'project:codebuddy': { [base.path]: 'always' } },
    }
    expect(applyOverride(base, tiered)?.type).toBe('always')
  })
})

describe('attachment under an override', () => {
  const touched = new Set(['/p/a.mdc'])
  const resident = (base: Rule, state: ManagerState, attached: ReadonlySet<string>): boolean => {
    const applied = applyOverride(base, state)
    if (applied === null) return false
    return attachedNow(applied.type, withoutDemanded(attached, demandedPaths([base], state)), base.path)
  }

  it('lets a plain on-demand rule become resident when a matching file is touched', () => {
    expect(resident(rule({ type: 'requested' }), defaultState(), touched)).toBe(true)
  })

  it('does not let attachment promote a rule the user pinned to on-demand', () => {
    const s = withOverride(defaultState(), 'codebuddy', '/p/a.mdc', 'requested')
    expect(resident(rule({ type: 'always' }), s, touched)).toBe(false)
  })

  it('turns an on-demand file rule permanent, outside the attachment path', () => {
    const s = withOverride(defaultState(), 'codebuddy', '/p/a.mdc', 'always')
    const applied = applyOverride(rule({ type: 'requested' }), s)
    const type = applied?.type
    expect(type).toBe('always')
    // `attachedNow` only ever says "this on-demand rule became resident"; a rule
    // pinned to always is resident by construction and never enters that path,
    // with or without a touched file.
    expect(attachedNow(type ?? 'off', touched, '/p/a.mdc')).toBe(false)
  })

  it('off beats attachment outright', () => {
    const s = withOverride(defaultState(), 'codebuddy', '/p/a.mdc', 'off')
    expect(resident(rule({ type: 'requested' }), s, touched)).toBe(false)
  })
})

describe('demandedPaths', () => {
  it('collects only the explicit on-demand pins', () => {
    const rules = [rule({ path: '/p/a.mdc' }), rule({ path: '/p/b.mdc' }), rule({ path: '/p/c.mdc' })]
    const s: ManagerState = {
      ...defaultState(),
      overrides: { codebuddy: { '/p/b.mdc': 'requested', '/p/c.mdc': 'always' } },
    }
    expect([...demandedPaths(rules, s)]).toEqual(['/p/b.mdc'])
  })

  it('counts a pin on a switched-off source too', () => {
    // The source switch and the pin are separate decisions; resolving the pins
    // before the source filter keeps them from interfering.
    const base = rule({ path: '/p/a.mdc' })
    const s: ManagerState = {
      ...defaultState(),
      sources: { codebuddy: false },
      overrides: { codebuddy: { '/p/a.mdc': 'requested' } },
    }
    expect([...demandedPaths([base], s)]).toEqual(['/p/a.mdc'])
  })
})

describe('withoutDemanded', () => {
  it('returns the same set when nothing was pinned', () => {
    const set = new Set(['/p/a.mdc'])
    expect(withoutDemanded(set, new Set())).toBe(set)
  })

  it('returns a copy without the pinned paths, leaving the input alone', () => {
    const set = new Set(['/p/a.mdc', '/p/b.mdc'])
    const filtered = withoutDemanded(set, new Set(['/p/b.mdc']))
    expect([...filtered]).toEqual(['/p/a.mdc'])
    expect(filtered).not.toBe(set)
    expect([...set]).toEqual(['/p/a.mdc', '/p/b.mdc'])
  })
})

describe('withOverride', () => {
  it('pins a value under the scoped key without touching the state it was given', () => {
    const before = defaultState()
    const after = withOverride(before, 'codebuddy', '/p/a.mdc', 'always', 'project')
    expect(after.overrides['project:codebuddy']).toEqual({ '/p/a.mdc': 'always' })
    expect(before.overrides).toEqual({})
    expect(after.sources).toBe(before.sources)
  })

  it('pins a value under the bare key when no scope is named', () => {
    const after = withOverride(defaultState(), 'codebuddy', '/p/a.mdc', 'requested')
    expect(after.overrides['codebuddy']).toEqual({ '/p/a.mdc': 'requested' })
  })

  it('clears one path, keeping the tier and never reviving the bare key', () => {
    const s: ManagerState = {
      ...defaultState(),
      overrides: {
        codebuddy: { '/p/a.mdc': 'off' },
        'project:codebuddy': { '/p/a.mdc': 'always', '/p/b.mdc': 'off' },
      },
    }
    const cleared = withOverride(s, 'codebuddy', '/p/a.mdc', null, 'project')
    expect(cleared.overrides['project:codebuddy']).toEqual({ '/p/b.mdc': 'off' })
    expect(overrideFor(cleared, 'codebuddy', '/p/a.mdc', 'project')).toBeNull()
    // The bare entry is untouched; the tier's own map is what decides.
    expect(cleared.overrides['codebuddy']).toEqual({ '/p/a.mdc': 'off' })
  })

  it('leaves an empty tier behind when clearing a path that was never pinned', () => {
    // The empty map is deliberate: it records that this tier has no overrides of
    // its own rather than letting the bare key answer for it.
    const cleared = withOverride(defaultState(), 'codebuddy', '/p/a.mdc', null, 'user')
    expect(cleared.overrides['user:codebuddy']).toEqual({})
    expect(overrideFor(cleared, 'codebuddy', '/p/a.mdc', 'user')).toBeNull()
  })

  it('replaces an existing pin instead of accumulating one per state', () => {
    const s = withOverride(defaultState(), 'codebuddy', '/p/a.mdc', 'off')
    const again = withOverride(s, 'codebuddy', '/p/a.mdc', 'always')
    expect(again.overrides['codebuddy']).toEqual({ '/p/a.mdc': 'always' })
    expect(s.overrides['codebuddy']).toEqual({ '/p/a.mdc': 'off' })
  })
})

describe('override resolution with scoped and unknown-prefix keys', () => {
  it('lets the scoped tier win over the bare key for the same path', () => {
    const s: ManagerState = {
      ...defaultState(),
      overrides: {
        codebuddy: { '/p/a.mdc': 'off' },
        'project:codebuddy': { '/p/a.mdc': 'always' },
      },
    }
    expect(overrideFor(s, 'codebuddy', '/p/a.mdc', 'project')).toBe('always')
    // The other tier owns no map, so the legacy bare entry still answers.
    expect(overrideFor(s, 'codebuddy', '/p/a.mdc', 'user')).toBe('off')
  })

  it('never reads an unknown scope prefix, even when it names the path', () => {
    // A hand-edited state.json can carry any prefix; resolution only builds
    // `user:` / `project:` addresses, so an unrecognized tier cannot shadow the
    // bare key it sits beside.
    const s: ManagerState = {
      ...defaultState(),
      overrides: {
        codebuddy: { '/p/a.mdc': 'requested' },
        'weird:codebuddy': { '/p/a.mdc': 'off' },
      },
    }
    expect(overrideFor(s, 'codebuddy', '/p/a.mdc', 'project')).toBe('requested')
    expect(overrideFor(s, 'codebuddy', '/p/a.mdc', 'user')).toBe('requested')
  })
})

describe('applyOverride with a mismatched override tier', () => {
  it('leaves a project rule alone when the only pin lives in the user tier', () => {
    const base = rule({ scope: 'project', path: '/p/a.mdc' })
    const s: ManagerState = {
      ...defaultState(),
      overrides: { 'user:codebuddy': { '/p/a.mdc': 'off' } },
    }
    // `project:codebuddy` does not exist, so the reader falls back to the bare
    // key, which is also absent: the file's own declaration stands.
    expect(overrideFor(s, 'codebuddy', '/p/a.mdc', 'project')).toBeNull()
    expect(applyOverride(base, s)).toBe(base)
  })

  it('applies the legacy bare pin to a project rule when the tier has no map of its own', () => {
    const base = rule({ scope: 'project', path: '/p/a.mdc' })
    const s: ManagerState = {
      ...defaultState(),
      overrides: { codebuddy: { '/p/a.mdc': 'off' } },
    }
    expect(overrideFor(s, 'codebuddy', '/p/a.mdc', 'project')).toBe('off')
    expect(applyOverride(base, s)).toBeNull()
  })

  it('applies a pin in the tier that matches the rule scope', () => {
    const base = rule({ scope: 'user', path: '/p/a.mdc' })
    const s: ManagerState = {
      ...defaultState(),
      overrides: { 'user:codebuddy': { '/p/a.mdc': 'always' } },
    }
    const applied = applyOverride(base, s)
    expect(applied?.type).toBe('always')
    expect(applied?.enabled).toBe(true)
  })
})

describe('overrideKey — one file, several spellings', () => {
  it('folds separator runs and dot segments, and is stable when applied twice', () => {
    // Windows and macOS hand the same file out under more than one spelling, and
    // a hand-edited state file may hold whichever one its author saw.
    for (const path of ['/p//a.mdc', '/p/./a.mdc', '/p/x/../a.mdc']) {
      expect(overrideKey(path)).toBe('/p/a.mdc')
      expect(overrideKey(overrideKey(path))).toBe('/p/a.mdc')
    }
    expect(overrideKey('/p/a.mdc')).toBe('/p/a.mdc')
  })

  it('leaves an empty key empty instead of turning it into a dot segment', () => {
    // normalize('') is '.', and inventing a path out of nothing is worse than
    // keeping the unusable key the file already had.
    expect(overrideKey('')).toBe('')
  })

  it('folds case exactly where the filesystem does not distinguish it', () => {
    const same = overrideKey('C:/Rules/A.MDC') === overrideKey('c:/rules/a.mdc')
    // Windows treats those as one file; POSIX does not, and folding there would
    // merge two files that really are two.
    expect(same).toBe(process.platform === 'win32')
  })

  it('finds a pin through a different spelling of the same path', () => {
    const s: ManagerState = { ...defaultState(), overrides: { codebuddy: { '/p/a.mdc': 'off' } } }
    expect(overrideFor(s, 'codebuddy', '/p//a.mdc')).toBe('off')
    expect(overrideFor(s, 'codebuddy', '/p/x/../a.mdc')).toBe('off')
  })

  it('still reads a pin a file spelled the way an older build wrote it', () => {
    // Nothing normalized this on the way in, so the raw spelling is the only key
    // there is — the exact-spelling lookup in pinnedIn is what finds it.
    const legacy: ManagerState = { ...defaultState(), overrides: { codebuddy: { '/P/A.mdc': 'always' } } }
    expect(overrideFor(legacy, 'codebuddy', '/P/A.mdc')).toBe('always')
  })

  it('stores a pin under the normalized key and drops the spelling it replaced', () => {
    const before: ManagerState = { ...defaultState(), overrides: { codebuddy: { '/p//a.mdc': 'off' } } }
    const after = withOverride(before, 'codebuddy', '/p/a.mdc', 'always')
    expect(after.overrides['codebuddy']).toEqual({ '/p/a.mdc': 'always' })
    // The state it was given is untouched: several consumers read one state.
    expect(before.overrides['codebuddy']).toEqual({ '/p//a.mdc': 'off' })
  })

  it('clears both spellings, so a cleared pin cannot come back', () => {
    const s: ManagerState = {
      ...defaultState(),
      overrides: { codebuddy: { '/p/a.mdc': 'always', '/p//a.mdc': 'off' } },
    }
    const cleared = withOverride(s, 'codebuddy', '/p/a.mdc', null)
    expect(overrideFor(cleared, 'codebuddy', '/p/a.mdc')).toBeNull()
    expect(overrideFor(cleared, 'codebuddy', '/p//a.mdc')).toBeNull()
  })
})

