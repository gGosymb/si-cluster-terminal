"""Synthetic no-market-data tests for the optional margin-sidecar builder."""
import gzip
import json
import os
import shutil
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
import pyarrow.parquet as pq
from build_margin_risk_v14 import TARGET, BAR, build, encode

class MarginBuild(unittest.TestCase):
    def setUp(self):
        self.ts='2000-01-03 10:05:00';self.pub='2000-01-03 10:05:07'
        self.r={'secid':TARGET,'ts':self.ts,'SYSTIME':self.pub,'tradedate':self.ts[:10],
                'tradetime':self.ts[11:],'asset_code':'Si','is_roll':False,'data_source':'tradestats','im':250.0}
        cols=[1000,1004,998,1002,12,8,4,4,3,1,400];self.r.update(zip(BAR,cols))
        self.flow={'schema':'si-tradestats-v13.1','source':'tradestats','ticker':TARGET,'rows':[[self.ts[:16],self.pub]+cols]}
    def test_exact_and_missing(self):
        self.assertEqual(encode([self.r],self.flow)['rows'],[[self.ts[:16],self.pub,250]])
        self.r['im']=None;self.assertIsNone(encode([self.r],self.flow)['rows'][0][2]);self.r['im']=0;self.assertIsNone(encode([self.r],self.flow)['rows'][0][2])
    def test_identity_conflicts(self):
        for k,v in [('is_roll',True),('secid','SiZ6'),('asset_code','CR'),('data_source','candles'),('vol_s',12),('oi_close',1),('SYSTIME',self.ts),('pr_high',1007)]:
            with self.subTest(k=k):
                r=deepcopy(self.r);r[k]=v
                with self.assertRaises(ValueError):encode([r],self.flow)
        with self.assertRaises(ValueError):encode([self.r,self.r],self.flow)
if __name__=='__main__':unittest.main()
