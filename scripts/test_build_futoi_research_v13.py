"""Small offline audit cases for the packet subset, no external files needed."""
import json
import gzip
from pathlib import Path
import tempfile
import unittest

import pandas as pd
from build_futoi_research_v13 import FIELDS, from_panel, verified_packets, build

DAY = "2026-04-01"

def raw(minute, seq, values):
    t=f"{DAY} 10:{minute:02d}:00"
    return {"futoi_ts":t, "futoi_tradetime":t[11:], "futoi_tradedate":DAY,
            "trade_session_date":DAY,"sess_id":42,"seqnum":seq,
            "futoi_systime":t[:-2]+"05","is_balanced":True,"balance_residual":0,
            "oi_contracts":values[0]+values[2],
            "fiz_pos_long":values[0],"fiz_pos_short":-values[1],
            "yur_pos_long":values[2],"yur_pos_short":-values[3],
            **dict(zip(FIELDS,values))}

def previous_and_current():
    a=raw(5, 1, [60,40,40,60,10,8,4,10])
    b=raw(10,2, [65,39,37,63,10,7,5,9])
    c=raw(15,3, [67,38,34,63,10,7,5,9])
    return [a,b,c]

def panel_row(a,b):
    keys=FIELDS+["oi_contracts"]
    return {"ts":pd.Timestamp(b["futoi_ts"]),"pub":pd.Timestamp(b["futoi_systime"]),
            "prev_pub":pd.Timestamp(a["futoi_systime"]),"date":DAY,
            "trade_session_date":DAY,"sess_id":42,"seqnum":b["seqnum"],"prev_seqnum":float(a["seqnum"]),
            **{k:b[k] for k in keys},**{"prev_"+k:float(a[k]) for k in keys},
            "r5_bps":999,"account":"should_not_export","ticker":"SiH7"}

class PacketSubsetTests(unittest.TestCase):
    def setUp(self):
        self.raw=previous_and_current()
        self.panel=pd.DataFrame([panel_row(self.raw[0],self.raw[1]),panel_row(self.raw[1],self.raw[2])])
        self.expected,self.currents=from_panel(self.panel)

    def verify(self, rows):
        return verified_packets(pd.DataFrame(rows),self.expected)

    def test_export_and_deduplicate_verified_values(self):
        rows,n_dups=self.verify([*self.raw,self.raw[1]])
        self.assertEqual(len(self.currents),2);self.assertEqual(len(rows),3);self.assertEqual(n_dups,1)
        self.assertEqual(rows[1],[DAY+" 10:10",DAY+" 10:10:05",DAY,42,2,65,39,37,63,10,7,5,9])

    def test_fail_missing_or_conflicting_raw_packet(self):
        with self.assertRaises(ValueError):self.verify(self.raw[1:])
        for changes in [{"sess_id":45},{"seqnum":8},{"trade_session_date":"2026-04-02"},
                        {"futoi_systime":DAY+" 10:05:06"},{"fiz_pos_short":40},
                        {"fiz_long_num":0},{"is_balanced":False},{"futoi_tradetime":"10:05:01"},
                        {"fiz_long_num":61},{"futoi_tradedate":"2026-03-31"}]:
            with self.subTest(changes=changes):
                with self.assertRaises(ValueError):self.verify([*self.raw,dict(self.raw[0],**changes)])

    def test_panel_must_not_infer_or_bridge_packets(self):
        for changes in [{"seqnum":3},{"trade_session_date":"2026-04-02"},{"prev_pub":pd.Timestamp(DAY+" 10:04:59")},
                        {"pub":pd.Timestamp(DAY+" 10:15:00")},{"prev_fiz_long_num":1.5},
                        {"prev_fiz_short":41.0}]:
            with self.subTest(changes=changes):
                p=self.panel.copy()
                for key,val in changes.items():p.loc[0,key]=val
                with self.assertRaises(ValueError):
                    e,_=from_panel(p)
                    verified_packets(pd.DataFrame(self.raw),e)

    def test_build_payload_has_only_whitelisted_packet_values(self):
        with tempfile.TemporaryDirectory() as d:
            raw,panel,out=[Path(d)/name for name in ("raw.parquet","panel.parquet","asset.bin")]
            pd.DataFrame(self.raw).to_parquet(raw,index=False)
            self.panel.to_parquet(panel,index=False)
            build(raw,panel,out); first=out.read_bytes();doc=json.loads(gzip.decompress(first))
            build(raw,panel,out);self.assertEqual(first,out.read_bytes())
            self.assertEqual(set(doc),{"schema","rows"})
            self.assertEqual(doc["schema"],"si-futoi-research-v13.1")
            self.assertTrue(all(len(r)==13 for r in doc["rows"]))
            self.assertNotIn("should_not_export",json.dumps(doc));self.assertNotIn("r5_bps",json.dumps(doc))

if __name__=="__main__":unittest.main()
