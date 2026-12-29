from pathlib import Path
import json, zipfile, hashlib, sys

ROOT=Path(__file__).resolve().parents[1]
OUT=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else ROOT/'dist'
OUT.mkdir(parents=True,exist_ok=True)
manifest=json.loads((ROOT/'manifest.json').read_text(encoding='utf-8-sig'))
version=manifest['version']
runtime_dirs=('_locales','bulk','content','icons','lib','offscreen','popup')
files=[ROOT/'background.js',ROOT/'LICENSE',*[ROOT/x for x in ('README.md','README.ru.md','README.zh-CN.md')]]
for d in runtime_dirs:
    files.extend(p for p in (ROOT/d).rglob('*') if p.is_file())
checks=[]
for browser in ('chromium','firefox'):
    m=json.loads(json.dumps(manifest))
    if browser=='chromium':
        m.pop('browser_specific_settings',None)
        m['background'].pop('scripts',None)
    else:
        m.pop('minimum_chrome_version',None)
        m['background'].pop('service_worker',None)
        m['permissions']=[p for p in m['permissions'] if p!='offscreen']
    path=OUT/f'sketchfab-downloader-extension-v{version}-{browser}.zip'
    def add(z,name,data):
        info=zipfile.ZipInfo(name,date_time=(2026,12,29,0,0,0))
        info.compress_type=zipfile.ZIP_DEFLATED
        info.external_attr=0o644<<16
        z.writestr(info,data,compresslevel=9)
    with zipfile.ZipFile(path,'w') as z:
        add(z,'manifest.json',(json.dumps(m,ensure_ascii=False,indent=2)+'\n').encode())
        for p in sorted(files,key=lambda p:p.relative_to(ROOT).as_posix()):
            add(z,p.relative_to(ROOT).as_posix(),p.read_bytes())
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None
        assert 'manifest.json' in z.namelist()
        assert z.read('background.js')==(ROOT/'background.js').read_bytes()
    checks.append(f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}')
    print(path, path.stat().st_size,checks[-1])
(OUT/'SHA256SUMS.txt').write_text('\n'.join(checks)+'\n',encoding='utf8')
