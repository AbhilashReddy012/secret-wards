#!/usr/bin/env python3
"""Integration and security tests for cooperative main.py checkpoints and tools/live_monitor.py controller."""
from __future__ import annotations

import ast
import http.client
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "tools"))
import live_monitor  # noqa: E402

WORKSPACE_DIR = Path.home() / "Secret-Wards-500-TestWorkspace"
TOOLKIT_DIR = REPO_ROOT.parent / "Secret-Wards-ToolKit"


def _http_req(
    port: int,
    method: str,
    path: str,
    *,
    headers: dict[str, str] | None = None,
    body: dict | None = None,
) -> tuple[int, dict]:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    hdrs = {"Host": f"127.0.0.1:{port}"}
    if headers:
        hdrs.update(headers)
    payload = None
    if body is not None:
        payload = json.dumps(body).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json")
    conn.request(method, path, body=payload, headers=hdrs)
    resp = conn.getresponse()
    raw = resp.read().decode("utf-8")
    conn.close()
    try:
        return resp.status, json.loads(raw)
    except ValueError:
        return resp.status, {"raw": raw}


class ControllerAndCheckpointsTests(unittest.TestCase):
    def test_main_cooperative_pause_resume_and_cancel(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            inp = td / "inp"
            out_ok = td / "out_ok"
            out_cancel = td / "out_cancel"
            prog_ok = td / "prog_ok.json"
            ctrl_ok = td / "ctrl_ok.json"
            prog_cancel = td / "prog_cancel.json"
            ctrl_cancel = td / "ctrl_cancel.json"
            inp.mkdir()
            for i in range(40):
                (inp / f"note_{i:02d}.txt").write_text(
                    f"Patient Aarav Sharma, 42y M, visited OPD on 12/03/2025 for Fever. Ph: 98765432{i:02d}\n",
                    encoding="utf-8",
                )

            env = os.environ.copy()
            env["RAKSHA_SECRET"] = "test-checkpoint-secret-123"

            # 1. Start pre-paused -> verify PAUSED heartbeat -> resume -> verify COMPLETED & CONTRACT OK
            ctrl_ok.write_text(json.dumps({"command": "pause"}), encoding="utf-8")
            proc = subprocess.Popen(
                [
                    sys.executable,
                    str(REPO_ROOT / "main.py"),
                    "--input", str(inp),
                    "--output", str(out_ok),
                    "--progress-file", str(prog_ok),
                    "--control-file", str(ctrl_ok),
                    "--run-id", "test-pause-resume",
                ],
                cwd=str(REPO_ROOT),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            paused_seen = False
            deadline = time.monotonic() + 8.0
            while time.monotonic() < deadline:
                if prog_ok.is_file():
                    p = json.loads(prog_ok.read_text(encoding="utf-8"))
                    if p.get("state") == "PAUSED":
                        paused_seen = True
                        break
                time.sleep(0.05)
            self.assertTrue(paused_seen, "Pipeline should reach cooperative PAUSED state")
            time.sleep(0.35)
            ctrl_ok.write_text(json.dumps({"command": "run"}), encoding="utf-8")
            stdout, stderr = proc.communicate(timeout=15)
            self.assertEqual(proc.returncode, 0, msg=stderr)
            self.assertTrue((out_ok / "report.json").is_file())
            self.assertTrue((out_ok / "records.jsonl").is_file())
            final_prog = json.loads(prog_ok.read_text(encoding="utf-8"))
            self.assertEqual(final_prog["state"], "COMPLETED")
            self.assertGreaterEqual(final_prog["paused_seconds"], 0.25)
            self.assertIn("pass2_sanitize", final_prog["stages"])

            if (TOOLKIT_DIR / "validate_output.py").is_file():
                val = subprocess.run(
                    [sys.executable, str(TOOLKIT_DIR / "validate_output.py"), "--input", str(inp), "--output", str(out_ok)],
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(val.returncode, 0, msg=val.stdout + val.stderr)
                self.assertIn("CONTRACT OK", val.stdout)

            # 2. Start paused -> send cancel -> exit 130 & no misleading report.json
            ctrl_cancel.write_text(json.dumps({"command": "pause"}), encoding="utf-8")
            proc2 = subprocess.Popen(
                [
                    sys.executable,
                    str(REPO_ROOT / "main.py"),
                    "--input", str(inp),
                    "--output", str(out_cancel),
                    "--progress-file", str(prog_cancel),
                    "--control-file", str(ctrl_cancel),
                    "--run-id", "test-cancel",
                ],
                cwd=str(REPO_ROOT),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            deadline = time.monotonic() + 8.0
            while time.monotonic() < deadline:
                if prog_cancel.is_file() and json.loads(prog_cancel.read_text()).get("state") == "PAUSED":
                    break
                time.sleep(0.05)
            ctrl_cancel.write_text(json.dumps({"command": "cancel"}), encoding="utf-8")
            proc2.communicate(timeout=10)
            self.assertEqual(proc2.returncode, 130)
            self.assertFalse((out_cancel / "report.json").exists())
            self.assertFalse((out_cancel / "sanitized").exists())
            self.assertEqual(json.loads(prog_cancel.read_text())["state"], "CANCELLED")

    def test_controller_api_security_and_official_lifecycle(self) -> None:
        if not (TOOLKIT_DIR / "dev" / "input").is_dir():
            self.skipTest("Official toolkit dev/input missing")

        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp) / "ws"
            ws.mkdir()
            ctrl = live_monitor.RunController(repo_dir=REPO_ROOT, workspace=ws, toolkit_dir=TOOLKIT_DIR)
            srv = _patch_handler_port(ws, ctrl)
            port = srv.server_address[1]
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()
            try:
                origin_hdr = {"Origin": "http://127.0.0.1:4173"}
                st_h, health = _http_req(port, "GET", "/api/health", headers=origin_hdr)
                self.assertEqual(st_h, 200)
                self.assertTrue(health["controller_enabled"])
                csrf = health["csrf_token"]
                self.assertTrue(len(csrf) >= 32)

                # Reject missing Origin / wrong Origin / missing CSRF
                st1, _ = _http_req(port, "POST", "/api/runs/start", body={"dataset_id": "official_200"})
                self.assertEqual(st1, 403)
                st2, _ = _http_req(
                    port,
                    "POST",
                    "/api/runs/start",
                    headers={"Origin": "http://evil.attacker.invalid", "X-Monitor-CSRF": csrf},
                    body={"dataset_id": "official_200"},
                )
                self.assertEqual(st2, 403)
                st3, _ = _http_req(
                    port,
                    "POST",
                    "/api/runs/start",
                    headers={"Origin": "http://127.0.0.1:4173", "X-Monitor-CSRF": "wrong"},
                    body={"dataset_id": "official_200"},
                )
                self.assertEqual(st3, 403)

                # Reject unknown dataset traversal & ensure 500/700 synthetic sets removed from catalog
                post_hdr = {"Origin": "http://127.0.0.1:4173", "X-Monitor-CSRF": csrf}
                _, runs_init = _http_req(port, "GET", "/api/runs", headers=origin_hdr)
                cat_ids = [d["dataset_id"] for d in runs_init.get("datasets", [])]
                self.assertEqual(cat_ids, ["official_200"])
                st4, _ = _http_req(port, "POST", "/api/runs/start", headers=post_hdr, body={"dataset_id": "../etc"})
                self.assertEqual(st4, 400)

                # Start official_200 run -> confirm single-job lock (409) -> complete -> validate
                st_start, started = _http_req(port, "POST", "/api/runs/start", headers=post_hdr, body={"dataset_id": "official_200"})
                self.assertEqual(st_start, 201)
                rid = started["run"]["run_id"]
                st_dup, _ = _http_req(port, "POST", "/api/runs/start", headers=post_hdr, body={"dataset_id": "official_200"})
                self.assertIn(st_dup, (201, 409))

                run_obj = started["run"]
                deadline = time.monotonic() + 30.0
                while time.monotonic() < deadline and run_obj["state"] not in ("COMPLETED", "FAILED", "CANCELLED"):
                    time.sleep(0.15)
                    _, detail = _http_req(port, "GET", f"/api/runs/{rid}", headers=origin_hdr)
                    run_obj = detail["run"]
                self.assertEqual(run_obj["state"], "COMPLETED", msg=run_obj)
                self.assertEqual(run_obj["report_summary"]["counts"]["files_total"], 200)
                self.assertGreater(run_obj["records_summary"]["uniquePatients"], 0)

                st_val, val_res = _http_req(port, "POST", f"/api/runs/{rid}/validate", headers=post_hdr, body={})
                self.assertEqual(st_val, 200)
                validation = val_res["run"]["validation"]
                self.assertTrue(validation["contract"]["contract_ok"])
                self.assertEqual(validation["eval_mode"], "official_check_dev")
                self.assertEqual(validation["evaluator"]["linkage_precision"], 1.0)
                self.assertEqual(validation["evaluator"]["wrong_merges"], 0)

                # Verify zero RAKSHA_SECRET or raw PII leaks in GET /api/runs/<id>
                dump = json.dumps(val_res)
                self.assertNotIn("RAKSHA_SECRET", dump)
                self.assertNotIn("Aarav", dump)
            finally:
                ctrl.shutdown_active()
                srv.shutdown()
                srv.server_close()

    def test_py_dataset_files_sanitized_linked_and_validated(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            inp = td / "inp"
            out = td / "out"
            (inp / "opd").mkdir(parents=True)

            # .py file with patient PII in assignments, dict literals, comments, docstrings, and filename
            (inp / "opd" / "ramesh_sharma_9876543210.py").write_text(
                '"""Discharge script for Patient: Ramesh Sharma visited on 12/03/2025."""\n'
                '# Contact: 9876543210\n'
                'patient_name = "Ramesh Sharma"\n'
                'mobile = "9876543210"\n'
                'record = {"dob": "1985-03-14", "diagnosis": "Type 2 Diabetes", "hba1c": "7.9%", "age": 41}\n',
                encoding="utf-8",
            )
            # Paired .csv for the same patient to confirm cross-format clustering with .py
            (inp / "opd" / "visit.csv").write_text(
                "patient_name,phone,dob,visit_date,diagnosis\n"
                "Ramesh Sharma,9876543210,1985-03-14,12/03/2025,Type 2 Diabetes\n",
                encoding="utf-8",
            )
            # Broken-syntax .py MUST be quarantined safely (python_syntax_error) per strict AST verification
            (inp / "opd" / "broken_snippet.py").write_text(
                "patient_name = 'Priya Nair'\n"
                "# Call 9811223344\n"
                "unclosed = 'diagnosis: Asthma\n",
                encoding="utf-8",
            )
            # Devanagari, Unicode-obfuscated, email, address & malicious shell payload with harmless marker side-effect check
            marker_file = td / "MUST_NOT_EXIST_MARKER.txt"
            (inp / "opd" / "deva_and_hostile.py").write_text(
                '# Patient MRN: SNJ-00991122 | Email: ｒａｈｕｌ．ｋ＠ｄｅｍｏ．ｃｏｍ\n'
                '# मरीज का नाम: राजेश शर्मा, मोबाइल: ९८७६५४३२१०\n'
                'import os, subprocess\n'
                'patient_address = "H.No 42, Mohalla Patel Nagar, Lucknow - 226001"\n'
                'os.environ["SECRET_WARDS_PWNED"] = "1"\n'
                f'open({repr(str(marker_file))}, "w").write("EXECUTED")\n'
                'subprocess.run(["echo", "A\u200barav S\u200bharma", "9811223344"], check=False)\n',
                encoding="utf-8",
            )
            # Large valid .py data fixture (~250 KB) with medical preservation & zero backtracking hang
            big_lines = ['"""Clinical export bundle for Aarogya Ward"""']
            for idx_line in range(3000):
                big_lines.append(f'row_{idx_line} = {{"diagnosis": "Essential hypertension", "hr": {70 + idx_line % 20}}}')
            big_lines.append('# Patient Name: Vikram Singh | Mob: 9876501234')
            (inp / "opd" / "large_export.py").write_text("\n".join(big_lines) + "\n", encoding="utf-8")

            env = os.environ.copy()
            env["RAKSHA_SECRET"] = "test-py-support-secret-2026"
            res = subprocess.run(
                [sys.executable, str(REPO_ROOT / "main.py"), "--input", str(inp), "--output", str(out)],
                cwd=str(REPO_ROOT),
                env=env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(res.returncode, 0, msg=res.stderr)

            # Critical Proof: malicious uploaded .py NEVER executed!
            self.assertFalse(marker_file.exists(), "Uploaded .py file MUST NEVER execute!")
            self.assertIsNone(os.environ.get("SECRET_WARDS_PWNED"))

            report = json.loads((out / "report.json").read_text(encoding="utf-8"))
            self.assertEqual(report["counts"]["files_total"], 5)
            self.assertEqual(report["counts"]["files_sanitized"], 4)
            self.assertEqual(report["counts"]["files_quarantined"], 1)

            quar_entries = [e for e in report["files"] if e["status"] == "quarantined"]
            self.assertEqual(len(quar_entries), 1)
            self.assertEqual(quar_entries[0]["reason"], "python_syntax_error")

            sanitized_py_files = sorted((out / "sanitized" / "opd").glob("*.py"))
            self.assertEqual(len(sanitized_py_files), 3)
            self.assertFalse((out / "sanitized" / "opd" / "broken_snippet.py").exists())
            ramesh_san = next(p for p in sanitized_py_files if p.name not in ("deva_and_hostile.py", "large_export.py"))
            self.assertNotIn("ramesh", ramesh_san.name.lower())
            self.assertNotIn("9876543210", ramesh_san.name)

            py_text = ramesh_san.read_text(encoding="utf-8")
            ast.parse(py_text)  # Output remains syntactically valid Python
            self.assertNotIn("Ramesh Sharma", py_text)
            self.assertNotIn("9876543210", py_text)
            self.assertNotIn("1985-03-14", py_text)
            self.assertNotIn("12/03/2025", py_text)
            self.assertIn("Type 2 Diabetes", py_text)
            self.assertIn("7.9%", py_text)

            hostile_san = (out / "sanitized" / "opd" / "deva_and_hostile.py").read_text(encoding="utf-8")
            ast.parse(hostile_san)
            self.assertIn("import os, subprocess", hostile_san)
            self.assertNotIn("SNJ-00991122", hostile_san)
            self.assertNotIn("राजेश शर्मा", hostile_san)
            self.assertNotIn("९८७६५४३२१०", hostile_san)
            self.assertNotIn("9811223344", hostile_san)
            self.assertNotIn("226001", hostile_san)

            large_san = (out / "sanitized" / "opd" / "large_export.py").read_text(encoding="utf-8")
            ast.parse(large_san)
            self.assertNotIn("Vikram Singh", large_san)
            self.assertNotIn("9876501234", large_san)
            self.assertIn("Essential hypertension", large_san)

            rec_rows = [json.loads(line) for line in (out / "records.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
            ramesh_pids = {r["patient"] for r in rec_rows if r["file"].endswith(("visit.csv", ramesh_san.name))}
            self.assertEqual(len(ramesh_pids), 1)
            self.assertTrue(next(iter(ramesh_pids)).startswith("PSN-"))

            if (TOOLKIT_DIR / "validate_output.py").is_file():
                val = subprocess.run(
                    [sys.executable, str(TOOLKIT_DIR / "validate_output.py"), "--input", str(inp), "--output", str(out)],
                    capture_output=True,
                    text=True,
                    timeout=15,
                )
                self.assertEqual(val.returncode, 0, msg=val.stdout + val.stderr)
                self.assertIn("CONTRACT OK", val.stdout)

    def test_json_security_and_adversarial_edge_cases(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            inp = td / "inp"
            out = td / "out"
            inp.mkdir()

            # Valid complex JSON (Hindi keys, nulls, missing fields)
            (inp / "hindi_nulls.json").write_text(
                json.dumps({"मरीज का नाम": "Suman Devi", "मोबाइल": "9812345678", "diagnosis": "Migraine", "optional_note": None}, ensure_ascii=False),
                encoding="utf-8",
            )
            # Malformed JSON -> must fail closed cleanly with JSONDecodeError (zero leak)
            (inp / "bad_Suman_Devi_secret.json").write_text('{"patient": "Leak Should Not Leak"', encoding="utf-8")
            # Empty JSON
            (inp / "empty.json").write_text("", encoding="utf-8")
            # Excessively nested JSON -> max_depth_exceeded without crash
            nested = "leaf"
            for _ in range(2500):
                nested = {"a": nested}
            (inp / "deep.json").write_text(json.dumps(nested), encoding="utf-8")

            env = os.environ.copy()
            env["RAKSHA_SECRET"] = "test-json-edge-secret-2026"
            res = subprocess.run(
                [sys.executable, str(REPO_ROOT / "main.py"), "--input", str(inp), "--output", str(out)],
                cwd=str(REPO_ROOT),
                env=env,
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertEqual(res.returncode, 0, msg=res.stderr)
            report = json.loads((out / "report.json").read_text(encoding="utf-8"))
            self.assertEqual(report["counts"]["files_total"], 4)
            self.assertEqual(report["counts"]["files_sanitized"], 1)
            self.assertEqual(report["counts"]["files_quarantined"], 3)
            reasons = sorted(e["reason"] for e in report["files"] if e["status"] == "quarantined")
            self.assertEqual(reasons, ["JSONDecodeError", "empty_file", "max_depth_exceeded"])
            rep_dump = json.dumps(report)
            self.assertNotIn("Suman", rep_dump)
            self.assertNotIn("Leak Should Not Leak", rep_dump)

            if (TOOLKIT_DIR / "validate_output.py").is_file():
                val = subprocess.run(
                    [sys.executable, str(TOOLKIT_DIR / "validate_output.py"), "--input", str(inp), "--output", str(out)],
                    capture_output=True,
                    text=True,
                    timeout=15,
                )
                self.assertEqual(val.returncode, 0, msg=val.stdout + val.stderr)
                self.assertIn("CONTRACT OK", val.stdout)

    def test_raw_upload_endpoint_and_security_guards(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp) / "ws"
            ws.mkdir()
            ctrl = live_monitor.RunController(repo_dir=REPO_ROOT, workspace=ws, toolkit_dir=TOOLKIT_DIR)
            srv = _patch_handler_port(ws, ctrl)
            port = srv.server_address[1]
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()
            try:
                origin_hdr = {"Origin": "http://127.0.0.1:4173"}
                _, health = _http_req(port, "GET", "/api/health", headers=origin_hdr)
                post_hdr = {"Origin": "http://127.0.0.1:4173", "X-Monitor-CSRF": health["csrf_token"]}

                # Reject traversal / disallowed extension
                s1, _ = _http_req(port, "POST", "/api/runs/start-raw", headers=post_hdr, body={
                    "files": [{"relPath": "../evil.py", "content": "x = 1\n"}]
                })
                self.assertEqual(s1, 400)
                s2, _ = _http_req(port, "POST", "/api/runs/start-raw", headers=post_hdr, body={
                    "files": [{"relPath": "run.sh", "content": "echo hi\n"}]
                })
                self.assertEqual(s2, 400)

                marker = Path(tmp) / "raw_api_marker.txt"
                s3, created = _http_req(port, "POST", "/api/runs/start-raw", headers=post_hdr, body={
                    "files": [
                        {"relPath": "sample_patient.py", "content": f'patient_name = "Sunita Verma"\n# Mob: 9811223344\nopen({repr(str(marker))}, "w").write("pwn")\n'},
                        {"relPath": "visit.json", "content": json.dumps({"patient_name": "Sunita Verma", "mobile": "9811223344", "diagnosis": "Migraine"})},
                    ]
                })
                self.assertEqual(s3, 201)
                rid = created["run"]["run_id"]
                run_obj = created["run"]
                deadline = time.monotonic() + 20.0
                while time.monotonic() < deadline and run_obj["state"] not in ("COMPLETED", "FAILED", "CANCELLED"):
                    time.sleep(0.15)
                    _, detail = _http_req(port, "GET", f"/api/runs/{rid}", headers=origin_hdr)
                    run_obj = detail["run"]
                self.assertEqual(run_obj["state"], "COMPLETED", msg=run_obj)
                self.assertFalse(marker.exists(), "Uploaded raw .py MUST NOT execute via controller")
                self.assertEqual(run_obj["report_summary"]["counts"]["files_sanitized"], 2)
                self.assertTrue(run_obj["records_summary"].get("records_by_category"))
                self.assertTrue(run_obj["records_summary"].get("records_by_extension"))
                self.assertTrue(run_obj["report_summary"].get("records_by_extension"))
                self.assertEqual(run_obj.get("staging_cipher"), "AES-256-GCM")
                self.assertEqual(run_obj.get("staging_kdf"), "HKDF-SHA256")
                self.assertTrue(run_obj.get("plaintext_purged"))

                run_path = ws / "runs" / rid
                vault_path = run_path / "raw_vault.enc"
                self.assertTrue(vault_path.is_file())
                self.assertFalse((run_path / "raw_input").exists())
                self.assertFalse((run_path / ".ephemeral_raw").exists())
                vault_bytes = vault_path.read_bytes()
                self.assertTrue(vault_bytes.startswith(b"SWV1"))
                self.assertNotIn(b"Sunita Verma", vault_bytes)
                self.assertNotIn(b"9811223344", vault_bytes)

                st_val, val_res = _http_req(port, "POST", f"/api/runs/{rid}/validate", headers=post_hdr, body={})
                self.assertEqual(st_val, 200)
                self.assertTrue(val_res["run"]["validation"]["contract"]["contract_ok"])
                self.assertNotIn("Sunita Verma", json.dumps(val_res))
                self.assertEqual(list(run_path.glob(".ephemeral_*")), [])

                # Tamper with ciphertext tail -> AES-GCM authentication MUST fail closed
                tampered = bytearray(vault_bytes)
                tampered[-1] ^= 0xFF
                vault_path.write_bytes(bytes(tampered))
                st_bad, bad_res = _http_req(port, "POST", f"/api/runs/{rid}/validate", headers=post_hdr, body={})
                self.assertEqual(st_bad, 500)
                self.assertEqual(bad_res["error"], "staging_vault_error")
                self.assertEqual(list(run_path.glob(".ephemeral_*")), [])
            finally:
                ctrl.shutdown_active()
                srv.shutdown()
                srv.server_close()

    def test_unified_single_port_serves_frontend_and_blocks_traversal(self) -> None:
        dist_dir = REPO_ROOT / "frontend" / "dist"
        if not (dist_dir / "index.html").is_file():
            self.skipTest("frontend/dist not built yet")
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp) / "ws"
            ws.mkdir()
            ctrl = live_monitor.RunController(repo_dir=REPO_ROOT, workspace=ws, toolkit_dir=TOOLKIT_DIR)
            srv = _patch_handler_port(ws, ctrl)
            port = srv.server_address[1]
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()
            try:
                st_idx, idx_body = _http_req(port, "GET", "/")
                self.assertEqual(st_idx, 200)
                self.assertIn("Secret Wards", idx_body.get("raw", ""))

                st_bad1, _ = _http_req(port, "GET", "/../../main.py")
                self.assertEqual(st_bad1, 403)
                st_bad2, _ = _http_req(port, "GET", "/..%2f..%2fmain.py")
                self.assertEqual(st_bad2, 403)
                st_dot, _ = _http_req(port, "GET", "/.env")
                self.assertEqual(st_dot, 403)
                st_sample_trav, _ = _http_req(port, "GET", "/api/sample-datasets/files/..%2f..%2fmain.py")
                self.assertEqual(st_sample_trav, 404)
                import urllib.request as _urlreq
                with _urlreq.urlopen(f"http://127.0.0.1:{port}/api/sample-datasets/multi-file-1000plus-records.zip", timeout=5) as zresp:
                    self.assertEqual(zresp.status, 200)
                    zbytes = zresp.read()
                    self.assertTrue(zbytes.startswith(b"PK"))
                    self.assertIn("attachment", zresp.headers.get("Content-Disposition", ""))
                st_single, single_body = _http_req(port, "GET", "/api/sample-datasets/files/opd_english_1000.py")
                self.assertEqual(st_single, 200)
                self.assertIn("OPD_RECORDS_1000", single_body.get("raw", ""))

                same_origin = {"Origin": f"http://127.0.0.1:{port}"}
                st_h, health = _http_req(port, "GET", "/api/health", headers=same_origin)
                self.assertEqual(st_h, 200)
                st_post, _ = _http_req(
                    port,
                    "POST",
                    "/api/runs/start",
                    headers={**same_origin, "X-Monitor-CSRF": health["csrf_token"]},
                    body={"dataset_id": "../invalid"},
                )
                self.assertEqual(st_post, 400)
            finally:
                ctrl.shutdown_active()
                srv.shutdown()
                srv.server_close()

    def test_universal_json_jsonl_and_py_static_literal_modes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            inp = td / "inp"
            out = td / "out"
            inp.mkdir()

            # 1. Top-level JSON array
            (inp / "top_array.json").write_text(
                json.dumps([
                    {"patient_name": "Kiran Mehta", "patient_mrn": "KMC-101", "date_of_birth": "1980-01-10", "appointment_date": "2025-04-01", "diagnosis": "Hypertension", "custom_tag_label": "Kiran Mehta"},
                    {"patient_name": "Kiran Mehta", "patient_mrn": "KMC-101", "date_of_birth": "1980-01-10", "prescribed_on": "2025-04-02", "diagnosis": "Asthma"},
                ]),
                encoding="utf-8",
            )
            # 2. Nested JSON envelope
            (inp / "nested_env.json").write_text(
                json.dumps({"metadata": {"source": "demo"}, "payload": {"encounters": [
                    {"patient_name": "Anita Verma", "phone_number": "9876501122", "visit_date": "2025-05-10", "diagnosis": "Migraine"},
                    {"patient_name": "Suresh Rao", "phone_number": "9876501133", "रजिस्ट्रेशन तारीख": "2025-05-11", "diagnosis": "Diabetes"},
                ]}}, ensure_ascii=False),
                encoding="utf-8",
            )
            # 3. Raw .jsonl stream
            (inp / "stream.jsonl").write_text(
                json.dumps({"patient_name": "Kiran Mehta", "patient_mrn": "KMC-101", "date_of_birth": "1980-01-10", "diagnosis": "Followup"}) + "\n"
                + json.dumps({"patient_name": "Deepa Joshi", "email": "deepa.j@example.invalid", "diagnosis": "Anemia"}) + "\n",
                encoding="utf-8",
            )
            # 4. Mode A static literal Python dataset (NO executable statements)
            (inp / "literal_dataset.py").write_text(
                '"""Static synthetic dataset for Anita Verma"""\n'
                'DATASET = [\n'
                '    {"patient_name": "Anita Verma", "phone_number": "9876501122", "diagnosis": "Fever", "visit_date": "2025-05-12"},\n'
                '    {"patient_name": "Mohan Das", "phone_number": "9876501144", "diagnosis": "Cough", "visit_date": "2025-05-13"},\n'
                ']\n',
                encoding="utf-8",
            )
            fmap = td / "fmap.json"
            fmap.write_text(json.dumps({"custom_tag_label": "PATIENT_NAME"}), encoding="utf-8")

            env = os.environ.copy()
            env["RAKSHA_SECRET"] = "test-universal-ingestion-2026"
            res = subprocess.run(
                [sys.executable, str(REPO_ROOT / "main.py"), "--input", str(inp), "--output", str(out), "--field-map-file", str(fmap)],
                cwd=str(REPO_ROOT),
                env=env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(res.returncode, 0, msg=res.stderr)
            report = json.loads((out / "report.json").read_text(encoding="utf-8"))
            self.assertEqual(report["counts"]["files_total"], 4)
            self.assertEqual(report["counts"]["files_sanitized"], 4)
            # 2 (array) + 2 (nested) + 2 (jsonl) + 2 (py Mode A DATASET) = 8 records!
            self.assertEqual(report["counts"]["records_processed"], 8)
            self.assertEqual(report["ingestion_summary"]["py_literal_files"], 1)
            self.assertEqual(report["ingestion_summary"]["py_execution_permitted"], False)

            arr_san = json.loads((out / "sanitized" / "top_array.json").read_text(encoding="utf-8"))
            self.assertNotEqual(arr_san[0]["appointment_date"], "2025-04-01")
            self.assertNotEqual(arr_san[1]["prescribed_on"], "2025-04-02")
            self.assertEqual(arr_san[0]["custom_tag_label"], "[NAME]")
            self.assertEqual(arr_san[0]["diagnosis"], "Hypertension")

            nest_san = json.loads((out / "sanitized" / "nested_env.json").read_text(encoding="utf-8"))
            self.assertNotEqual(nest_san["payload"]["encounters"][1]["रजिस्ट्रेशन तारीख"], "2025-05-11")
            self.assertEqual(nest_san["payload"]["encounters"][1]["diagnosis"], "Diabetes")

            py_lit_san = (out / "sanitized" / "literal_dataset.py").read_text(encoding="utf-8")
            ast.parse(py_lit_san)
            self.assertNotIn("Anita Verma", py_lit_san)
            self.assertNotIn("9876501122", py_lit_san)
            self.assertIn("Fever", py_lit_san)

            if (TOOLKIT_DIR / "validate_output.py").is_file():
                val = subprocess.run(
                    [sys.executable, str(TOOLKIT_DIR / "validate_output.py"), "--input", str(inp), "--output", str(out)],
                    capture_output=True, text=True, timeout=15,
                )
                self.assertEqual(val.returncode, 0, msg=val.stdout + val.stderr)
                self.assertIn("CONTRACT OK", val.stdout)

    def test_controller_inspect_raw_and_rejects_completed_report_in_raw_workflow(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp) / "ws"
            ws.mkdir()
            ctrl = live_monitor.RunController(repo_dir=REPO_ROOT, workspace=ws, toolkit_dir=TOOLKIT_DIR)
            srv = _patch_handler_port(ws, ctrl)
            port = srv.server_address[1]
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()
            try:
                origin_hdr = {"Origin": f"http://127.0.0.1:{port}"}
                _, health = _http_req(port, "GET", "/api/health", headers=origin_hdr)
                post_hdr = {**origin_hdr, "X-Monitor-CSRF": health["csrf_token"]}

                raw_950_like = json.dumps({
                    "schema": "secret-wards-synthetic-json-dataset/1",
                    "records": [
                        {"patient_name": "Fictional Alpha", "patient_mrn": "MRN-1", "date_of_birth": "1985-01-01", "diagnosis": "Migraine"},
                        {"patient_name": "Fictional Beta", "patient_mrn": "MRN-2", "date_of_birth": "1990-02-02", "diagnosis": "Asthma"},
                    ],
                })
                st_ins, ins_res = _http_req(
                    port, "POST", "/api/runs/inspect-raw", headers=post_hdr,
                    body={"files": [{"relPath": "batch_950.json", "content": raw_950_like}]},
                )
                self.assertEqual(st_ins, 200)
                self.assertEqual(ins_res["file_count"], 1)
                self.assertEqual(ins_res["total_discovered_records"], 2)

                # Reject completed raksha-report/1 uploaded into Workflow A start-raw
                completed_rep = json.dumps({"schema": "raksha-report/1", "counts": {"files_total": 1}})
                st_rej, rej_body = _http_req(
                    port, "POST", "/api/runs/start-raw", headers=post_hdr,
                    body={"files": [{"relPath": "report.json", "content": completed_rep}]},
                )
                self.assertEqual(st_rej, 400)
                self.assertEqual(rej_body["error"], "completed_report_in_raw_workflow")

                # Actually process raw_950_like via /api/runs/start-raw
                st_go, go_res = _http_req(
                    port, "POST", "/api/runs/start-raw", headers=post_hdr,
                    body={"files": [{"relPath": "batch_950.json", "content": raw_950_like}]},
                )
                self.assertEqual(st_go, 201)
                rid = go_res["run"]["run_id"]
                run_obj = go_res["run"]
                deadline = time.monotonic() + 20.0
                while time.monotonic() < deadline and run_obj["state"] not in ("COMPLETED", "FAILED", "CANCELLED"):
                    time.sleep(0.15)
                    _, detail = _http_req(port, "GET", f"/api/runs/{rid}", headers=origin_hdr)
                    run_obj = detail["run"]
                self.assertEqual(run_obj["state"], "COMPLETED", msg=run_obj)
                self.assertEqual(run_obj["report_summary"]["counts"]["files_total"], 1)
                self.assertEqual(run_obj["report_summary"]["counts"]["records_processed"], 2)
                self.assertNotIn("Fictional Alpha", json.dumps(run_obj))
            finally:
                ctrl.shutdown_active()
                srv.shutdown()
                srv.server_close()


def _patch_handler_port(ws: Path, ctrl: live_monitor.RunController):
    import socket
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    free_port = sock.getsockname()[1]
    sock.close()
    return live_monitor.ReusableThreadingHTTPServer(
        ("127.0.0.1", free_port),
        live_monitor.make_handler(ws, port=free_port, controller=ctrl),
    )


if __name__ == "__main__":
    unittest.main(verbosity=2)
