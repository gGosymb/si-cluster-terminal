"""Rebuild v13's private, same-origin TradeStats sidecars. No networking.

python scripts/build_flow_v13.py /path/to/si_front_5min_continuous_with_morning.parquet
Needs pandas and pyarrow only when regenerating, not to run the Windows terminal.
Original chart files are verified, never written. Only catalog tickers are touched.
"""
import argparse
import gzip
import json
import math
import re
from pathlib import Path
import pandas as pd
import pyarrow.parquet as pq

FIELDS = ['ts','tradedate','tradetime','secid','data_source','asset_code','is_roll',
          'pr_open','pr_high','pr_low','pr_close','vol','vol_b','vol_s',
          'trades','trades_b','trades_s','oi_close','SYSTIME']
CAT = {f'Si{c}{y}' for c in 'HMUZ' for y in range(7)} | {'SiH7'}
QUANT = ['vol','vol_b','vol_s','trades','trades_b','trades_s']
PRICE = ['pr_open','pr_high','pr_low','pr_close']
SCHEMA = 'si-tradestats-v13.1'
def build(src, target):
    d = pq.read_table(src, columns=FIELDS).to_pandas()
    total = len(d)
    if not set(d.secid.unique()).issubset(CAT):
        raise ValueError('Unexpected ticker; extend audited catalog first.')
    # The existing chart normalizer labels by minute (truncates seconds). Detect
    # collisions on its displayed key, *before* selecting the eligible provider.
    tags = d.tradedate.str.cat(d.tradetime.str.slice(0,5), sep=' ')
    dup = pd.DataFrame({'k':d.secid,'t':tags}).duplicated(keep=False)
    mask = (d.data_source.eq('tradestats') & d.asset_code.eq('Si') & d.is_roll.eq(False) & ~dup)
    mask &= (d.ts == d.tradedate.str.cat(d.tradetime, sep=' '))
    mask &= d.tradetime.str.fullmatch(r'(?:[01]\d|2[0-3]):[0-5][05]:00',na=False)
    mask &= d.SYSTIME.str.fullmatch(r'\d{4}-\d{2}-\d{2} [0-2]\d:[0-5]\d:[0-5]\d',na=False)
    # Strictly parse the source's Moscow civil time, not the host timezone.
    close = pd.to_datetime(d.ts, format='%Y-%m-%d %H:%M:%S', errors='coerce')
    pub = pd.to_datetime(d.SYSTIME, format='%Y-%m-%d %H:%M:%S', errors='coerce')
    mask &= (pub >= close) & (d.ts == close.dt.strftime('%Y-%m-%d %H:%M:%S')) & (d.SYSTIME == pub.dt.strftime('%Y-%m-%d %H:%M:%S'))
    for col in PRICE+QUANT:
        z=d[col]
        mask &= z.notna() & z.between(0,2**53-1) & (z % 1 == 0)
    mask &= (d[PRICE].min(axis=1)>0) & (d.pr_high>=d[['pr_open','pr_close']].max(axis=1)) & (d.pr_low<=d[['pr_open','pr_close']].min(axis=1))
    mask &= (d.vol == d.vol_b+d.vol_s) & (d.trades == d.trades_b+d.trades_s)
    mask &= (d.trades_b <= d.vol_b) & (d.trades_s<=d.vol_s) & ((d.vol_b>0)==(d.trades_b>0)) & ((d.vol_s>0)==(d.trades_s>0))
    reduced = d[mask].copy()
    reduced['t'] = tags[mask]
    count=0; mismatched=0
    for ticker, g in reduced.groupby('secid'):
        chart=json.loads(gzip.decompress((target/(ticker+'.bin')).read_bytes()))
        idx={}
        for rec in chart:
            idx[rec[0]] = None if rec[0] in idx else rec
        rows=[]
        for r in g.sort_values('t').itertuples(index=False):
            o,h,l,c,v,b,s,n,nb,ns=[int(getattr(r,k)) for k in PRICE+QUANT]
            oi=r.oi_close
            oi=int(oi) if math.isfinite(oi) and 0<=oi<=2**53-1 and oi%1==0 else None
            a=idx.get(r.t)
            if not a or a[1:8]!=[o,h,l,c,v,b,s] or a[9]!=oi:
                mismatched+=1
                continue
            rows.append([r.t,r.SYSTIME,o,h,l,c,v,b,s,n,nb,ns,oi])
        doc={'schema':SCHEMA,'ticker':ticker,'source':'tradestats','rows':rows}
        encoded=json.dumps(doc,separators=(',',':'),allow_nan=False).encode()
        (target/('v13-flow-'+ticker+'.bin')).write_bytes(gzip.compress(encoded,compresslevel=7,mtime=0))
        count+=len(rows)
    print(f'{total=} official={int(d.data_source.eq("tradestats").sum())} roll={int(d.is_roll.eq(True).sum())} duplicate_keys={int(dup.sum())} eligible={len(reduced)} chart_mismatch={mismatched} saved={count} contracts={reduced.secid.nunique()}')
    return count
if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__); parser.add_argument('source',type=Path)
    parser.add_argument('--data-dir',type=Path,default=Path(__file__).resolve().parents[1]/'public/data')
    args=parser.parse_args(); build(args.source,args.data_dir)
