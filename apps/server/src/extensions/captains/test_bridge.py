"""Hermes integration checks against a disposable SQLite board, without any workers."""
from pathlib import Path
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
        for change in [dict(id="../controller", revision=-1), dict(role="maintenance"),
                       dict(skills=["../agk-controller"]), dict(avatar="https://example.com")]:
            with self.assertRaises(ValueError):
                bridge.save_profile(dict(profile, **change))
        self.assertFalse((bridge.DIRECTORY / "profiles.json").exists())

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

    def test_diagnostics_are_private(self):
        bridge.handle(self.start)
        self.conn.execute("UPDATE tasks SET status='blocked', last_failure_error='private diagnostic'")
        self.conn.commit()
        board = bridge.handle(dict(action="list", id=self.key))
        self.assertNotIn("private diagnostic", str(board))
        self.assertEqual(board["jobs"][0]["status"], "blocked")


if __name__ == "__main__":
    unittest.main()
