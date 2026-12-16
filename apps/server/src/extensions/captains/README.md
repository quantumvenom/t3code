# Captains

Expand **Captains** above **Threads** in the T3 sidebar. The headings collapse independently. Choose a Captain to open its conversation on the local T3 host, even when the last thread was remote. Choose any normal thread to return. **+** creates a Captain.

Send a message in a Captain’s main chat to talk directly using T3 Code’s thread chat and model selector (defaulting to the Captain’s configured default model and pulling from the models enabled in T3 settings) without starting Kanban assignments. Click **New chat** to start a fresh conversation thread. Open **Crew** to launch an explicit three-stage Hermes Kanban assignment (specialist → independent review → Operations Captain), inspect handoffs, answer blocked questions, or cancel active work. Cancellation archives unfinished stages in reverse order. **Deck** (`Alt+D`) renders a strictly sandboxed right-side sidebar for declarative `table` and `kanban` widgets (with `https://` links only) stored in `~/.hermes/captains/<profileId>/deck.json` or extracted from fenced ` ```deck ``` ` handoff blocks. A Captain can request `collapsed` (inline link + `Alt+D` reminder), `standard` (`320px`), or `extended` (`416px`, +30% wider) width. **Older messages** pages through the Crew board eight assignments at a time. **Latest messages** returns to the most recent page.

## Settings

- **General** saves a display name, description, short alias, cropped image, in-app notifications, specialty, and an optional 1:1 **Hermes bot** link (choose an existing local profile from `~/.hermes/profiles/*` or create a new Hermes profile atomically on save). Removing any Captain requires confirmation and no unfinished assignments. Its historical records and files stay on disk.
- **Model & subagents** configures each Captain’s per-Captain default model and reasoning effort (defaulting to `gpt-6.3-astra` at `low` effort, applied to new specialist assignments via Hermes per-task model overrides) and its authorized subagents (other Captains, local non-`captain-*` Hermes profiles, and configured provider models, snapshotted into each new assignment’s context).
- **Instructions** edits the actual files in `~/.hermes/captains/<profileId>/`. In chat, send `/agents Check the evidence.` to append to `AGENTS.md` or `/crew Flag missing receipts.` to append to `CREW.md`. Both paths check the file version before replacing it. Each file is limited to 8,000 characters. Each new handoff receives a snapshot of both files. Worker output cannot silently rewrite them.
- **Automations** supports manual runs and daily or weekly schedules using Ubuntu time. Save a template or write a brief, enable it and choose **Run now**. A standing chat carries context from that automation’s last three completed exchanges. A new assignment omits that extra context. Normal chat uses the last three completed exchanges from the Captain’s regular conversation. Hermes can also supply recent one-line summaries by worker role, including shared review and operations workers. Treat the board as one trust boundary.
- **Environment** shows the local scratch workspace root, gateway, permissions and installed skills. Workers use Kanban for advice on the supplied information. This integration does not connect accounts or fetch new invoices, quotes or release notes. Supply the source material in the brief. Messages, prior context, instructions and skills can reach the configured model provider. Keep secrets out of them.

The Captains worker `captain-agk-controller` is separate from the existing Hermes profile `agk-controller`. Selecting a skill copies only its installed `SKILL.md` into the managed worker. Hermes preloads the selected instructions for new assignments. Skills do not connect accounts, install scripts or change the reviewer’s permissions. Removing a selection stops preloading it on subsequent jobs. The local instruction file remains available for jobs already queued.

## Install the bridge

From the fork checkout root, run the installer in Ubuntu as the user who owns the running Hermes gateway. It expects the standard Hermes installation in `~/.hermes/hermes-agent`, the Hermes launcher in `~/.local/bin`, an authenticated default model, systemd user services and Kanban dispatch enabled. This integration was exercised against the Hermes checkout at `6290aff`. Check the Python API again before upgrading Hermes.

```sh
cd apps/server/src/extensions/captains
# On upgrades, exercise the disposable board before replacing the bridge.
if test -x ~/.local/share/t3-captains/python; then
  ~/.local/share/t3-captains/python -I -B test_bridge.py || exit 1
fi
sh install.sh
systemctl --user is-active hermes-gateway.service
```

The installer creates the private `t3-captains` board, the managed `captain-*` profiles, and a bridge in `~/.local/share/t3-captains`. It leaves existing profiles intact. Run it again after a bridge change or a Python runtime update. The tests use a disposable database. The T3 server invokes the bridge with fixed arguments in the local WSL distribution named Ubuntu on Windows or directly on Linux.

Hermes dispatches independently while Ubuntu and the gateway are running. A sleeping or powered-off host cannot process work. Queued assignments stay in SQLite. One assignment may use three separate model runs, plus retries or follow-ups.

## T3 integration

Use matching fork web and server builds. The Windows installer bundles the T3 server runtime. Hermes and the bridge are separate per-user prerequisites. Once installed, neither server launch path needs this checkout. The existing extension gates request carries the Captains capability. The provider session requires `orchestration:operate`, `terminal:operate`, and `filesystem:read` on this environment. The board is shared by sessions with those permissions. It is separate from T3 thread history.

Opening Captains loads the sidebar on demand. Active work in a visible conversation refreshes every ten seconds. Polling pauses in Captain settings, during writes, while a message or blocked reply has a draft, and when the mobile sidebar covers the conversation. Drafts survive Captain switches in the current window until sent or cleared. The expanded sidebar can refresh active work on the landing page. Switching to a normal thread, hiding the document or reaching an idle state stops polling. Use **Refresh** for external changes when idle.

## Scheduling and disconnect

The installer registers `t3-captains.service` and `t3-captains.timer` in Ubuntu user systemd. Saving the first enabled schedule starts the timer. The runner checks due rules once per minute and deduplicates by Captain, automation and local date. A failed profile or rule does not prevent later rules from running. The user journal records failure counts without briefs. Disabling or removing the last schedule saves the change before stopping the timer. If shutdown cannot be confirmed, T3 warns you and retries cleanup on the next automation save, deletion or manual run. Missed minutes while the host or gateway is offline are skipped. No public webhook is exposed.

Set `T3_FORK_CAPTAINS_ENABLED=off` or `T3_FORK_EXTENSIONS=off` and restart the T3 server to hide Captains and reject requests. The independent WSL runner honors those flags in its own systemd environment. To also stop scheduled dispatch, disable the rules or run `systemctl --user disable --now t3-captains.timer` in Ubuntu. Already queued work stays in Hermes. Cancel individual assignments first if needed. Leave the shared gateway running for other profiles.
