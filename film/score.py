import numpy as np, wave
SR=48000; DUR=19.0; N=int(SR*DUR); FPS=30
mix=np.zeros(N); rng=np.random.default_rng(4)
note=lambda m:440*2**((m-69)/12)
def add(sig,t,g=1.0):
    i=int(t*SR); j=min(N,i+len(sig))
    if i<N: mix[i:j]+=sig[:j-i]*g
def env(n,a=.004,r=.25):
    x=np.arange(n)/SR; return np.minimum(1,x/a)*np.exp(-x/r)
f=lambda fr: fr/FPS
BEAT=0.5  # 120 bpm
# --- sections: hook (tense pad, no drums) 0-3s | build 3-10.4 | dip 10.4-10.73 | SINK hit | fix groove 12.5-16 | SHIP lift 16.07 | outro soft
def pad(t0,t1,ch,g):
    n=int((t1-t0)*SR); x=np.arange(n)/SR
    s=sum(np.sin(2*np.pi*note(m)*x)+.25*np.sin(2*np.pi*2.003*note(m)*x) for m in ch)
    e=np.minimum(1,x/.4)*np.minimum(1,(t1-t0-x)/.3); add(s*e,t0,g)
pad(0,3.0,[57,60,64,65],.035)          # Am(add b9-ish) tension
pad(3.0,10.4,[57,60,64],.03)
pad(12.5,16.0,[53,57,60,64],.03)       # Fmaj7 relief
pad(16.07,19.0,[57,61,64,69],.04)      # A major = ship
def kick(t,g):
    n=int(.35*SR); x=np.arange(n)/SR; fr=48+90*np.exp(-x*32)
    add(np.sin(2*np.pi*np.cumsum(fr)/SR)*np.exp(-x*10),t,g)
def hat(t,g):
    n=int(.05*SR); h=np.diff(np.concatenate([[0],rng.standard_normal(n)])); add(h*np.exp(-np.arange(n)/SR*70),t,g)
def bass(t,m,g,l=.42):
    n=int(l*SR); x=np.arange(n)/SR; s=np.sin(2*np.pi*note(m)*x)+.35*np.sign(np.sin(2*np.pi*note(m)*x))
    add(np.convolve(s,np.ones(30)/30,'same')*env(n,.005,.2),t,g)
# build: drums 3.0-10.4 (offset so cuts are not all on beats)
t=3.0
while t<10.4:
    kick(t,.7); hat(t+BEAT/2,.05); bass(t,45 if int((t-3)/2)%2==0 else 41,.18); t+=BEAT
# fix groove: 12.5-16.0 brighter
t=12.5
while t<16.0:
    kick(t,.6); hat(t+BEAT/2,.06); hat(t+BEAT/4,.03); bass(t,41 if int((t-12.5)/2)%2==0 else 48,.17); t+=BEAT
# outro: one soft kick per bar
for t in (16.07,17.07,18.07): kick(t,.35)
# SFX on picture events (soft, in key)
def tick(t,g=.04):
    n=int(.025*SR); add(rng.standard_normal(n)*np.exp(-np.arange(n)/SR*180),t,g)
for a,b in [(98,126),(382,400),(528,556)]:
    fr=a
    while fr<b: tick(f(fr)); fr+=2
def thump(t,g=.35):  # Enter press
    n=int(.18*SR); x=np.arange(n)/SR; add(np.sin(2*np.pi*90*x)*np.exp(-x*25)+.2*rng.standard_normal(n)*np.exp(-x*80),t,g)
thump(f(132)); thump(f(402))
def pluck(t,m,g=.07):
    n=int(.35*SR); x=np.arange(n)/SR; add((np.sin(2*np.pi*note(m)*x)+.3*np.sin(2*np.pi*3*note(m)*x))*env(n,.002,.09),t,g)
for i in range(6): pluck(f(166+16*i),[64,64,64,64,64,60][i]-12+0,.09)   # findings land: low repeated E (alarm-ish)
for i in range(6): pluck(f(414+7*i),[69,72,76,79,81,84][i],.06)       # fixes: rising A minor->up
# hook: probe arrives
pluck(f(2),52,.12); pluck(f(8),52,.08)
# dip before SINK: silence 10.40-10.73 (already: drums stop at 10.4). SINK hit at 322f
n=int(2.0*SR); x=np.arange(n)/SR; fr=120*np.exp(-x*1.4)
add(np.sin(2*np.pi*np.cumsum(fr)/SR)*np.exp(-x*1.6),f(322),.75)
add(rng.standard_normal(int(.6*SR))*np.exp(-np.arange(int(.6*SR))/SR*6)*.08,f(322))
# SHIP lift at 482f
for i,m in enumerate([69,73,76,81,85]): pluck(f(482)+i*.06,m,.1)
# simple room
wet=np.zeros_like(mix)
for d,g in [(.029,.3),(.043,.25),(.067,.2),(.101,.14),(.157,.1)]:
    k=int(d*SR); wet[k:]+=mix[:-k]*g
mix=mix+.45*wet
fo=int(.6*SR); mix[-fo:]*=np.linspace(1,0,fo)
mix/=np.max(np.abs(mix))*1.1
st=np.stack([mix,mix],1)
with wave.open('raw.wav','wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((st*32767).astype(np.int16).tobytes())
