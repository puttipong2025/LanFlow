"""Verify FSC on a new local database copied from the local Supabase schema."""
import argparse
from pathlib import Path
import re
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument("--database", required=True)
args = parser.parse_args()
if not re.fullmatch(r"lanflow_fsc_test_[a-z0-9_]+", args.database):
    parser.error("Use a new database name beginning lanflow_fsc_test_")
container = "supabase_db_webapp"

def run(command, data=None):
    result = subprocess.run(command, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors="replace")[-2000:])
    return result.stdout

def sql(data):
    return run(["docker", "exec", "-i", container, "psql", "-U", "postgres",
                "-d", args.database, "-q", "-v", "ON_ERROR_STOP=1", "-1"], data)

run(["docker", "exec", container, "createdb", "-U", "postgres", args.database])
sql(b'create schema extensions; create extension btree_gist with schema extensions; '
    b'create extension pgcrypto with schema extensions; create extension moddatetime with schema extensions; '
    b'create extension "uuid-ossp" with schema extensions;')
dump = run(["docker", "exec", container, "pg_dump", "-U", "postgres", "--schema-only", "--no-owner",
            "--schema=public", "--schema=private", "--schema=auth", "--schema=extensions", "postgres"])
source_version = run(["docker", "exec", container, "psql", "-U", "postgres", "-d", "postgres", "-At",
                     "-c", "select max(version) from supabase_migrations.schema_migrations"]).decode().strip()
dump = b"\n".join(line for line in dump.splitlines() if not line.startswith(b"ALTER DEFAULT PRIVILEGES "))
sql(dump.replace(b"CREATE SCHEMA ", b"CREATE SCHEMA IF NOT EXISTS "))
for migration in sorted(Path("supabase/migrations").glob("*.sql")):
    if source_version < migration.name[:14] <= "20261217016000":
        sql(migration.read_bytes())
        print("Applied", migration.name, flush=True)
for name in ["fsc_coupon_settings.sql", "fsc_purchase.sql", "fsc_promotion.sql"]:
    output = sql(Path("supabase/tests", name).read_bytes()).decode(errors="replace")
    Path("output/fsc-verification").mkdir(parents=True, exist_ok=True)
    Path("output/fsc-verification", name + ".log").write_text(output, encoding="utf-8")
    if "not ok " in output or not re.search(r"1\.\.[1-9]", output):
        raise RuntimeError(output)
    print("PASS", name, flush=True)
print("Verified local database", args.database)
