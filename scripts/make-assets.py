#!/usr/bin/env python3
"""Icon + demo GIF/PNG. Findings come from the real compiled rules
(out/rules.js) run on samples/expensive.sql — nothing is invented.
The demo is a labelled illustration of that output, not a VS Code screenshot.
Run: npm run compile && python3 scripts/make-assets.py"""
import json, subprocess, textwrap
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SANS="/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
BOLD="/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
MONO="/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
def f(p,s): return ImageFont.truetype(p,s)
NAVY=(11,31,58); PANEL=(17,42,74); BLUE=(62,146,255); TEAL=(20,184,166)
WHITE=(240,246,255); MUTED=(163,183,209); AMBER=(251,191,36); LINE=(42,72,112)

# ---- real findings -------------------------------------------------------
js = """
const fs=require('fs'); const {scanText}=require('./out/rules.js');
const src=fs.readFileSync('samples/expensive.sql','utf8');
console.log(JSON.stringify({src, findings: scanText('samples/expensive.sql', src),
  clean: scanText('samples/clean.sql', fs.readFileSync('samples/clean.sql','utf8')).length}));
"""
data=json.loads(subprocess.check_output(["node","-e",js],cwd=ROOT,text=True))
findings, lines = data["findings"], data["src"].splitlines()
assert findings and data["clean"]==0
pick=[]
for rid in ["C360001","C360002","C360003","C360009","C360010","C360011"]:
    pick.append(next(x for x in findings if x["ruleId"]==rid))

# ---- icon: cloud + dashboard bars (not a dollar sign) --------------------
def icon():
    S=1024; im=Image.new("RGBA",(S,S),(0,0,0,0)); d=ImageDraw.Draw(im)
    d.rounded_rectangle([0,0,S-1,S-1],190,fill=NAVY+(255,))
    d.ellipse([120,330,520,680],fill=(37,99,235,255))
    d.ellipse([330,190,760,680],fill=BLUE+(255,))
    d.rounded_rectangle([150,470,820,690],110,fill=BLUE+(255,))
    # dashboard bars, big enough to read at 32px
    for x,h,c in [(330,150,WHITE),(470,250,TEAL),(610,360,WHITE)]:
        d.rounded_rectangle([x,880-h,x+95,880],28,fill=c+(255,))
    d.line([280,905,780,905],fill=MUTED+(255,),width=22)
    im.resize((256,256),Image.LANCZOS).save(ROOT/"images/icon.png")

# ---- demo frames ---------------------------------------------------------
W,H=1000,620
def base(step,title,sub):
    im=Image.new("RGB",(W,H),NAVY); d=ImageDraw.Draw(im)
    d.text((48,34),"Cloud360",font=f(BOLD,30),fill=WHITE)
    d.text((228,42),step,font=f(SANS,20),fill=TEAL)
    d.text((48,82),title,font=f(BOLD,34),fill=WHITE)
    d.text((48,128),sub,font=f(SANS,20),fill=MUTED)
    d.rounded_rectangle([48,172,W-48,540],18,fill=PANEL,outline=LINE,width=2)
    d.text((48,572),"Demo illustration \u2014 real scan output on samples/expensive.sql, not a VS Code screenshot.",
           font=f(SANS,15),fill=MUTED)
    return im,d

def frame_code():
    im,d=base("1 / 3","Open the SQL you already have","34 offline checks \u00b7 no signup \u00b7 code never leaves your machine")
    y=198
    for n in [4,6,7,8,10,11,12,19,21,22]:
        d.text((76,y),f"{n:>2}",font=f(MONO,19),fill=MUTED)
        d.text((130,y),lines[n-1][:72],font=f(MONO,19),fill=WHITE); y+=32
    return im

def frame_findings():
    im,d=base("2 / 3",f"{len(findings)} expensive patterns found","Line, why it can cost you, and the fix \u2014 no dollar figure invented")
    y=196
    for x in pick:
        d.ellipse([76,y+6,94,y+24],fill=AMBER)
        d.text((112,y),f"Line {x['line']+1}  {x['ruleId']}  {x['title']}"[:78],font=f(BOLD,20),fill=WHITE)
        fix=textwrap.shorten(x["fix"],96,placeholder="\u2026")
        d.text((112,y+28),fix,font=f(SANS,16),fill=MUTED); y+=57
    return im

def frame_dashboard():
    im,d=base("3 / 3","Then tell the AI what to build","Connect files, APIs and connectors \u2014 CSV, REST API, Snowflake, Databricks")
    d.rounded_rectangle([80,210,920,320],16,fill=(9,26,48),outline=LINE,width=2)
    d.text((110,234),"\u201cBuild me a dashboard showing sales by region",font=f(SANS,24),fill=WHITE)
    d.text((110,270),"this quarter, with totals and the top 10 customers.\u201d",font=f(SANS,24),fill=WHITE)
    for x,h,c in [(170,70,BLUE),(290,120,TEAL),(410,95,BLUE),(530,160,TEAL),(650,130,BLUE)]:
        d.rounded_rectangle([x,505-h,x+70,505],10,fill=c)
    d.rounded_rectangle([745,400,920,462],14,fill=TEAL)
    d.text((772,418),"Free 30 days",font=f(BOLD,22),fill=NAVY)
    d.text((772,472),"no card",font=f(SANS,18),fill=MUTED)
    return im

icon()
frames=[frame_code(),frame_findings(),frame_dashboard()]
frames[1].save(ROOT/"images/demo-findings.png",optimize=True)
frames[0].save(ROOT/"images/demo.gif",save_all=True,append_images=frames[1:],
               duration=[2200,3400,2800],loop=0,optimize=True)
print(f"findings={len(findings)} clean={data['clean']} shown={[x['ruleId'] for x in pick]}")
