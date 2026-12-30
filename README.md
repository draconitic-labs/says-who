# Says Who

You tell a coding agent "nothing we pay for this week". It briefs a second agent with "hard rule: no paid tools". That one writes "The user never pays for tools" into `CLAUDE.md`, and from then on it's your rule.

Says Who keeps what you typed, word for word, and checks what agents write in your name against it. It works with Claude Code and Codex.

```
$ says-who trail "no paid tools"

First said by   the main agent, Nov 9, 2:03 PM
By you          never
Reached         3 agents
Written into    ~/shop/CLAUDE.md
```

## Try it

You need Node 18 or newer. Nothing else gets installed with it.

```
npm install -g --allow-git=root github:draconitic-labs/says-who#v0.1.1
says-who
```

npm 12 only installs from GitHub with `--allow-git=root`. Older versions ignore it.

`says-who` reads the logs both programs already keep, changes nothing, and lists the lines in your `CLAUDE.md`, `AGENTS.md`, rules and memory notes that speak for you without your words:

```
~/shop/CLAUDE.md
    7  No paid tools.  (under “The user's rules”)
    8  Never sign up for a service without asking.  (under “The user's rules”)

2 lines speak for you without your words, in 1 file. Your record goes back to Nov 9, 2026.
```

To look up one thing:

| | |
|---|---|
| `says-who trail "some phrase"` | who said it first, and every agent and file it reached |
| `says-who said WORD...` | what you typed that has these words |
| `says-who check FILE...` | the same check, for any file |

## Switch it on

```
says-who on
```

This adds hooks to `~/.claude/settings.json`, and to `~/.codex/hooks.json` if you use Codex, which asks you to approve them. Your old file stays beside the new one, ending in `.before-says-who`. `says-who on --project` covers only the folder you're in, for Claude Code. `says-who off` takes the hooks out; do that before you uninstall.

Sessions you have open in Claude Code pick it up by themselves. From then on:

- **Rules and memory.** An agent can't write "the user wants…" into a rule, memory or brief file unless it quotes what you typed. It gets your nearest words back, so it can quote those or call the rule its own.
- **Briefs.** When an agent briefs another one in your name without your words, the brief arrives with a note naming those lines. The rest of it is untouched.
- **What still holds.** Every new session and helper starts with the words you or an agent kept, and where and until when they hold.

Only what you typed counts. Messages from other agents, scheduled prompts and scripts don't, and pasted text is kept apart.

## Keep something for longer

What you say about one task ends with that task. An agent can carry it further, but only in your words and only as far as they go:

```
$ says-who keep "leave it alone" --about "the checkout page" --until open
They didn't leave it open. They said “until the sale is over”.

$ says-who keep "leave it alone" --about "the checkout page" --until "the sale is over"
Kept: “the checkout page looks great, leave it alone until the sale is over”
```

The date and the whole sentence come from the record. `--until` takes `session`, a date, your own words for what ends it, or `open` if you put no end on it. `--everywhere` needs you to have said so.

`says-who kept` lists what holds in this project, and `says-who over ID` ends one.

## Where it keeps things

In `~/.says-who`, readable only by you. Nothing leaves your computer. It holds everything you type to your agents, so treat it like your shell history.

Claude Code deletes its logs after 30 days unless you change that. The record keeps your side of them.

## What gets past it

- Limits that don't claim to be yours. "Never use paid tools" on its own is just an instruction.
- Names. It looks for "the user" and "the owner", not "Sam".
- Files written by a script, rather than by the agent's own tools or a plain `cat >` or `echo >>`.
- Briefs in Codex, which encrypts the messages between its agents. Files are checked there as usual.
- Wording in languages other than English.

A quote with a small typing mistake put right still counts as yours.

MIT licensed. `npm test` runs the tests.
