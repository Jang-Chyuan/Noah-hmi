"""Build an EasyEDA Std sheet and a matching SVG review copy."""
import json, itertools, hashlib, html
from pathlib import Path
from collections import Counter
from os import chdir
chdir(Path(__file__).parent)
name='NaOH_Pi5_RS485_GPIO'
sheet=[]
svg=['<svg xmlns="http://www.w3.org/2000/svg" width="1180" height="820" viewBox="0 0 1180 820"><rect width="100%" height="100%" fill="white"/>']
seq=itertools.count(1)
def uid(): return 'gge'+str(next(seq))
navy='#18344B'
blue='#165C92'
green='#00775C'
red='#A63D24'
pins=[]
ends=[]
refs={}
def text(x,y,s,size=12,c=navy,k='L'):
    svg.append(f'<text x="{x}" y="{y}" fill="{c}" font-family="DejaVu Sans,sans-serif" font-size="{size}">{html.escape(s)}</text>')
    return f'T~{k}~{x}~{y}~0~{c}~~{size*.75:g}pt~~~~comment~{s}~1~start~{uid()}~0~'
def note(*args): sheet.append(text(*args))
def box(x,y,w,h,c=navy):
    svg.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="none" stroke="{c}" stroke-width="1.4"/>')
    return f'R~{x}~{y}~~~{w}~{h}~{c}~1~0~none~{uid()}~0~'
def line(*a,c=navy,kind='PL'):
    pts=' '.join(map(str,a))
    svg.append(f'<polyline points="{pts}" fill="none" stroke="{c}" stroke-width="1.6"/>')
    return f'{kind}~{pts}~{c}~1~0~none~{uid()}~0'
def wire(*a):
    ends.extend([tuple(a[:2]),tuple(a[-2:])])
    sheet.append(line(*a,c=green,kind='W'))
def net(x,y,s):
    svg.append(f'<text x="{x+2}" y="{y-4}" fill="{blue}" font-family="sans-serif" font-size="11">{s}</text>')
    sheet.append(f'N~{x}~{y}~0~{blue}~{s}~{uid()}~start~{x+2}~{y-4}~Arial~8pt~0')
def pin(n,x,y,dx,dy,label):
    pins.append((x,y))
    a={(-1,0):0,(1,0):180,(0,1):90,(0,-1):270}[(int(dx/abs(dx)) if dx else 0,int(dy/abs(dy)) if dy else 0)]
    path=f'M {x} {y} l {dx} {dy}'
    svg.append(f'<path d="{path}" stroke="{navy}" stroke-width="1.5"/>')
    return f'P~show~0~{n}~{x}~{y}~{a}~{uid()}~0^^{x}~{y}^^{path}~{navy}^^0~{x}~{y}~0~{label}~start~~~{navy}^^0~{x}~{y}~0~{n}~start~~~{navy}^^0~{x}~{y}^^0~M {x} {y}'
def lib(ref,val,x,y,tx,ty,parts):
    assert ref not in refs
    refs[ref]=val
    key=hashlib.md5(ref.encode()).hexdigest()
    header=f'LIB~{x}~{y}~package``spicePre`{ref[0]}`spiceSymbolName`{val}`~~0~{uid()}~{key}~~0~~yes~yes'
    sheet.append('#@$'.join([header,text(tx,ty,ref,12,blue,'P'),text(tx,ty+15,val,12,navy,'N')]+parts))
def resistor(n,val,x,y,vertical=False):
    if vertical:
        parts=[pin(1,x,y-30,0,12,'1'),box(x-6,y-18,12,36),pin(2,x,y+30,0,-12,'2')]
    else:
        parts=[pin(1,x-30,y,12,0,'1'),box(x-18,y-6,36,12),pin(2,x+30,y,-12,0,'2')]
    lib('R'+str(n),val,x,y,x+13 if vertical else x-17,y-3 if vertical else y-32,parts)
sheet.append(box(12,12,1156,796))
note(40,48,'NaOH   /   液鹼輸送控制系統',24)
note(770,44,'PI 5    /    RS485    /    GPIO    •    REV B    /    01',15,blue)
sheet.append(line(12,64,1168,64))
note(40,91,'01     USB  •  RS485   /   Q 系列  V1.5   /   ID 01   /   9600 8N1   /   FC04   /   100–119',14,blue)
lib('U1','Raspberry Pi 5',140,340,62,143,[box(50,120,180,480),
 text(62,190,'USB-C  •  Pi 5 PSU'),text(62,223,'USB host / cable'),pin('USB',250,220,-20,0,'USB'),
 text(62,274,'J8    /    BCM 3.3 V',13,blue),text(62,325,'進料    INLET',14),text(62,354,'Pin 11    GPIO17'),pin(11,250,350,-20,0,'GPIO17'),
 text(62,435,'Pin 9      GND'),pin(9,250,430,-20,0,'GND'),
 text(62,525,'卸料    OUTLET',14),text(62,554,'Pin 13    GPIO27'),pin(13,250,550,-20,0,'GPIO27')])
wire(250,430,290,430);net(290,430,'GND')
wire(250,220,300,220,300,170,350,170)
note(263,208,'USB',11,blue)
parts=[box(370,110,330,120),pin('USB',350,170,20,0,'USB'),text(385,174,'USB'),text(380,208,'RS485  •  Half duplex',12,green)]
for i,(lab,y) in enumerate([('A+',130),('B-',170),('SG',210)]):
    parts.extend([text(535,y+4,'P1  '+lab),pin(i+1,600,y,-10,0,'P1_'+lab),pin(i+4,640,y,10,0,'P4_'+lab),text(655,y+4,'P4 '+lab,11)])
    wire(600,y,640,y)
