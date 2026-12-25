"""Draw the nine Breakwater miniature deck plans. No runtime dependencies."""
from pathlib import Path

DEST = Path(__file__).resolve().parents[1] / 'art'
for name, w in [('carrier',500),('battleship',400),('cruiser',300),('submarine',300),('destroyer',200),('frigate',300),('tender',200),('cutter',100),('skiff',100)]:
    hull=f'M9 19 L{w*.61} 14 Q{w*.88} 19 {w-3} 50 Q{w*.88} 81 {w*.61} 86 L9 81 Q1 50 9 19Z'
    if name=='carrier':hull='M6 22L16 8H296L324 19H476L496 31V72L475 79H346L317 94H38L7 82Z'
    if name=='submarine':hull='M18 50Q33 34 128 21H249Q294 24 298 50Q294 76 249 79H128Q33 66 18 50Z'
    s=f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} 100" width="{w}" height="100">
    <defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="#f5fcff"/><stop offset=".23" stop-color="#a5c6d9"/><stop offset=".6" stop-color="#66829a"/><stop offset=".84" stop-color="#394955"/><stop offset="1" stop-color="#172635"/></linearGradient>
    <g id="gun"><circle r="24" fill="#24344a"/><circle r="20" fill="url(#s)"/><path fill="#273949" d="M-15-14H8L18 0 8 14H-15Z"/><path stroke="#243344" stroke-width="7" d="M7-7H56M7 7H56"/><path stroke="#d2e6f0" stroke-width="3" d="M7-8H56M7 6H56"/><rect x="-14" y="-11" width="24" height="20" fill="url(#s)"/></g></defs>
    <path d="{hull}" fill="url(#s)" stroke="#071725" stroke-width="5"/><path d="{hull}" stroke="#dbf4ff" stroke-width="2" fill="none"/>
    '''
    if name=='carrier':
        s+='<path fill="#354958" d="M16 16H293L324 25H478L489 32V64L320 68 310 85H35L16 77Z"/><path stroke="#bccdd2" stroke-width="3" fill="none" d="M12 22L319 42H489M12 59L316 65H489M247 22H473"/><path stroke="#ffd581" stroke-width="4" stroke-dasharray="17 8" d="M20 41L311 54H480"/><path stroke="#e4f1ef" stroke-width="5" stroke-dasharray="4" d="M25 31H55M25 50H55M436 35H468"/><rect x="206" y="64" width="89" height="21" fill="#0b2031"/><rect x="220" y="63" width="63" height="14" fill="url(#s)"/><circle cx="254" cy="69" r="10" fill="#e5f5fc"/>'
        for x in [92,125,158,191,224,257,290,362,394]:
            s+=f'<path fill="#e1eff4" d="M{x} 32l-10 3-5 9h-4v-9l-7 2v-9l7 2v-9h4l5 9Z"/>'
    elif name=='submarine':
        s+='<path stroke="#25374b" stroke-width="10" d="M40 16V84M10 50H46M207 17V83"/><rect x="146" y="35" width="77" height="30" rx="14" fill="#1a3444"/><rect x="167" y="38" width="44" height="18" rx="9" fill="url(#s)"/><circle cx="198" cy="46" r="7" fill="#0a1b25"/>'
    elif name=='frigate':
        s+='<rect x="23" y="24" width="104" height="52" fill="#192835"/><path fill="url(#s)" stroke="#223540" stroke-width="5" d="M132 25H185L207 50 185 75H132Z"/><circle cx="159" cy="50" r="19" fill="#354553" stroke="#fdf0b8" stroke-width="4"/><use href="#gun" transform="translate(225 50) scale(.84)"/>'
        for x in range(29,122,20):
            s+=f'<path stroke="#ffb456" stroke-width="13" stroke-dasharray="14 6" d="M{x+6} 33V67"/>'
    elif name=='tender':
        s+='<path fill="#16384d" d="M10 26H103V74H10Z"/><rect x="19" y="37" width="79" height="26" rx="13" fill="#57dec7"/><rect x="53" y="40" width="26" height="17" rx="7" fill="#145156"/><path stroke="#23384a" stroke-width="6" d="M30 31V69M63 30V70"/><circle cx="134" cy="50" r="26" fill="#133749" stroke="#cfedff" stroke-width="6"/><circle cx="134" cy="50" r="15" fill="url(#s)"/><path stroke="#47f3d8" stroke-width="5" d="M134 50l20-20"/>'
    elif name=='skiff':
        s+='<rect x="17" y="25" width="43" height="50" rx="10" fill="#163946"/><circle cx="38" cy="50" r="15" fill="#ffcb61" stroke="#fff7de" stroke-width="5"/><path d="M61 39L76 50 61 61Z" fill="#0e4354"/>'
    elif name=='cutter':
        s+='<path d="M13 24H32V76H13Z" fill="#d54d2b"/><use href="#gun" transform="translate(51 50) scale(.75)"/>'
    else:
        for j in range(12,int(w*.76),14):
            s+=f'<path stroke="#465462" stroke-width="3" d="M{j} 24v50"/><path stroke="#ffcb81" stroke-width="3" d="M{j} 21h6M{j} 77h6"/>'
        for j in range(int(w*.3),int(w*.64),30):
            s+=f'<rect x="{j}" y="25" width="28" height="52" fill="#193042"/><rect x="{j}" y="29" width="25" height="38" fill="url(#s)"/><circle cx="{j+12}" cy="48" r="9" fill="#1d3243"/>'
        for x,sign in ([(88,-1),(131,-1),(263,1),(307,1)] if w==400 else [(w*.23,-1),(w*.72,1)]):
            s+=f'<use href="#gun" transform="translate({x} 50) scale({sign*(.77 if w==200 else 1)} .9)"/>'
        s+=f'<path fill="#deebed" stroke="#142835" stroke-width="4" d="M{w*.55-21} 24h32l15 26-15 26h-32Z"/><circle cx="{w*.55}" cy="50" r="13" fill="url(#s)" stroke="#344657" stroke-width="5"/>'
    for state in ['intact','scorched','sunk']:
        shade={'intact':'#7edfff0a','scorched':'#73281346','sunk':'#241814b9'}[state]
        extra=f'<path fill="{shade}" d="{hull}"/>'
        if state=='sunk':
            for x in range(50,w,100):
                extra+=f'<path fill="#170e0d" stroke="#ff9356" stroke-width="3" d="M{x-20} 42l16-9 22 8-6 23-18 3Z"/>'
        (DEST/f'{name}-{state}.svg').write_text(s+extra+'</svg>')