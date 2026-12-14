# Captains

Open **Captains** above **Threads** in the T3 sidebar. Each heading expands independently. The compass opens the board for the local T3 host, even when a remote thread is selected.

**Profiles** are reusable workers. Select the pencil next to **AGK Controller** to choose a picture, edit its display name, or select installed accounting skills. Save the profile, then select its name to give it an assignment. Use **+** to create another profile and choose its specialty. The specialty is fixed after creation. Captains stores the cropped picture and preferences on the local Hermes board, shared across authorized sessions.

The Captains worker `captain-agk-controller` is separate from the existing Hermes profile `agk-controller`. Selecting a skill copies only its installed `SKILL.md` into the managed worker. Hermes preloads the selected instructions for new assignments. Skills do not connect accounts, install scripts or change the reviewer’s permissions. Removing a selection stops preloading it on subsequent jobs. The local instruction file remains available for jobs already queued.

Each assignment goes to one specialist, then independent review, then the Operations Captain. The last stage receives both earlier handoffs. A worker can ask for missing information. Answer on the card to resume it. Cancelling archives unfinished stages in reverse order. Completed work remains on the board.

Workers are configured for Kanban work on the information provided. No mailbox, ledger, supplier API, or Git host is connected by this extension. The maintenance specialist reviews pasted changes. It does not fetch updates or merge branches. Briefs and answers are saved in the local Hermes board. During execution the configured Hermes model provider receives those messages and the selected skill instructions. Keep secrets out of both.

## Install the bridge

From the fork checkout root, run the installer in Ubuntu as the user who owns the running Hermes gateway. It expects the standard Hermes installation in `~/.hermes/hermes-agent`, the Hermes launcher in `~/.local/bin`, an authenticated default model, systemd user services and Kanban dispatch enabled. This integration was exercised against the Hermes checkout at `6290aff`. Check the Python API again before upgrading Hermes.

```sh
cd apps/server/src/extensions/captains
sh install.sh
systemctl --user is-active hermes-gateway.service
~/.local/share/t3-captains/python -I -B test_bridge.py
```

The installer creates the private `t3-captains` board, the managed `captain-*` profiles, and a bridge in `~/.local/share/t3-captains`. It leaves existing profiles intact. Run it again after a bridge change or a Python runtime update. The tests use a disposable database. The T3 server invokes the bridge with fixed arguments in the local WSL distribution named Ubuntu on Windows or directly on Linux.

Hermes dispatches independently while Ubuntu and the gateway are running. A sleeping or powered-off host cannot process work. Queued assignments stay in SQLite. One assignment may use three separate model runs, plus retries or follow-ups.

## T3 integration

Use matching fork web and server builds. The Windows installer bundles the T3 server runtime. Hermes and the bridge are separate per-user prerequisites. Once installed, neither server launch path needs this checkout. The existing extension gates request carries the Captains capability. The provider session requires `orchestration:operate`, `terminal:operate`, and `filesystem:read` on this environment. The board is shared by sessions with those permissions. It is separate from T3 thread history.

The panel and HTTP command load on first expansion. You can draft a brief while Hermes responds. Reopening uses the in-memory snapshot and refreshes stale data in the background. Only active work needs a refresh timer. Collapsing Captains stops the timer. Switching threads does not call Hermes. Use Refresh to see changes from another session when idle.

Set `T3_FORK_CAPTAINS_ENABLED=off` on the server and restart it to hide the control and deny board requests. The master switch `T3_FORK_EXTENSIONS=off` also disables it. Neither switch cancels queued work. Cancel individual assignments first if needed. Leave the shared gateway running for other profiles.
