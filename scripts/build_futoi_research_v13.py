"""Reproduce the read-only, strict FUTOI packet subset used by GTC v13.
Input: user's original snapshots parquet + the Research02 panel parquet.
Only the source FUTOI aggregates/packet metadata are exported. No contract
price, outcomes, predictions, accounts, credentials or inferred SYSTIME.
The panel selects eligible times; every emitted current AND preceding packet
must independently match the raw packet. A contradiction aborts the build.

CLI: python scripts/build_futoi_research_v13.py --raw /.../si_futoi_snapshots_prices_5min.parquet --panel /.../panel.parquet
Requires pandas and pyarrow (offline conversion only; not a terminal dependency).
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import tempfile

import pandas as pd

M5 = pd.Timedelta(minutes=5)
SAFE = (1 << 53) - 1
FIELDS = ["fiz_long", "fiz_short", "yur_long", "yur_short",
          "fiz_long_num", "fiz_short_num", "yur_long_num", "yur_short_num"]
PFIELDS = ["ts", "pub", "prev_pub", "date", "trade_session_date", "sess_id",
           "seqnum", "prev_seqnum", "oi_contracts", "prev_oi_contracts", *FIELDS,
           *["prev_" + k for k in FIELDS]]
RFIELDS = ["futoi_ts", "futoi_tradedate", "futoi_tradetime", "futoi_systime",
           "trade_session_date", "sess_id", "seqnum", "is_balanced", "balance_residual",
           "oi_contracts", "fiz_pos_long", "fiz_pos_short", "yur_pos_long", "yur_pos_short",
           *FIELDS]

def require(ok, message):
    if not ok:
        raise ValueError(message)

def integer(value, name):
    require(not pd.isna(value) and not isinstance(value, (str, bool)),
            f"Missing or nonnumeric {name}")
    v = int(value)
    require(v == value and 0 <= v <= SAFE, f"Unsafe or non-integral {name}")
    return v

def timestamp(value, name):
    require(not pd.isna(value), f"Missing {name}")
    t = pd.Timestamp(value)
    require(t.tzinfo is None and not pd.isna(t), f"Expected MSK civil clock: {name}")
    return t

def session_date(value, name):
    t = timestamp(value, name)
    require(isinstance(value, str) and value == t.strftime('%Y-%m-%d'), f"Invalid {name}")
    return value

def pub_text(t):
    # Keep original publication precision; pd.Timestamp preserves nanoseconds.
    base = t.strftime("%Y-%m-%d %H:%M:%S")
    fraction = t.microsecond * 1000 + t.nanosecond
    return base + (f".{fraction:09d}".rstrip("0") if fraction else "")

def levels(row, prefix=""):
    q = [integer(row[prefix+k], prefix+k) for k in FIELDS]
    require(q[0]+q[2] == q[1]+q[3] <= SAFE, "Unbalanced or unsafe FUTOI sides")
    require(integer(row[prefix+"oi_contracts"], prefix+"oi_contracts") == q[0]+q[2], "Reported OI mismatch")
    require(all(n <= q[i] and (n == 0) == (q[i] == 0) for i, n in enumerate(q[4:])),
            "Impossible holder count")
    return q

def packet(t, pub, trading_day, session, seq, values):
    require(t == t.floor("5min") and t <= pub < t + M5, f"Not a timely exact M5: {t}")
    return [t.strftime("%Y-%m-%d %H:%M"), pub_text(pub), trading_day,
            session, seq, *values]

def add_packet(store, t, p):
    existing = store.get(t)
    require(existing is None or existing == p, f"Conflicting packets at {t}")
    store[t] = p

def from_panel(panel):
    expected = {}; current_times = set()
    for row in panel[PFIELDS].to_dict("records"):
        t = timestamp(row["ts"], "panel close")
        day = session_date(row["date"], "panel date")
        require(day == t.strftime("%Y-%m-%d") and day == (t-M5).strftime("%Y-%m-%d"),
                f"Pair crosses civil date: {t}")
        trading_day = session_date(row["trade_session_date"], "panel trading date")
        sid = integer(row["sess_id"], "panel session")
        seq = integer(row["seqnum"], "panel seq")
        prev_seq = integer(row["prev_seqnum"], "panel prev_seq")
        require(seq == prev_seq+1, f"Sequence gap: {t}")
        pub = timestamp(row["pub"], "panel pub")
        prevpub = timestamp(row["prev_pub"], "panel prev_pub")
        add_packet(expected, t, packet(t,pub,trading_day,sid,seq,levels(row)))
        add_packet(expected, t-M5, packet(t-M5,prevpub,trading_day,sid,prev_seq,levels(row,"prev_")))
        current_times.add(t)
    return expected,current_times

def verified_packets(raw, expected):
    # Never infer the session, sequence, trading date, IDs or SYSTIME from a
    # shifted panel row. Select by raw exact close first, then compare every field.
    # Include all raw packets for selected times to find contradictory duplicates.
    selected = raw.loc[pd.to_datetime(raw["futoi_ts"], errors="raise").isin(expected)].copy()
    found={}
    for row in selected[RFIELDS].to_dict("records"):
        t=timestamp(row["futoi_ts"], "raw close")
        require(row["futoi_tradedate"] == t.strftime("%Y-%m-%d"), f"Raw civil date mismatch: {t}")
        require(row["futoi_tradetime"] == t.strftime("%H:%M:%S"), f"Raw clock mismatch: {t}")
        require(row["is_balanced"] == True and row["balance_residual"] == 0,
                f"Raw balance certificate failed: {t}")
        q=levels(row)
        require([row["fiz_pos_long"],row["fiz_pos_short"],row["yur_pos_long"],row["yur_pos_short"]] ==
                [q[0],-q[1],q[2],-q[3]], f"Original signed positions disagree: {t}")
        p=packet(t,timestamp(row["futoi_systime"],"raw pub"),
                 session_date(row["trade_session_date"], "raw trading date"),
                 integer(row["sess_id"],"raw session"), integer(row["seqnum"],"raw seq"),q)
        require(expected[t] == p, f"Raw packet disagrees with panel selection: {t}")
        add_packet(found,t,p)
    require(found.keys() == expected.keys(), f"Missing raw packets: {len(expected.keys()-found.keys())}")
    return [found[t] for t in sorted(found)],len(selected)-len(found)

def build(raw_path, panel_path, out):
    panel = pd.read_parquet(panel_path, columns=PFIELDS)
    raw = pd.read_parquet(raw_path, columns=RFIELDS)
    expected,currents = from_panel(panel)
    rows,raw_duplicates=verified_packets(raw,expected)
    payload=json.dumps({"schema":"si-futoi-research-v13.1","rows":rows},ensure_ascii=False,separators=(",",":"),allow_nan=False).encode("utf-8")
    compressed=gzip.compress(payload,compresslevel=9,mtime=0)
    out.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=out.parent,prefix=out.name+".",delete=False) as f:
        f.write(compressed); temp=Path(f.name)
    temp.replace(out)
    print(json.dumps({"selected_panel_rows":len(panel),"unique_current_times":len(currents),
                     "exported_packets":len(rows),"overlapping_panel_packets_deduplicated":len(panel)*2-len(rows),
                     "identical_raw_duplicates_deduplicated":raw_duplicates,"first":rows[0][0] if rows else None,
                     "last":rows[-1][0] if rows else None,"bytes_gzip":len(compressed),
                     "sha256":hashlib.sha256(compressed).hexdigest()},ensure_ascii=False))
    return rows

if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--raw",type=Path,required=True)
    cli.add_argument("--panel",type=Path,required=True)
    cli.add_argument("--out",type=Path,default=Path(__file__).resolve().parents[1]/"public/data/v13-futoi-research.bin")
    args=cli.parse_args()
    build(args.raw,args.panel,args.out)
