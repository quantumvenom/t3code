"""Hermes integration checks against a disposable SQLite board, without any workers."""
from pathlib import Path
from datetime import datetime, timedelta
import base64
import io
import json
import sys
import tempfile
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bridge

kb = bridge.hermes()
from hermes_cli import kanban_db_connect as database


class BridgeTest(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        db = root / "kanban.db"
        (root / ".t3-captains").touch()
        self.enterContext(patch.object(bridge, "DIRECTORY", root))
        self.enterContext(patch.object(bridge, "ROOT", root))
        self.enterContext(patch.object(bridge, "DB", db))
        self.enterContext(patch.object(bridge, "hermes", return_value=kb))
        connect = database.connect_closing
        self.conn = self.enterContext(connect(db_path=db))
        self.enterContext(patch.object(database, "connect_closing", lambda **_: connect(db_path=db)))
        self.enterContext(patch.object(bridge.subprocess, "run")).return_value.returncode = 0
        self.key = str(uuid.uuid4())
        self.start = dict(action="start", id=self.key, role="accounting", brief="Check the receipt.")

    def test_retry_and_handoffs(self):
        bridge.handle(self.start)
        self.assertEqual(len(bridge.handle(self.start)["jobs"]), 1)
        with self.assertRaises(ValueError):
            bridge.handle(dict(self.start, brief="Changed"))
        rows = bridge.stages(self.conn, self.key)
        self.assertEqual(len(rows), 3)
        for row in rows:
            kb.recompute_ready(self.conn)
            ready = [r["id"] for r in bridge.stages(self.conn, self.key) if r["status"] == "ready"]
            self.assertEqual(ready, [row["id"]])
            self.assertTrue(kb.complete_task(self.conn, row["id"], summary="Checked."))
        result = bridge.handle(dict(action="list", id=self.key))
        self.assertEqual(result["jobs"][0]["status"], "done")
        self.assertEqual([s["role"] for s in result["detail"]["steps"]],
                         ["accounting", "review", "operations"])

    def test_saved_skills_belong_only_to_the_selected_worker(self):
        name = "agk-qbo-controller"
        source = bridge.ROOT / bridge.ACCOUNTING / name / "SKILL.md"
        source.parent.mkdir(parents=True)
        source.write_text("---\nname: agk-qbo-controller\n---\nExample instructions.")
        profile = bridge.profiles()["agk-controller"]
        folder = bridge.profile(profile["id"])
        folder.mkdir(parents=True)
        (folder / ".t3-captains").touch()
        edit = dict(profile, skills=[name], name="Controller")
        result = bridge.handle(dict(action="saveProfile", profile=edit))
        self.assertEqual(result["profiles"][0], dict(edit, revision=1))
        self.assertEqual((folder / "skills" / name / "SKILL.md").read_text(), source.read_text())
        with self.assertRaises(ValueError):
            bridge.save_profile(edit)
        start = dict(self.start, profileId=profile["id"], revision=1)
        result = bridge.handle(start)
        self.assertEqual(result["jobs"][0]["profileId"], profile["id"])
        self.assertEqual(result["detail"]["steps"][0]["role"], "accounting")
        rows = bridge.stages(self.conn, self.key)
        self.assertEqual(rows[0]["assignee"], "captain-agk-controller")
        self.assertEqual([kb.get_task(self.conn, r["id"]).skills or [] for r in rows], [[name], [], []])
        bridge.save_profile(dict(edit, skills=[], revision=1))
        self.assertEqual(kb.get_task(self.conn, rows[0]["id"]).skills, [name])
        with self.assertRaises(ValueError):
            bridge.handle(dict(start, id=str(uuid.uuid4())))
        with self.assertRaises(ValueError):
            bridge.handle(self.start)

    def test_invalid_profile_cannot_touch_another_worker(self):
        profile = bridge.profiles()["agk-controller"]
        bad_webp = "data:image/webp;base64," + base64.b64encode(b"NOT_A_WEBP_IMAGE").decode("ascii")
        for change in [dict(id="../controller", revision=-1), dict(role="operations"), dict(alias="../../owner"),
                       dict(skills=["../agk-controller"]), dict(avatar="https://example.com"), dict(avatar=bad_webp)]:
            with self.assertRaises(ValueError):
                bridge.save_profile(dict(profile, **change))
        self.assertFalse((bridge.DIRECTORY / "profiles.json").exists())
        good_webp = "data:image/webp;base64," + base64.b64encode(b"RIFF\x10\x00\x00\x00WEBPVP8 ").decode("ascii")
        bridge.save_profile(dict(profile, avatar=good_webp))
        self.assertEqual(bridge.profiles()["agk-controller"]["avatar"], good_webp)

    def test_reply_and_cancel(self):
        bridge.handle(self.start)
        first = bridge.stages(self.conn, self.key)[0]["id"]
        self.assertTrue(kb.block_task(self.conn, first, kind="needs_input", reason="Which company?"))
        question = bridge.handle(dict(action="list", id=self.key))
        self.assertEqual(question["detail"]["steps"][0]["message"], "Which company?")
        reply = dict(action="reply", id=self.key, brief="Example Inc.")
        self.assertEqual(bridge.handle(reply)["jobs"][0]["status"], "ready")
        with self.assertRaises(ValueError):
            bridge.handle(reply)
        bridge.handle(dict(action="cancel", id=self.key))
        kb.recompute_ready(self.conn)
        self.assertEqual([r["status"] for r in bridge.stages(self.conn, self.key)], ["archived"] * 3)

    def test_instruction_files_and_context_are_scoped_and_versioned(self):
        owner = "accounting"
        read = dict(action="list", profileId=owner)
        files = bridge.handle(read)["conversation"]["instructions"]
        for name, document in files.items():
            text = "# " + name + "\n" + "Keep evidence. " * 250 + "End of " + name
            write = dict(action="saveInstruction", profileId=owner, file=name,
                         text=text, version=document["version"])
            bridge.handle(write)
            self.assertEqual((bridge.ROOT / "captains" / owner / name).read_text(), text)
            self.assertEqual(bridge.handle(read)["conversation"]["instructions"][name]["text"], text)
            for invalid in (write, dict(write, file="../SOUL.md"), dict(write, file="automations.json"),
                            dict(write, text="x"*8001, version=bridge.instruction(owner,name)["version"])):
                with self.assertRaises(ValueError):
                    bridge.handle(invalid)
        self.assertEqual(bridge.instruction("procurement", "AGENTS.md")["text"], "")
        bridge.handle(self.start)
        for row in bridge.stages(self.conn, self.key):
            context = kb.build_worker_context(self.conn, row["id"])
            for name in files:
                self.assertIn("End of " + name, context)
        self.assertEqual(bridge.handle(read)["conversation"]["entries"][0]["brief"], self.start["brief"])

    def test_external_instruction_links_are_rejected(self):
        root = bridge.ROOT / "captains" / "accounting"
        root.mkdir(parents=True)
        protected = bridge.ROOT / "unrelated.md"
        protected.write_text("Unrelated")
        (root / "CREW.md").symlink_to(protected)
        with self.assertRaises(ValueError):
            bridge.instruction("accounting", "CREW.md")
        self.assertEqual(protected.read_text(), "Unrelated")

    def test_legacy_profile_role_edit_keeps_history_and_protects_original_worker(self):
        key = "agk-controller"
        legacy = dict(id=key, role="accounting", avatar=None, skills=[], revision=3, name="Original")
        path = bridge.DIRECTORY / "profiles.json"
        path.write_text(json.dumps({key: legacy}))
        old = bridge.profiles()[key]
        self.assertEqual(old, {**legacy, **bridge.PREFERENCES})
        bridge.handle(dict(self.start, profileId=key, revision=3))
        folder = bridge.profile(key + "-as-maintenance")
        folder.mkdir(parents=True)
        (folder / ".t3-captains").touch()
        bridge.save_profile(dict(old, role="maintenance", description="D", alias="jay", notifications=False))
        result = bridge.handle(dict(self.start, id=str(uuid.uuid4()), role="maintenance",
                                    profileId=key, revision=4))
        self.assertEqual([x["steps"][0]["role"] for x in result["conversation"]["entries"]],
                         ["accounting", "maintenance"])
        self.assertFalse(bridge.profile(key).exists())
        self.assertFalse(result["profiles"][0]["notifications"])
        # Cannot remove while assignments are unfinished; succeeds once cancelled and stays removed.
        with self.assertRaises(ValueError):
            bridge.handle(dict(action="removeProfile", profileId=key, revision=4))
        for row in bridge.handle(dict(action="list", profileId=key))["conversation"]["entries"]:
            bridge.handle(dict(action="cancel", id=row["id"], profileId=key))
        after_remove = bridge.handle(dict(action="removeProfile", profileId=key, revision=4))
        self.assertNotIn(key, [p["id"] for p in after_remove["profiles"]])
        self.assertNotIn(key, bridge.profiles())

    def test_remove_custom_profile_rejects_open_work_and_keeps_archives(self):
        key = "p-abc123abc123"
        folder = bridge.profile(key)
        folder.mkdir(parents=True)
        (folder / ".t3-captains").touch()
        custom = dict(bridge.profiles()["accounting"], id=key, name="Custom")
        (bridge.DIRECTORY / "profiles.json").write_text(json.dumps({key: custom}))
        bridge.handle(dict(self.start, profileId=key))
        remove = dict(action="removeProfile", profileId=key, revision=0)
        with self.assertRaises(ValueError):
            bridge.handle(remove)
        bridge.handle(dict(action="cancel", id=self.key))
        self.assertEqual(bridge.handle(remove)["jobs"], [])
        self.assertNotIn(key, bridge.profiles())
        self.assertEqual(len(bridge.stages(self.conn, self.key)), 3)
        with self.assertRaises(ValueError):
            bridge.save_profile(dict(custom, revision=-1))

    def test_schedule_deduplication_manual_runs_and_isolated_context(self):
        owner = "accounting"
        now = datetime(2026, 12, 14, 9, 5)
        rule = dict(id=str(uuid.uuid4()), revision=-1, name="Check PO", instructions="Check PO",
                    trigger="weekly", weekday=0, time="09:05", target="standing", enabled=True)
        write = dict(action="saveAutomation", profileId=owner, automation=rule)
        for change in (dict(time="24:00"), dict(weekday=True), dict(instructions=" "),
                       dict(target="shell"), dict(enabled=1), dict(extra="x"), dict(trigger="webhook")):
            with self.assertRaises(ValueError):
                bridge.handle(dict(write, automation=dict(rule, **change)))
        bridge.handle(write)
        bridge.subprocess.run.assert_called_with(
            ["systemctl", "--user", "enable", "--now", "t3-captains.timer"],
            timeout=8, check=True, stdout=bridge.subprocess.DEVNULL)
        with self.assertRaises(ValueError):
            bridge.handle(write)
        for wrong in (now - timedelta(minutes=1), now - timedelta(days=1)):
            bridge.tick(kb, self.conn, wrong)
        self.assertEqual(bridge.handle(dict(action="list"))["jobs"], [])
        for _ in range(2):
            bridge.tick(kb, self.conn, now)
        result = bridge.handle(dict(action="list", profileId=owner))
        self.assertEqual(len(result["jobs"]), 1)
        for row in bridge.stages(self.conn, result["jobs"][0]["id"]):
            kb.recompute_ready(self.conn)
            kb.complete_task(self.conn, row["id"], summary="Prior handoff" if row["assignee"] == "captain-operations" else "Checked.")
        run = dict(action="runAutomation", profileId=owner, automationId=rule["id"], revision=0, id=self.key)
        bridge.handle(run)
        first = bridge.stages(self.conn, self.key)[0]["id"]
        self.assertIn("Prior handoff", kb.build_worker_context(self.conn, first))
        self.assertEqual(bridge.history(self.conn, owner, "chat"), "")
        manual = dict(rule, revision=0, trigger="manual", target="assignment")
        bridge.handle(dict(write, automation=manual))
        bridge.subprocess.run.assert_called_with(
            ["systemctl", "--user", "disable", "--now", "t3-captains.timer"],
            timeout=8, stdout=bridge.subprocess.DEVNULL, stderr=bridge.subprocess.DEVNULL)
        bridge.tick(kb, self.conn, now + timedelta(days=7))
        job = str(uuid.uuid4())
        result = bridge.handle(dict(run, id=job, revision=1))
        self.assertEqual(len(result["jobs"]), 3)
        first = bridge.stages(self.conn, job)[0]["id"]
        self.assertNotIn("Prior handoff", kb.build_worker_context(self.conn, first))
        bridge.handle(dict(write, automation=dict(manual, enabled=False, revision=1)))
        with self.assertRaises(ValueError):
            bridge.handle(dict(run, revision=2))
        bridge.handle(dict(action="deleteAutomation", profileId=owner, automationId=rule["id"], revision=2))
        self.assertEqual(bridge.automations(owner), [])

    def test_tick_skips_broken_profiles_and_rules_without_leaking_briefs(self):
        now = datetime(2026, 12, 14, 9, 5)
        rule = dict(id=str(uuid.uuid4()), revision=0, name="Check", instructions="Private brief",
                    trigger="daily", weekday=0, time="09:05", target="assignment", enabled=True)
        broken = bridge.captain_file("agk-controller", "automations.json")
        bridge.atomic_write(broken, "Private corrupted file")
        rules = [dict(rule, time="invalid"), dict(rule, id=str(uuid.uuid4())), rule]
        bridge.atomic_write(bridge.captain_file("procurement", "automations.json"), json.dumps(rules))
        (bridge.DIRECTORY / "profiles.json").write_text(json.dumps({"maintenance": None}))
        create = kb.create_task
        failed = False

        def fail_once(*args, **kwargs):
            nonlocal failed
            if kwargs["idempotency_key"].endswith(":1") and not failed:
                failed = True
                raise RuntimeError(kwargs["body"])
            return create(*args, **kwargs)

        with patch.object(kb, "create_task", side_effect=fail_once), patch("sys.stderr", new=io.StringIO()) as errors:
            bridge.tick(kb, self.conn, now)
        self.assertEqual(errors.getvalue().strip(), "Captains scheduler failures: 2 profiles, 2 rules.")
        job = str(uuid.uuid5(uuid.NAMESPACE_URL, f'{bridge.BOARD}/procurement/{rule["id"]}/{now.date()}'))
        rows = bridge.stages(self.conn, job)
        self.assertEqual(len(rows), 3)
        self.assertEqual(rows[0]["assignee"], "captain-procurement")
        self.assertEqual(self.conn.execute("SELECT count(*) FROM tasks").fetchone()[0], 3)

    def test_timer_shutdown_warning_preserves_edits_and_retries_when_idle(self):
        owner = "accounting"
        rule = dict(id=str(uuid.uuid4()), revision=-1, name="Check", instructions="Private brief",
                    trigger="daily", weekday=0, time="09:05", target="assignment", enabled=True)
        write = dict(action="saveAutomation", profileId=owner, automation=rule)
        bridge.handle(write)
        command = ["systemctl", "--user", "disable", "--now", "t3-captains.timer"]
        disabled = dict(rule, revision=0, enabled=False)
        with patch.object(bridge.subprocess, "run") as run:
            run.return_value.returncode = 1
            result = bridge.handle(dict(write, automation=disabled))
            self.assertIs(result["timerCleanupFailed"], True)
            self.assertEqual(bridge.automations(owner), [dict(disabled, revision=1)])
            bridge.tick(kb, self.conn, datetime(2026, 12, 14, 9, 5))
            self.assertEqual(self.conn.execute("SELECT count(*) FROM tasks").fetchone()[0], 0)
            run.return_value.returncode = 0
            result = bridge.handle(dict(write, automation=dict(rule, revision=1, trigger="manual")))
            self.assertNotIn("timerCleanupFailed", result)
            manual = dict(action="runAutomation", profileId=owner, automationId=rule["id"],
                          revision=2, id=self.key)
            for _ in range(2):
                self.assertEqual(len(bridge.handle(manual)["jobs"]), 1)
            run.return_value.returncode = 1
            result = bridge.handle(dict(action="deleteAutomation", profileId=owner,
                                        automationId=rule["id"], revision=2))
            self.assertIs(result["timerCleanupFailed"], True)
            self.assertEqual(bridge.automations(owner), [])
            self.assertEqual(sum(call.args[0] == command for call in run.call_args_list), 5)

    def test_paging_keeps_old_assignments_and_owner_replies(self):
        bridge.handle(self.start)
        first = bridge.stages(self.conn, self.key)[0]["id"]
        kb.block_task(self.conn, first, kind="needs_input", reason="Which company?")
        bridge.handle(dict(action="reply", id=self.key, brief="Example Inc."))
        for _ in range(8):
            bridge.handle(dict(self.start, id=str(uuid.uuid4())))
        read = dict(action="list", profileId="accounting")
        latest = bridge.handle(read)["conversation"]
        self.assertTrue(latest["older"])
        oldest = bridge.handle(dict(read, before=latest["entries"][0]["id"]))["conversation"]
        self.assertFalse(oldest["older"])
        self.assertEqual(oldest["entries"][0]["replies"][0]["body"], "Example Inc.")
        self.assertEqual(bridge.handle(dict(read, profileId="maintenance"))["conversation"]["entries"], [])

    def test_diagnostics_are_private(self):
        bridge.handle(self.start)
        self.conn.execute("UPDATE tasks SET status='blocked', last_failure_error='private diagnostic'")
        self.conn.commit()
        board = bridge.handle(dict(action="list", id=self.key))
        self.assertNotIn("private diagnostic", str(board))
        self.assertEqual(board["jobs"][0]["status"], "blocked")

    def test_deck_sandbox_extraction_and_versioned_persistence(self):
        owner = "procurement"
        deck_payload = {
            "title": "Procurement Deck",
            "attention": "extended",
            "updatedAt": "2026-12-14T20:00:00-05:00",
            "widgets": [
                {
                    "id": "delivery-board",
                    "kind": "table",
                    "title": "Delivery Board",
                    "columns": ["Item", "Status"],
                    "rows": [
                        {
                            "id": "po-101",
                            "cells": ["Backlit Mirrors", "In Transit"],
                            "badge": "UPS",
                            "tone": "info",
                            "href": "https://www.ups.com/track?tracknum=1Z999",
                            "linkLabel": "Track",
                        }
                    ],
                },
                {
                    "id": "konover-wo",
                    "kind": "kanban",
                    "title": "Konover Work Orders",
                    "columns": [
                        {
                            "id": "sub",
                            "title": "In Sub's Court",
                            "tone": "warning",
                            "cards": [
                                {
                                    "id": "kon-1",
                                    "title": "Unit 204 vanity repair",
                                    "meta": "588 Alfred St · Due Dec 18",
                                    "court": "Hardpine",
                                    "tone": "warning",
                                    "href": "https://maps.google.com/?q=588+Alfred+St+Biddeford+ME",
                                    "linkLabel": "Map",
                                }
                            ],
                        },
                        {"id": "done", "title": "Verified Complete", "tone": "success", "cards": []},
                    ],
                },
            ],
        }
        # Strict sandbox rejects unsafe URLs, unsupported widgets, HTML/JS fields, or extra keys.
        for bad in (
            {**deck_payload, "attention": "fullscreen"},
            {**deck_payload, "extra": "nope"},
            {**deck_payload, "widgets": [{"id": "x", "kind": "html", "title": "Bad", "html": "<script>"}]},
            {
                **deck_payload,
                "widgets": [{
                    "id": "bad-link",
                    "kind": "table",
                    "title": "Bad Link",
                    "columns": ["Item"],
                    "rows": [{"id": "r1", "cells": ["x"], "href": "javascript:alert(1)"}],
                }],
            },
        ):
            with self.assertRaises(ValueError):
                bridge.validate_deck(bad)

        # Handoff fenced ```deck``` block is extracted safely; invalid blocks are ignored.
        bridge.handle(dict(self.start, role=owner, profileId=owner))
        rows = bridge.stages(self.conn, self.key)
        for row in rows:
            kb.recompute_ready(self.conn)
            summary = (
                "Updated board.\n\n```deck\n" + json.dumps(deck_payload) + "\n```"
                if row["assignee"] == "captain-operations"
                else "Checked.\n```deck\n{\"kind\":\"script\"}\n```"
            )
            kb.complete_task(self.conn, row["id"], summary=summary)
        conv = bridge.handle(dict(action="list", profileId=owner))["conversation"]
        self.assertIsNotNone(conv["deck"])
        self.assertEqual(conv["deck"]["attention"], "extended")
        self.assertEqual(conv["deck"]["sourceJobId"], self.key)
        self.assertEqual(len(conv["deck"]["widgets"]), 2)

        # Saving user edit (moving card to Verified Complete) persists and enforces optimistic version.
        moved = json.loads(json.dumps(deck_payload))
        moved["sourceJobId"] = self.key
        moved["attention"] = "standard"
        card = moved["widgets"][1]["columns"][0]["cards"].pop(0)
        moved["widgets"][1]["columns"][1]["cards"].append(card)
        saved = bridge.handle(dict(action="saveDeck", profileId=owner, version=conv["deck"]["version"], deck=moved))
        self.assertEqual(saved["conversation"]["deck"]["attention"], "standard")
        self.assertEqual(len(saved["conversation"]["deck"]["widgets"][1]["columns"][1]["cards"]), 1)
        # Stale version rejected.
        with self.assertRaises(ValueError):
            bridge.handle(dict(action="saveDeck", profileId=owner, version=conv["deck"]["version"], deck=moved))

    def test_default_model_and_authorized_subagents(self):
        # Discover only real non-captain local Hermes profiles.
        for name in ("missive-router", "wsl-admin", "captain-accounting", "default"):
            (bridge.ROOT / "profiles" / name).mkdir(parents=True)
        (bridge.ROOT / "profiles" / "linked-profile").symlink_to(bridge.ROOT / "profiles" / "missive-router")
        listed = bridge.handle(dict(action="list"))
        self.assertEqual(listed["availableProfiles"], ["missive-router", "wsl-admin"])
        agk = next(p for p in listed["profiles"] if p["id"] == "agk-controller")
        self.assertEqual(agk["defaultModel"], {"provider": "", "model": "gpt-6.3-astra", "effort": "low"})
        self.assertEqual(agk["authorizedSubagents"], [])

        # Default start passes gpt-6.3-astra / low to the specialist stage only.
        bridge.handle(dict(self.start, profileId="agk-controller", revision=0))
        first_rows = bridge.stages(self.conn, self.key)
        first_task = kb.get_task(self.conn, first_rows[0]["id"])
        review_task = kb.get_task(self.conn, first_rows[1]["id"])
        self.assertEqual(first_task.model_override, "gpt-6.3-astra")
        self.assertIsNone(first_task.provider_override)
        self.assertEqual(first_task.reasoning_effort, "low")
        self.assertIsNone(review_task.model_override)

        # Prepare managed folder and validate bad edits are rejected.
        folder = bridge.profile("agk-controller")
        folder.mkdir(parents=True, exist_ok=True)
        (folder / ".t3-captains").touch()
        for bad in (
            dict(defaultModel={"provider": "", "model": "", "effort": "low"}),
            dict(defaultModel={"provider": "", "model": "bad model", "effort": "low"}),
            dict(defaultModel={"provider": "", "model": "gpt-6.3-astra", "effort": "low", "extra": "x"}),
            dict(authorizedSubagents=[{"kind": "captain", "profileId": "agk-controller"}]),
            dict(authorizedSubagents=[{"kind": "captain", "profileId": "missing"}]),
            dict(authorizedSubagents=[{"kind": "profile", "profile": "linked-profile"}]),
            dict(authorizedSubagents=[{"kind": "profile", "profile": "captain-accounting"}]),
            dict(authorizedSubagents=[{"kind": "model", "provider": "codex", "model": "gpt-6.1-sol", "effort": "high"},
                                      {"kind": "model", "provider": "codex", "model": "gpt-6.1-sol", "effort": "high"}]),
            dict(authorizedSubagents=[{"kind": "unknown", "id": "x"}]),
        ):
            with self.assertRaises(ValueError):
                bridge.save_profile(dict(agk, **bad))

        # Valid per-Captain defaultModel + mixed authorizedSubagents save and apply to new assignments.
        updated_model = {"provider": "claudeAgent", "model": "claude-opus-5-5", "effort": "high"}
        subagents = [
            {"kind": "captain", "profileId": "procurement"},
            {"kind": "profile", "profile": "missive-router"},
            {"kind": "model", "provider": "codex", "model": "gpt-6.1-sol", "effort": "xhigh"},
        ]
        saved = bridge.handle(dict(
            action="saveProfile",
            profile=dict(agk, defaultModel=updated_model, authorizedSubagents=subagents),
        ))
        saved_agk = next(p for p in saved["profiles"] if p["id"] == "agk-controller")
        self.assertEqual(saved_agk["defaultModel"], updated_model)
        self.assertEqual(saved_agk["authorizedSubagents"], subagents)

        second_key = str(uuid.uuid4())
        bridge.handle(dict(self.start, id=second_key, profileId="agk-controller", revision=1))
        second_rows = bridge.stages(self.conn, second_key)
        second_task = kb.get_task(self.conn, second_rows[0]["id"])
        self.assertEqual(second_task.model_override, "claude-opus-5-5")
        self.assertEqual(second_task.provider_override, "anthropic")
        self.assertEqual(second_task.reasoning_effort, "high")
        # Earlier assignment retains its original model.
        self.assertEqual(kb.get_task(self.conn, first_rows[0]["id"]).model_override, "gpt-6.3-astra")
        # Context carries authorized subagents snapshot.
        ctx = kb.build_worker_context(self.conn, second_rows[0]["id"])
        self.assertIn("Authorized subagents", ctx)
        self.assertIn("captain: Procurement (procurement)", ctx)
        self.assertIn("profile: missive-router", ctx)
        self.assertIn("model: codex / gpt-6.1-sol (effort: xhigh)", ctx)

    def test_chat_thread_binding_persists_without_bumping_profile_revision(self):
        owner = "procurement"
        initial = bridge.handle(dict(action="list", profileId=owner))
        self.assertIsNone(initial["conversation"]["chatThreadId"])
        bound = bridge.handle(dict(action="setChatThread", profileId=owner, threadId="thread_abc-123"))
        self.assertEqual(bound["conversation"]["chatThreadId"], "thread_abc-123")
        proc = next(p for p in bound["profiles"] if p["id"] == owner)
        self.assertEqual(proc["revision"], 0)
        with self.assertRaises(ValueError):
            bridge.handle(dict(action="setChatThread", profileId=owner, threadId="../bad thread"))
        cleared = bridge.handle(dict(action="setChatThread", profileId=owner, threadId=None))
        self.assertIsNone(cleared["conversation"]["chatThreadId"])

    def test_hermes_profile_one_to_one_link_and_creation(self):
        # Existing real Hermes profile with profile.yaml metadata
        acc_dir = bridge.ROOT / "profiles" / "acc-documentation"
        acc_dir.mkdir(parents=True)
        (acc_dir / "profile.yaml").write_text(
            'description: "Tracks ACC Daily Reports and Toolbox Talks."\n'
            'ui_meta:\n  hermes-bots:\n    title: "ACC Documentation"\n'
        )
        listed = bridge.handle(dict(action="list"))
        self.assertIn("acc-documentation", listed["availableProfiles"])
        self.assertEqual(
            listed["availableProfileMeta"]["acc-documentation"],
            {"title": "ACC Documentation", "description": "Tracks ACC Daily Reports and Toolbox Talks."},
        )

        # Link a new Captain 1:1 to acc-documentation without creating a shadow captain-* folder
        new_id = "p-accd0c000001"
        base = dict(
            id=new_id, role="procurement", name="ACC Documentation", alias="accdoc",
            description="Tracks ACC Daily Reports.", notifications=True, avatar=None,
            skills=[], defaultModel=bridge.DEFAULT_MODEL, authorizedSubagents=[],
            hermesProfile="acc-documentation", revision=-1,
        )
        saved = bridge.handle(dict(action="saveProfile", profile=base))
        linked = next(p for p in saved["profiles"] if p["id"] == new_id)
        self.assertEqual(linked["hermesProfile"], "acc-documentation")
        self.assertFalse(bridge.profile(new_id).exists())

        # Second Captain cannot link to the same Hermes profile (strict 1:1)
        other = dict(bridge.profiles()["procurement"], hermesProfile="acc-documentation")
        with self.assertRaises(ValueError):
            bridge.handle(dict(action="saveProfile", profile=other))

        # Starting a Crew assignment dispatches stage 0 directly to the real Hermes profile
        job_id = str(uuid.uuid4())
        started = bridge.handle(dict(action="start", id=job_id, role="procurement",
                                     profileId=new_id, revision=0, brief="Check missing dailies."))
        self.assertEqual(started["jobs"][0]["profileId"], new_id)
        self.assertEqual(bridge.stages(self.conn, job_id)[0]["assignee"], "acc-documentation")
        self.assertEqual(len(started["conversation"]["entries"]), 1)

        # Atomically create a brand new Hermes bot profile via createHermesProfile=True
        fresh_id = "p-f0e540000001"
        fresh = dict(
            id=fresh_id, role="maintenance", name="Site Ops", alias="siteops",
            description="Monitors jobsite services.", notifications=True, avatar=None,
            skills=[], defaultModel=bridge.DEFAULT_MODEL, authorizedSubagents=[],
            hermesProfile="site-ops", revision=-1,
        )
        created = bridge.handle(dict(action="saveProfile", profile=fresh, createHermesProfile=True))
        self.assertIn("site-ops", created["availableProfiles"])
        created_dir = bridge.ROOT / "profiles" / "site-ops"
        self.assertTrue((created_dir / "config.yaml").is_file())
        self.assertTrue((created_dir / "SOUL.md").is_file())
        self.assertTrue((created_dir / "profile.yaml").is_file())
        self.assertEqual((created_dir / "config.yaml").stat().st_mode & 0o777, 0o600)
        # Cannot re-create an existing Hermes profile
        with self.assertRaises(ValueError):
            bridge.handle(dict(
                action="saveProfile",
                profile=dict(fresh, id="p-f0e540000002", name="Site Ops 2", alias="siteops2"),
                createHermesProfile=True,
            ))

    def test_skill_repo_sync_create_and_remove_on_linked_hermes_profile(self):
        repo = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (repo / "skills" / "existing-skill").mkdir(parents=True)
        (repo / "skills" / "existing-skill" / "SKILL.md").write_text(
            '---\nname: existing-skill\ndescription: "From repo"\n---\n# Existing\n',
            encoding="utf-8",
        )
        (repo / "SKILLS.md").write_text(
            "# Directory\n\n## Captain-created skills\n\n| Skill | Description |\n|---|---|\n",
            encoding="utf-8",
        )
        hp_dir = bridge.ROOT / "profiles" / "procurement"
        (hp_dir / "skills" / "cost-code").mkdir(parents=True)
        (hp_dir / "skills" / "cost-code" / "SKILL.md").write_text(
            '---\nname: cost-code\ndescription: "Cost codes"\n---\n# Cost Code\n',
            encoding="utf-8",
        )
        with patch.dict(bridge.os.environ, {"T3_CAPTAINS_SKILL_REPO": str(repo)}):
            base = bridge.profiles()["procurement"]
            linked = bridge.handle(dict(
                action="saveProfile",
                profile=dict(base, hermesProfile="procurement", skills=["cost-code", "existing-skill"]),
            ))
            self.assertEqual(linked["skillRepoPath"], str(repo))
            names = [item["name"] for item in linked["skillCatalog"]]
            self.assertIn("existing-skill", names)
            self.assertIn("cost-code", names)
            self.assertTrue((hp_dir / "skills" / "existing-skill" / "SKILL.md").is_file())

            # Creating a new skill writes into the repo, updates SKILLS.md, mirrors to ~/.hermes/skills, and attaches.
            created = bridge.handle(dict(
                action="createSkill",
                profileId="procurement",
                name="vendor-followup",
                description="Draft vendor follow-ups",
                body="# Vendor Follow-up\nCheck open ship dates.",
                attachToProfile=True,
            ))
            self.assertTrue((repo / "skills" / "vendor-followup" / "SKILL.md").is_file())
            self.assertIn("`vendor-followup`", (repo / "SKILLS.md").read_text(encoding="utf-8"))
            self.assertTrue((bridge.ROOT / "skills" / "vendor-followup" / "SKILL.md").is_file())
            self.assertTrue((hp_dir / "skills" / "vendor-followup" / "SKILL.md").is_file())
            proc = next(p for p in created["profiles"] if p["id"] == "procurement")
            self.assertIn("vendor-followup", proc["skills"])

            # Removing a skill from the Captain removes only the profile copy, leaving the repo intact.
            bridge.handle(dict(
                action="saveProfile",
                profile=dict(proc, skills=["cost-code"]),
            ))
            self.assertFalse((hp_dir / "skills" / "vendor-followup").exists())
            self.assertFalse((hp_dir / "skills" / "existing-skill").exists())
            self.assertTrue((repo / "skills" / "vendor-followup" / "SKILL.md").is_file())
            self.assertTrue((repo / "skills" / "existing-skill" / "SKILL.md").is_file())

    def test_hermes_session_history_and_deck_extraction(self):
        hp_dir = bridge.ROOT / "profiles" / "procurement"
        hp_dir.mkdir(parents=True)
        hdb = hp_dir / "state.db"
        with bridge.contextlib.closing(bridge.sqlite3.connect(hdb)) as hconn:
            hconn.execute("""
                CREATE TABLE sessions (
                    id TEXT PRIMARY KEY, source TEXT, title TEXT, started_at REAL,
                    last_activity_at REAL, message_count INTEGER, model TEXT,
                    archived INTEGER DEFAULT 0, hidden INTEGER DEFAULT 0
                )
            """)
            hconn.execute("""
                CREATE TABLE messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, role TEXT,
                    content TEXT, timestamp REAL, active INTEGER DEFAULT 1,
                    display_metadata TEXT
                )
            """)
            hconn.execute(
                "INSERT INTO sessions VALUES (?, 'cli', 'Quote check', 1000, 1010, 2, 'gpt-6.1-terra', 0, 0)",
                ("sess-1",),
            )
            hconn.execute(
                "INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, 'user', 'Hi', 1000)",
                ("sess-1",),
            )
            deck_json = json.dumps({
                "title": "Live Deck",
                "attention": "standard",
                "widgets": [{"id": "w1", "kind": "table", "title": "Orders", "columns": ["PO"], "rows": [{"id": "r1", "cells": ["PO-1"]}]}],
            })
            hconn.execute(
                "INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, 'assistant', ?, 1005)",
                ("sess-1", "Hello!\n```deck\n" + deck_json + "\n```"),
            )
            hconn.commit()
        base = bridge.profiles()["procurement"]
        bridge.handle(dict(action="saveProfile", profile=dict(base, hermesProfile="procurement")))
        bound = bridge.handle(dict(action="setHermesSession", profileId="procurement", sessionId="sess-1"))
        conv = bound["conversation"]
        self.assertEqual(conv["hermesSessionId"], "sess-1")
        self.assertEqual(len(conv["hermesSessions"]), 1)
        self.assertEqual([m["role"] for m in conv["hermesMessages"]], ["user", "assistant"])
        self.assertIsNotNone(conv["deck"])
        self.assertEqual(conv["deck"]["title"], "Live Deck")


if __name__ == "__main__":
    unittest.main()
