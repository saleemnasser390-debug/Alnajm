import os, re, urllib.request

W = 'assets/www'
UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'

for d in ['lib', 'lib/fa/css', 'lib/fa/webfonts', 'lib/fonts']:
    os.makedirs(f'{W}/{d}', exist_ok=True)
    open(f'{W}/{d}/.keep', 'w').close()


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    return urllib.request.urlopen(req, timeout=60).read()


def save(url, path):
    data = get(url)
    with open(path, 'wb') as f:
        f.write(data)
    return data


idx = f'{W}/index.html'
html = open(idx, encoding='utf-8').read()


def swap(old, new):
    global html
    if old in html:
        html = html.replace(old, new)
    else:
        print('WARN: not found in html:', old)


# Tailwind
try:
    save('https://cdn.tailwindcss.com/3.4.17', f'{W}/lib/tailwind.js')
    swap('src="https://cdn.tailwindcss.com"', 'src="lib/tailwind.js"')
    print('ok tailwind')
except Exception as e:
    print('WARN tailwind', e)

# JsBarcode
try:
    save('https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js', f'{W}/lib/JsBarcode.all.min.js')
    swap('src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js"', 'src="lib/JsBarcode.all.min.js"')
    print('ok jsbarcode')
except Exception as e:
    print('WARN jsbarcode', e)

# Font Awesome
try:
    base = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1'
    save(f'{base}/css/all.min.css', f'{W}/lib/fa/css/all.min.css')
    for f in ['fa-solid-900.woff2', 'fa-regular-400.woff2', 'fa-brands-400.woff2']:
        save(f'{base}/webfonts/{f}', f'{W}/lib/fa/webfonts/{f}')
    swap(f'href="{base}/css/all.min.css"', 'href="lib/fa/css/all.min.css"')
    print('ok fontawesome')
except Exception as e:
    print('WARN fontawesome', e)

# Cairo font
try:
    gurl = 'https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800;900&display=swap'
    css = get(gurl).decode('utf-8')
    for u in set(re.findall(r'url\((https://[^)]+)\)', css)):
        name = u.split('/')[-1]
        save(u, f'{W}/lib/fonts/{name}')
        css = css.replace(u, f'fonts/{name}')
    with open(f'{W}/lib/cairo.css', 'w', encoding='utf-8') as f:
        f.write(css)
    swap('href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800;900&display=swap"', 'href="lib/cairo.css"')
    print('ok cairo')
except Exception as e:
    print('WARN cairo', e)

# Remove PWA bits that do not exist in native app
html = re.sub(r'<link rel="preconnect"[^>]*>\s*', '', html)
html = re.sub(r'<link rel="manifest"[^>]*>\s*', '', html)
html = re.sub(r'<link rel="apple-touch-icon"[^>]*>\s*', '', html)
html = re.sub(r"<script>\s*if \('serviceWorker' in navigator\).*?</script>", '', html, flags=re.S)

# ERP module (stylesheet in head, script last so it runs after the app script)
if 'erp.js' not in html:
    html = html.replace('</head>', '<link rel="stylesheet" href="erp.css">\n</head>', 1)
    html = html.replace('</body>', '<script src="erp.js"></script>\n</body>', 1)

open(idx, 'w', encoding='utf-8').write(html)