lib('U2','Waveshare 25970',530,170,385,131,parts)
note(723,134,'PORT 1   Master      ↔      PORT 4   Slave',15,blue)
note(723,164,'A+ 對 A+ ，B− 對 B− 。SG 僅接兩端訊號地（若有）。')
note(723,190,'測試時僅接兩埠。換實際流量計時先移除 PORT 4。')
note(723,216,'USB 以整條線表示。SG 不外接馬達或控制電源地。')
note(274,257,'02    進料   /   GPIO17',14,blue)
note(274,457,'03    卸料   /   GPIO27',14,blue)
for i,y in enumerate([350,550]):
    k=i+1
    wire(250,y,290,y)
    resistor(i*3+1,'1k',320,y)
    wire(350,y,380,y);wire(380,y,420,y)
    resistor(i*3+2,'47k',380,y+40,True)
    wire(380,y,380,y+10)
    wire(380,y+70,380,y+80);net(380,y+80,'GND')
    lib('Q'+str(k),'2SC1815',460,y,486,y+9,[pin(3,420,y,24,0,'B'),pin(1,460,y+40,0,-20,'E'),pin(2,460,y-40,0,20,'C'),
        line(444,y-14,444,y+14),line(445,y-14,445,y+14),line(446,y-14,446,y+14),
        line(446,y-7,460,y-20),line(446,y+7,460,y+20),
        line(451,y+17,460,y+20,456,y+11,451,y+17),line(454,y+15,458,y+18),line(453,y+17,456,y+14),
        text(417,y-7,'3 B',10),text(465,y-20,'2 C',10),text(465,y+32,'1 E',10)])
    wire(460,y+40,460,y+80);net(460,y+80,'GND')
    wire(460,y-40,570,y-40);wire(570,y-40,650,y-40)
    resistor(i*3+3,'10k',570,y-75,True)
    wire(570,y-45,570,y-40)
    wire(570,y-105,510,y-105);net(510,y-105,'+5V_RLY')
    wire(650,y-10,590,y-10);net(590,y-10,'+5V_RLY')
    wire(650,y+20,590,y+20);net(590,y+20,'GND')
    parts=[box(670,y-75,210,120),text(685,y-36,'IN1'),text(685,y-6,'DC+'),text(685,y+24,'DC-'),text(730,y+19,'LOW',12,red),
        line(845,y-40,816,y-40,816,y-10,839,y+20),line(845,y-10,839,y-10),line(845,y+20,839,y+20)]
    terminals=[box(990,y-60,140,100)]
    for j,(signal,contact) in enumerate(zip(['IN1','DC+','DC-'],['COM','NO','NC'])):
        yy=y-40+j*30
        parts+=[pin(j+1,650,yy,20,0,signal),pin(j+4,900,yy,-20,0,contact),text(849,yy+4,contact,10)]
        wire(900,yy,970,yy)
        terminals+=[pin(j+1,970,yy,20,0,contact),text(1000,yy+4,f'{j+1}    {contact}')]
    lib('K'+str(k),'5V RELAY',770,y,730,y-50,parts)
    lib('J'+str(k),'INLET' if not i else 'OUTLET',1050,y,1060,y-20,terminals)
    note(700,y+67,'進料馬達  /  乾接點' if not i else '卸料馬達  /  乾接點',13,blue)
    for x,yy in [(380,y),(570,y-40)]:
        sheet.append(f'J~{x}~{yy}~2.5~{green}~{uid()}~0')
        svg.append(f'<circle cx="{x}" cy="{yy}" r="2.6" fill="{green}"/>')
sheet.append(line(12,650,1168,650))
lib('J3','5V DC IN',145,730,66,707,[box(50,680,170,95),text(149,714,'1   +5V'),text(149,754,'2   0V'),pin(1,240,710,-20,0,'5V'),pin(2,240,750,-20,0,'GND')])
wire(240,710,280,710);net(280,710,'+5V_RLY')
wire(240,750,280,750);net(280,750,'GND')
note(365,682,'04    接線前確認    /    DESIGN REVIEW ONLY',14,red)
note(365,708,'K1、K2 假設為 5 V 模組，跳線 LOW。先確認供電、輸入電流與觸發規格。J3 外接穩壓 5 V，0 V 接 Pi Pin 9。')
note(365,733,'2SC1815（TO-92）腳位 1 E、2 C、3 B。GPIO 高使 IN1 拉低吸合。禁止 5 V 回灌 GPIO。模組接線依絲印。')
note(365,758,'J1、J2 僅引出乾接點。接觸器、互鎖、急停、過載保護與馬達動力配線由合格電氣人員另行設計。')
note(365,783,'本圖供低壓控制介面審查。尚未驗證實體繼電器，非施工圖或 PCB 佈局。',12,red)
assert not set(pins)-set(ends),set(pins)-set(ends)
doc=dict(head=dict(docType='1',editorVersion='6.5.46',newgId=True,c_para={},c_spiceCmd=None,x='0',y='0'),canvas='CA~1180~820~#FFFFFF~yes~#CCCCCC~5~1180~820~line~5~pixel~5~0~0',shape=sheet,BBox=dict(x=12,y=12,width=1156,height=796),colors={})
Path(name+'.json').write_text(json.dumps(doc,ensure_ascii=False,indent=2))
Path(name+'.svg').write_text(''.join(svg)+'</svg>')
print(len(refs),len(pins),len(sheet))
