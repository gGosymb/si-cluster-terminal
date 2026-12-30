"""Rebuild the SiH7-only FO TradeStats.im sidecar. Reads authorized local Parquet only.
Usage: python scripts/build_margin_risk_v14.py path/to/si_front_5min_continuous_with_morning.parquet
Rebuild needs pyarrow; distributable app needs Node.js only. No account data or network requests.
"""
import argparse
import datetime as dt
import gzip
import hashlib
import io
import json
import math
from pathlib import Path
import pyarrow.parquet as pq

TARGET='SiH7'
BAR=['pr_open','pr_high','pr_low','pr_close','vol','vol_b','vol_s','trades','trades_b','trades_s','oi_close']
FORMAT='v14-SiH7-tradestats-im.1'

def encode(rows,flow):
    if flow.get('schema')!='si-tradestats-v13.1' or flow.get('ticker')!=TARGET or flow.get('source')!='tradestats':
        raise ValueError('Wrong reference feed')
    evidence={}
    for r in rows:
        if r['secid']!=TARGET: raise ValueError('Wrong contract')
        t=r['ts']; k=t[:16];
        if k in evidence: raise ValueError('Ambiguous source bar')
        evidence[k]=r
    result=[]; prev=('', '')
    for a in flow['rows']:
        if len(a)!=13 or a[0]<=prev[0] or a[1]<=prev[1]: raise ValueError('Ambiguous reference bar')
        k,stamp,*values=a; r=evidence.get(k); prev=(k,stamp)
        if not r or r['data_source']!='tradestats' or r['asset_code']!='Si' or r['is_roll'] is not False: raise ValueError('Unverified/non-contract bar')
        if r['ts']!=k+':00' or r['ts']!=r['tradedate']+' '+r['tradetime'] or r['SYSTIME']!=stamp or any(r[c]!=v for c,v in zip(BAR,values)): raise ValueError('OHLCV, directions, OI or SYSTIME differs from exact source')
        c=dt.datetime.strptime(r['ts'],'%Y-%m-%d %H:%M:%S'); p=dt.datetime.strptime(stamp,'%Y-%m-%d %H:%M:%S')
        if c.strftime('%Y-%m-%d %H:%M:%S')!=r['ts'] or p.strftime('%Y-%m-%d %H:%M:%S')!=stamp or p<c or p.date()!=c.date() or c.minute%5: raise ValueError('Invalid candle/publication timestamp')
        im=r['im']
        if im is None or not math.isfinite(im) or not 0<im<2**53: im=None # explicit gap, never replaced with an older published number
        elif float(im).is_integer(): im=int(im)
        result.append([k,stamp,im])
    if not result: raise ValueError('Empty reference archive')
    return {'schema':FORMAT,'ticker':TARGET,'source':'MOEX FO TradeStats.im','currency':'RUB','rows':result}

def build(src,target):
    columns=['ts','tradedate','tradetime','secid','data_source','asset_code','is_roll','SYSTIME','im']+BAR
    data=pq.read_table(src,columns=columns,filters=[('secid','=',TARGET)]).to_pylist()
    flow=json.loads(gzip.decompress((target/'v13-flow-SiH7.bin').read_bytes()))
    result=encode(data,flow)
    buf=io.BytesIO()
    with gzip.GzipFile(fileobj=buf,mode='wb',mtime=0,compresslevel=9,filename='') as f:
        f.write(json.dumps(result,separators=(',',':'),allow_nan=False).encode())
    path=target/'v14-margin-SiH7.bin'; path.write_bytes(buf.getvalue())
    return len(result['rows']),hashlib.sha256(buf.getvalue()).hexdigest()

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('source',type=Path);p.add_argument('--data-dir',type=Path,default=Path(__file__).resolve().parents[1]/'public/data'); args=p.parse_args()
    count,digest=build(args.source,args.data_dir);print(f'verified_SiH7_M5={count} sha256={digest}')
