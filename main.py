"""Start the offline quiz workspace in the default browser."""
import csv
import io
import json
import secrets
import sqlite3
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
TOKEN = secrets.token_urlsafe(32)
FIELDS = "subject,difficulty,prompt,a,b,c,d,correct"


def open_database():
    db = sqlite3.connect(ROOT / "quiz.db")
    db.row_factory = sqlite3.Row
    with db:
        db.execute("""CREATE TABLE IF NOT EXISTS questions (
            id INTEGER PRIMARY KEY, subject TEXT NOT NULL, difficulty TEXT NOT NULL,
            prompt TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL, c TEXT NOT NULL,
            d TEXT NOT NULL, correct INTEGER NOT NULL CHECK(correct BETWEEN 1 AND 4))""")
        db.execute("""CREATE TABLE IF NOT EXISTS results (id INTEGER PRIMARY KEY,
            subject TEXT, score INTEGER, total INTEGER, created TEXT DEFAULT CURRENT_TIMESTAMP)""")
        if not db.execute("SELECT 1 FROM questions LIMIT 1").fetchone():
            with (ROOT / "questions.csv").open(encoding="utf-8-sig", newline="") as source:
                db.executemany(f"INSERT INTO questions ({FIELDS}) VALUES (?,?,?,?,?,?,?,?)", csv.reader(source))
    return db


class Handler(BaseHTTPRequestHandler):
    def reply(self, data, kind="application/json", status=200):
        if kind == "application/json":
            data = json.dumps(data)
        payload = data.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        if self.path == "/results.csv":
            self.send_header("Content-Disposition", 'attachment; filename="quiz-results.csv"')
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.headers.get("Host") != self.server.address:
            return self.send_error(403)
        if self.path == "/":
            page = (ROOT / "index.html").read_text(encoding="utf-8")
            return self.reply(page.replace("__TOKEN__", TOKEN), "text/html")
        if self.path == "/state":
            return self.reply({table: [dict(row) for row in self.server.db.execute(
                f"SELECT * FROM {table} ORDER BY id DESC")] for table in ("questions", "results")})
        if self.path == "/results.csv":
            output = io.StringIO()
            writer = csv.writer(output)
            writer.writerow(["subject", "score", "total", "created"])
            writer.writerows(self.server.db.execute("SELECT subject,score,total,created FROM results ORDER BY id DESC"))
            return self.reply(output.getvalue(), "text/csv")
        self.send_error(404)

    def do_POST(self):
        if self.headers.get("Host") != self.server.address or self.headers.get("X-Quiz-Token") != TOKEN:
            return self.send_error(403)
        try:
            data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            db = self.server.db
            with db:
                if self.path == "/save":
                    values = [str(data[k]).strip() for k in FIELDS.split(",")]
                    if not all(values) or values[1] not in ("Easy", "Medium", "Hard") or values[-1] not in "1 2 3 4".split():
                        raise ValueError("Complete every field and choose the correct answer.")
                    if len({v.casefold() for v in values[3:7]}) != 4:
                        raise ValueError("Enter four different answers.")
                    if data.get("id"):
                        db.execute("UPDATE questions SET " + ",".join(k+"=?" for k in FIELDS.split(",")) + " WHERE id=?", [*values, data["id"]])
                    else:
                        db.execute(f"INSERT INTO questions ({FIELDS}) VALUES (?,?,?,?,?,?,?,?)", values)
                elif self.path == "/delete":
                    db.execute("DELETE FROM questions WHERE id=?", (data["id"],))
                elif self.path == "/result":
                    db.execute("INSERT INTO results(subject,score,total) VALUES(?,?,?)",
                               (data["subject"], data["score"], data["total"]))
                else:
                    return self.send_error(404)
            self.reply({"ok": True})
        except (ValueError, KeyError, sqlite3.Error) as err:
            self.reply({"error": str(err)}, status=400)


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        server.address = f"127.0.0.1:{server.server_port}"
        server.db = open_database()
        url = "http://" + server.address
        print(f"Quiz Studio is running at {url}. Press Ctrl+C to close.", flush=True)
        webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.db.close()
